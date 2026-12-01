// ============================================================================
// FRONTIER AI LAB 3.0 — UNIFIED MEDIUM-POLY STYLIZED PBR SHADER
// Strictly capped at 3 WebGL2 programs: static_prop, instanced_rack, cutaway_arch
// Plus 1 pooled inverted-hull BackSide selection outline mesh (1 draw call).
// ============================================================================

import * as THREE from 'three';

export type FrontierProgramVariant = 'static_prop' | 'instanced_rack' | 'cutaway_arch';

export interface FrontierSharedUniforms {
  uTime: { value: number };
  uThemeBlend: { value: number };
  uFloorAmbientBoost: { value: number };
  uHoveredId: { value: number };
  uSelectedId: { value: number };
}

export function createFrontierSharedUniforms(): FrontierSharedUniforms {
  return {
    uTime: { value: 0 },
    uThemeBlend: { value: 0 },
    uFloorAmbientBoost: { value: 0 },
    uHoveredId: { value: -1 },
    uSelectedId: { value: -1 },
  };
}

export interface FrontierMaterialOptions {
  variant: FrontierProgramVariant;
  paletteMap: THREE.Texture;
  surfaceMap: THREE.Texture;
  sharedUniforms: FrontierSharedUniforms;
  cutawayPlane?: THREE.Plane;
}

/**
 * Ensures any BufferGeometry has a 4-component (RGBA) `color` attribute so
 * Three.js consistently defines `USE_COLOR_ALPHA` across all geometries and
 * never fractures the shader program cache.
 */
export function ensureRgbaVertexColors(
  geometry: THREE.BufferGeometry,
  defaultAo = 0.88,
  defaultEdge = 0.12,
  defaultMotionId = 0.0,
): void {
  const posAttr = geometry.getAttribute('position');
  if (!posAttr) return;
  const vertCount = posAttr.count;
  const existing = geometry.getAttribute('color');

  if (existing && existing.itemSize === 4 && existing.count === vertCount) {
    return;
  }

  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < vertCount; i++) {
    const y = posAttr.getY(i);
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const spanY = Math.max(0.01, maxY - minY);

  const rgba = new Float32Array(vertCount * 4);
  if (existing && existing.itemSize === 3 && existing.count === vertCount) {
    for (let i = 0; i < vertCount; i++) {
      const base = i * 4;
      rgba[base] = existing.getX(i);
      rgba[base + 1] = existing.getY(i);
      rgba[base + 2] = existing.getZ(i);
      rgba[base + 3] = defaultMotionId;
    }
  } else {
    for (let i = 0; i < vertCount; i++) {
      const base = i * 4;
      const yNorm = Math.max(0, Math.min(1, (posAttr.getY(i) - minY) / spanY));
      const ao = Math.max(0.45, Math.min(1.0, defaultAo * (0.72 + 0.34 * yNorm)));
      const edge = yNorm > 0.82 ? Math.max(defaultEdge, 0.35) : defaultEdge;
      rgba[base] = ao;
      rgba[base + 1] = edge;
      rgba[base + 2] = yNorm;
      rgba[base + 3] = defaultMotionId;
    }
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(rgba, 4));
}

