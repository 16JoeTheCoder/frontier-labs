#!/usr/bin/env python3
"""Frontier Labs $0 R2 audio baker.

Deterministically synthesizes 48 kHz WAV masters for every audio key in
packages/frontier-protocol/src/asset-manifest.json (stdlib only), applies an
equal-power tail-to-head loop crossfade to looping tracks, normalizes loudness,
then encodes dual-codec outputs with ffmpeg (Opus .webm + AAC .m4a).

  python3 tools/audio/bake_r2_audio.py --verify-manifest   # no ffmpeg needed
  python3 tools/audio/bake_r2_audio.py                     # full bake -> tools/audio/dist/
"""
import argparse
import array
import hashlib
import io
import json
import math
import random
import shutil
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
MANIFEST = ROOT / "packages/frontier-protocol/src/asset-manifest.json"
DIST = HERE / "dist"

SR = 48000
TAU = 2 * math.pi
CEIL = 10 ** (-1 / 20)          # -1 dBFS peak ceiling
XFADE_S = 0.08                  # 80 ms equal-power loop crossfade
SFX_MAX_BYTES = 180_000         # per codec (decimal KB, conservative)
TOTAL_MAX_BYTES = 4_800_000     # per codec
RMS_TARGET_DB = {"music": -18.0, "ambient": -24.0, "stinger": -16.0}

# One recipe per manifest audio key. scripts/deploy/preflight_check.mjs checks this table.
RECIPES = {
    "sfx_core_pack":              {"kind": "sfx", "ch": 1, "seed": 101},
    "chatter_sprite":             {"kind": "chatter", "ch": 1, "seed": 202},
    "ambience_b1_vault":          {"kind": "amb", "ch": 2, "seed": 303, "style": "vault", "dur": 24.0},
    "ambience_f1_office":         {"kind": "amb", "ch": 2, "seed": 404, "style": "office", "dur": 24.0},
    "ambience_f2_boardroom":      {"kind": "amb", "ch": 2, "seed": 505, "style": "boardroom", "dur": 24.0},
    "music_calm_build":           {"kind": "music", "ch": 2, "seed": 606, "mood": "calm"},
    "music_training_flow":        {"kind": "music", "ch": 2, "seed": 707, "mood": "training"},
    "music_crunch_pulse":         {"kind": "music", "ch": 2, "seed": 808, "mood": "crunch"},
    "music_crisis_tension":       {"kind": "music", "ch": 2, "seed": 909, "mood": "crisis"},
    "music_breakthrough_stinger": {"kind": "stinger", "ch": 2, "seed": 1010},
}
BITRATE = {1: ("48k", "64k"), 2: ("64k", "96k")}  # channels -> (opus, aac)

# ---------------------------------------------------------------- DSP helpers
N_TAB = 2048
MASK = N_TAB - 1


def wavetable(harms):
    t = [sum(a * math.sin(TAU * h * i / N_TAB) for h, a in harms) for i in range(N_TAB)]
    pk = max(abs(x) for x in t)
    return [x / pk for x in t]


TAB_PAD = wavetable([(1, 1), (2, 0.35), (3, 0.18), (4, 0.08)])
TAB_PLUCK = wavetable([(1, 1), (2, 0.5), (3, 0.3), (5, 0.12), (7, 0.05)])
TAB_BASS = wavetable([(1, 1), (2, 0.28), (3, 0.08)])
TAB_PULSE = wavetable([(1, 1), (3, 0.33), (5, 0.2), (7, 0.14), (9, 0.1)])
TAB_SINE = wavetable([(1, 1)])
TAB_HUM = wavetable([(1, 1), (2, 0.5), (3, 0.3), (4, 0.12)])


def midi(n):
    return 440.0 * 2 ** ((n - 69) / 12)


def voice(L, R, t0, dur, freq, amp, pan, tab, atk=0.005, decay=0.0, rel=0.05):
    """Render one enveloped wavetable note into L (and R if stereo)."""
    i0 = int(t0 * SR)
    n = int(dur * SR)
    end = min(i0 + n, len(L))
    if i0 >= end or i0 < 0:
        return
    a = max(1, int(atk * SR))
    r = max(1, int(rel * SR))
    rs = n - r
    dmul = math.exp(-decay / SR) if decay else 1.0
    gl = math.cos((pan + 1) * math.pi / 4) * amp
    gr = math.sin((pan + 1) * math.pi / 4) * amp
    inc = freq * N_TAB / SR
    ph = 0.0
    g = 1.0
    for k in range(end - i0):
        e = g
        if k < a:
            e *= k / a
        if k > rs:
            e *= (n - k) / r
        s = tab[int(ph) & MASK] * e
        L[i0 + k] += s * gl
        if R is not None:
            R[i0 + k] += s * gr
        ph += inc
        g *= dmul


def mix(dst, src, t0, gain=1.0):
    i0 = int(t0 * SR)
    for k in range(max(0, -i0), min(len(src), len(dst) - i0)):
        dst[i0 + k] += src[k] * gain


def white(rng, n):
    r = rng.random
    return [r() * 2 - 1 for _ in range(n)]


