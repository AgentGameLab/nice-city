// Unified WebGPU/WebGL2 RenderPipeline + adaptive shadow/CSM controller (CONTRACT.md §11).
// Supports Low (direct AgX), Medium (Bloom + FXAA + 2-CSM), and High (GTAO + Bloom + FXAA + 3-CSM + optional look/outline).
// Guaranteed driver-safe: any post-FX or CSM failure degrades gracefully to direct AgX forward rendering (never black screen).
import { diffuseReturn } from './diffuse-return.js';
import * as THREE from 'three/webgpu';
import {
  pass, renderOutput, rtt, convertToTexture, uniform, float, vec2, vec3, vec4,
  mix, clamp, length, smoothstep, screenUV, screenCoordinate, interleavedGradientNoise, luminance, abs, max,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { outline } from 'three/addons/tsl/display/OutlineNode.js';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { compileInContext } from './prewarm.js';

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
  return { coastal:look.coastal===true, active, saturation: sat, contrast: con, tint: base.tint, vignette: vig, outline: outCfg, toneMapping };
}

export function createRenderPipeline(renderer, scene, camera, initialPreset, options = {}) {
  const isWebGPU = !!renderer.backend?.isWebGPUBackend;
  renderer.toneMapping = THREE.AgXToneMapping;

  let currentPreset = initialPreset;
  let currentLook = resolveLook(options.look);
  let pipeline = null;
  let worldPass = null;
  const ownedPasses = [];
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
  const uOptics = uniform(new THREE.Vector2(0,0));
  let lensEnabled = false;
  const previousView=new THREE.Matrix4(), frameTransform=uniform(new THREE.Matrix4());
  const previousEye=new THREE.Vector3(), previousRotation=new THREE.Quaternion();
  const sensorPhase=uniform(0);
  let exposed=false;
  function meterShutter(){
    camera.updateMatrixWorld();
    const moved=previousEye.distanceTo(camera.position);
    const turn=previousRotation.angleTo(camera.quaternion);
    const m=frameTransform.value;
    if(!exposed||turn>.12||moved>.36)m.identity();
    else m.copy(previousView).multiply(camera.matrixWorld).multiply(camera.projectionMatrixInverse);
    previousView.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    previousEye.copy(camera.position);
    previousRotation.copy(camera.quaternion);
    exposed=true;
  }

  // Thin lens on a 24 mm tall sensor. The circle of confusion is measured
  // in viewport heights. Only compile the gather for optical capture.
  function setLens(focus=0, fStop=0) {
    const active = fStop >= 1 && Number.isFinite(fStop) && focus > .15;
    if(active) {
      const focal=.012/Math.tan(camera.fov*Math.PI/360);
      uOptics.value.set(1/focus, Math.min(.026, focal*focal/(.048*fStop*(1-focal/focus))));
    }
    if(active!==lensEnabled) {
      lensEnabled=active;
      exposed=false;
      rebuild();
    }
  }
  function defocus(color,viewZ,depth) {
    const invDepth = float(1).div(max(.15,viewZ.negate()));
    const coc = clamp(abs(invDepth.sub(uOptics.x)).mul(uOptics.y),0,.006);
    const aspect = vec2(uInvRes.x.div(uInvRes.y),1);
    const radius = aspect.mul(coc);
    // Reproject each visible world point during the exposure. A cut
    // invalidates the previous matrix. No previous colour frame is reused.
    const xy=screenUV.mul(vec2(2,-2)).add(vec2(-1,1));
    const projected=frameTransform.mul(vec4(xy,depth.r,1));
    const shift=projected.xy.div(projected.w.max(.01)).sub(xy).mul(vec2(.5,-.5));
    // Retain the normal shutter on slow tracks. Bound the length of
    // a fast foreground streak in sensor heights, independent of aspect
    // ratio. Hard cuts already reset the camera transform.
    const travel=length(shift.div(aspect)).mul(.46/.004);
    const path=shift.div(travel.mul(travel).add(1).sqrt());
    const near=uniform('float').onRenderUpdate(()=>camera.near);
    // A defocused edge covers rays on BOTH sides of its silhouette. Find
    // nearby foreground pupils, then validate each ray at its own depth.
    // A focused edge must still occlude a defocused background.
    const nearDisc=z=>clamp(z.sub(uOptics.x).mul(uOptics.y),0,.006);
    const dioptres=q=>depth.sample(q).r.oneMinus().div(near);
    let spread=coc;
    for(let i=0;i<8;i++){
      const a=i*Math.PI/4;
      const unit=aspect.mul(vec2(Math.cos(a),Math.sin(a)));
      for(const range of [.0013,.00465]){
        const other=nearDisc(dioptres(screenUV.add(unit.mul(range))));
        spread=max(spread,other.mul(smoothstep(range*.42,range,other)));
      }
    }
    const reach=aspect.mul(spread);
    let sum=color.rgb,total=float(1);
    // Decorrelate neighbouring aperture taps. Reusing one spiral for
    // the whole sensor prints identical displaced copies of backlit
    // edges into every large blur disc, especially during a pan.
    // The orientation is fixed on the sensor between exposures.
    const angle=interleavedGradientNoise(screenCoordinate).mul(2*Math.PI);
    const axis=vec2(angle.cos(),angle.sin());
    const tangent=vec2(axis.y.negate(),axis.x);
    const jitter=interleavedGradientNoise(screenCoordinate.yx.add(15.74));
    const samples=32;
    for(let i=1;i<=samples;i++){
      const a=i*2.39996323,r=Math.sqrt((i-.5)/samples);
      const offset=axis.mul(Math.cos(a)*r).add(tangent.mul(Math.sin(a)*r));
      const shutter=jitter.add((i*13)%samples).div(samples).sub(.5);
      const centre=screenUV.add(path.mul(shutter.mul(.46)));
      const wide=centre.add(offset.mul(reach));
      const zWide=dioptres(wide);
      const cover=smoothstep(-.00022,.00011,nearDisc(zWide).sub(spread.mul(r)))
        .mul(smoothstep(.034,.21,zWide.sub(invDepth)));
      const uv=mix(centre.add(offset.mul(radius)),wide,cover);
      const z=dioptres(uv);
      const outside=smoothstep(.00003,.00027,coc.mul(r).sub(nearDisc(z)));
      const keep=smoothstep(.034,.23,z.sub(invDepth)).mul(outside).oneMinus();
      total=total.add(keep);
      sum=sum.add(color.sample(uv).rgb.mul(keep));
    }
    return vec4(sum.div(total),color.a);
  }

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
      pipeline.dispose();
      pipeline = null;
    }
    // RenderPipeline.dispose() only releases the final quad. Pass targets,
    // including the texture FXAA allocates for a tone-mapped input, are ours.
    while (ownedPasses.length) ownedPasses.pop().dispose();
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
      const rp = pipeline = new RP(renderer);
      // WGSL forbids textureGather on texture_depth_multisampled_2d: disable MSAA on scenePass
      // whenever GTAO or depth-edge outline reads depth (FXAA already handles anti-aliasing in post!).
      const needsDepthSample = !!(preset.gtao || (preset.tier === 'high' && currentLook.outline && !options.outlineObjects?.length));
      const scenePass = needsDepthSample ? pass(scene, camera, { samples: 0 }) : pass(scene, camera);
      ownedPasses.push(scenePass);
      const sceneColor = scenePass.getTextureNode('output');
      let hdr = sceneColor;

      // Grounded feet and furniture at street level. The occluded area
      // keeps a small amount of cool sky fill instead of the warm key.
      if (preset.gtao) {
        const sceneDepth = scenePass.getTextureNode('depth');
        const aoPass = ao(sceneDepth, null, camera);
        ownedPasses.push(aoPass);
        aoPass.resolutionScale = preset.tier === 'high' ? 0.65 : 0.5;
        aoPass.radius.value = currentLook.coastal ? 0.34 : 0.46;
        aoPass.scale.value = currentLook.coastal ? 1.82 : 1.47;
        aoPass.thickness.value = 0.70;
        const mask = aoPass.getTextureNode();
        const center = mask.r;
        // Bilinear taps soften dither. Constrain the result to the centre
        // sample near silhouettes so the sky cannot bleed into dark edges.
        const dx = uInvRes.x.mul(1.50), dy = uInvRes.y.mul(1.50);
        const neighbours = mask.sample(screenUV.add(vec2(dx, dy))).r
          .add(mask.sample(screenUV.sub(vec2(dx, dy))).r)
          .add(mask.sample(screenUV.add(vec2(dx, dy.negate()))).r)
          .add(mask.sample(screenUV.add(vec2(dx.negate(), dy))).r);
        const aoRaw = clamp(neighbours.add(center.mul(2)).div(6), center.sub(0.12), center.add(0.12));
        const shadowTint = mix(vec3(0.10, 0.15, 0.26), vec3(1.0), aoRaw);
        // Sub-pixel AO kernels along a grazing plane turn quantised depth into
        // horizon stripes. Fade contact occlusion before it darkens the fog.
        const distance = scenePass.getViewZNode().negate();
        const aoWeight = float(preset.tier === 'high' ? 0.93 : 0.78)
          .mul(float(1).sub(smoothstep(9, 33, distance)));
        // Contact occlusion describes the skylight part of a surface.
        // In a linear HDR frame it cannot extinguish an entire luminous
        // volume just because a mortar seam lies behind the flame.
        const bounceShare = currentLook.coastal
          ? float(.24).div(max(luminance(hdr.rgb), .24)) : float(1);
        const aoColorFactor = mix(vec3(1.0), shadowTint, aoWeight.mul(bounceShare));
        hdr = vec4(hdr.rgb.mul(aoColorFactor), hdr.a);
        if(currentLook.coastal && preset.tier==='high')hdr=diffuseReturn(camera,scenePass,hdr);
        // Integrate occlusion and bounce before the lens. Otherwise sharp
        // contact contours are printed back over already defocused surfaces.
        if(lensEnabled){
          const radiance=convertToTexture(hdr);
          ownedPasses.push(radiance);
          hdr=defocus(radiance,scenePass.getViewZNode(),sceneDepth);
        }
      }

      // Medium & High tiers: HDR Bloom wired directly into outputNode graph (r186 requirement)
      if (preset.bloom) {
        const bloomStrength = currentLook.coastal ? 0.104 : preset.tier === 'high' ? 0.26 : 0.22;
        const bloomRadius = preset.tier === 'high' ? 0.48 : 0.42;
        const bloomPass = bloom(hdr, bloomStrength, bloomRadius, currentLook.coastal ? 1.28 : 0.92);
        ownedPasses.push(bloomPass);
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
          ownedPasses.push(outlinePass);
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
        // FXAA reads only colour from this full-screen pass. Keep the scene depth for AO/outline.
        const antiAlias = fxaa(rtt(tonemapped, null, null, { depthBuffer: false }));
        ownedPasses.push(antiAlias.textureNode, antiAlias);
        if(currentLook.coastal && preset.tier==='high'){
          // Independent sub-code-value noise in the mids and shadow toe.
          const grain=interleavedGradientNoise(screenCoordinate.add(sensorPhase)).sub(.5);
          const energy=smoothstep(.32,.96,luminance(antiAlias.rgb)).oneMinus().mul(.011).add(.004);
          rp.outputNode=vec4(antiAlias.rgb.add(grain.mul(energy)),antiAlias.a);
        }else rp.outputNode = antiAlias;
      } else {
        rp.outputColorTransform = true;
        rp.outputNode = hdr;
      }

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
    if (!sunLight?.shadow) return sunLight;
    const size = preset?.shadowSize ?? 1024;
    // 仅在实测超大开放世界场景（包围半径 >= 35m）时启用多级 CSM；室内小场景始终使用单张紧贴阴影贴图（立降 3x 阴影 Pass！）
    const wantCascades = (sceneRadius >= 35 && isWebGPU && (preset?.csmCascades ?? 0) >= 2) ? preset.csmCascades : 0;
    const resized = sunLight.shadow.mapSize.width !== size || sunLight.shadow.mapSize.height !== size;
    if (wantCascades === activeCsmCascades && !resized) return sunLight;
    // Three's WebGPU light node caches the compiled shadow graph by light
    // identity. Merely unsetting shadowNode keeps rendering all old cascades
    // on low. Replace the graph owner and release the previous maps.
    if (wantCascades !== activeCsmCascades || sunLight.shadow.map) {
      const old = sunLight;
      sunLight = old.clone();
      sunLight.target = old.target;
      old.parent?.add(sunLight);
      old.removeFromParent();
      for (const layer of csmNode?.lights || []) layer.shadow.dispose();
      csmNode?.dispose();
      old.dispose();
    }
    csmNode = null;
    sunLight.shadow.mapSize.set(size, size);
    sunLight.shadow.shadowNode = undefined;
    activeCsmCascades = 0;
    sunLight.shadow.camera.far = Math.max(140, sunLight.shadow.camera.right * 4.5);
    sunLight.shadow.camera.updateProjectionMatrix();

    if (wantCascades >= 2) {
      try {
        // The cloned shadow cameras need room for the caster margin AND
        // the cascades. The single-map near focus only covered the margin.
        sunLight.shadow.camera.far = 360;
        sunLight.shadow.camera.updateProjectionMatrix();
        const node = new CSMShadowNode(sunLight, {
          cascades: wantCascades,
          maxFar: 160,
          mode: 'practical',
          lightMargin: 64,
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
    return sunLight;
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
    const needsRebuild = (next.coastal !== currentLook.coastal) || (next.active !== currentLook.active)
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
        if(lensEnabled)meterShutter();
        sensorPhase.value=(sensorPhase.value+13.37)%1024;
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
  // compileAsync always takes the depth-0 render context, while the world pass
  // renders nested inside the pipeline. Material caches are keyed by context,
  // so compile against the context the live world pass was observed to use
  // (prewarm.js). Unknown or ambiguous state keeps the default behaviour.
  const warmStats = { calls: 0, matched: 0 };
  const canWarm = () => isWebGPU && typeof renderer.compileAsync === 'function';
  async function warmObject(root) {
    if (!canWarm() || !root) return;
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
      const live = renderer.getRenderTarget();
      const result = compileInContext(renderer, live, renderer.getMRT(), () => renderer.compileAsync(root, camera, scene));
      warmStats.calls++;
      if (result.matched) warmStats.matched++;
      const matched = result.matched;
      return result.promise.then(() => ({ matched }));
    } finally {
      root.visible = visible;
      for (const object of culled) object.frustumCulled = true;
      renderer.setRenderTarget(target);
      renderer.setMRT(mrt);
    }
  }

  // Cold start under the opaque loading card: compile the world pass's visible
  // render list concurrently, against the context its first frame will use.
  // With FXAA the nesting is fixed: pipeline quad 0, FXAA input rtt 1, scene 2.
  // Low quality draws directly to the default framebuffer, at depth zero.
  // Culling and visibility are untouched. Live render state is restored before
  // the first await. Resolves to false when skipped.
  const FIRST_VIEW_DEPTH = 2;
  const canWarmFirstView = () => canWarm() && renderer._initialized === true
    && typeof renderer.backend?.device?.createRenderPipelineAsync === 'function';
  async function warmFirstView() {
    if (!canWarmFirstView()) return false;
    const target = renderer.getRenderTarget();
    const mrt = renderer.getMRT();
    if (mode === 'direct' && currentPreset?.tier === 'low' && !currentPreset.postFx && !target && !mrt) {
      await renderer.compileAsync(scene, camera, null, null, { firstView: true, callDepth: 0 });
      return true;
    }
    if (!pipeline || !worldPass || !currentPreset?.fxaa) return false;
    let promise;
    try {
      renderer.setRenderTarget(worldPass.renderTarget);
      renderer.setMRT(worldPass.getMRT());
      promise = renderer.compileAsync(scene, camera, null, null, { firstView: true, callDepth: FIRST_VIEW_DEPTH });
    } finally {
      renderer.setRenderTarget(target);
      renderer.setMRT(mrt);
    }
    await promise;
    return true;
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
    setLook, setLens,
    setPostFxEnabled,
    render,
    warmObject, canWarm, warmFirstView,
    getWarmStats: () => ({ ...warmStats }),
    getInfo,
    // 级联阴影节点（没有级联时为 null），给阴影调度器逐级控制重画
    getCsm: () => csmNode,
    dispose,
  };
}
