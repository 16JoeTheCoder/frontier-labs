#!/usr/bin/env node
/**
 * Frontier AI Lab 3.0 — Asset Pipeline Builder, Meshopt Optimizer & 7-Check Gate
 *
 * Modes:
 *   - `--build` (`pnpm --filter @frontier/web run assets:build`) OR when any target GLB is missing:
 *       1) Runs `tools/blender/generate_palettes.py`
 *       2) Invokes Blender 5.3 headless on all 4 `build_*.py` scripts (with Graceful No-Blender `[WARN]` fallback)
 *       3) Applies `@gltf-transform` (`dedup -> prune(keepLeaves) -> quantize(14/10/12/8) -> meshopt`)
 *       4) Runs all 7 validation checks + emits `assetCatalog.ts` and `sfxSockets.json`
 *   - Default (`pnpm --filter @frontier/web run assets:validate`):
 *       Validates existing optimized GLBs across all 7 checks and emits `assetCatalog.ts` + `sfxSockets.json` in `< 2s`.
 */

import { spawnSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { brotliCompress, brotliCompressSync, constants as zlibConst } from 'node:zlib';

const brotliCompressAsync = promisify(brotliCompress);

import {
  emitGeneratedArtifacts,
  MANIFEST_PATH,
  REPO_ROOT,
  WHITELISTED_MATERIALS,
} from './codegen.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const req = createRequire(path.join(REPO_ROOT, 'apps/web/package.json'));

const { NodeIO, PropertyType, getBounds } = req('@gltf-transform/core');
const { EXTMeshoptCompression, KHRMeshQuantization, KHRMaterialsEmissiveStrength } =
  req('@gltf-transform/extensions');
const { dedup, prune, quantize, meshopt } = req('@gltf-transform/functions');
const { MeshoptEncoder, MeshoptDecoder } = req('meshoptimizer');

const BLENDER_DIR = path.join(REPO_ROOT, 'tools/blender');
const RAW_EXPORT_DIR = path.join(BLENDER_DIR, 'exports/raw');
const LAZY_EXPORT_DIR = path.join(BLENDER_DIR, 'exports/lazy');
const PUBLIC_GLB_DIR = path.join(REPO_ROOT, 'apps/web/public/assets/glb');
const PUBLIC_DIR = path.join(REPO_ROOT, 'apps/web/public');

const BUNDLE_TARGETS = {
  boot_core: {
    script: path.join(BLENDER_DIR, 'build_boot_core.py'),
    rawPath: path.join(RAW_EXPORT_DIR, 'boot_core.glb'),
    outPath: path.join(PUBLIC_GLB_DIR, 'boot_core.glb'),
    maxBrotliKB: 580,
  },
  floor1_office: {
    script: path.join(BLENDER_DIR, 'build_floor1_office.py'),
    rawPath: path.join(RAW_EXPORT_DIR, 'floor1_office.glb'),
    outPath: path.join(PUBLIC_GLB_DIR, 'floor1_office.glb'),
    maxBrotliKB: 490,
  },
  b1_vault: {
    script: path.join(BLENDER_DIR, 'build_b1_vault.py'),
    rawPath: path.join(RAW_EXPORT_DIR, 'b1_vault.glb'),
    outPath: path.join(LAZY_EXPORT_DIR, 'b1_vault.glb'),
    maxBrotliKB: 480,
  },
  floor2_boardroom: {
    script: path.join(BLENDER_DIR, 'build_floor2_boardroom.py'),
    rawPath: path.join(RAW_EXPORT_DIR, 'floor2_boardroom.glb'),
    outPath: path.join(LAZY_EXPORT_DIR, 'floor2_boardroom.glb'),
    maxBrotliKB: 420,
  },
};

const VALID_PREFIXES = ['GEO_', 'HIT_', 'STATUS_', 'ANIM_', 'SOCKET_', 'SFX_'];

function findPythonBin() {
  for (const candidate of ['python', 'python3']) {
    const res = spawnSync(candidate, ['--version'], { encoding: 'utf8', windowsHide: true });
    if (res.status === 0 && !String(res.stderr || '').includes('Microsoft Store')) {
      return candidate;
    }
  }
  throw new Error('Python 3 interpreter not found on PATH');
}

function findBlenderBin() {
  const candidates = [
    process.env.BLENDER_BIN,
    'C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 5.1\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 5.0\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 4.3\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe',
    '/Applications/Blender.app/Contents/MacOS/Blender',
  ].filter(Boolean);

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }

  const pathCheck = spawnSync('blender', ['--version'], { encoding: 'utf8', windowsHide: true });
  if (pathCheck.status === 0) return 'blender';
  return null;
}