def pink(rng, n):
    b0 = b1 = b2 = b3 = b4 = b5 = b6 = 0.0
    out = [0.0] * n
    r = rng.random
    for i in range(n):
        w = r() * 2 - 1
        b0 = 0.99886 * b0 + w * 0.0555179
        b1 = 0.99332 * b1 + w * 0.0750759
        b2 = 0.96900 * b2 + w * 0.1538520
        b3 = 0.86650 * b3 + w * 0.3104856
        b4 = 0.55000 * b4 + w * 0.5329522
        b5 = -0.7616 * b5 - w * 0.0168980
        out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11
        b6 = w * 0.115926
    return out


def brown(rng, n):
    y = 0.0
    out = [0.0] * n
    r = rng.random
    for i in range(n):
        y = (y + 0.02 * (r() * 2 - 1)) * 0.998
        out[i] = y * 3.5
    return out


def lp(x, fc):
    a = 1 - math.exp(-TAU * fc / SR)
    y = 0.0
    out = [0.0] * len(x)
    for i, v in enumerate(x):
        y += a * (v - y)
        out[i] = y
    return out


def hp(x, fc):
    a = math.exp(-TAU * fc / SR)
    y = xp = 0.0
    out = [0.0] * len(x)
    for i, v in enumerate(x):
        y = a * (y + v - xp)
        xp = v
        out[i] = y
    return out


def bandpass(x, f, q, state=None):
    w = TAU * f / SR
    al = math.sin(w) / (2 * q)
    a0 = 1 + al
    b0, b2 = al / a0, -al / a0
    a1, a2 = -2 * math.cos(w) / a0, (1 - al) / a0
    x1 = x2 = y1 = y2 = 0.0
    out = [0.0] * len(x)
    for i, v in enumerate(x):
        y = b0 * v + b2 * x2 - a1 * y1 - a2 * y2
        x2, x1, y2, y1 = x1, v, y1, y
        out[i] = y
    return out


def am(x, rate, depth, phase=0.0):
    k = TAU * rate / SR
    return [v * (1 - depth * (0.5 + 0.5 * math.sin(phase + k * i))) for i, v in enumerate(x)]


def env_ad(x, atk, dec):
    a = max(1, int(atk * SR))
    d = math.exp(-1 / (dec * SR))
    g = 1.0
    out = [0.0] * len(x)
    for i, v in enumerate(x):
        if i < a:
            out[i] = v * i / a
        else:
            g *= d
            out[i] = v * g
    return out


def fade(x, fin, fout):
    n = len(x)
    a, b = max(1, int(fin * SR)), max(1, int(fout * SR))
    for i in range(min(a, n)):
        x[i] *= i / a
    for i in range(min(b, n)):
        x[n - 1 - i] *= i / b
    return x


def add(*bufs):
    return [sum(v) for v in zip(*bufs)]


def scale(x, g):
    return [v * g for v in x]


def peak(x):
    return max((abs(v) for v in x), default=0.0)


def rms(x):
    return math.sqrt(sum(v * v for v in x) / max(1, len(x)))


def loop_xfade(ch, loop_n, x_n):
    """Equal-power tail-to-head crossfade: ch has loop_n + x_n samples, returns loop_n."""
    for i in range(x_n):
        t = (i + 0.5) / x_n
        ch[i] = ch[i] * math.sin(t * math.pi / 2) + ch[loop_n + i] * math.cos(t * math.pi / 2)
    del ch[loop_n:]
    return ch


def soft_limit(x, c=CEIL, k=0.6):
    out = [0.0] * len(x)
    span = c - k
    for i, v in enumerate(x):
        av = abs(v)
        if av > k:
            y = k + span * math.tanh((av - k) / span)
            out[i] = y if v > 0 else -y
        else:
            out[i] = v
    return out


def normalize(chs, rms_db):
    """RMS to bus target, then soft-knee limit so no sample exceeds -1 dBFS."""
    r = math.sqrt(sum(rms(c) ** 2 for c in chs) / len(chs))
    g = 10 ** (rms_db / 20) / max(r, 1e-9)
    return [soft_limit(scale(c, g)) for c in chs]


def peak_norm(x, target=CEIL):
    p = peak(x)
    return scale(x, target / p) if p > 0 else x


def delay(L, R, secs, fb, wet):
    d = int(secs * SR)
    n = len(L)
    dl = [0.0] * n
    dr = [0.0] * n
    for i in range(d, n):
        dl[i] = R[i - d] + fb * dr[i - d]
        dr[i] = L[i - d] + fb * dl[i - d]
    return [a + wet * b for a, b in zip(L, dl)], [a + wet * b for a, b in zip(R, dr)]


# ---------------------------------------------------------------- one-shots


def kick(dur=0.35, f_hi=120.0, f_lo=45.0):
    n = int(dur * SR)
    ph = 0.0
    out = [0.0] * n
    for i in range(n):
        t = i / SR
        f = f_lo + (f_hi - f_lo) * math.exp(-t * 28)
        ph += TAU * f / SR
        out[i] = math.sin(ph) * math.exp(-t * 9)
    return fade(out, 0.002, 0.02)


