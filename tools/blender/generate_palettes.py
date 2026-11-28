#!/usr/bin/env python3
"""Deterministic $0 PNG generator for Frontier AI Lab 3.0 (pure Python stdlib, zero pip deps).
Outputs:
  - apps/web/public/assets/textures/T_Frontier_Palette_256.png (sRGB 16x16 dual-tone swatches + 64x128 terminal strip)
  - apps/web/public/assets/textures/T_Frontier_Surface_256.png (Linear glTF 2.0: G=Roughness, B=Metalness)
  - tools/blender/palette_coords.json (named swatch -> UV cell coordinate lookup)
"""
import json
import struct
import zlib
from pathlib import Path

SIZE = 256
CELL = 16

SWATCHES = {
    # (col, row): (top_hex, bot_hex, roughness_G, metalness_B)
    "ARCH_CONCRETE_B1": ((0, 0), "#3A414D", "#2B303A", 0.88, 0.00),
    "ARCH_WALL_PLASTER": ((1, 0), "#F2EDE4", "#DFD8CC", 0.85, 0.00),
    "ARCH_OAK_F1": ((2, 0), "#D4AC7E", "#B88D5E", 0.62, 0.00),
    "ARCH_SLATE_F2": ((3, 0), "#474E5A", "#353B45", 0.55, 0.05),
    "ARCH_MULLION_DARK": ((4, 0), "#252A33", "#1A1E26", 0.42, 0.75),
    "ARCH_BRICK_SF": ((5, 0), "#B55842", "#8F3F2D", 0.90, 0.00),
    "B1_RACK_CHASSIS": ((0, 2), "#2D3545", "#1F2530", 0.45, 0.65),
    "B1_RACK_RECESS": ((1, 2), "#141820", "#0D1016", 0.85, 0.20),
    "B1_COOLANT_COLD": ((2, 2), "#29B6F6", "#0288D1", 0.28, 0.15),
    "B1_COOLANT_HOT": ((3, 2), "#FF7043", "#D84315", 0.28, 0.15),
    "B1_BUSWAY_STEEL": ((4, 2), "#7A8694", "#5A6572", 0.38, 0.85),
    "B1_HAZARD_AMBER": ((5, 2), "#F5B73B", "#D4941A", 0.50, 0.00),
    "F1_DESK_MAPLE": ((0, 4), "#E3C39B", "#C9A27A", 0.58, 0.00),
    "F1_FRAME_MATTE_BLK": ((1, 4), "#2B2E36", "#1E2026", 0.48, 0.30),
    "F1_ESPRESSO_RED": ((2, 4), "#D45542", "#A63A2B", 0.25, 0.10),
    "F1_CHROME_BRUSHED": ((3, 4), "#E2E7EC", "#B6C0CA", 0.20, 0.95),
    "F1_HUDDLE_FELT": ((4, 4), "#6B8BA4", "#516E85", 0.92, 0.00),
    "F1_MONSTERA_LEAF": ((5, 4), "#4E8A58", "#34633C", 0.60, 0.00),
    "F2_WALNUT_DARK": ((0, 6), "#6E4B35", "#4D3222", 0.45, 0.00),
    "F2_BRASS_SATIN": ((1, 6), "#E0BD5A", "#B59233", 0.28, 0.92),
    "F2_LEATHER_COGNAC": ((2, 6), "#8F5234", "#6B3A22", 0.52, 0.00),
    "F2_BAY_HORIZON": ((3, 6), "#9EC4DE", "#E8C5A2", 0.95, 0.00),
    "CHAR_SKIN_01": ((0, 8), "#F2D2B6", "#D9B393", 0.78, 0.00),
    "CHAR_SKIN_02": ((1, 8), "#D9A87E", "#BD8B62", 0.78, 0.00),
    "CHAR_SKIN_03": ((2, 8), "#A8744F", "#8C5B3A", 0.78, 0.00),
    "CHAR_SKIN_04": ((3, 8), "#6E4730", "#543320", 0.78, 0.00),
    "CHAR_HOODIE_BLUE": ((4, 8), "#4A7C9E", "#345B78", 0.86, 0.00),
    "CHAR_VEST_OLIVE": ((5, 8), "#4D7054", "#36523B", 0.86, 0.00),
    "CHAR_SAFETY_PLUM": ((6, 8), "#9B65D4", "#7445A8", 0.86, 0.00),
    "CHAR_BLAZER_CHARCOAL": ((7, 8), "#323745", "#212530", 0.86, 0.00),
    "EMIS_GREEN": ((0, 10), "#4ADE80", "#22C55E", 0.30, 0.00),
    "EMIS_CYAN": ((1, 10), "#38BDF8", "#0284C7", 0.30, 0.00),
    "EMIS_AMBER": ((2, 10), "#FBBF24", "#D97706", 0.30, 0.00),
    "EMIS_RED": ((3, 10), "#F87171", "#DC2626", 0.30, 0.00),
    "STICKY_YELLOW": ((4, 10), "#FEF08A", "#EAB308", 0.75, 0.00),
    "CLUTTER_CERAMIC": ((5, 10), "#F5F5F4", "#D6D3D1", 0.32, 0.00),
}

