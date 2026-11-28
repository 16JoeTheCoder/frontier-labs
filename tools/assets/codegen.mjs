#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '../..');
export const MANIFEST_PATH = path.join(REPO_ROOT, 'packages/frontier-protocol/src/asset-manifest.json');
export const GENERATED_DIR = path.join(REPO_ROOT, 'apps/web/src/scene/generated');
export const ASSET_CATALOG_PATH = path.join(GENERATED_DIR, 'assetCatalog.ts');
export const SFX_SOCKETS_PATH = path.join(GENERATED_DIR, 'sfxSockets.json');

export const WHITELISTED_MATERIALS = ['MAT_PALETTE', 'MAT_EMISSIVE', 'MAT_GLASS', 'MAT_SCREEN'];

function round4(n) {
  return Number(Number(n).toFixed(4));
}

export function defaultAnchorOffset(anchorName, dims, idx = 0) {
  const [w, h, d] = dims;
  const uiTopY = Math.min(round4(h + 0.18), 2.45);
  if (anchorName === 'SOCKET_UI_TOP') return [0, uiTopY, 0];
  if (anchorName.startsWith('HIT_')) return [0, round4(h * 0.5), 0];
  if (anchorName === 'SFX_FootstepRoot') return [0, 0.04, 0];
  if (anchorName === 'SFX_RackHum') return [0, round4(h * 0.55), round4(d * 0.35)];
  if (anchorName === 'SFX_CoolantPump') return [0, round4(h * 0.42), round4(d * 0.25)];
  if (anchorName === 'SFX_KeyClack') return [0, round4(h + 0.03), round4(d * 0.18)];
  if (anchorName === 'SFX_EspressoSteam') return [0.18, round4(h * 0.84), 0.12];
  if (anchorName === 'SFX_HuddleMurmur') return [0, round4(h * 0.56), 0];
  if (anchorName === 'SFX_MarkerWrite') return [0, round4(h * 0.62), 0.06];
  if (anchorName === 'SFX_CityAmbient') return [0, round4(h * 0.5), -0.05];
  if (anchorName === 'SOCKET_Head') return [0, round4(h * 0.86), 0];
  if (anchorName === 'SOCKET_Chest') return [0, round4(h * 0.64), 0.08];
  if (anchorName === 'SOCKET_HandR') return [round4(w * 0.46), round4(h * 0.5), 0.1];
  if (anchorName === 'SOCKET_HandL') return [round4(-w * 0.46), round4(h * 0.5), 0.1];
  if (anchorName === 'SOCKET_TopManifold') return [0, round4(h), 0];
  if (anchorName === 'SOCKET_PipeIn') return [round4(-w * 0.32), round4(h), -0.1];
  if (anchorName === 'SOCKET_PipeOut') return [round4(w * 0.32), round4(h), -0.1];
  if (anchorName === 'SOCKET_DropWhip_01') return [0, 0.02, 0];
  if (anchorName === 'SOCKET_DeskClutter_01') return [-0.52, round4(h), -0.12];
  if (anchorName === 'SOCKET_DeskClutter_02') return [0.52, round4(h), -0.12];
  if (anchorName === 'SOCKET_DeskClutter_03') return [-0.32, round4(h), 0.16];
  if (anchorName === 'SOCKET_SeatAnchor') return [0, 0, round4(d * 0.65)];
  if (anchorName === 'SOCKET_BaristaSpot') return [0, 0, round4(d * 0.85)];
  if (anchorName === 'SOCKET_PodSeat_01') return [-0.55, 0.45, 0];
  if (anchorName === 'SOCKET_PodSeat_02') return [0.55, 0.45, 0];
  if (anchorName === 'SOCKET_BoardSeat_01') return [-1.1, 0, 0.95];
  if (anchorName === 'SOCKET_BoardSeat_02') return [1.1, 0, 0.95];
  if (anchorName === 'SOCKET_BoardSeat_03') return [-1.1, 0, -0.95];
  if (anchorName === 'SOCKET_BoardSeat_04') return [1.1, 0, -0.95];
  if (anchorName.startsWith('STATUS_')) return [0, round4(h * 0.68), round4(d * 0.48)];
  if (anchorName.startsWith('ANIM_')) return [0, round4(h * 0.58), round4(d * 0.42)];
  return [round4((idx - 1) * 0.15), round4(h * 0.5), 0];
}

/**
 * Generates apps/web/src/scene/generated/assetCatalog.ts and sfxSockets.json.
 * @param {object} manifest Parsed asset-manifest.json
 * @param {object} [measured] Optional measured bundle/model metrics from build-and-validate.mjs
 */