def hat(rng, dur=0.06, fc=6000.0):
    return fade(env_ad(hp(hp(white(rng, int(dur * SR)), fc), fc), 0.001, dur / 4), 0.0005, 0.005)


def snare(rng, dur=0.2):
    n = int(dur * SR)
    tone = [math.sin(TAU * 190 * i / SR) for i in range(n)]
    nz = hp(white(rng, n), 1200)
    return fade(env_ad(add(scale(tone, 0.4), nz), 0.001, 0.05), 0.0005, 0.01)


def tone_burst(f, dur, dec, tab=TAB_SINE, atk=0.003):
    L = [0.0] * int(dur * SR)
    voice(L, None, 0, dur, f, 1.0, 0, tab, atk=atk, decay=1 / dec, rel=0.01)
    return L


def babble(rng, dur, f0):
    """Vowel-formant murmur: pulse source through two formant bandpasses, syllable envelopes."""
    vowels = [(700, 1220), (390, 2300), (300, 870), (570, 840), (500, 1500), (440, 1020)]
    out = []
    t = 0.0
    while t < dur:
        syl = min(rng.uniform(0.11, 0.22), dur - t)
        n = int(syl * SR)
        if n < 32:
            break
        f1, f2 = vowels[rng.randrange(len(vowels))]
        f = f0 * rng.uniform(0.9, 1.15)
        ph = 0.0
        src = []
        for i in range(n):
            ph = (ph + f * (1 + 0.03 * math.sin(TAU * 5 * i / SR)) / SR) % 1.0
            src.append(2 * ph - 1)
        v = add(bandpass(src, f1, 6), scale(bandpass(src, f2, 8), 0.6))
        g = rng.uniform(0.5, 1.0)
        out.extend(a * g * math.sin(math.pi * i / n) ** 1.5 for i, a in enumerate(v))
        t += syl
        if rng.random() < 0.25:  # short pause between words
            gap = int(rng.uniform(0.03, 0.09) * SR)
            out.extend([0.0] * gap)
            t += gap / SR
    return lp(out, 2400)


# ---------------------------------------------------------------- sprites


# Fixed-slot layout agreed with the audio engine: region i starts at i * slot seconds.
# Cue names come from tools/audio/sprite_order.json (copy of SFX_SPRITE_ORDER etc. from apps/web/src/audio);
# without it, DEFAULT_ORDER is used and the engine falls back to synth for names it doesn't know.
SPRITE_SLOTS = {"sfx_core_pack": (1.0, 18), "chatter_sprite": (3.0, 3)}
ORDER_FILE = HERE / "sprite_order.json"
DEFAULT_ORDER = {
    "sfx_core_pack": ["SFX_RackHum", "SFX_CoolantPump", "SFX_KeyClack", "SFX_EspressoSteam", "SFX_HuddleMurmur",
                      "SFX_MarkerWrite", "SFX_CityAmbient", "SFX_FootstepRoot", "ui_click", "ui_hover",
                      "ui_confirm", "ui_error", "ui_alert", "ui_notify", "ui_purchase", "ui_hire",
                      "ui_research_done", "ui_floor_switch"],
    "chatter_sprite": ["chatter_01", "chatter_02", "chatter_03"],
}


def sprite_order():
    order = dict(DEFAULT_ORDER)
    if ORDER_FILE.exists():
        order.update(json.loads(ORDER_FILE.read_text(encoding="utf-8")))
    for key, (_, count) in SPRITE_SLOTS.items():
        if len(order[key]) != count:
            raise SystemExit(f"sprite_order.json: {key} needs exactly {count} names, got {len(order[key])}")
    return order


def build_sprite(regions, slot):
    buf = [0.0] * int(slot * SR * len(regions))
    table = {}
    for i, (name, sig, gain, jitter) in enumerate(regions):
        sig = fade(peak_norm(sig[: int((slot - 0.05) * SR)]), 0.003, 0.02)
        mix(buf, sig, i * slot)
        region = {"slot": i, "startSec": round(i * slot, 4), "durationSec": round(len(sig) / SR, 4)}
        if gain != 1.0:
            region["gain"] = gain
        if jitter:
            region["pitchJitter"] = jitter
        table[name] = region
    return [buf], table


def glide(f0, f1, dur, tab=TAB_SINE, dec=None):
    n = int(dur * SR)
    out = [0.0] * n
    ph = 0.0
    for i in range(n):
        ph += (f0 * (f1 / f0) ** (i / n)) * N_TAB / SR
        out[i] = tab[int(ph) & MASK] * (math.exp(-i / (dec * SR)) if dec else 1.0)
    return fade(out, 0.005, 0.05)


