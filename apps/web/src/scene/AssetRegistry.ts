// ============================================================================
// FRONTIER AI LAB 3.0 — PROGRESSIVE GLB + PALETTE ASSET REGISTRY
// Uses GLTFLoader + MeshoptDecoder (meshoptimizer only — zero heavy decoders).
// Gracefully falls back to FallbackFactory silhouettes when lazy GLBs 404 or
// return SPA HTML fallbacks in local static dev builds.
// ============================================================================

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'meshoptimizer/meshopt_decoder.module.js';
import {
  ALL_MODEL_IDS,
  ASSET_BUNDLES,
  ASSET_MODELS,
  PALETTE_TEXTURE_URL,
  SURFACE_TEXTURE_URL,
  type BundleId,
  type ModelId,
} from './generated/assetCatalog.js';
import { buildAllFallbackTemplates, instantiateTemplate } from './FallbackFactory.js';
import { ensureRgbaVertexColors } from './materials/FrontierStandardMaterial.js';

const GLB_MAGIC_HEADER = 0x46546c67; // 'glTF' in little-endian uint32
const TEX_SIZE = 256;
const CELL_SIZE = 16;

// Module-scoped cold-path geometry bake scratch matrices (0 inner `new THREE.*` hits)
const _mergeRootInv = new THREE.Matrix4();
const _mergeRelMat = new THREE.Matrix4();
const _mergeNormalMat = new THREE.Matrix3();
const _mergeVec = new THREE.Vector3();

// Embedded deterministic procedural seed table matching generate_palettes.py
// so Frame 1 renders accurate dual-tone swatches even if PNG decode is pending.
const SEED_SWATCHES: ReadonlyArray<
  readonly [number, number, number, number, number, number, number, number, number, number]
