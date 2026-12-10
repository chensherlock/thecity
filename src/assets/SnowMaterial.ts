import * as THREE from 'three';

export const sharedSnowUniform = { value: 0 };

/**
 * Updates the shared global snow-accumulation uniform [0..1] used by all snow-enabled materials.
 */
export function setGlobalSnowUniform(snow: number): void {
  sharedSnowUniform.value = Math.max(0, Math.min(1, snow));
}

export interface SnowShaderOptions {
  isInstanced?: boolean;
  liftMeters?: number;
}

/**
 * Injects progressive upward-normal snow accumulation (color, roughness, and subtle
 * thickness lift on upward-facing surfaces) into a MeshStandardMaterial via onBeforeCompile.
 */
export function applySnowShader(
  mat: THREE.MeshStandardMaterial,
  options: SnowShaderOptions = {},
): void {
  const isInstanced = options.isInstanced ?? false;
  const lift = (options.liftMeters ?? 0.14).toFixed(3);

  mat.customProgramCacheKey = () =>
    isInstanced ? `snow-top-inst-${lift}-v1` : `snow-top-${lift}-v1`;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSnowLevel = sharedSnowUniform;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uSnowLevel;
varying float vSnowUp;
varying vec3 vSnowPos;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
float snowUp = clamp(objectNormal.y, 0.0, 1.0);
vSnowUp = snowUp;
transformed.y += smoothstep(0.45, 0.92, snowUp) * uSnowLevel * ${lift};`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
${
  isInstanced
    ? 'vSnowPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;'
    : 'vSnowPos = (modelMatrix * vec4(transformed, 1.0)).xyz;'
}`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uSnowLevel;
varying float vSnowUp;
varying vec3 vSnowPos;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
if (uSnowLevel > 0.01) {
  float snowPatch = sin(vSnowPos.x * 0.32 + 1.1) * cos(vSnowPos.z * 0.32 - 0.7) * 0.14 + 0.86;
  float upMask = smoothstep(0.38, 0.82, vSnowUp);
  float snowCover = clamp(upMask * smoothstep(0.02, 0.88, uSnowLevel) * snowPatch * 1.12, 0.0, 0.96);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95, 0.975, 1.0), snowCover);
}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
if (uSnowLevel > 0.01) {
  float upMaskR = smoothstep(0.38, 0.82, vSnowUp);
  float snowR = clamp(upMaskR * smoothstep(0.02, 0.88, uSnowLevel), 0.0, 0.95);
  roughnessFactor = mix(roughnessFactor, 0.92, snowR);
}`,
      );
  };
}