def cue_synth(rng, name):
    """Hand-tuned synths for the engine's AudioCueId names; None if the name is unknown."""
    def secs(d):
        return int(d * SR)

    def seq(parts, total):
        x = [0.0] * secs(total)
        for t, sig, g in parts:
            mix(x, sig, t, g)
        return x

    if name == "UiHoverTick":
        return env_ad(add(hp(white(rng, secs(0.04)), 5000), tone_burst(2400, 0.04, 0.008)), 0.0005, 0.006), 0.4, 0.03
    if name == "UiPreviewWarnHum":
        return fade(am(tone_burst(120, 0.5, 1.0, TAB_PULSE, atk=0.03), 8.0, 0.4), 0.03, 0.15), 0.45, 0
    if name == "UiCommitDetent":
        return seq([(0, env_ad(hp(white(rng, secs(0.03)), 3000), 0.0005, 0.004), 0.8),
                    (0.004, kick(0.12, 220, 90), 0.7)], 0.15), 0.6, 0.04
    if name == "UiUndoWhoosh":
        sw = env_ad(bandpass(white(rng, secs(0.4)), 900, 1.2), 0.15, 0.08)
        return add(sw, scale(glide(900, 300, 0.4, dec=0.15), 0.15)), 0.5, 0.03
    if name == "UiFloorChime":
        return seq([(0, tone_burst(988, 0.5, 0.18), 1.0), (0.12, tone_burst(1319, 0.5, 0.2), 0.9)], 0.75), 0.55, 0
    if name == "UiCrisisPinPing":
        return seq([(0, tone_burst(1760, 0.6, 0.12), 1.0), (0.0, tone_burst(2637, 0.3, 0.05), 0.3)], 0.6), 0.65, 0.02
    if name == "BuildPlace":
        return add(kick(0.25, 180, 70), scale(env_ad(lp(white(rng, secs(0.25)), 1500), 0.001, 0.02), 0.6)), 0.75, 0.05
    if name == "BuildSell":
        return seq([(0, tone_burst(1319, 0.25, 0.08, TAB_PLUCK), 1.0),
                    (0.07, tone_burst(1760, 0.3, 0.1, TAB_PLUCK), 0.9)], 0.4), 0.6, 0.03
    if name == "BreakerThrow":
        buzz = fade(tone_burst(60, 0.35, 0.12, TAB_PULSE, atk=0.002), 0.002, 0.05)
        return seq([(0, kick(0.3, 150, 55), 1.0), (0, env_ad(hp(white(rng, secs(0.08)), 2500), 0.0005, 0.015), 0.8),
                    (0.02, buzz, 0.4)], 0.4), 0.75, 0.03
    if name == "CanaryEnvelope":
        return fade(glide(620, 940, 0.6), 0.12, 0.25), 0.5, 0
    if name == "RackOverheatAlert":
        return seq([(q * 0.18, tone_burst(1046, 0.12, 0.2, TAB_PULSE, atk=0.004), 1.0) for q in range(3)], 0.6), 0.7, 0
    if name == "PowerOutageAlarm":
        return add(glide(420, 55, 0.9, TAB_PULSE), scale(kick(0.9, 90, 35), 0.6)), 0.8, 0
    if name == "SafetyBreachAlert":
        return seq([(q * 0.22, tone_burst((880, 660)[q % 2], 0.2, 0.5, TAB_PULSE, atk=0.004), 1.0)
                     for q in range(4)], 0.9), 0.8, 0
    if name == "BoardCoupSwell":
        x = [0.0] * secs(0.95)
        for st in (0, 1, 6):
            voice(x, None, 0, 0.95, midi(43 + st), 0.4, 0, TAB_PAD, atk=0.65, rel=0.25)
        return x, 0.7, 0
    if name == "BreakthroughChime":
        return seq([(q * 0.08, tone_burst(midi(72 + st), 0.5, 0.18, TAB_PLUCK), 1.0)
                    for q, st in enumerate((0, 4, 7, 12))], 0.9), 0.7, 0
    if name == "ShipReleaseFanfare":
        parts = [(0.0, tone_burst(midi(67), 0.14, 0.1, TAB_PULSE, atk=0.01), 0.8),
                 (0.15, tone_burst(midi(67), 0.14, 0.1, TAB_PULSE, atk=0.01), 0.8)]
        parts += [(0.3, tone_burst(midi(72 + st), 0.62, 0.5, TAB_PULSE, atk=0.02), 0.6) for st in (0, 4, 7)]
        return seq(parts, 0.95), 0.75, 0
    return None


