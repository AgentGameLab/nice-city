// Unified WebGPU/WebGL2 RenderPipeline + adaptive shadow/CSM controller (CONTRACT.md §11).
// Supports Low (direct AgX), Medium (Bloom + FXAA + 2-CSM), and High (GTAO + Bloom + FXAA + 3-CSM + optional look/outline).
// Guaranteed driver-safe: any post-FX or CSM failure degrades gracefully to direct AgX forward rendering (never black screen).
import * as THREE from 'three/webgpu';
import {
  pass, renderOutput, uniform, float, vec2, vec3, vec4,
  mix, clamp, length, smoothstep, screenUV, luminance, abs, max,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { outline } from 'three/addons/tsl/display/OutlineNode.js';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';

const LOOK_PRESETS = Object.freeze({
  natural:   { saturation: 1.0,  contrast: 1.0,  tint: [1.0,  1.0,  1.0 ], vignette: 0.0  },
  warm:      { saturation: 1.08, contrast: 1.04, tint: [1.06, 1.0,  0.92], vignette: 0.12 },
  cool:      { saturation: 0.95, contrast: 1.05, tint: [0.93, 0.98, 1.08], vignette: 0.14 },
  cinematic: { saturation: 1.04, contrast: 1.10, tint: [1.03, 0.99, 0.95], vignette: 0.22 },
  stylized:  { saturation: 1.20, contrast: 1.08, tint: [1.02, 1.01, 0.98], vignette: 0.08 },
  noir:      { saturation: 0.12, contrast: 1.22, tint: [0.98, 0.99, 1.04], vignette: 0.32 },
});

function resolveLook(look) {
  if (!look || typeof look !== 'object') {
    return { active: false, saturation: 1, contrast: 1, tint: [1, 1, 1], vignette: 0, outline: null };
  }
  const base = LOOK_PRESETS[look.preset] || LOOK_PRESETS.natural;
  const sat = Number.isFinite(look.saturation) ? look.saturation : base.saturation;
  const con = Number.isFinite(look.contrast) ? look.contrast : base.contrast;
  const vig = Number.isFinite(look.vignette) ? look.vignette : base.vignette;
  let outCfg = null;
  if (look.outline) {
    const o = typeof look.outline === 'object' ? look.outline : {};
    outCfg = {
      thickness: Number.isFinite(o.thickness) ? o.thickness : 1.2,
      strength: Number.isFinite(o.strength) ? o.strength : 0.72,
      color: new THREE.Color(o.color || '#1b1d26'),
    };
  }
  const toneMapping = look.toneMapping === 'neutral' ? 'neutral' : 'agx';
  const active = !!(look.preset && look.preset !== 'natural')
    || Math.abs(sat - 1) > 1e-3
    || Math.abs(con - 1) > 1e-3
    || vig > 1e-3
    || !!outCfg;
  return { active, saturation: sat, contrast: con, tint: base.tint, vignette: vig, outline: outCfg, toneMapping };
}

export function createRenderPipeline(renderer, scene, camera, initialPreset, options = {}) {
  const isWebGPU = !!renderer.backend?.isWebGPUBackend;
  renderer.toneMapping = THREE.AgXToneMapping;

  let currentPreset = initialPreset;
  let currentLook = resolveLook(options.look);
  let pipeline = null;
  let worldPass = null;
  let mode = 'direct';
  let fallbackReason = null;
  let postFxEnabled = true;
  let csmNode = null;
  let activeCsmCascades = 0;

  // Dynamic uniforms for env.look (updated without rebuilding shader graph)
  const uSat = uniform(1.0);
  const uContrast = uniform(1.0);
  const uTint = uniform(new THREE.Color(1, 1, 1));
  const uVignette = uniform(0.0);
  const uOutlineStrength = uniform(0.0);
  const uOutlineColor = uniform(new THREE.Color('#1b1d26'));
  const uInvRes = uniform(new THREE.Vector2(1 / 1280, 1 / 720));

  function syncLookUniforms() {
    uSat.value = currentLook.saturation;
    uContrast.value = currentLook.contrast;
    uTint.value.setRGB(currentLook.tint[0], currentLook.tint[1], currentLook.tint[2]);
    uVignette.value = currentLook.vignette;
    if (currentLook.outline) {
      uOutlineStrength.value = currentLook.outline.strength;
      uOutlineColor.value.copy(currentLook.outline.color);
    } else {
      uOutlineStrength.value = 0.0;
    }
  }

  function applyColorGrade(colorNode) {
    let rgb = colorNode.rgb.mul(uTint);
    const lum = luminance(rgb);
    rgb = mix(vec3(lum, lum, lum), rgb, uSat);
    rgb = max(vec3(0.0, 0.0, 0.0), rgb.sub(0.18).mul(uContrast).add(0.18));
    const vigDist = length(screenUV.sub(0.5));
    const vig = mix(float(1.0), float(1.0).sub(uVignette), smoothstep(0.36, 0.86, vigDist));
    return vec4(rgb.mul(vig), colorNode.a);
  }

  function applyToonDepthOutline(colorNode, depthNode) {
    const px = uInvRes.mul(currentLook.outline?.thickness ?? 1.2);
    const dC = depthNode.sample(screenUV).r;
    const dL = depthNode.sample(screenUV.sub(vec2(px.x, 0.0))).r;
    const dR = depthNode.sample(screenUV.add(vec2(px.x, 0.0))).r;
    const dU = depthNode.sample(screenUV.add(vec2(0.0, px.y))).r;
    const dD = depthNode.sample(screenUV.sub(vec2(0.0, px.y))).r;
    const edge = abs(dL.sub(dR)).add(abs(dU.sub(dD))).add(abs(dC.mul(4.0).sub(dL.add(dR).add(dU).add(dD))));
    const mask = smoothstep(0.0025, 0.014, edge).mul(uOutlineStrength);
    return vec4(mix(colorNode.rgb, uOutlineColor, clamp(mask, 0.0, 0.92)), colorNode.a);
  }

  function disposePipeline() {
    worldPass = null;
    if (pipeline) {
      try { pipeline.dispose?.(); } catch { /* ignore */ }
      pipeline = null;
    }
  }

  function rebuild(preset = currentPreset, look = undefined) {
    currentPreset = preset;
    if (look !== undefined) currentLook = resolveLook(look);
    syncLookUniforms();
    disposePipeline();
    fallbackReason = null;
    renderer.toneMapping = currentLook.toneMapping === 'neutral'
      ? THREE.NeutralToneMapping
      : THREE.AgXToneMapping;

    const RP = THREE.RenderPipeline || THREE.PostProcessing;
    if (!postFxEnabled || !preset?.postFx || !RP || !isWebGPU) {
      mode = 'direct';
      return;
    }

    try {
      const rp = new RP(renderer);
      // WGSL forbids textureGather on texture_depth_multisampled_2d: disable MSAA on scenePass
      // whenever GTAO or depth-edge outline reads depth (FXAA already handles anti-aliasing in post!).
      const needsDepthSample = !!(preset.gtao || (preset.tier === 'high' && currentLook.outline && !options.outlineObjects?.length));
      const scenePass = needsDepthSample ? pass(scene, camera, { samples: 0 }) : pass(scene, camera);
      const sceneColor = scenePass.getTextureNode('output');
      let hdr = sceneColor;

      // Medium & High tiers: Warm-tinted GTAO contact occlusion (Jimenez 2016 horizon-based integral)
      // Uses warm sepia-brown indirect tint (Bent-Normal inspired) instead of dead grey multiplication!
      if (preset.gtao) {
        const sceneDepth = scenePass.getTextureNode('depth');
        const aoPass = ao(sceneDepth, null, camera);
        aoPass.resolutionScale = preset.tier === 'high' ? 0.65 : 0.5;
        if (aoPass.radius?.isNode) aoPass.radius.value = 0.34;
        if (aoPass.scale?.isNode) aoPass.scale.value = 1.28;
        const aoRaw = clamp(aoPass.getTextureNode().r, float(0.0), float(1.0));
        // Warm indirect crevice color (#6e4d3e) so hair curls, chin, apron edges & shoes stay warm and rich
        const warmShadowTint = mix(vec3(0.46, 0.34, 0.28), vec3(1.0, 1.0, 1.0), aoRaw);
        const aoWeight = float(preset.tier === 'high' ? 0.62 : 0.48);
        const aoColorFactor = mix(vec3(1.0, 1.0, 1.0), warmShadowTint, aoWeight);
        hdr = vec4(hdr.rgb.mul(aoColorFactor), hdr.a);
      }

      // Medium & High tiers: HDR Bloom wired directly into outputNode graph (r186 requirement)
      if (preset.bloom) {
        const bloomStrength = preset.tier === 'high' ? 0.26 : 0.22;
        const bloomRadius = preset.tier === 'high' ? 0.48 : 0.42;
        const bloomPass = bloom(hdr, bloomStrength, bloomRadius, 0.92);
        hdr = hdr.add(bloomPass);
      }

      // Optional stylized toon outline pass (High tier only, off by default for v1 backward compat)
      if (preset.tier === 'high' && currentLook.outline) {
        if (Array.isArray(options.outlineObjects) && options.outlineObjects.length > 0) {
          const outlinePass = outline(scene, camera, {
            selectedObjects: options.outlineObjects,
            edgeThickness: float(currentLook.outline.thickness),
            edgeGlow: float(0.0),
          });
          const edgeRgb = outlinePass.visibleEdge.mul(uOutlineColor).mul(uOutlineStrength);
          hdr = vec4(hdr.rgb.add(edgeRgb), hdr.a);
        } else {
          const sceneDepth = scenePass.getTextureNode('depth');
          hdr = applyToonDepthOutline(hdr, sceneDepth);
        }
      }

      // Optional env.look color grading (neutral no-op when env.look unset)
      if (currentLook.active) {
        hdr = applyColorGrade(hdr);
      }

      // FXAA requires sRGB tonemapped input (FXAANode.js contract): disable auto outputColorTransform & invoke renderOutput() before fxaa()
      if (preset.fxaa) {
        rp.outputColorTransform = false;
        const tonemapped = renderOutput(hdr);
        rp.outputNode = fxaa(tonemapped);
      } else {
        rp.outputColorTransform = true;
        rp.outputNode = hdr;
      }

      pipeline = rp;
      worldPass = scenePass;
      mode = preset.tier === 'high' ? 'high-pipeline' : 'medium-pipeline';
    } catch (err) {
      console.warn('[art-desk] RenderPipeline build failed, falling back to direct AgX render:', err);
      fallbackReason = String(err?.message || err);
      disposePipeline();
      mode = 'fallback-direct';
    }
  }

  function configureShadows(sunLight, preset = currentPreset, { sceneRadius = 0 } = {}) {
    if (!sunLight?.shadow) return;
    const size = preset?.shadowSize ?? 1024;
    if (sunLight.shadow.mapSize.width !== size || sunLight.shadow.mapSize.height !== size) {
      sunLight.shadow.mapSize.set(size, size);
      sunLight.shadow.map?.dispose?.();
      sunLight.shadow.map = null;
    }

    // 仅在实测超大开放世界场景（包围半径 >= 35m）时启用多级 CSM；室内小场景始终使用单张紧贴阴影贴图（立降 3x 阴影 Pass！）
    const wantCascades = (sceneRadius >= 35 && isWebGPU && (preset?.csmCascades ?? 0) >= 2) ? preset.csmCascades : 0;
    if (wantCascades === activeCsmCascades) return;

    // Tear down old CSM node safely (use undefined, NOT null, per three.webgpu.js setupShadow check!)
    if (csmNode) {
      try { csmNode.dispose(); } catch { /* ignore */ }
      csmNode = null;
    }
    sunLight.shadow.shadowNode = undefined;
    activeCsmCascades = 0;

    if (wantCascades >= 2) {
      try {
        const node = new CSMShadowNode(sunLight, {
          cascades: wantCascades,
          maxFar: 160,
          mode: 'practical',
          lightMargin: 120,
        });
        node.fade = true;
        sunLight.shadow.shadowNode = node;
        csmNode = node;
        activeCsmCascades = wantCascades;
      } catch (err) {
        console.warn('[art-desk] CSMShadowNode unavailable, using adaptive directional shadow:', err);
        sunLight.shadow.shadowNode = undefined;
        csmNode = null;
        activeCsmCascades = 0;
      }
    }
  }

  function onResize(width, height) {
    const w = Math.max(1, width | 0);
    const h = Math.max(1, height | 0);
    uInvRes.value.set(1 / w, 1 / h);
    if (csmNode && csmNode.camera) {
      try { csmNode.updateFrustums(); } catch { /* ignore */ }
    }
  }

  function setLook(look) {
    const next = resolveLook(look);
    const needsRebuild = (next.active !== currentLook.active)
      || (!!next.outline !== !!currentLook.outline)
      || (next.toneMapping !== currentLook.toneMapping);
    currentLook = next;
    if (needsRebuild) rebuild(currentPreset);
    else syncLookUniforms();
  }

  function setPostFxEnabled(enabled) {
    const next = !!enabled;
    if (next === postFxEnabled) return;
    postFxEnabled = next;
    rebuild(currentPreset);
  }

  function render() {
    if (pipeline) {
      try {
        pipeline.render();
        return;
      } catch (err) {
        console.warn('[art-desk] RenderPipeline runtime error, falling back to direct AgX render:', err);
        fallbackReason = String(err?.message || err);
        disposePipeline();
        mode = 'fallback-direct';
      }
    }
    renderer.render(scene, camera);
  }

  // Prepare hidden actors with the same HDR target, lights and material state
  // as their first visible frame. Three snapshots the render list and context
  // before its first yield. Restore live render state immediately, never after
  // asynchronous GPU compilation (animation continues in the meantime).
  async function warmObject(root) {
    if (!isWebGPU || !root || !renderer.compileAsync) return;
    const target = renderer.getRenderTarget();
    const mrt = renderer.getMRT();
    const visible = root.visible;
    const culled = [];
    try {
      if (worldPass) {
        renderer.setRenderTarget(worldPass.renderTarget);
        renderer.setMRT(worldPass.getMRT());
      }
      root.visible = true;
      root.traverseVisible(o => {
        if (o.frustumCulled) {
          culled.push(o);
          o.frustumCulled = false;
        }
      });
      return renderer.compileAsync(root, camera, scene);
    } finally {
      root.visible = visible;
      for (const object of culled) object.frustumCulled = true;
      renderer.setRenderTarget(target);
      renderer.setMRT(mrt);
    }
  }

  function getInfo() {
    return {
      active: !!pipeline,
      mode,
      postFxEnabled,
      bloom: !!(pipeline && currentPreset?.bloom),
      gtao: !!(pipeline && currentPreset?.gtao),
      fxaa: !!(pipeline && currentPreset?.fxaa),
      outline: !!(pipeline && currentPreset?.tier === 'high' && currentLook.outline),
      csmCascades: activeCsmCascades,
      fallbackReason,
    };
  }

  function dispose() {
    disposePipeline();
    if (csmNode) {
      try { csmNode.dispose(); } catch { /* ignore */ }
      csmNode = null;
    }
  }

  rebuild(initialPreset, options.look);

  return {
    rebuild,
    configureShadows,
    onResize,
    setLook,
    setPostFxEnabled,
    render,
    warmObject,
    getInfo,
    dispose,
  };
}
