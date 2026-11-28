// ============================================================================
// FRONTIER AI LAB 3.0 — GRACEFUL NO-BLENDER / LAZY-STREAM FALLBACK FACTORY
// Hydrates clean Medium-Poly silhouettes + synthetic 6-prefix anchors directly
// from packages/frontier-protocol/src/asset-manifest.json with zero cloning.
// ============================================================================

import * as THREE from 'three';
import { assetManifest, type AssetModelEntry } from '@frontier/protocol';
import { ensureRgbaVertexColors } from './materials/FrontierStandardMaterial.js';

// Palette cell (col, row) matching tools/blender/generate_palettes.py (256x256, 16px cells)
const MODEL_PALETTE_CELLS: Readonly<Record<string, readonly [number, number]>> = {
  B1_Rack_GPUNode_42U: [0, 2],
  B1_Cooling_CDU_ChillerUnit: [2, 2],
  B1_Overhead_Busway_Junction: [4, 2],
  F1_Desk_StandingDual: [0, 4],
  F1_Espresso_Station: [2, 4],
  F1_WarRoom_HuddlePod: [4, 4],
  F1_Whiteboard_Rolling: [5, 10],
  F2_BoardTable_Cantilever: [0, 6],
  F2_Pendant_SculpturalRing: [1, 6],
  F2_Window_SFBayPanorama: [3, 6],
  SK_Char_BaseBody: [0, 8],
  Char_Role_Researcher: [4, 8],
  Char_Role_InfraEngineer: [5, 8],
  Char_Role_SafetyLead: [6, 8],
  Char_Role_BoardMember: [7, 8],
  F1_Clutter_Tier1_Scrappy: [2, 4],
  F1_Clutter_Tier2_SeriesA: [5, 4],
  F1_Clutter_Tier3_Unicorn: [1, 6],
};

export function mapGeometryUvsToSwatchCell(
  geometry: THREE.BufferGeometry,
  col: number,
  row: number,
): void {
  const posAttr = geometry.getAttribute('position');
  if (!posAttr) return;
  const count = posAttr.count;

  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < count; i++) {
    const y = posAttr.getY(i);
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const spanY = Math.max(0.01, maxY - minY);

  // With texture.flipY = false (glTF 2.0 UV space), PNG y=0 is v=0 and y=256 is v=1.
  const uCenter = (col * 16 + 8) / 256;
  const vTop = (row * 16 + 2) / 256;
  const vBot = (row * 16 + 14) / 256;

  const uvs = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const yNorm = Math.max(0, Math.min(1, (posAttr.getY(i) - minY) / spanY));
    uvs[i * 2] = uCenter;
    uvs[i * 2 + 1] = vBot + (vTop - vBot) * yNorm;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
}