def sfx_voice(rng, name, idx):
    """Pick a synth for a cue name (exact cue first, then keyword); returns (signal, gain, pitchJitter)."""
    hit = cue_synth(rng, name)
    if hit:
        return hit
    s = name.lower()

    def secs(d):
        return int(d * SR)

    def has(*words):
        return any(w in s for w in words)

    if has("rack", "hum", "server"):
        hum = [0.0] * secs(0.95)
        voice(hum, None, 0, 0.95, 100, 0.8, 0, TAB_HUM, atk=0.15, rel=0.3)
        return add(hum, scale(lp(hp(white(rng, secs(0.95)), 2000), 5000), 0.15)), 0.5, 0
    if has("pump", "coolant", "water"):
        pump = am(lp(brown(rng, secs(0.95)), 400), 6.0, 0.7)
        gurgle = am(bandpass(white(rng, secs(0.95)), 600, 4), 11.0, 0.9)
        return fade(add(pump, scale(gurgle, 0.4)), 0.1, 0.25), 0.6, 0
    if has("key", "clack", "typ"):
        return add(env_ad(hp(white(rng, secs(0.12)), 3000), 0.0005, 0.008),
                   scale(tone_burst(2500, 0.12, 0.02), 0.4), scale(tone_burst(900, 0.12, 0.03), 0.3)), 0.7, 0.06
    if has("espresso", "steam", "coffee"):
        return fade(am(hp(white(rng, secs(0.95)), 2500), 17.0, 0.25), 0.2, 0.4), 0.6, 0.04
    if has("huddle", "murmur", "chat", "talk"):
        return fade(lp(babble(rng, 0.95, 150), 900), 0.08, 0.2), 0.6, 0.05
    if has("marker", "write", "pen"):
        out = []
        for _ in range(4):
            out.extend(fade(bandpass(white(rng, secs(rng.uniform(0.1, 0.16))), rng.uniform(1600, 2400), 5), 0.01, 0.03))
            out.extend([0.0] * secs(0.03))
        return out, 0.6, 0.04
    if has("city", "ambient", "traffic", "outside"):
        return fade(add(lp(pink(rng, secs(0.95)), 500), scale(lp(brown(rng, secs(0.95)), 150), 0.6)), 0.3, 0.4), 0.5, 0
    if has("foot", "step"):
        return add(kick(0.25, 140, 60), scale(env_ad(lp(white(rng, secs(0.25)), 900), 0.001, 0.02), 0.5)), 0.8, 0.05
    if has("click", "hover", "tap", "select", "toggle"):
        f = 3200 if "hover" not in s else 2400
        return env_ad(add(hp(white(rng, secs(0.05)), 4000), tone_burst(f, 0.05, 0.01)), 0.0005, 0.008), 0.5, 0.03
    if has("error", "fail", "deny", "denied", "invalid"):
        x = tone_burst(330, 0.35, 0.12, TAB_PULSE)
        mix(x, tone_burst(247, 0.25, 0.1, TAB_PULSE), 0.12)
        return x, 0.7, 0
    if has("alert", "warn", "alarm", "crisis", "danger"):
        x = tone_burst(988, 0.5, 0.15, TAB_PULSE)
        mix(x, tone_burst(740, 0.3, 0.12, TAB_PULSE), 0.18)
        return x, 0.8, 0
    if has("research", "breakthrough", "level", "unlock", "train", "complete", "done", "milestone"):
        x = [0.0] * secs(0.9)
        for q, st in enumerate((0, 4, 7, 12)):
            mix(x, tone_burst(midi(72 + st), 0.5, 0.18, TAB_PLUCK), q * 0.08)
        return x, 0.7, 0
    if has("confirm", "success", "ok", "purchase", "buy", "hire", "coin", "cash", "money"):
        x = tone_burst(880, 0.3, 0.12, TAB_PLUCK)
        mix(x, tone_burst(1318.5, 0.2, 0.1, TAB_PLUCK), 0.09)
        return x, 0.7, 0
    if has("notif", "ping", "message", "headline", "news", "mail"):
        x = tone_burst(1175, 0.4, 0.15, TAB_SINE)
        mix(x, tone_burst(1568, 0.3, 0.12, TAB_SINE), 0.07)
        return x, 0.6, 0
    if has("floor", "switch", "swoosh", "camera", "open", "close", "drawer", "modal"):
        sw = env_ad(bandpass(white(rng, secs(0.35)), 1200, 1.5), 0.12, 0.08)
        return sw, 0.5, 0.03
    f = 520 * 2 ** ((idx % 7) / 12)  # generic soft blip for unknown names
    return tone_burst(f, 0.2, 0.06, TAB_PLUCK), 0.5, 0.03


def sfx_pack(rng):
    slot, _ = SPRITE_SLOTS["sfx_core_pack"]
    names = sprite_order()["sfx_core_pack"]
    return build_sprite([(n, *sfx_voice(rng, n, i)) for i, n in enumerate(names)], slot)


def chatter_pack(rng):
    slot, _ = SPRITE_SLOTS["chatter_sprite"]
    regions = []
    for i, n in enumerate(sprite_order()["chatter_sprite"]):
        mood = n.lower()  # calm: low and dark; stressed: higher, brighter; hyped: highest, brightest
        f0, cut = (205, 3200) if "hyped" in mood else (180, 2800) if "stress" in mood else (125, 1600)
        regions.append((n, fade(lp(babble(rng, 2.85, f0 * rng.uniform(0.97, 1.03)), cut), 0.05, 0.25), 0.9, 0.08))
    return build_sprite(regions, slot)


# ---------------------------------------------------------------- ambience