def hex_to_rgb(h: str):
    h = h.lstrip("#")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)

def write_png(path: Path, width: int, height: int, rgb_bytes: bytearray):
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack("!I", len(data)) + tag + data + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    raw = bytearray()
    stride = width * 3
    for y in range(height):
        raw.append(0)
        raw.extend(rgb_bytes[y * stride : (y + 1) * stride])
    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack("!IIBBBBB", width, height, 8, 2, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(raw), 9))
    png += chunk(b"IEND", b"")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(png)

def main():
    repo_root = Path(__file__).resolve().parents[2]
    tex_dir = repo_root / "apps/web/public/assets/textures"
    coords_path = Path(__file__).resolve().parent / "palette_coords.json"

    pal = bytearray([35, 39, 48] * (SIZE * SIZE))
    surf = bytearray([0, 180, 0] * (SIZE * SIZE))

    coords_out = {}
    for key, ((col, row), top_hex, bot_hex, rough, metal) in SWATCHES.items():
        tr, tg, tb = hex_to_rgb(top_hex)
        br, bg, bb = hex_to_rgb(bot_hex)
        g_byte = max(0, min(255, int(round(rough * 255))))
        b_byte = max(0, min(255, int(round(metal * 255))))
        x0, y0 = col * CELL, row * CELL
        for dy in range(CELL):
            # 1px clamped border ring prevents GPU sampling bleed
            t = max(0.0, min(1.0, (dy - 1) / (CELL - 3)))
            r = int(round(tr + (br - tr) * t))
            g = int(round(tg + (bg - tg) * t))
            b = int(round(tb + (bb - tb) * t))
            for dx in range(CELL):
                idx = ((y0 + dy) * SIZE + (x0 + dx)) * 3
                pal[idx : idx + 3] = bytes((r, g, b))
                surf[idx : idx + 3] = bytes((0, g_byte, b_byte))
        coords_out[key] = {
            "col": col,
            "row": row,
            "uMin": round((x0 + 1.5) / SIZE, 6),
            "uMax": round((x0 + CELL - 1.5) / SIZE, 6),
            "vMin": round(1.0 - (y0 + CELL - 1.5) / SIZE, 6),
            "vMax": round(1.0 - (y0 + 1.5) / SIZE, 6),
        }

    # Bottom-right 64x128 animated terminal strip (x: 192..255, y: 128..255)
    strip_colors = [(56, 189, 248), (74, 222, 128), (251, 191, 36), (224, 189, 90)]
    for band_idx, (sr, sg, sb) in enumerate(strip_colors):
        bx0 = 192 + band_idx * 16
        for dy in range(128):
            y = 128 + dy
            is_bar = (dy % 8) < 3
            for dx in range(16):
                x = bx0 + dx
                idx = (y * SIZE + x) * 3
                if is_bar and 2 <= dx <= (6 + ((dy * 7 + band_idx * 3) % 8)):
                    pal[idx : idx + 3] = bytes((sr, sg, sb))
                else:
                    pal[idx : idx + 3] = bytes((18, 22, 30))
                surf[idx : idx + 3] = bytes((0, 64, 0))

    write_png(tex_dir / "T_Frontier_Palette_256.png", SIZE, SIZE, pal)
    write_png(tex_dir / "T_Frontier_Surface_256.png", SIZE, SIZE, surf)
    coords_path.write_text(json.dumps(coords_out, indent=2) + "\n", encoding="utf-8")
    print(f"Generated palettes ({len(coords_out)} swatches + 64x128 terminal strip)")

if __name__ == "__main__":
    main()