export function emitGeneratedArtifacts(manifest, measured = {}) {
  const measuredBundles = measured.bundles ?? {};
  const measuredModels = measured.models ?? {};

  const bundleIds = Object.keys(manifest.bundles);
  const modelIds = Object.keys(manifest.models);

  const bundlesOut = {};
  for (const bId of bundleIds) {
    const bDef = manifest.bundles[bId];
    const mBundle = measuredBundles[bId] ?? {};
    const bModels = modelIds.filter((mId) => manifest.models[mId].bundle === bId);
    bundlesOut[bId] = {
      id: bId,
      path: bDef.path,
      tier: bDef.tier,
      maxBrotliKB: bDef.maxBrotliKB,
      brotliBytes: mBundle.brotliBytes ?? 0,
      availableInPublic: bDef.tier === 'boot',
      models: bModels,
    };
  }

  const modelsOut = {};
  const sfxAnchorsOut = {};
  const sfxByModel = {};

  for (const mId of modelIds) {
    const mDef = manifest.models[mId];
    const mMeasured = measuredModels[mId] ?? {};
    const [w, h, d] = mDef.fallback.dims;

    const bbox = mMeasured.bbox ?? {
      min: [round4(-w / 2), 0, round4(-d / 2)],
      max: [round4(w / 2), round4(h), round4(d / 2)],
      size: [round4(w), round4(h), round4(d)],
    };

    const allAnchorNames = [
      ...mDef.anchors.hit,
      ...mDef.anchors.status,
      ...mDef.anchors.anim,
      ...mDef.anchors.sockets,
      ...mDef.anchors.sfx,
    ];

    const anchorOffsets = {};
    allAnchorNames.forEach((aName, idx) => {
      const mOff = mMeasured.anchorOffsets?.[aName];
      anchorOffsets[aName] = mOff
        ? [round4(mOff[0]), round4(mOff[1]), round4(mOff[2])]
        : defaultAnchorOffset(aName, mDef.fallback.dims, idx);
    });

    const uiTopOffset =
      anchorOffsets.SOCKET_UI_TOP ?? [0, Math.min(round4(bbox.max[1] + 0.18), 2.45), 0];

    modelsOut[mId] = {
      id: mId,
      displayName: mDef.displayName,
      bundle: mDef.bundle,
      floor: mDef.floor,
      maxTris: mDef.maxTris,
      actualTris: mMeasured.actualTris ?? 0,
      motionId: mDef.motionId,
      fallback: {
        shape: mDef.fallback.shape,
        dims: [...mDef.fallback.dims],
        color: mDef.fallback.color,
      },
      bbox,
      uiTopOffset,
      anchors: {
        hit: [...mDef.anchors.hit],
        status: [...mDef.anchors.status],
        anim: [...mDef.anchors.anim],
        sockets: [...mDef.anchors.sockets],
        sfx: [...mDef.anchors.sfx],
      },
      anchorOffsets,
    };

    if (mDef.anchors.sfx.length > 0) {
      sfxByModel[mId] = [...mDef.anchors.sfx];
      for (const sfxId of mDef.anchors.sfx) {
        sfxAnchorsOut[sfxId] = {
          anchorId: sfxId,
          modelId: mId,
          bundle: mDef.bundle,
          floor: mDef.floor,
          localOffset: anchorOffsets[sfxId],
        };
      }
    }
  }

  const allSfxIds = Object.keys(sfxAnchorsOut);

  fs.mkdirSync(GENERATED_DIR, { recursive: true });

  const sfxJson = {
    version: manifest.version,
    count: allSfxIds.length,
    anchors: sfxAnchorsOut,
    byModel: sfxByModel,
  };
  fs.writeFileSync(SFX_SOCKETS_PATH, JSON.stringify(sfxJson, null, 2) + '\n', 'utf8');

  const tsLines = [
    '// ============================================================================',
    '// AUTO-GENERATED BY tools/assets/build-and-validate.mjs — DO NOT EDIT MANUALLY',
    '// Zero Three.js imports: pure typed metadata for AssetRegistry & DiegeticAssetBinder.',
    '// ============================================================================',
    '',
    `export const PALETTE_TEXTURE_URL = '/assets/textures/T_Frontier_Palette_256.png' as const;`,
    `export const SURFACE_TEXTURE_URL = '/assets/textures/T_Frontier_Surface_256.png' as const;`,
    '',
    `export const WHITELISTED_MATERIALS = ${JSON.stringify(WHITELISTED_MATERIALS)} as const;`,
    'export type WhitelistedMaterialName = (typeof WHITELISTED_MATERIALS)[number];',
    '',
    `export type BundleId = ${bundleIds.map((b) => `'${b}'`).join(' | ')};`,
    `export type ModelId =\n  | ${modelIds.map((m) => `'${m}'`).join('\n  | ')};`,
    `export type SfxSocketId =\n  | ${allSfxIds.map((s) => `'${s}'`).join('\n  | ')};`,
    '',
    `export const ALL_BUNDLE_IDS: readonly BundleId[] = ${JSON.stringify(bundleIds)} as const;`,
    `export const ALL_MODEL_IDS: readonly ModelId[] = ${JSON.stringify(modelIds)} as const;`,
    `export const ALL_SFX_SOCKET_IDS: readonly SfxSocketId[] = ${JSON.stringify(allSfxIds)} as const;`,
    '',
    "export type ModelFloorScope = 'B1' | 'F1' | 'F2' | 'SHARED';",
    'export type Vec3Tuple = readonly [number, number, number];',
    '',
    'export interface GeneratedBundleInfo {',
    '  readonly id: BundleId;',
    '  readonly path: string;',
    "  readonly tier: 'boot' | 'tier2_stream';",
    '  readonly maxBrotliKB: number;',
    '  readonly brotliBytes: number;',
    '  readonly availableInPublic: boolean;',
    '  readonly models: readonly ModelId[];',
    '}',
    '',
    'export interface GeneratedModelFallback {',
    "  readonly shape: 'box' | 'cylinder' | 'capsule';",
    '  readonly dims: Vec3Tuple;',
    '  readonly color: string;',
    '}',
    '',
    'export interface GeneratedModelBBox {',
    '  readonly min: Vec3Tuple;',
    '  readonly max: Vec3Tuple;',
    '  readonly size: Vec3Tuple;',
    '}',
    '',
    'export interface GeneratedModelAnchors {',
    '  readonly hit: readonly string[];',
    '  readonly status: readonly string[];',
    '  readonly anim: readonly string[];',
    '  readonly sockets: readonly string[];',
    '  readonly sfx: readonly SfxSocketId[];',
    '}',
    '',
    'export interface GeneratedModelInfo {',
    '  readonly id: ModelId;',
    '  readonly displayName: string;',
    '  readonly bundle: BundleId;',
    '  readonly floor: ModelFloorScope;',
    '  readonly maxTris: number;',
    '  readonly actualTris: number;',
    '  readonly motionId: number;',
    '  readonly fallback: GeneratedModelFallback;',
    '  readonly bbox: GeneratedModelBBox;',
    '  readonly uiTopOffset: Vec3Tuple;',
    '  readonly anchors: GeneratedModelAnchors;',
    '  readonly anchorOffsets: Readonly<Record<string, Vec3Tuple>>;',
    '}',
    '',
    'export interface SfxSocketEntry {',
    '  readonly anchorId: SfxSocketId;',
    '  readonly modelId: ModelId;',
    '  readonly bundle: BundleId;',
    '  readonly floor: ModelFloorScope;',
    '  readonly localOffset: Vec3Tuple;',
    '}',
    '',
    `export const ASSET_BUNDLES: Readonly<Record<BundleId, GeneratedBundleInfo>> = ${JSON.stringify(bundlesOut, null, 2)} as const;`,
    '',
    `export const ASSET_MODELS: Readonly<Record<ModelId, GeneratedModelInfo>> = ${JSON.stringify(modelsOut, null, 2)} as const;`,
    '',
    `export const SFX_SOCKETS: Readonly<Record<SfxSocketId, SfxSocketEntry>> = ${JSON.stringify(sfxAnchorsOut, null, 2)} as const;`,
    '',
    'export const ASSET_CATALOG = {',
    `  version: '${manifest.version}',`,
    `  gridUnitMeters: ${manifest.gridUnitMeters},`,
    `  floorHeightMeters: ${manifest.floorHeightMeters},`,
    '  paletteTextureUrl: PALETTE_TEXTURE_URL,',
    '  surfaceTextureUrl: SURFACE_TEXTURE_URL,',
    '  whitelistedMaterials: WHITELISTED_MATERIALS,',
    '  bundles: ASSET_BUNDLES,',
    '  models: ASSET_MODELS,',
    '  sfxSockets: SFX_SOCKETS,',
    '} as const;',
    '',
  ];

  fs.writeFileSync(ASSET_CATALOG_PATH, tsLines.join('\n'), 'utf8');
  return { bundleCount: bundleIds.length, modelCount: modelIds.length, sfxCount: allSfxIds.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const res = emitGeneratedArtifacts(manifest);
  console.log(
    `[CODEGEN] Emitted assetCatalog.ts & sfxSockets.json (${res.bundleCount} bundles, ${res.modelCount} models, ${res.sfxCount} SFX anchors)`
  );
}