def ambience(rng, style, dur):
    loop_n = int(dur * SR)
    n = loop_n + int(XFADE_S * SR)
    chs = []
    for c in range(2):
        r = random.Random(rng.randrange(1 << 30) + c)
        if style == "vault":
            x = add(scale(lp(brown(r, n), 300), 0.8), scale(lp(pink(r, n), 1800), 0.25))
            hum = [0.0] * n
            voice(hum, None, 0, n / SR, 50 * (1 + 0.002 * c), 0.35, 0, TAB_HUM, atk=0.01, rel=0.01)
            x = am(add(x, hum), 0.2, 0.2, phase=c)
            for _ in range(10):
                mix(x, hat(r, 0.03, 3000), r.uniform(0, n / SR), 0.12)
        elif style == "office":
            x = add(scale(lp(pink(r, n), 1200), 0.5),
                    scale(am(lp(hp(white(r, n), 300), 900), 0.3, 0.6, phase=c * 2), 0.25))
            t = r.uniform(0, 1.0)
            while t < n / SR:  # bursts of distant typing
                for _ in range(r.randint(4, 12)):
                    mix(x, hat(r, 0.025, 2500), t, r.uniform(0.04, 0.09))
                    t += r.uniform(0.08, 0.2)
                t += r.uniform(1.0, 3.5)
        else:  # boardroom
            x = add(scale(lp(brown(r, n), 200), 0.6), scale(lp(pink(r, n), 600), 0.15),
                    scale(am(lp(pink(r, n), 400), 0.07, 0.5, phase=c), 0.3))
            for s in range(int(n / SR)):
                mix(x, hat(r, 0.015, 4000), s + 0.5, 0.03)
        chs.append(loop_xfade(x, loop_n, n - loop_n))
    return normalize(chs, RMS_TARGET_DB["ambient"])


# ---------------------------------------------------------------- music

MOODS = {
    # bpm, bars, root midi, chords (semitones from root, 2 bars each, cycled), layers
    "calm": dict(bpm=76, bars=8, root=57, prog=[[-4, 0, 3, 7], [3, 7, 10, 14], [0, 3, 7, 10], [-2, 2, 5, 7]],
                 layers={"pad": 0.11, "bass": 0.28, "arp": (2, 0.55, 0.09), "shaker": 0.05}),
    "training": dict(bpm=100, bars=12, root=50, prog=[[0, 3, 7, 10], [2, 5, 9, 12], [3, 7, 10, 14], [5, 9, 12, 14]],
                     layers={"pad": 0.08, "bass8": 0.24, "arp": (4, 0.8, 0.07), "kick13": 0.5, "hat8": 0.07}),
    "crunch": dict(bpm=124, bars=16, root=52, prog=[[0, 3, 7], [-4, 0, 3], [3, 7, 10], [-2, 2, 5]],
                   layers={"pad": 0.06, "bass16": 0.22, "stab": 0.08, "kick4": 0.6, "snare24": 0.35, "hat16": 0.06}),
    "crisis": dict(bpm=88, bars=8, root=48, prog=[[0, 3, 7], [1, 5, 8], [0, 3, 7], [-1, 2, 7]],
                   layers={"drone": 0.22, "pad": 0.09, "heart": 0.6, "hat16": 0.035, "ostinato": 0.08}),
}


