#!/usr/bin/env node
// Uploads baked dual-codec audio (+ sprite maps) from tools/audio/dist/ to R2 via wrangler.
// Idempotent: keys come from asset-manifest.json, so re-running overwrites with identical bytes.
//   node tools/audio/upload_r2_audio.mjs --dry-run      # print plan, touch nothing
//   node tools/audio/upload_r2_audio.mjs                # upload (needs wrangler login / CLOUDFLARE_API_TOKEN)
//   node tools/audio/upload_r2_audio.mjs --bucket=name  # override bucket from wrangler.jsonc
import { existsSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const dist = join(here, 'dist');
const workerDir = join(root, 'apps/worker');
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');

const IMMUTABLE = 'public, max-age=31536000, immutable';
const SPRITE_CACHE = 'public, max-age=3600'; // sprite JSON names are unversioned
const TYPES = { webm: 'audio/webm', m4a: 'audio/mp4' };

function bucketFromWrangler() {
  const txt = readFileSync(join(workerDir, 'wrangler.jsonc'), 'utf8');
  const m = txt.match(/"bucket_name"\s*:\s*"([^"]+)"/);
  if (!m) throw new Error('No r2 bucket_name in apps/worker/wrangler.jsonc');
  return m[1];
}

const bucket = args.find((a) => a.startsWith('--bucket='))?.slice(9) || bucketFromWrangler();
const audio = JSON.parse(readFileSync(join(root, 'packages/frontier-protocol/src/asset-manifest.json'), 'utf8')).audio;

const items = [];
for (const [key, entry] of Object.entries(audio)) {
  for (const codec of ['webm', 'm4a']) {
    items.push({ key: entry[codec], type: TYPES[codec], cache: IMMUTABLE });
  }
  if (entry.playback === 'buffer_sprite') {
    const sprite = `${dirname(entry.webm)}/${key}.sprites.json`;
    if (existsSync(join(dist, sprite))) items.push({ key: sprite, type: 'application/json', cache: SPRITE_CACHE });
  }
}

const missing = items.filter((i) => !existsSync(join(dist, i.key)));
let bytes = 0;
for (const i of items) if (existsSync(join(dist, i.key))) bytes += statSync(join(dist, i.key)).size;

console.log(`${dryRun ? '[dry-run] ' : ''}${items.length} objects -> r2://${bucket}  (${(bytes / 1e6).toFixed(2)} MB)`);
if (missing.length) {
  console.log(`${missing.length} file(s) missing in tools/audio/dist (run: python3 tools/audio/bake_r2_audio.py):`);
  for (const m of missing) console.log(`  MISSING ${m.key}`);
  if (!dryRun) process.exit(1);
}

const win = process.platform === 'win32';
const q = (a) => (win && /[\s,]/.test(a) ? `"${a}"` : a);
let failed = 0;
for (const i of items) {
  const file = join(dist, i.key);
  const cmd = ['wrangler', 'r2', 'object', 'put', `${bucket}/${i.key}`, '--file', file,
    '--content-type', i.type, '--cache-control', i.cache, '--remote'];
  if (dryRun) {
    console.log(`  npx ${cmd.map((a) => (/[\s,]/.test(a) ? `"${a}"` : a)).join(' ')}`);
    continue;
  }
  const r = spawnSync('npx', cmd.map(q), { cwd: workerDir, stdio: 'inherit', shell: win });
  if (r.status !== 0) { failed++; console.error(`FAILED ${i.key}`); }
}
if (failed) { console.error(`${failed} upload(s) failed`); process.exit(1); }
console.log(dryRun ? '[dry-run] OK, nothing uploaded.' : 'Upload complete.');