> = [
  // [col, row, topR, topG, topB, botR, botG, botB, roughByte, metalByte]
  [0, 0, 0x3a, 0x41, 0x4d, 0x2b, 0x30, 0x3a, 224, 0], // ARCH_CONCRETE_B1
  [1, 0, 0xf2, 0xed, 0xe4, 0xdf, 0xd8, 0xcc, 217, 0], // ARCH_WALL_PLASTER
  [2, 0, 0xd4, 0xac, 0x7e, 0xb8, 0x8d, 0x5e, 158, 0], // ARCH_OAK_F1
  [3, 0, 0x47, 0x4e, 0x5a, 0x35, 0x3b, 0x45, 140, 13], // ARCH_SLATE_F2
  [4, 0, 0x25, 0x2a, 0x33, 0x1a, 0x1e, 0x26, 107, 191], // ARCH_MULLION_DARK
  [5, 0, 0xb5, 0x58, 0x42, 0x8f, 0x3f, 0x2d, 230, 0], // ARCH_BRICK_SF
  [0, 2, 0x2d, 0x35, 0x45, 0x1f, 0x25, 0x30, 115, 166], // B1_RACK_CHASSIS
  [1, 2, 0x14, 0x18, 0x20, 0x0d, 0x10, 0x16, 217, 51], // B1_RACK_RECESS
  [2, 2, 0x29, 0xb6, 0xf6, 0x02, 0x88, 0xd1, 71, 38], // B1_COOLANT_COLD
  [3, 2, 0xff, 0x70, 0x43, 0xd8, 0x43, 0x15, 71, 38], // B1_COOLANT_HOT
  [4, 2, 0x7a, 0x86, 0x94, 0x5a, 0x65, 0x72, 97, 217], // B1_BUSWAY_STEEL
  [5, 2, 0xf5, 0xb7, 0x3b, 0xd4, 0x94, 0x1a, 128, 0], // B1_HAZARD_AMBER
  [0, 4, 0xe3, 0xc3, 0x9b, 0xc9, 0xa2, 0x7a, 148, 0], // F1_DESK_MAPLE
  [1, 4, 0x2b, 0x2e, 0x36, 0x1e, 0x20, 0x26, 122, 77], // F1_FRAME_MATTE_BLK
  [2, 4, 0xd4, 0x55, 0x42, 0xa6, 0x3a, 0x2b, 64, 26], // F1_ESPRESSO_RED
  [3, 4, 0xe2, 0xe7, 0xec, 0xb6, 0xc0, 0xca, 51, 242], // F1_CHROME_BRUSHED
  [4, 4, 0x6b, 0x8b, 0xa4, 0x51, 0x6e, 0x85, 235, 0], // F1_HUDDLE_FELT
  [5, 4, 0x4e, 0x8a, 0x58, 0x34, 0x63, 0x3c, 153, 0], // F1_MONSTERA_LEAF
  [0, 6, 0x6e, 0x4b, 0x35, 0x4d, 0x32, 0x22, 115, 0], // F2_WALNUT_DARK
  [1, 6, 0xe0, 0xbd, 0x5a, 0xb5, 0x92, 0x33, 71, 235], // F2_BRASS_SATIN
  [2, 6, 0x8f, 0x52, 0x34, 0x6b, 0x3a, 0x22, 133, 0], // F2_LEATHER_COGNAC
  [3, 6, 0x9e, 0xc4, 0xde, 0xe8, 0xc5, 0xa2, 242, 0], // F2_BAY_HORIZON
  [0, 8, 0xf2, 0xd2, 0xb6, 0xd9, 0xb3, 0x93, 199, 0], // CHAR_SKIN_01
  [1, 8, 0xd9, 0xa8, 0x7e, 0xbd, 0x8b, 0x62, 199, 0], // CHAR_SKIN_02
  [2, 8, 0xa8, 0x74, 0x4f, 0x8c, 0x5b, 0x3a, 199, 0], // CHAR_SKIN_03
  [3, 8, 0x6e, 0x47, 0x30, 0x54, 0x33, 0x20, 199, 0], // CHAR_SKIN_04
  [4, 8, 0x4a, 0x7c, 0x9e, 0x34, 0x5b, 0x78, 219, 0], // CHAR_HOODIE_BLUE
  [5, 8, 0x4d, 0x70, 0x54, 0x36, 0x52, 0x3b, 219, 0], // CHAR_VEST_OLIVE
  [6, 8, 0x9b, 0x65, 0xd4, 0x74, 0x45, 0xa8, 219, 0], // CHAR_SAFETY_PLUM
  [7, 8, 0x32, 0x37, 0x45, 0x21, 0x25, 0x30, 219, 0], // CHAR_BLAZER_CHARCOAL
  [0, 10, 0x4a, 0xde, 0x80, 0x22, 0xc5, 0x5e, 77, 0], // EMIS_GREEN
  [1, 10, 0x38, 0xbd, 0xf8, 0x02, 0x84, 0xc7, 77, 0], // EMIS_CYAN
  [2, 10, 0xfb, 0xbf, 0x24, 0xd9, 0x77, 0x06, 77, 0], // EMIS_AMBER
  [3, 10, 0xf8, 0x71, 0x71, 0xdc, 0x26, 0x26, 77, 0], // EMIS_RED
  [4, 10, 0xfe, 0xf0, 0x8a, 0xea, 0xb3, 0x08, 191, 0], // STICKY_YELLOW
  [5, 10, 0xf5, 0xf5, 0xf4, 0xd6, 0xd3, 0xd1, 82, 0], // CLUTTER_CERAMIC
];