export function createFallbackGeometry(
  modelId: string,
  entry: AssetModelEntry,
): THREE.BufferGeometry {
  const [w, h, d] = entry.fallback.dims;
  let geometry: THREE.BufferGeometry;

  if (entry.fallback.shape === 'cylinder') {
    const radius = Math.max(w, d) * 0.5;
    geometry = new THREE.CylinderGeometry(radius * 0.96, radius, h, 16, 1);
    geometry.translate(0, h * 0.5, 0);
  } else if (entry.fallback.shape === 'capsule') {
    const radius = Math.min(w, d) * 0.5;
    const capLen = Math.max(0.05, h - radius * 2);
    geometry = new THREE.CapsuleGeometry(radius, capLen, 5, 10);
    geometry.translate(0, h * 0.5, 0);
  } else {
    geometry = new THREE.BoxGeometry(w, h, d, 2, 2, 2);
    geometry.translate(0, h * 0.5, 0);
  }

  const cell = MODEL_PALETTE_CELLS[modelId] ?? [1, 0];
  mapGeometryUvsToSwatchCell(geometry, cell[0], cell[1]);
  ensureRgbaVertexColors(geometry, 0.88, 0.18, entry.motionId);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

export function createFallbackModelTemplate(
  modelId: string,
  entry: AssetModelEntry,
  sharedMaterial: THREE.Material,
  geometryOut?: Map<string, THREE.BufferGeometry>,
): THREE.Group {
  const root = new THREE.Group();
  root.name = modelId;
  root.userData.isFallback = true;

  const [w, h, d] = entry.fallback.dims;
  const geo = createFallbackGeometry(modelId, entry);
  if (geometryOut) {
    geometryOut.set(modelId, geo);
  }

  const mesh = new THREE.Mesh(geo, sharedMaterial);
  mesh.name = `GEO_${modelId}`;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  root.add(mesh);

  // Synthetic HIT_* colliders (+18% trackpad forgiveness metadata)
  for (let i = 0; i < entry.anchors.hit.length; i++) {
    const hitName = entry.anchors.hit[i]!;
    const hitNode = new THREE.Object3D();
    hitNode.name = hitName;
    hitNode.position.set(0, h * 0.5, 0);
    hitNode.userData.dims = [w * 1.18, h * 1.12, d * 1.18];
    root.add(hitNode);
  }

  // Synthetic STATUS_* nodes
  for (let i = 0; i < entry.anchors.status.length; i++) {
    const statusName = entry.anchors.status[i]!;
    const statusNode = new THREE.Object3D();
    statusNode.name = statusName;
    statusNode.position.set(0, h * 0.72, d * 0.5);
    root.add(statusNode);
  }

  // Synthetic ANIM_* nodes
  for (let i = 0; i < entry.anchors.anim.length; i++) {
    const animName = entry.anchors.anim[i]!;
    const animNode = new THREE.Object3D();
    animNode.name = animName;
    animNode.position.set(0, h * 0.65, 0);
    root.add(animNode);
  }

  // Synthetic SOCKET_* nodes (SOCKET_UI_TOP strictly clamped <= 2.45m)
  let hasUiTop = false;
  for (let i = 0; i < entry.anchors.sockets.length; i++) {
    const socketName = entry.anchors.sockets[i]!;
    const socketNode = new THREE.Object3D();
    socketNode.name = socketName;
    if (socketName === 'SOCKET_UI_TOP') {
      hasUiTop = true;
      socketNode.position.set(0, Math.min(h + 0.18, 2.45), 0);
    } else if (socketName === 'SOCKET_Head') {
      socketNode.position.set(0, h * 0.88, 0);
    } else if (socketName === 'SOCKET_Chest') {
      socketNode.position.set(0, h * 0.64, 0);
    } else {
      socketNode.position.set(0, h * 0.55, 0);
    }
    root.add(socketNode);
  }
  if (!hasUiTop) {
    const uiTop = new THREE.Object3D();
    uiTop.name = 'SOCKET_UI_TOP';
    uiTop.position.set(0, Math.min(h + 0.18, 2.45), 0);
    root.add(uiTop);
  }

  // Synthetic SFX_* nodes
  for (let i = 0; i < entry.anchors.sfx.length; i++) {
    const sfxName = entry.anchors.sfx[i]!;
    const sfxNode = new THREE.Object3D();
    sfxNode.name = sfxName;
    const sfxY = sfxName === 'SFX_FootstepRoot' ? 0.05 : h * 0.55;
    sfxNode.position.set(0, sfxY, 0);
    root.add(sfxNode);
  }

  return root;
}

/**
 * Instantiates a fresh Object3D hierarchy from a template Group/Object3D sharing
 * BufferGeometries and sharedMaterial with zero mesh/material duplication.
 */
export function instantiateTemplate(
  source: THREE.Object3D,
  sharedMaterial: THREE.Material,
): THREE.Group {
  const root = new THREE.Group();
  root.name = source.name;
  root.position.copy(source.position);
  root.quaternion.copy(source.quaternion);
  root.scale.copy(source.scale);

  copyChildrenRecursive(source, root, sharedMaterial);
  return root;
}

function copyChildrenRecursive(
  srcParent: THREE.Object3D,
  dstParent: THREE.Object3D,
  sharedMaterial: THREE.Material,
): void {
  const children = srcParent.children;
  for (let i = 0; i < children.length; i++) {
    const child = children[i]!;
    let copyNode: THREE.Object3D;

    if ((child as THREE.Mesh).isMesh) {
      const srcMesh = child as THREE.Mesh;
      const dstMesh = new THREE.Mesh(srcMesh.geometry, sharedMaterial);
      dstMesh.castShadow = srcMesh.castShadow;
      dstMesh.receiveShadow = srcMesh.receiveShadow;
      copyNode = dstMesh;
    } else if ((child as THREE.Group).isGroup) {
      copyNode = new THREE.Group();
    } else {
      copyNode = new THREE.Object3D();
    }

    copyNode.name = child.name;
    copyNode.visible = child.visible;
    copyNode.position.copy(child.position);
    copyNode.quaternion.copy(child.quaternion);
    copyNode.scale.copy(child.scale);
    if (child.userData) {
      copyNode.userData = { ...child.userData };
    }

    dstParent.add(copyNode);
    if (child.children.length > 0) {
      copyChildrenRecursive(child, copyNode, sharedMaterial);
    }
  }
}

export function buildAllFallbackTemplates(
  sharedMaterial: THREE.Material,
  outTemplates: Map<string, THREE.Group>,
  outGeometries: Map<string, THREE.BufferGeometry>,
): void {
  const entries = Object.entries(assetManifest.models);
  for (let i = 0; i < entries.length; i++) {
    const [modelId, modelEntry] = entries[i]!;
    const tpl = createFallbackModelTemplate(modelId, modelEntry, sharedMaterial, outGeometries);
    outTemplates.set(modelId, tpl);
  }
}