function runBlenderScript(blenderBin, scriptPath, outRawPath) {
  return new Promise((resolve, reject) => {
    const args = [
      '--background',
      '--factory-startup',
      '--python-exit-code',
      '1',
      '--python',
      scriptPath,
      '--',
      outRawPath,
    ];
    const proc = spawn(blenderBin, args, {
      cwd: REPO_ROOT,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code !== 0) {
        reject(
          new Error(
            `Blender exited with code ${code} on ${path.basename(scriptPath)}:\n${stdout}\n${stderr}`
          )
        );
      } else {
        resolve(stdout);
      }
    });
  });
}

function brotliQ11Bytes(buf) {
  return brotliCompressSync(buf, {
    params: { [zlibConst.BROTLI_PARAM_QUALITY]: 11 },
  }).byteLength;
}

async function brotliQ11BytesAsync(buf) {
  const compressed = await brotliCompressAsync(buf, {
    params: { [zlibConst.BROTLI_PARAM_QUALITY]: 11 },
  });
  return compressed.byteLength;
}

function mat4Determinant(m) {
  const [
    m00, m01, m02, m03,
    m10, m11, m12, m13,
    m20, m21, m22, m23,
    m30, m31, m32, m33,
  ] = m;
  return (
    m03 * m12 * m21 * m30 - m02 * m13 * m21 * m30 - m03 * m11 * m22 * m30 + m01 * m13 * m22 * m30 +
    m02 * m11 * m23 * m30 - m01 * m12 * m23 * m30 - m03 * m12 * m20 * m31 + m02 * m13 * m20 * m31 +
    m03 * m10 * m22 * m31 - m00 * m13 * m22 * m31 - m02 * m10 * m23 * m31 + m00 * m12 * m23 * m31 +
    m03 * m11 * m20 * m32 - m01 * m13 * m20 * m32 - m03 * m10 * m21 * m32 + m00 * m13 * m21 * m32 +
    m01 * m10 * m23 * m32 - m00 * m11 * m23 * m32 - m02 * m11 * m20 * m33 + m01 * m12 * m20 * m33 +
    m02 * m10 * m21 * m33 - m00 * m12 * m21 * m33 - m01 * m10 * m22 * m33 + m00 * m11 * m22 * m33
  );
}

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (fs.statSync(full).isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

function collectDescendants(rootNode) {
  const out = [];
  const queue = [...rootNode.listChildren()];
  while (queue.length > 0) {
    const cur = queue.shift();
    out.push(cur);
    queue.push(...cur.listChildren());
  }
  return out;
}

async function createGltfIO() {
  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
  return new NodeIO()
    .registerExtensions([
      EXTMeshoptCompression,
      KHRMeshQuantization,
      KHRMaterialsEmissiveStrength,
    ])
    .registerDependencies({
      'meshopt.encoder': MeshoptEncoder,
      'meshopt.decoder': MeshoptDecoder,
    });
}

async function optimizeRawBundle(io, rawPath, outPath) {
  const doc = await io.read(rawPath);

  // Strip Blender `__<modelId>` anti-collision suffix so every glTF node has its exact canonical name
  for (const node of doc.getRoot().listNodes()) {
    const rawName = node.getName();
    if (rawName.includes('__')) {
      node.setName(rawName.split('__')[0]);
    }
  }

  // Configure clean material defaults while keeping 0 embedded textures
  for (const mat of doc.getRoot().listMaterials()) {
    const mName = mat.getName();
    if (mName === 'MAT_GLASS') {
      mat.setAlphaMode('BLEND');
      mat.setBaseColorFactor([0.68, 0.84, 0.94, 0.42]);
      mat.setRoughnessFactor(0.15);
      mat.setMetallicFactor(0.05);
    } else if (mName === 'MAT_EMISSIVE') {
      mat.setAlphaMode('OPAQUE');
      mat.setBaseColorFactor([1.0, 1.0, 1.0, 1.0]);
      mat.setEmissiveFactor([0.35, 0.85, 0.95]);
      mat.setRoughnessFactor(0.25);
    } else if (mName === 'MAT_SCREEN') {
      mat.setAlphaMode('OPAQUE');
      mat.setBaseColorFactor([1.0, 1.0, 1.0, 1.0]);
      mat.setRoughnessFactor(0.22);
    } else {
      mat.setAlphaMode('OPAQUE');
      mat.setBaseColorFactor([1.0, 1.0, 1.0, 1.0]);
    }
  }

  await doc.transform(
    dedup({
      propertyTypes: [PropertyType.ACCESSOR, PropertyType.MESH, PropertyType.TEXTURE],
    }),
    prune({ keepLeaves: true, keepAttributes: false }),
    quantize({
      quantizePosition: 14,
      quantizeNormal: 10,
      quantizeTexcoord: 12,
      quantizeColor: 8,
    }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' })
  );

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const glbBytes = await io.writeBinary(doc);
  fs.writeFileSync(outPath, glbBytes);
}

async function validateAllBundles(io, manifest) {
  const errors = [];
  const measured = { bundles: {}, models: {} };
  let totalFloorsBrotli = 0;

  const bundleEntries = Object.entries(BUNDLE_TARGETS);
  const rawBuffers = new Map();
  for (const [bundleId, target] of bundleEntries) {
    if (!fs.existsSync(target.outPath)) {
      errors.push(`[${bundleId}] Missing optimized GLB at ${target.outPath}`);
    } else {
      rawBuffers.set(bundleId, fs.readFileSync(target.outPath));
    }
  }

  // Run all 4 Brotli Q11 compressions concurrently across libuv worker threads
  const brotliPairs = await Promise.all(
    [...rawBuffers.entries()].map(async ([bId, buf]) => [bId, await brotliQ11BytesAsync(buf)])
  );
  const brotliMap = new Map(brotliPairs);

  for (const [bundleId, target] of bundleEntries) {
    const rawBytes = rawBuffers.get(bundleId);
    if (!rawBytes) continue;

    const brotliBytes = brotliMap.get(bundleId);
    totalFloorsBrotli += brotliBytes;
    measured.bundles[bundleId] = { brotliBytes, rawBytes: rawBytes.byteLength };

    // Check 6: Per-bundle Brotli Q11 cap
    const capBytes = target.maxBrotliKB * 1024;
    if (brotliBytes > capBytes) {
      errors.push(
        `[Check 6][${bundleId}] Brotli Q11 ${(brotliBytes / 1024).toFixed(2)} KB exceeds cap ${target.maxBrotliKB} KB`
      );
    }

    const doc = await io.readBinary(new Uint8Array(rawBytes));
    const root = doc.getRoot();

    // Check 1: Whitelisted materials & 0 embedded textures + Meshopt/Quantization extensions
    const texCount = root.listTextures().length;
    if (texCount !== 0) {
      errors.push(`[Check 1][${bundleId}] Expected 0 embedded textures, found ${texCount}`);
    }
    for (const mat of root.listMaterials()) {
      if (!WHITELISTED_MATERIALS.includes(mat.getName())) {
        errors.push(`[Check 1][${bundleId}] Non-whitelisted material '${mat.getName()}'`);
      }
    }
    const extUsed = root.listExtensionsUsed().map((e) => e.extensionName);
    if (!extUsed.includes('EXT_meshopt_compression') || !extUsed.includes('KHR_mesh_quantization')) {
      errors.push(
        `[Check 1][${bundleId}] Missing required EXT_meshopt_compression / KHR_mesh_quantization (got: ${extUsed.join(', ')})`
      );
    }
    if (extUsed.includes('KHR_draco_mesh_compression')) {
      errors.push(`[Check 1][${bundleId}] Forbidden KHR_draco_mesh_compression detected`);
    }

    const scene = root.getDefaultScene() ?? root.listScenes()[0];
    if (!scene) {
      errors.push(`[Check 2][${bundleId}] GLB has no scene`);
      continue;
    }

    const expectedModelIds = Object.keys(manifest.models).filter(
      (mId) => manifest.models[mId].bundle === bundleId
    );
    const topNodesByName = new Map();
    for (const topNode of scene.listChildren()) {
      topNodesByName.set(topNode.getName(), topNode);
      if (!expectedModelIds.includes(topNode.getName())) {
        errors.push(`[Check 2][${bundleId}] Unexpected top-level node '${topNode.getName()}'`);
      }
    }

    for (const modelId of expectedModelIds) {
      const mSpec = manifest.models[modelId];
      const modelRoot = topNodesByName.get(modelId);
      if (!modelRoot) {
        errors.push(`[Check 2][${bundleId}] Missing expected model root '${modelId}'`);
        continue;
      }

      // Check 3: scale === [1,1,1], positive determinant, |minY| < 0.005
      const rootScale = modelRoot.getScale();
      if (
        Math.abs(rootScale[0] - 1) > 1e-4 ||
        Math.abs(rootScale[1] - 1) > 1e-4 ||
        Math.abs(rootScale[2] - 1) > 1e-4
      ) {
        errors.push(`[Check 3][${modelId}] Root scale [${rootScale.join(', ')}] !== [1,1,1]`);
      }

      const bounds = getBounds(modelRoot);
      const minY = bounds.min[1];
      if (!Number.isFinite(minY) || Math.abs(minY) >= 0.005) {
        errors.push(`[Check 3][${modelId}] |minY| = ${Math.abs(minY).toFixed(5)} >= 0.005`);
      }

      const descendants = collectDescendants(modelRoot);
      const foundAnchors = { hit: [], status: [], anim: [], sockets: [], sfx: [] };
      const anchorOffsets = {};
      let modelTris = 0;
      const rSamples = [];
      let maxMotionErr = 0;
      let hasColor0 = true;

      for (const node of [modelRoot, ...descendants]) {
        const det = mat4Determinant(node.getWorldMatrix());
        if (!(det > 0)) {
          errors.push(`[Check 3][${modelId}] Node '${node.getName()}' has non-positive determinant ${det}`);
        }
      }

      for (const node of descendants) {
        const nName = node.getName();
        if (!VALID_PREFIXES.some((p) => nName.startsWith(p))) {
          errors.push(`[Check 2][${modelId}] Node '${nName}' violates 6-prefix schema`);
          continue;
        }

        if (!node.getMesh()) {
          const ns = node.getScale();
          if (Math.abs(ns[0] - 1) > 1e-4 || Math.abs(ns[1] - 1) > 1e-4 || Math.abs(ns[2] - 1) > 1e-4) {
            errors.push(`[Check 3][${modelId}] Anchor '${nName}' scale [${ns.join(', ')}] !== [1,1,1]`);
          }
        }

        const wm = node.getWorldMatrix();
        const rootWm = modelRoot.getWorldMatrix();
        const relPos = [wm[12] - rootWm[12], wm[13] - rootWm[13], wm[14] - rootWm[14]];

        if (nName.startsWith('HIT_')) {
          foundAnchors.hit.push(nName);
          anchorOffsets[nName] = relPos;
        } else if (nName.startsWith('STATUS_')) {
          foundAnchors.status.push(nName);
          anchorOffsets[nName] = relPos;
        } else if (nName.startsWith('ANIM_')) {
          foundAnchors.anim.push(nName);
          anchorOffsets[nName] = relPos;
        } else if (nName.startsWith('SOCKET_')) {
          foundAnchors.sockets.push(nName);
          anchorOffsets[nName] = relPos;
          if (nName === 'SOCKET_UI_TOP' && relPos[1] > 2.455) {
            errors.push(`[Check 2][${modelId}] SOCKET_UI_TOP Y=${relPos[1].toFixed(3)}m > 2.45m clamp`);
          }
        } else if (nName.startsWith('SFX_')) {
          foundAnchors.sfx.push(nName);
          anchorOffsets[nName] = relPos;
        }

        const mesh = node.getMesh();
        if (mesh) {
          for (const prim of mesh.listPrimitives()) {
            const primMat = prim.getMaterial();
            if (!primMat || !WHITELISTED_MATERIALS.includes(primMat.getName())) {
              errors.push(`[Check 1][${modelId}] Primitive missing whitelisted material`);
            }
            const idxAcc = prim.getIndices();
            const posAcc = prim.getAttribute('POSITION');
            if (idxAcc) modelTris += idxAcc.getCount() / 3;
            else if (posAcc) modelTris += posAcc.getCount() / 3;

            const colAcc = prim.getAttribute('COLOR_0');
            if (!colAcc) {
              hasColor0 = false;
            } else {
              const rgba = [0, 0, 0, 0];
              const vCount = colAcc.getCount();
              for (let i = 0; i < vCount; i++) {
                colAcc.getElement(i, rgba);
                rSamples.push(rgba[0]);
                const errA = Math.abs(rgba[3] - mSpec.motionId);
                if (errA > maxMotionErr) maxMotionErr = errA;
              }
            }
          }
        }
      }

      // Check 2: Exact manifest anchor parity
      for (const cat of ['hit', 'status', 'anim', 'sockets', 'sfx']) {
        const exp = [...mSpec.anchors[cat]].sort();
        const got = [...foundAnchors[cat]].sort();
        if (exp.length !== got.length || exp.some((v, idx) => v !== got[idx])) {
          errors.push(
            `[Check 2][${modelId}] Anchor '${cat}' mismatch: expected [${exp.join(', ')}], got [${got.join(', ')}]`
          );
        }
      }

      // Check 4: Triangle cap
      if (modelTris <= 0 || modelTris > mSpec.maxTris) {
        errors.push(`[Check 4][${modelId}] Triangles ${modelTris} out of bounds (1..${mSpec.maxTris})`);
      }

      // Check 5: COLOR_0.R variance > 0.15 & COLOR_0.A within +-0.02 of motionId
      if (!hasColor0 || rSamples.length === 0) {
        errors.push(`[Check 5][${modelId}] Missing COLOR_0 vertex color attribute`);
      } else {
        const meanR = rSamples.reduce((a, b) => a + b, 0) / rSamples.length;
        const varR = rSamples.reduce((acc, v) => acc + (v - meanR) * (v - meanR), 0) / rSamples.length;
        if (varR <= 0.15) {
          errors.push(`[Check 5][${modelId}] COLOR_0.R variance ${varR.toFixed(4)} <= 0.15`);
        }
        if (maxMotionErr > 0.02) {
          errors.push(
            `[Check 5][${modelId}] COLOR_0.A max drift ${maxMotionErr.toFixed(4)} > 0.02 from motionId=${mSpec.motionId}`
          );
        }
      }

      measured.models[modelId] = {
        actualTris: Math.round(modelTris),
        bbox: {
          min: [...bounds.min],
          max: [...bounds.max],
          size: [
            bounds.max[0] - bounds.min[0],
            bounds.max[1] - bounds.min[1],
            bounds.max[2] - bounds.min[2],
          ],
        },
        anchorOffsets,
      };
    }
  }

  // Check 6 (continued): Public directory hygiene (NO lazy GLBs and 0 B boot audio in public/)
  if (fs.existsSync(PUBLIC_GLB_DIR)) {
    for (const file of fs.readdirSync(PUBLIC_GLB_DIR)) {
      if (file !== 'boot_core.glb' && file !== 'floor1_office.glb') {
        errors.push(
          `[Check 6] Unauthorized file '${file}' in apps/web/public/assets/glb/ (boot_core & floor1_office ONLY)`
        );
      }
    }
  }
  const bootAudioFiles = walkFiles(PUBLIC_DIR).filter((f) =>
    /\.(opus|webm|ogg|mp3|m4a|wav|flac)$/i.test(f)
  );
  if (bootAudioFiles.length > 0) {
    errors.push(`[Check 6] Boot Audio !== 0 B: found ${bootAudioFiles.join(', ')}`);
  }
  if (totalFloorsBrotli > 1970 * 1024) {
    errors.push(
      `[Check 6] All 3 floors total Brotli ${(totalFloorsBrotli / 1024).toFixed(1)} KB > 1970 KB`
    );
  }

  // Check 7: Emit assetCatalog.ts & sfxSockets.json and verify all 8 SFX_* anchors
  const codegenRes = emitGeneratedArtifacts(manifest, measured);
  if (codegenRes.sfxCount !== 8) {
    errors.push(`[Check 7] Expected 8 SFX_* anchors in sfxSockets.json, emitted ${codegenRes.sfxCount}`);
  }

  return { errors, measured, codegenRes, totalFloorsBrotli };
}

async function main() {
  const t0 = performance.now();
  const isExplicitBuild = process.argv.includes('--build');
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));

  const anyMissingGlb = Object.values(BUNDLE_TARGETS).some((t) => !fs.existsSync(t.outPath));
  const shouldBuild = isExplicitBuild || anyMissingGlb;

  if (shouldBuild) {
    const pyBin = findPythonBin();
    const palRes = spawnSync(pyBin, [path.join(BLENDER_DIR, 'generate_palettes.py')], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      windowsHide: true,
    });
    if (palRes.status !== 0) {
      throw new Error(`generate_palettes.py failed:\n${palRes.stdout}\n${palRes.stderr}`);
    }

    const blenderBin = findBlenderBin();
    if (!blenderBin) {
      if (anyMissingGlb) {
        const cg = emitGeneratedArtifacts(manifest);
        console.warn(
          `[WARN] Blender CLI not found on host; emitted fallback assetCatalog.ts & sfxSockets.json (${cg.modelCount} models, ${cg.sfxCount} SFX anchors) for Graceful No-Blender Mode.`
        );
        return;
      }
      console.warn('[WARN] Blender CLI not found; validating prebuilt optimized GLBs.');
    } else {
      console.log(`[ASSETS:BUILD] Running Blender (${blenderBin}) across 4 stylized bundles...`);
      fs.mkdirSync(RAW_EXPORT_DIR, { recursive: true });
      await Promise.all(
        Object.values(BUNDLE_TARGETS).map((t) => runBlenderScript(blenderBin, t.script, t.rawPath))
      );

      const io = await createGltfIO();
      for (const [bId, t] of Object.entries(BUNDLE_TARGETS)) {
        await optimizeRawBundle(io, t.rawPath, t.outPath);
        if (fs.existsSync(t.rawPath)) fs.unlinkSync(t.rawPath);
        const brKB = (brotliQ11Bytes(fs.readFileSync(t.outPath)) / 1024).toFixed(1);
        console.log(`[MESHOPT] ${bId}.glb -> ${brKB} KB Brotli Q11 (cap ${t.maxBrotliKB} KB)`);
      }
      if (fs.existsSync(RAW_EXPORT_DIR) && fs.readdirSync(RAW_EXPORT_DIR).length === 0) {
        fs.rmdirSync(RAW_EXPORT_DIR);
      }
    }
  }

  const io = await createGltfIO();
  const { errors, measured, codegenRes, totalFloorsBrotli } = await validateAllBundles(io, manifest);
  const elapsedMs = Math.round(performance.now() - t0);

  if (errors.length > 0) {
    console.error(`[ASSETS:VALIDATE] FAILED (${errors.length} errors) in ${elapsedMs}ms:`);
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }

  const summaryParts = Object.entries(BUNDLE_TARGETS).map(([bId, t]) => {
    const kb = ((measured.bundles[bId]?.brotliBytes ?? 0) / 1024).toFixed(1);
    return `${bId}=${kb}/${t.maxBrotliKB}KB`;
  });

  console.log(
    `[ASSETS:VALIDATE] PASS all 7 checks in ${elapsedMs}ms | ${summaryParts.join(' | ')} | AllFloors=${(
      totalFloorsBrotli / 1024
    ).toFixed(1)}KB | Models=${codegenRes.modelCount} | SFX=${codegenRes.sfxCount}`
  );
}

main().catch((err) => {
  console.error('[ASSETS:ERROR]', err);
  process.exit(1);
});
