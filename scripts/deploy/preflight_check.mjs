#!/usr/bin/env node
// Production preflight for Frontier Labs. Run from the repo root:  node scripts/deploy/preflight_check.mjs
// Exit 0 = deployable (warnings are placeholders you still need to fill), exit 1 = blocking errors.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const workerDir = join(root, 'apps/worker');
let errors = 0, warnings = 0;
const ok = (m) => console.log(`  ok    ${m}`);
const warn = (m) => { warnings++; console.log(`  WARN  ${m}`); };
const fail = (m) => { errors++; console.log(`  FAIL  ${m}`); };

function parseJsonc(txt) {
  let out = '', inStr = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i], n = txt[i + 1];
    if (inStr) { out += c; if (c === '\\') out += txt[++i]; else if (c === '"') inStr = false; continue; }
    if (c === '"') { inStr = true; out += c; continue; }
    if (c === '/' && n === '/') { while (i < txt.length && txt[i] !== '\n') i++; out += '\n'; continue; }
    if (c === '/' && n === '*') { i = txt.indexOf('*/', i + 2) + 1; if (i === 0) break; continue; }
    out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

const isPlaceholder = (v) => typeof v !== 'string' || !v || /<|>|yourdomain|YOUR_|RUN:/i.test(v);

// 1. wrangler config
console.log('Wrangler config');
for (const f of ['apps/worker/wrangler.toml', 'apps/worker/wrangler.json', 'wrangler.toml', 'wrangler.json', 'wrangler.jsonc']) {
  if (existsSync(join(root, f))) fail(`conflicting ${f} found; keep only apps/worker/wrangler.jsonc`);
}
let cfg = null;
try {
  cfg = parseJsonc(readFileSync(join(workerDir, 'wrangler.jsonc'), 'utf8'));
  ok('apps/worker/wrangler.jsonc parses');
} catch (e) { fail(`apps/worker/wrangler.jsonc: ${e.message}`); }

if (cfg) {
  for (const k of ['name', 'main', 'compatibility_date']) cfg[k] ? ok(`${k} = ${cfg[k]}`) : fail(`missing "${k}"`);
  if (cfg.main && !existsSync(join(workerDir, cfg.main))) fail(`main ${cfg.main} not found`);

  const assetsDir = cfg.assets?.directory && resolve(workerDir, cfg.assets.directory);
  if (!assetsDir) fail('missing assets.directory');
  else if (!existsSync(assetsDir)) warn(`assets dir ${cfg.assets.directory} missing: build apps/web first`);
  else ok(`assets.directory -> ${cfg.assets.directory}`);

  const db = (cfg.d1_databases || []).find((d) => d.binding === 'DB');
  if (!db) fail('no D1 binding "DB"');
  else if (isPlaceholder(db.database_id)) warn(`D1 database_id is a placeholder: run "npx wrangler d1 create ${db.database_name}" and paste the id`);
  else ok(`D1 DB -> ${db.database_name} (${db.database_id})`);

  const r2 = (cfg.r2_buckets || []).find((b) => b.binding === 'R2_MEDIA');
  r2?.bucket_name ? ok(`R2 R2_MEDIA -> ${r2.bucket_name}`) : fail('no R2 binding "R2_MEDIA" with bucket_name');

  const v = cfg.vars || {};
  for (const k of ['APP_ORIGIN', 'MEDIA_PUBLIC_BASE_URL', 'GOOGLE_REDIRECT_URI']) {
    if (!v[k]) fail(`vars.${k} missing`);
    else if (isPlaceholder(v[k])) warn(`vars.${k} is a placeholder (${v[k]})`);
    else if (!/^https:\/\//.test(v[k])) warn(`vars.${k} should be https (${v[k]})`);
    else ok(`vars.${k} = ${v[k]}`);
  }
  if (v.APP_ORIGIN && v.GOOGLE_REDIRECT_URI && !v.GOOGLE_REDIRECT_URI.startsWith(v.APP_ORIGIN.replace(/\/$/, '')))
    fail('vars.GOOGLE_REDIRECT_URI must live under vars.APP_ORIGIN');
}

// 2. zero boot audio in apps/web/dist
console.log('Boot audio (apps/web/dist must hold 0 B of audio)');
const webDist = join(root, 'apps/web/dist');
if (!existsSync(webDist)) warn('apps/web/dist not built yet; audio check skipped');
else {
  let n = 0, b = 0;
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(webm|m4a|mp3|wav|ogg|opus|flac|aac)$/i.test(e.name)) { n++; b += statSync(p).size; console.log(`        ${p.slice(root.length + 1)}`); }
    }
  };
  walk(webDist);
  n ? fail(`${n} audio file(s), ${b} B in apps/web/dist`) : ok('0 B audio in apps/web/dist');
}

// 3. manifest <-> baker alignment
console.log('Audio manifest vs tools/audio/bake_r2_audio.py');
const audio = JSON.parse(readFileSync(join(root, 'packages/frontier-protocol/src/asset-manifest.json'), 'utf8')).audio;
const bakerPath = join(root, 'tools/audio/bake_r2_audio.py');
if (!existsSync(bakerPath)) fail('tools/audio/bake_r2_audio.py missing');
else {
  const src = readFileSync(bakerPath, 'utf8');
  const block = src.slice(src.indexOf('RECIPES = {'), src.indexOf('\n}', src.indexOf('RECIPES = {')));
  const recipes = new Set([...block.matchAll(/^\s*"([a-z0-9_]+)"\s*:/gm)].map((m) => m[1]));
  const keys = Object.keys(audio);
  const missing = keys.filter((k) => !recipes.has(k));
  const extra = [...recipes].filter((k) => !(k in audio));
  missing.forEach((k) => fail(`manifest key ${k} has no baker recipe`));
  extra.forEach((k) => fail(`baker recipe ${k} not in manifest`));
  if (!missing.length && !extra.length) ok(`${keys.length} manifest audio keys match baker recipes`);
  existsSync(join(root, 'tools/audio/sprite_order.json'))
    ? ok('tools/audio/sprite_order.json present (sprite cue names)')
    : warn('tools/audio/sprite_order.json missing: baker uses default cue names, engine may fall back to synth');
  const dist = join(root, 'tools/audio/dist');
  if (existsSync(dist)) {
    const absent = keys.flatMap((k) => [audio[k].webm, audio[k].m4a]).filter((p) => !existsSync(join(dist, p)));
    absent.length ? warn(`${absent.length} baked file(s) missing in tools/audio/dist (re-run the baker)`) : ok('all baked audio present in tools/audio/dist');
  } else warn('tools/audio/dist not baked yet (python3 tools/audio/bake_r2_audio.py)');
}

// 4. CORS policy
console.log('R2 CORS policy');
try {
  const cors = JSON.parse(readFileSync(join(root, 'tools/audio/r2-cors-policy.json'), 'utf8'));
  const origins = cors.rules?.flatMap((r) => r.allowed?.origins || []) || [];
  origins.length ? ok(`${origins.length} allowed origins`) : fail('no allowed origins');
  origins.filter(isPlaceholder).forEach((o) => warn(`CORS origin placeholder: ${o}`));
} catch (e) { fail(`tools/audio/r2-cors-policy.json: ${e.message}`); }

console.log(`\n${errors ? 'BLOCKED' : 'READY'}: ${errors} error(s), ${warnings} warning(s)`);
process.exit(errors ? 1 : 0);