def music(rng, mood):
    m = MOODS[mood]
    beat = 60 / m["bpm"]
    bar = beat * 4
    loop_s = bar * m["bars"]
    loop_n = int(round(loop_s * SR))
    n = loop_n + int(XFADE_S * SR)
    L, R = [0.0] * n, [0.0] * n
    total = n / SR
    lay = m["layers"]
    root = m["root"]

    def times(t):  # event at t, plus its repeat inside the crossfade tail
        return [x for x in (t, t + loop_s) if x < total]

    def note(t, dur, f, amp, pan, tab, **kw):
        for x in times(t):
            voice(L, R, x, dur, f, amp, pan, tab, **kw)

    def hit(t, buf, gain, pan=0.0):
        gl, gr = math.cos((pan + 1) * math.pi / 4), math.sin((pan + 1) * math.pi / 4)
        for x in times(t):
            mix(L, buf, x, gain * gl)
            mix(R, buf, x, gain * gr)

    kk, sn = kick(), snare(rng)
    hats = [hat(rng) for _ in range(4)]
    for b in range(m["bars"]):
        chord = m["prog"][(b // 2) % len(m["prog"])]
        t0 = b * bar
        if b % 2 == 0 and "pad" in lay:
            for j, s in enumerate(chord):
                note(t0, bar * 2 + 0.4, midi(root + s), lay["pad"], -0.5 + j / max(1, len(chord) - 1),
                     TAB_PAD, atk=0.6, rel=0.9)
        low = midi(root + chord[0] - 12)
        if "drone" in lay and b % 2 == 0:
            note(t0, bar * 2 + 0.3, midi(root - 24), lay["drone"], 0, TAB_BASS, atk=0.8, rel=0.8)
        if "bass" in lay:
            for q in (0, 2):
                note(t0 + q * beat, beat * 2, low, lay["bass"], 0, TAB_BASS, atk=0.02, decay=1.2, rel=0.2)
        if "bass8" in lay:
            for q in range(8):
                f = low * (1.5 if q % 4 == 3 else 1)
                note(t0 + q * beat / 2, beat / 2, f, lay["bass8"], 0, TAB_BASS, atk=0.005, decay=4, rel=0.05)
        if "bass16" in lay:
            for q in range(16):
                note(t0 + q * beat / 4, beat / 4, low, lay["bass16"] * (1 if q % 4 == 0 else 0.7), 0,
                     TAB_PULSE, atk=0.003, decay=10, rel=0.03)
        if "arp" in lay:
            div, prob, amp = lay["arp"]
            tones = [root + s + 12 for s in chord]
            for q in range(4 * div):
                if rng.random() < prob:
                    f = midi(tones[q % len(tones)])
                    note(t0 + q * beat / div, beat * 1.5, f, amp, rng.uniform(-0.6, 0.6), TAB_PLUCK,
                         atk=0.003, decay=4.5, rel=0.1)
        if "stab" in lay:
            for q in (1, 3):
                for s in chord:
                    note(t0 + q * beat + beat / 2, beat / 3, midi(root + s + 12), lay["stab"], 0,
                         TAB_PULSE, atk=0.003, decay=8, rel=0.04)
        if "ostinato" in lay:
            for q in range(8):
                note(t0 + q * beat / 2, beat / 3, midi(root + 12 + (1 if q % 4 == 3 else 0)),
                     lay["ostinato"] * (0.5 + 0.5 * ((b % 2) * 8 + q) / 16), 0.3, TAB_PULSE,
                     atk=0.003, decay=9, rel=0.03)
        if "kick13" in lay:
            for q in (0, 2):
                hit(t0 + q * beat, kk, lay["kick13"])
        if "kick4" in lay:
            for q in range(4):
                hit(t0 + q * beat, kk, lay["kick4"])
        if "heart" in lay:
            hit(t0, kk, lay["heart"])
            hit(t0 + beat * 0.35, kk, lay["heart"] * 0.6)
        if "snare24" in lay:
            for q in (1, 3):
                hit(t0 + q * beat, sn, lay["snare24"])
        if "shaker" in lay:
            for q in range(4):
                hit(t0 + q * beat + beat / 2, hats[q % 4], lay["shaker"], 0.3)
        for key, div in (("hat8", 2), ("hat16", 4)):
            if key in lay:
                for q in range(4 * div):
                    acc = 1.0 if q % div == 0 else 0.6
                    hit(t0 + q * beat / div, hats[q % 4], lay[key] * acc, -0.3 if q % 2 else 0.3)
    L, R = delay(L, R, beat * 0.75, 0.35, 0.22)
    chs = [loop_xfade(c, loop_n, n - loop_n) for c in (L, R)]
    return normalize(chs, RMS_TARGET_DB["music"])


def stinger(rng):
    dur = 4.0
    n = int(dur * SR)
    L, R = [0.0] * n, [0.0] * n
    root = 60
    for j, s in enumerate([0, 4, 7, 12, 16]):
        voice(L, R, 0.0, 3.8, midi(root + s), 0.1, -0.6 + 0.3 * j, TAB_PAD, atk=0.35, rel=1.4)
        voice(L, R, 0.0, 1.5, midi(root + s + 12), 0.08, 0.6 - 0.3 * j, TAB_PLUCK, atk=0.003, decay=2.5, rel=0.3)
    for q, s in enumerate([0, 4, 7, 12, 16, 19, 24, 28]):
        voice(L, R, 0.12 + q * 0.09, 0.8, midi(root + 12 + s), 0.07, rng.uniform(-0.7, 0.7), TAB_PLUCK,
              atk=0.002, decay=5, rel=0.2)
    voice(L, R, 0.0, 3.0, midi(root - 24), 0.3, 0, TAB_BASS, atk=0.01, decay=0.9, rel=0.8)
    crash = env_ad(hp(white(rng, int(2.5 * SR)), 3500), 0.002, 0.7)
    kk = kick(0.6, 110, 40)
    for buf, g in ((crash, 0.25), (kk, 0.7)):
        mix(L, buf, 0.0, g)
        mix(R, buf, 0.0, g)
    L, R = delay(L, R, 0.28, 0.3, 0.2)
    return normalize([fade(L, 0.001, 0.4), fade(R, 0.001, 0.4)], RMS_TARGET_DB["stinger"])


# ---------------------------------------------------------------- IO


def write_wav(path, chs):
    path.parent.mkdir(parents=True, exist_ok=True)
    nch = len(chs)
    data = array.array("h", [0]) * (len(chs[0]) * nch)
    for c, ch in enumerate(chs):
        data[c::nch] = array.array("h", (int(round(max(-1.0, min(1.0, v)) * 32767)) for v in ch))
    if sys.byteorder == "big":
        data.byteswap()
    buf = io.BytesIO()  # build in memory: the shared project folder mishandles seek-back writes
    with wave.open(buf, "wb") as w:
        w.setnchannels(nch)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(data.tobytes())
    path.write_bytes(buf.getvalue())


def encode(wav, out, codec, bitrate):
    out.parent.mkdir(parents=True, exist_ok=True)
    common = ["-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact"]
    if codec == "webm":
        args = ["-c:a", "libopus", "-b:a", bitrate, "-vbr", "on", "-application", "audio", "-f", "webm"]
    else:
        args = ["-c:a", "aac", "-b:a", bitrate, "-movflags", "+faststart", "-f", "mp4"]
    with tempfile.TemporaryDirectory() as tmp:  # encode locally (faststart seeks), then copy in one write
        tmp_out = Path(tmp) / out.name
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(wav), *args, *common, str(tmp_out)], check=True)
        out.write_bytes(tmp_out.read_bytes())