function createProceduralSeedTextures(): {
  palette: THREE.Texture;
  surface: THREE.Texture;
} {
  const palBytes = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const surfBytes = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);

  for (let i = 0; i < TEX_SIZE * TEX_SIZE; i++) {
    const p = i * 4;
    palBytes[p] = 35;
    palBytes[p + 1] = 39;
    palBytes[p + 2] = 48;
    palBytes[p + 3] = 255;

    surfBytes[p] = 0;
    surfBytes[p + 1] = 180;
    surfBytes[p + 2] = 0;
    surfBytes[p + 3] = 255;
  }

  for (let s = 0; s < SEED_SWATCHES.length; s++) {
    const [col, row, tr, tg, tb, br, bg, bb, gByte, bByte] = SEED_SWATCHES[s]!;
    const x0 = col * CELL_SIZE;
    const y0 = row * CELL_SIZE;
    for (let dy = 0; dy < CELL_SIZE; dy++) {
      const t = Math.max(0, Math.min(1, (dy - 1) / (CELL_SIZE - 3)));
      const r = Math.round(tr + (br - tr) * t);
      const g = Math.round(tg + (bg - tg) * t);
      const b = Math.round(tb + (bb - tb) * t);
      for (let dx = 0; dx < CELL_SIZE; dx++) {
        const idx = ((y0 + dy) * TEX_SIZE + (x0 + dx)) * 4;
        palBytes[idx] = r;
        palBytes[idx + 1] = g;
        palBytes[idx + 2] = b;
        palBytes[idx + 3] = 255;

        surfBytes[idx] = 0;
        surfBytes[idx + 1] = gByte;
        surfBytes[idx + 2] = bByte;
        surfBytes[idx + 3] = 255;
      }
    }
  }

  // Bottom-right 64x128 terminal strip (x: 192..255, y: 128..255)
  const stripCols: ReadonlyArray<readonly [number, number, number]> = [
    [56, 189, 248],
    [74, 222, 128],
    [251, 191, 36],
    [224, 189, 90],
  ];
  for (let band = 0; band < stripCols.length; band++) {
    const [sr, sg, sb] = stripCols[band]!;
    const bx0 = 192 + band * 16;
    for (let dy = 0; dy < 128; dy++) {
      const y = 128 + dy;
      const isBar = dy % 8 < 3;
      const maxDx = 6 + ((dy * 7 + band * 3) % 8);
      for (let dx = 0; dx < 16; dx++) {
        const idx = (y * TEX_SIZE + (bx0 + dx)) * 4;
        if (isBar && dx >= 2 && dx <= maxDx) {
          palBytes[idx] = sr;
          palBytes[idx + 1] = sg;
          palBytes[idx + 2] = sb;
        } else {
          palBytes[idx] = 18;
          palBytes[idx + 1] = 22;
          palBytes[idx + 2] = 30;
        }
        surfBytes[idx + 1] = 64;
      }
    }
  }

  const palette = new THREE.DataTexture(palBytes, TEX_SIZE, TEX_SIZE, THREE.RGBAFormat);
  palette.colorSpace = THREE.SRGBColorSpace;
  palette.flipY = false;
  palette.minFilter = THREE.LinearFilter;
  palette.magFilter = THREE.LinearFilter;
  palette.generateMipmaps = false;
  palette.needsUpdate = true;

  const surface = new THREE.DataTexture(surfBytes, TEX_SIZE, TEX_SIZE, THREE.RGBAFormat);
  surface.colorSpace = THREE.NoColorSpace;
  surface.flipY = false;
  surface.minFilter = THREE.LinearFilter;
  surface.magFilter = THREE.LinearFilter;
  surface.generateMipmaps = false;
  surface.needsUpdate = true;

  return { palette, surface };
}

function canonicalGltfNodeName(node: THREE.Object3D): string {
  const raw = node.userData?.name as unknown;
  return typeof raw === 'string' && raw.length > 0 ? raw : node.name;
}

/**
 * Bakes child BufferGeometries (including KHR_mesh_quantization child mesh scale/offset)
 * of a model template into a unified Float32 local-space BufferGeometry so BatchedMesh
 * and InstancedMesh render at exact meter scale with uniform attribute types.
 */