export function createFrontierStandardMaterial(
  options: FrontierMaterialOptions,
): THREE.MeshStandardMaterial {
  const isCutawayArch = options.variant === 'cutaway_arch';
  const isInstancedRack = options.variant === 'instanced_rack';

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: options.paletteMap,
    roughnessMap: options.surfaceMap,
    metalnessMap: options.surfaceMap,
    roughness: 1.0,
    metalness: 1.0,
    vertexColors: true,
    side: isCutawayArch ? THREE.DoubleSide : THREE.FrontSide,
    shadowSide: THREE.FrontSide,
    clipShadows: isCutawayArch,
    clippingPlanes: isCutawayArch && options.cutawayPlane ? [options.cutawayPlane] : undefined,
  });

  const entityIdUniform = { value: -2.0 };
  material.userData.uEntityId = entityIdUniform;
  material.userData.frontierVariant = options.variant;

  material.customProgramCacheKey = function customProgramCacheKey(): string {
    return options.variant;
  };

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = options.sharedUniforms.uTime;
    shader.uniforms.uThemeBlend = options.sharedUniforms.uThemeBlend;
    shader.uniforms.uFloorAmbientBoost = options.sharedUniforms.uFloorAmbientBoost;
    shader.uniforms.uHoveredId = options.sharedUniforms.uHoveredId;
    shader.uniforms.uSelectedId = options.sharedUniforms.uSelectedId;
    shader.uniforms.uEntityId = entityIdUniform;

    const variantDefines = [
      isInstancedRack ? '#define IS_INSTANCED_RACK 1' : '',
      isCutawayArch ? '#define IS_CUTAWAY_ARCH 1' : '',
    ]
      .filter(Boolean)
      .join('\n');

    // 1. Vertex header: varyings, uniforms, optional instanced rack attributes
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      /* glsl */ `
#include <common>
${variantDefines}
uniform float uTime;
uniform float uEntityId;
varying vec4 vFrontierMeta;
varying float vEntityId;
varying vec4 vTelemetry;
varying float vWorldY;
varying float vPhase;
#ifdef IS_INSTANCED_RACK
attribute vec4 aTelemetry;
attribute float aEntityId;
#endif
`,
    );

    // 2. Capture COLOR_0 RGBA into vFrontierMeta cleanly without tinting diffuse alpha
    shader.vertexShader = shader.vertexShader.replace(
      '#include <color_vertex>',
      /* glsl */ `
#if defined( USE_COLOR_ALPHA )
  vFrontierMeta = color;
  vColor = vec4( 1.0 );
#elif defined( USE_COLOR )
  vFrontierMeta = vec4( color.rgb, 0.0 );
  vColor = vec3( 1.0 );
#else
  vFrontierMeta = vec4( 0.9, 0.1, 0.5, 0.0 );
#endif
`,
    );

    // 3. GPU procedural motion from COLOR_0.a (0.25 sway/fan, 0.50 bob/hum, 0.75 steam/heat)
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      /* glsl */ `
#include <begin_vertex>
{
  #ifdef IS_INSTANCED_RACK
    vEntityId = aEntityId;
    vTelemetry = aTelemetry;
    vPhase = aEntityId * 0.37 + instanceMatrix[3][0] * 0.53 + instanceMatrix[3][2] * 0.71;
  #elif defined( USE_BATCHING )
    vEntityId = -2.0;
    vTelemetry = vec4( 0.0 );
    vPhase = batchingMatrix[3][0] * 0.53 + batchingMatrix[3][2] * 0.71;
  #else
    vEntityId = uEntityId;
    vTelemetry = vec4( 0.0 );
    vPhase = modelMatrix[3][0] * 0.53 + modelMatrix[3][2] * 0.71 + uEntityId * 0.19;
  #endif

  float motionId = vFrontierMeta.a;
  float hMask = clamp( vFrontierMeta.b, 0.0, 1.0 );

  if ( abs( motionId - 0.25 ) < 0.08 ) {
    // 0.25: Fan spin / foliage sway
    float t25 = uTime * 2.8 + vPhase;
    transformed.x += sin( t25 ) * 0.022 * hMask;
    transformed.z += cos( t25 * 0.85 ) * 0.018 * hMask;
  } else if ( abs( motionId - 0.50 ) < 0.08 ) {
    // 0.50: Staff breathing/typing bounce or subtle active rack hum
    #ifdef IS_INSTANCED_RACK
      float humAmp = ( 0.002 + 0.004 * vTelemetry.x ) * step( 0.5, 2.0 - vTelemetry.z );
      transformed.x += sin( uTime * 22.0 + vPhase ) * humAmp * hMask;
    #else
      float t50 = uTime * 3.4 + vPhase;
      transformed.y += abs( sin( t50 ) ) * 0.022 * hMask;
      transformed.x += sin( t50 * 0.5 ) * 0.006 * hMask;
    #endif
  } else if ( abs( motionId - 0.75 ) < 0.08 ) {
    // 0.75: Espresso steam / chiller heat shimmer
    float w75 = smoothstep( 0.32, 1.0, hMask );
    float t75 = uTime * 3.9 + vPhase + position.y * 4.2;
    transformed.x += sin( t75 ) * 0.016 * w75;
    transformed.y += ( 0.5 + 0.5 * sin( t75 * 1.25 ) ) * 0.024 * w75;
  }
}
`,
    );

    // 4. Track world Y so View 3 Cutaway basement boost targets B1 cleanly
    shader.vertexShader = shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      /* glsl */ `
#include <worldpos_vertex>
{
  vec4 fwPos = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
    fwPos = batchingMatrix * fwPos;
  #endif
  #ifdef USE_INSTANCING
    fwPos = instanceMatrix * fwPos;
  #endif
  fwPos = modelMatrix * fwPos;
  vWorldY = fwPos.y;
}
`,
    );

    // 5. Fragment header
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      /* glsl */ `
#include <common>
${variantDefines}
uniform float uTime;
uniform float uThemeBlend;
uniform float uFloorAmbientBoost;
uniform float uHoveredId;
uniform float uSelectedId;
varying vec4 vFrontierMeta;
varying float vEntityId;
varying vec4 vTelemetry;
varying float vWorldY;
varying float vPhase;
`,
    );

    // 6. Scroll UV0 bottom-right 64x128 terminal strip (u >= 0.75 && v >= 0.5) via uTime
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      /* glsl */ `
#ifdef USE_MAP
  vec2 frontierUv = vMapUv;
  float isTerminalStrip = step( 0.75, frontierUv.x ) * step( 0.5, frontierUv.y );
  if ( isTerminalStrip > 0.5 ) {
    frontierUv.y = 0.52 + fract( ( frontierUv.y - 0.5 ) * 2.0 + uTime * 0.18 ) * 0.46;
  }
  vec4 sampledDiffuseColor = texture2D( map, frontierUv );
  diffuseColor *= sampledDiffuseColor;
  if ( isTerminalStrip > 0.5 ) {
    totalEmissiveRadiance += sampledDiffuseColor.rgb * mix( 0.65, 0.92, uThemeBlend );
  }
#endif
`,
    );

    // 7. Replace #include <color_fragment> completely so COLOR_0.a NEVER multiplies diffuseColor.a!
    // Applies Warm Cavity AO (vFrontierMeta.r), floor grounding (vFrontierMeta.b),
    // sunlit edge highlight (vFrontierMeta.g), theme contrast, B1 boost, and rack thermal glow.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      /* glsl */ `
{
  vec3 warmCavityAo = mix( vec3( 0.75, 0.71, 0.68 ), vec3( 1.0 ), clamp( vFrontierMeta.r, 0.0, 1.0 ) );
  float floorGrounding = mix( 0.86, 1.03, clamp( vFrontierMeta.b, 0.0, 1.0 ) );
  vec3 sunlitEdge = mix( vec3( 0.055, 0.05, 0.04 ), vec3( 0.10, 0.075, 0.045 ), uThemeBlend ) * clamp( vFrontierMeta.g, 0.0, 1.0 );

  diffuseColor.rgb = diffuseColor.rgb * warmCavityAo * floorGrounding + sunlitEdge;

  // View 2 HighContrastWarm subtle contrast curve
  if ( uThemeBlend > 0.001 ) {
    vec3 warmContrast = pow( max( diffuseColor.rgb, vec3( 0.0 ) ), vec3( 1.06 ) ) * vec3( 1.05, 1.01, 0.96 );
    diffuseColor.rgb = mix( diffuseColor.rgb, warmContrast, uThemeBlend );
  }

  // View 3 Cutaway basement boost (keeps B1 readable when upper slabs stop casting shadows)
  if ( uFloorAmbientBoost > 0.001 ) {
    float b1Factor = 1.0 - smoothstep( 2.4, 3.25, vWorldY );
    totalEmissiveRadiance += diffuseColor.rgb * ( uFloorAmbientBoost * b1Factor );
  }

  #ifdef IS_INSTANCED_RACK
    // aTelemetry: x = heat01, y = pushingHard01, z = state (0=ok, 1=push, 2=off, 3=broken)
    if ( vTelemetry.z > 1.5 && vTelemetry.z < 2.5 ) {
      diffuseColor.rgb *= 0.60;
    } else {
      float heatGlow = smoothstep( 0.52, 0.96, vTelemetry.x );
      vec3 thermalCol = mix( vec3( 0.98, 0.56, 0.12 ), vec3( 0.98, 0.16, 0.10 ), smoothstep( 0.72, 0.98, vTelemetry.x ) );
      float pulse = 0.55 + 0.22 * sin( uTime * 6.0 + vPhase );
      totalEmissiveRadiance += thermalCol * ( heatGlow * pulse );
      if ( vTelemetry.y > 0.5 ) {
        totalEmissiveRadiance += vec3( 0.08, 0.48, 0.78 ) * ( 0.24 * clamp( vFrontierMeta.g + 0.25, 0.0, 1.0 ) );
      }
    }
  #endif
}
`,
    );

    // 8. Post-tonemap solid #232730 cutaway cap (!gl_FrontFacing) + uHoveredId/uSelectedId Fresnel rim
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      /* glsl */ `
#include <dithering_fragment>
if ( !gl_FrontFacing ) {
  gl_FragColor.rgb = vec3( 0.137255, 0.152941, 0.188235 );
} else {
  float isSel = ( uSelectedId > 0.0 && abs( vEntityId - uSelectedId ) < 0.25 ) ? 1.0 : 0.0;
  float isHov = ( uHoveredId > 0.0 && abs( vEntityId - uHoveredId ) < 0.25 ) ? 1.0 : 0.0;
  if ( isSel > 0.5 || isHov > 0.5 ) {
    vec3 vDir = normalize( vViewPosition );
    float fresnel = pow( 1.0 - clamp( abs( dot( normalize( normal ), vDir ) ), 0.0, 1.0 ), 2.5 );
    vec3 rimCol = isSel > 0.5 ? vec3( 0.22, 0.74, 0.97 ) : vec3( 0.98, 0.82, 0.32 );
    float rimAmt = isSel > 0.5 ? 0.74 : 0.48;
    gl_FragColor.rgb = mix( gl_FragColor.rgb, rimCol, clamp( fresnel * rimAmt, 0.0, 0.86 ) );
  }
}
`,
    );
  };

  return material;
}

/**
 * Pooled Inverted-Hull Selection Outline:
 * Strictly 1 pre-allocated THREE.Mesh (THREE.BackSide, 0.025m normal extrusion)
 * swapped onto whichever entity is currently selected (1 draw call).
 */
export class PooledSelectionOutline {
  public readonly mesh: THREE.Mesh;
  public readonly material: THREE.MeshBasicMaterial;
  private readonly placeholderGeometry: THREE.BufferGeometry;

  constructor() {
    this.placeholderGeometry = new THREE.BoxGeometry(0.85, 2.15, 1.05);
    this.placeholderGeometry.translate(0, 1.075, 0);
    ensureRgbaVertexColors(this.placeholderGeometry);

    this.material = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      side: THREE.BackSide,
      depthWrite: true,
      toneMapped: false,
    });

    this.material.customProgramCacheKey = function customProgramCacheKey(): string {
      return 'frontier_outline_backside';
    };

    this.material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        /* glsl */ `
vec3 transformed = vec3( position ) + normalize( normal ) * 0.025;
`,
      );
    };

    this.mesh = new THREE.Mesh(this.placeholderGeometry, this.material);
    this.mesh.name = 'PooledSelectionOutline';
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.visible = false;
  }

  public attachToGeometryAndMatrix(
    geometry: THREE.BufferGeometry,
    worldMatrix: THREE.Matrix4,
  ): void {
    this.mesh.geometry = geometry;
    this.mesh.matrix.copy(worldMatrix);
    this.mesh.matrixWorld.copy(worldMatrix);
    this.mesh.visible = true;
  }

  public clear(): void {
    this.mesh.visible = false;
    this.mesh.geometry = this.placeholderGeometry;
  }

  public dispose(): void {
    this.placeholderGeometry.dispose();
    this.material.dispose();
  }
}
