// WebGPU Three.js TSL Soft-Vinyl & Fabric Material
// Academic foundations:
// - Disney Principled / OpenPBR Clearcoat Layer Energy Calibration (compensates base darkening when clearcoat > 0)
// - Kulla-Conty (SIGGRAPH 2017) Multi-Scattering Energy Compensation approximation for matte cotton/knit
// - Penner (2011) Pre-Integrated Subsurface Scattering wrap-lighting curve for warm soft-vinyl translucency
// - Warm Interior Ground-Bounce Hemisphere Indirect Fill (terrazzo bounce under chin/cheeks/skirts)
import * as THREE from 'three/webgpu';
import {
  normalWorld, positionWorld, cameraPosition,
  vec3, float, color, dot, pow, smoothstep, saturate, max,
} from 'three/tsl';

// Only the lighting expression is shared. A fresh expression has a new
// TSL cache key even when it generates byte-identical shader code.
const lightExpressions = [];

export function createStylizedCharMaterial({
  roughness = 0.48,
  metalness = 0.02,
  clearcoat = 0.25,
  clearcoatRoughness = 0.32,
  rimStrength = 0.16,
  rimColor = '#fff0d6',
  sssWarmth = 0.18,
  sssColor = '#ff925c',
  bounceWarmth = 0.085,
  bounceColor = '#e6ad7a',
  sunDir = [0.68, 0.62, 0.44],
  vertexColors = false,
  baseColor = '#ffffff',
  map = null,
} = {}) {
  try {
    const usePhysical = clearcoat > 0.001 && typeof THREE.MeshPhysicalNodeMaterial === 'function';
    const MatClass = usePhysical ? THREE.MeshPhysicalNodeMaterial : THREE.MeshStandardNodeMaterial;

    // 1. Clearcoat Layer Energy Calibration + Kulla-Conty rough multi-scatter boost:
    // Prevents clearcoat reflection from darkening peach vinyl skin, and prevents high-roughness
    // cotton/knit fabrics from losing saturation due to single-scatter GGX energy loss.
    const calibratedColor = new THREE.Color(baseColor);
    const clearcoatComp = 1.0 + Math.min(0.45, clearcoat) * 0.14;
    const kullaContyComp = 1.0 + roughness * roughness * (1.0 - metalness) * 0.12;
    if (!map && !vertexColors) {
      calibratedColor.multiplyScalar(Math.min(1.18, clearcoatComp * kullaContyComp));
    }

    const opts = {
      color: calibratedColor,
      vertexColors,
      roughness,
      metalness,
    };
    if (map) opts.map = map;
    if (usePhysical) {
      opts.clearcoat = clearcoat;
      opts.clearcoatRoughness = clearcoatRoughness;
    }
    const mat = new MatClass(opts);

    const rimPower = roughness > 0.6 ? 3.8 : 3.0;
    const key = [rimPower, rimStrength, rimColor, sssWarmth, sssColor, bounceWarmth, bounceColor,
      sunDir[0], sunDir[1], sunDir[2]];
    // Mutable inputs can change between calls even with identical identity.
    const reusable = key.every(v => typeof v === 'string' || Number.isFinite(v));
    if (reusable) {
      const previous = lightExpressions.find(entry => key.every((v, i) => v === entry.key[i]));
      if (previous) {
        mat.emissiveNode = previous.node;
        return mat;
      }
    }

    const nWorld = normalWorld.normalize();
    const viewDir = cameraPosition.sub(positionWorld).normalize();
    const lDir = vec3(sunDir[0], sunDir[1], sunDir[2]).normalize();

    // 2. Soft Fresnel Rim (grazing highlight scaled by smoothness so matte cotton never glows chalky)
    const ndotv = saturate(dot(nWorld, viewDir));
    const rim = pow(float(1.0).sub(ndotv), float(rimPower)).mul(float(rimStrength));
    const rimContrib = color(rimColor).mul(rim);

    // 3. Penner Pre-Integrated SSS Wrap Band (warm translucent scatter across the shadow terminator)
    const ndotl = dot(nWorld, lDir);
    const pennerWrap = smoothstep(float(-0.48), float(0.14), ndotl)
      .mul(float(1.0).sub(smoothstep(float(0.10), float(0.68), ndotl)));
    // Slight grazing boost mimics thin-edge translucency (ears, cheeks, fingers)
    const edgeTrans = float(0.75).add(pow(float(1.0).sub(ndotv), float(2.0)).mul(0.55));
    const sssContrib = color(sssColor).mul(pennerWrap.mul(edgeTrans).mul(float(sssWarmth)));

    // 4. Warm Interior Ground Bounce (simulates golden-hour sunlight bouncing off terrazzo floor into undersides)
    const downFacing = saturate(nWorld.y.negate().mul(0.75).add(0.25));
    const shadowSide = float(1.0).sub(saturate(ndotl));
    const bounceContrib = color(bounceColor).mul(downFacing.mul(shadowSide).mul(float(bounceWarmth)));

    mat.emissiveNode = rimContrib.add(sssContrib).add(bounceContrib);
    if (reusable) {
      if (lightExpressions.length === 8) lightExpressions.shift();
      lightExpressions.push({ key, node: mat.emissiveNode });
    }
    return mat;
  } catch {
    const fallback = {
      color: new THREE.Color(baseColor),
      vertexColors,
      roughness,
      metalness,
    };
    if (map) fallback.map = map;
    return new THREE.MeshStandardMaterial(fallback);
  }
}