def load_audio_manifest():
    return json.loads(MANIFEST.read_text(encoding="utf-8"))["audio"]


def verify_manifest(audio):
    errors = []
    keys, recipe_keys = set(audio), set(RECIPES)
    for k in sorted(keys - recipe_keys):
        errors.append(f"manifest key '{k}' has no recipe in bake_r2_audio.py")
    for k in sorted(recipe_keys - keys):
        errors.append(f"recipe '{k}' is not in asset-manifest.json")
    seen = set()
    for k, e in audio.items():
        for codec in ("webm", "m4a"):
            p = e.get(codec, "")
            if not p.endswith("." + codec):
                errors.append(f"{k}.{codec} path '{p}' must end in .{codec}")
            if p in seen:
                errors.append(f"duplicate output path '{p}'")
            seen.add(p)
    return errors


def bake(audio):
    report = {"tracks": {}, "totals": {"webm": 0, "m4a": 0}}
    if DIST.exists():
        shutil.rmtree(DIST)  # clean output: no stale files left behind
    for key, recipe in RECIPES.items():
        rng = random.Random(recipe["seed"])
        kind = recipe["kind"]
        sprites = None
        if kind == "sfx":
            chs, sprites = sfx_pack(rng)
        elif kind == "chatter":
            chs, sprites = chatter_pack(rng)
        elif kind == "amb":
            chs = ambience(rng, recipe["style"], recipe["dur"])
        elif kind == "music":
            chs = music(rng, recipe["mood"])
        else:
            chs = stinger(rng)
        entry = audio[key]
        stem = Path(entry["webm"]).stem  # e.g. sfx_core_pack.v1
        wav = DIST / "masters" / f"{stem}.wav"
        write_wav(wav, chs)
        pk = max(peak(c) for c in chs)
        rec = {
            "seconds": round(len(chs[0]) / SR, 3),
            "channels": len(chs),
            "looped": kind in ("amb", "music"),
            "peakDbfs": round(20 * math.log10(max(pk, 1e-9)), 2),
            "rmsDbfs": round(20 * math.log10(max(math.sqrt(sum(rms(c) ** 2 for c in chs) / len(chs)), 1e-9)), 2),
            "wavSha256": hashlib.sha256(wav.read_bytes()).hexdigest(),
        }
        if sprites is not None:
            sp = DIST / Path(entry["webm"]).parent / f"{key}.sprites.json"
            sp.parent.mkdir(parents=True, exist_ok=True)
            sp.write_text(json.dumps(sprites, indent=2) + "\n", encoding="utf-8")
            rec["sprites"] = str(sp.relative_to(DIST))
        report["tracks"][key] = rec
        print(f"  master {key:28s} {rec['seconds']:6.2f}s  peak {rec['peakDbfs']:6.2f} dBFS  rms {rec['rmsDbfs']:6.2f} dBFS")

    if not shutil.which("ffmpeg"):
        print("ffmpeg not found: masters + sprite maps written, encoding skipped. Install ffmpeg and re-run.")
        return 2

    opus_br, aac_br = None, None
    for key, rec in report["tracks"].items():
        entry = audio[key]
        wav = DIST / "masters" / f"{Path(entry['webm']).stem}.wav"
        opus_br, aac_br = BITRATE[rec["channels"]]
        for codec, br in (("webm", opus_br), ("m4a", aac_br)):
            out = DIST / entry[codec]
            encode(wav, out, codec, br)
            size = out.stat().st_size
            rec[f"{codec}Bytes"] = size
            report["totals"][codec] += size

    fails = []
    for codec in ("webm", "m4a"):
        sfx = report["tracks"]["sfx_core_pack"][f"{codec}Bytes"]
        tot = report["totals"][codec]
        print(f"  {codec:4s} sfx_core_pack {sfx / 1000:7.1f} KB (<= 180 KB)   total {tot / 1e6:5.2f} MB (<= 4.8 MB)")
        if sfx > SFX_MAX_BYTES:
            fails.append(f"{codec} sfx_core_pack {sfx} B > {SFX_MAX_BYTES} B")
        if tot > TOTAL_MAX_BYTES:
            fails.append(f"{codec} total {tot} B > {TOTAL_MAX_BYTES} B")
    (DIST / "bake_report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    if fails:
        print("BUDGET FAIL: " + "; ".join(fails))
        return 1
    print(f"OK: {len(report['tracks'])} tracks x 2 codecs -> {DIST.relative_to(ROOT)}")
    return 0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--verify-manifest", action="store_true", help="check recipes vs manifest only (no ffmpeg)")
    args = ap.parse_args()
    audio = load_audio_manifest()
    errors = verify_manifest(audio)
    for e in errors:
        print("ERROR:", e)
    if errors:
        return 1
    if args.verify_manifest:
        ff = shutil.which("ffmpeg")
        print(f"OK: {len(audio)} manifest audio keys match {len(RECIPES)} recipes; "
              f"ffmpeg {'found at ' + ff if ff else 'NOT found (full bake will write WAV masters only)'}")
        return 0
    return bake(audio)


if __name__ == "__main__":
    sys.exit(main())