function mergeModelGeometries(
  modelRoot: THREE.Object3D,
  motionId: number,
): THREE.BufferGeometry | null {
  modelRoot.updateMatrixWorld(true);
  _mergeRootInv.copy(modelRoot.matrixWorld).invert();

  const meshes: THREE.Mesh[] = [];
  modelRoot.traverse((node) => {
    const cName = canonicalGltfNodeName(node);
    if ((node as THREE.Mesh).isMesh && (cName.startsWith('GEO_') || !cName.startsWith('HIT_'))) {
      meshes.push(node as THREE.Mesh);
    }
  });
  if (meshes.length === 0) return null;

  let totalVerts = 0;
  let totalIndices = 0;
  for (let i = 0; i < meshes.length; i++) {
    const g = meshes[i]!.geometry;
    const pos = g.getAttribute('position');
    if (!pos) continue;
    totalVerts += pos.count;
    const idx = g.getIndex();
    totalIndices += idx ? idx.count : pos.count;
  }
  if (totalVerts === 0) return null;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = new Float32Array(totalVerts * 4);
  const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);

  let vOffset = 0;
  let iOffset = 0;

  for (let m = 0; m < meshes.length; m++) {
    const mesh = meshes[m]!;
    const g = mesh.geometry;
    const pos = g.getAttribute('position');
    if (!pos) continue;

    const nrm = g.getAttribute('normal');
    const uv = g.getAttribute('uv');
    const col = g.getAttribute('color');

    _mergeRelMat.multiplyMatrices(_mergeRootInv, mesh.matrixWorld);
    _mergeNormalMat.getNormalMatrix(_mergeRelMat);

    const count = pos.count;
    for (let i = 0; i < count; i++) {
      const dst3 = (vOffset + i) * 3;
      const dst2 = (vOffset + i) * 2;
      const dst4 = (vOffset + i) * 4;

      _mergeVec.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(_mergeRelMat);
      positions[dst3] = _mergeVec.x;
      positions[dst3 + 1] = _mergeVec.y;
      positions[dst3 + 2] = _mergeVec.z;

      if (nrm) {
        _mergeVec.set(nrm.getX(i), nrm.getY(i), nrm.getZ(i)).applyMatrix3(_mergeNormalMat).normalize();
        normals[dst3] = _mergeVec.x;
        normals[dst3 + 1] = _mergeVec.y;
        normals[dst3 + 2] = _mergeVec.z;
      } else {
        normals[dst3 + 1] = 1;
      }

      if (uv) {
        uvs[dst2] = uv.getX(i);
        uvs[dst2 + 1] = uv.getY(i);
      }

      if (col) {
        colors[dst4] = col.getX(i);
        colors[dst4 + 1] = col.getY(i);
        colors[dst4 + 2] = col.getZ(i);
        colors[dst4 + 3] = col.itemSize >= 4 ? col.getW(i) : motionId;
      } else {
        colors[dst4] = 0.9;
        colors[dst4 + 1] = 0.14;
        colors[dst4 + 2] = 0.5;
        colors[dst4 + 3] = motionId;
      }
    }

    const idx = g.getIndex();
    if (idx) {
      for (let k = 0; k < idx.count; k++) {
        indices[iOffset + k] = vOffset + idx.getX(k);
      }
      iOffset += idx.count;
    } else {
      for (let k = 0; k < count; k++) {
        indices[iOffset + k] = vOffset + k;
      }
      iOffset += count;
    }

    vOffset += count;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

export type BundleLoadedListener = (bundleId: BundleId, updatedModels: readonly ModelId[]) => void;

export class AssetRegistry {
  public paletteTexture: THREE.Texture;
  public surfaceTexture: THREE.Texture;

  private readonly seedPalette: THREE.Texture;
  private readonly seedSurface: THREE.Texture;
  private externalPalette: THREE.Texture | null = null;
  private externalSurface: THREE.Texture | null = null;

  private readonly gltfLoader: GLTFLoader;
  private readonly textureLoader: THREE.TextureLoader;
  private meshoptConfigured = false;

  private sharedStaticMaterial: THREE.Material;
  private readonly fallbackTemplates = new Map<string, THREE.Group>();
  private readonly fallbackGeometries = new Map<string, THREE.BufferGeometry>();
  private readonly glbTemplates = new Map<ModelId, THREE.Group>();
  private readonly glbGeometries = new Map<ModelId, THREE.BufferGeometry>();
  private readonly loadedBundles = new Set<BundleId>();
  private readonly bundleListeners: BundleLoadedListener[] = [];

  constructor(sharedStaticMaterial: THREE.Material) {
    this.sharedStaticMaterial = sharedStaticMaterial;
    const seeds = createProceduralSeedTextures();
    this.seedPalette = seeds.palette;
    this.seedSurface = seeds.surface;
    this.paletteTexture = seeds.palette;
    this.surfaceTexture = seeds.surface;

    this.gltfLoader = new GLTFLoader();
    this.textureLoader = new THREE.TextureLoader();

    buildAllFallbackTemplates(
      this.sharedStaticMaterial,
      this.fallbackTemplates,
      this.fallbackGeometries,
    );
  }

  public setSharedStaticMaterial(material: THREE.Material): void {
    this.sharedStaticMaterial = material;
    const applyMat = (grp: THREE.Group): void => {
      grp.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          (obj as THREE.Mesh).material = material;
        }
      });
    };
    this.fallbackTemplates.forEach(applyMat);
    this.glbTemplates.forEach(applyMat);
  }

  public onBundleLoaded(listener: BundleLoadedListener): () => void {
    this.bundleListeners.push(listener);
    return () => {
      const idx = this.bundleListeners.indexOf(listener);
      if (idx !== -1) this.bundleListeners.splice(idx, 1);
    };
  }

  public isBundleLoaded(bundleId: BundleId): boolean {
    return this.loadedBundles.has(bundleId);
  }

  public getPrimaryGeometry(modelId: ModelId): THREE.BufferGeometry {
    const glbGeo = this.glbGeometries.get(modelId);
    if (glbGeo) return glbGeo;
    const fbGeo = this.fallbackGeometries.get(modelId);
    if (fbGeo) return fbGeo;
    throw new Error(`Unknown modelId: ${modelId}`);
  }

  public instantiateModel(modelId: ModelId): THREE.Group {
    const template = this.glbTemplates.get(modelId) ?? this.fallbackTemplates.get(modelId);
    if (!template) {
      throw new Error(`Missing template for ${modelId}`);
    }
    return instantiateTemplate(template, this.sharedStaticMaterial);
  }

  public async loadBootPack(): Promise<{
    paletteMap: THREE.Texture;
    surfaceMap: THREE.Texture;
  }> {
    await Promise.all([
      this.loadExternalTextures(),
      this.loadBundle('boot_core'),
      this.loadBundle('floor1_office'),
    ]);
    return {
      paletteMap: this.paletteTexture,
      surfaceMap: this.surfaceTexture,
    };
  }

  public async streamLazyFloors(): Promise<void> {
    await Promise.all([this.loadBundle('b1_vault'), this.loadBundle('floor2_boardroom')]);
  }

  public markTexturesNeedsUpdate(): void {
    this.paletteTexture.needsUpdate = true;
    this.surfaceTexture.needsUpdate = true;
  }

  public async loadBundle(bundleId: BundleId): Promise<boolean> {
    if (this.loadedBundles.has(bundleId)) return true;

    if (!this.meshoptConfigured) {
      await MeshoptDecoder.ready;
      this.gltfLoader.setMeshoptDecoder(MeshoptDecoder as never);
      this.meshoptConfigured = true;
    }

    const bundleInfo = ASSET_BUNDLES[bundleId];
    let arrayBuffer: ArrayBuffer;
    try {
      const response = await fetch(bundleInfo.path);
      if (!response.ok) {
        return false;
      }
      arrayBuffer = await response.arrayBuffer();
    } catch {
      return false;
    }

    // Verify binary GLB magic ('glTF' === 0x46546C67) so SPA index.html fallbacks
    // on lazy R2 paths never crash GLTFLoader and cleanly keep fallback silhouettes.
    if (arrayBuffer.byteLength < 12) {
      return false;
    }
    const magic = new DataView(arrayBuffer).getUint32(0, true);
    if (magic !== GLB_MAGIC_HEADER) {
      return false;
    }

    try {
      const gltf = await this.gltfLoader.parseAsync(arrayBuffer, '/assets/glb/');
      const updatedModels: ModelId[] = [];
      const modelSet = new Set<string>(ALL_MODEL_IDS);

      // Collect top-level or nested named model roots matching asset-manifest.json
      const foundRoots = new Map<ModelId, THREE.Object3D>();
      for (let i = 0; i < gltf.scene.children.length; i++) {
        const child = gltf.scene.children[i]!;
        const cName = canonicalGltfNodeName(child);
        if (modelSet.has(cName)) {
          child.name = cName;
          foundRoots.set(cName as ModelId, child);
        } else {
          child.traverse((sub) => {
            const subName = canonicalGltfNodeName(sub);
            if (modelSet.has(subName) && !foundRoots.has(subName as ModelId)) {
              sub.name = subName;
              foundRoots.set(subName as ModelId, sub);
            }
          });
        }
      }

      foundRoots.forEach((rawNode, modelId) => {
        const modelMeta = ASSET_MODELS[modelId];
        // Restore canonical glTF anchor names (stripping GLTFLoader _1/_2 suffixes) & bind shared material
        rawNode.traverse((obj) => {
          obj.name = canonicalGltfNodeName(obj);
          if ((obj as THREE.Mesh).isMesh) {
            const mesh = obj as THREE.Mesh;
            if (Array.isArray(mesh.material)) {
              for (let k = 0; k < mesh.material.length; k++) {
                mesh.material[k]?.dispose();
              }
            } else if (mesh.material && mesh.material !== this.sharedStaticMaterial) {
              mesh.material.dispose();
            }
            mesh.material = this.sharedStaticMaterial;
            mesh.castShadow = !mesh.name.startsWith('HIT_');
            mesh.receiveShadow = !mesh.name.startsWith('HIT_');
            if (mesh.name.startsWith('HIT_')) {
              mesh.visible = false;
            }
            ensureRgbaVertexColors(mesh.geometry, 0.9, 0.14, modelMeta.motionId);
          }
        });

        const cleanTemplate = instantiateTemplate(rawNode, this.sharedStaticMaterial);
        cleanTemplate.position.set(0, 0, 0);
        cleanTemplate.quaternion.identity();
        cleanTemplate.scale.set(1, 1, 1);

        const mergedGeo = mergeModelGeometries(cleanTemplate, modelMeta.motionId);
        if (mergedGeo) {
          this.glbGeometries.set(modelId, mergedGeo);
        }
        this.glbTemplates.set(modelId, cleanTemplate);
        updatedModels.push(modelId);
      });

      this.loadedBundles.add(bundleId);
      if (updatedModels.length > 0) {
        for (let i = 0; i < this.bundleListeners.length; i++) {
          this.bundleListeners[i]!(bundleId, updatedModels);
        }
      }
      return true;
    } catch (err) {
      console.warn(`[Frontier] Bundle ${bundleId} kept fallback silhouettes:`, err);
      return false;
    }
  }

  public dispose(): void {
    this.fallbackGeometries.forEach((g) => g.dispose());
    this.glbGeometries.forEach((g) => g.dispose());
    this.seedPalette.dispose();
    this.seedSurface.dispose();
    this.externalPalette?.dispose();
    this.externalSurface?.dispose();
    this.bundleListeners.length = 0;
  }

  private async loadExternalTextures(): Promise<void> {
    const loadOne = async (
      url: string,
      colorSpace: THREE.ColorSpace,
    ): Promise<THREE.Texture | null> => {
      try {
        const tex = await this.textureLoader.loadAsync(url);
        tex.colorSpace = colorSpace;
        tex.flipY = false;
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = false;
        tex.needsUpdate = true;
        return tex;
      } catch {
        return null;
      }
    };

    const [pal, surf] = await Promise.all([
      loadOne(PALETTE_TEXTURE_URL, THREE.SRGBColorSpace),
      loadOne(SURFACE_TEXTURE_URL, THREE.NoColorSpace),
    ]);

    if (pal) {
      this.externalPalette = pal;
      this.paletteTexture = pal;
    }
    if (surf) {
      this.externalSurface = surf;
      this.surfaceTexture = surf;
    }
  }
}
