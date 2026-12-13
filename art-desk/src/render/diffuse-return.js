import { Fn, float, vec2, vec3, vec4, uniform, max, dot, length, screenUV, smoothstep,
  getViewPosition, getNormalFromDepth, interleavedGradientNoise, screenCoordinate, sin, cos } from 'three/tsl';

// One bounded near-field bounce. Gather incident colour from the original
// linear radiance, before optics. Never exchange light across a sky edge.
// The world-space probe in each building covers off-screen sky occlusion.
export function diffuseReturn(camera,scenePass,base) {
  const depth=scenePass.getTextureNode('depth');
  const source=scenePass.getTextureNode('output');
  const inverse=uniform(camera.projectionMatrixInverse);
  const view=q=>getViewPosition(q,depth.sample(q).r,inverse);
  return Fn(()=>{
    const p=view(screenUV).toConst();
    const normal=getNormalFromDepth(screenUV,depth.value,inverse).toConst();
    const perspective=vec2(inverse.element(0).x,inverse.element(1).y);
    const scale=vec2(.5).div(perspective.mul(max(1.2,p.z.negate()))).toConst();
    const phase=interleavedGradientNoise(screenCoordinate).mul(6.283185).toConst();
    const bounce=vec3(0).toVar(), weight=float(0).toVar();
    // Radial spacing biases the estimator towards small props. Tangential
    // surfaces exchange no light. The 6 mm offset rejects depth quantisation.
    const n=14;
    for(let i=0;i<n;i++) {
      const r=.058+1.34*((i+.5)/n)**1.78;
      const a=phase.add(i*2.39996323);
      const q=screenUV.add(vec2(cos(a),sin(a)).mul(scale).mul(r)).clamp(.002,.998).toConst();
      const ray=view(q).sub(p).toConst();
      const dist=length(ray).max(.006).toConst();
      const receive=dot(ray,normal).sub(.006).div(dist).clamp(0,1);
      const falloff=smoothstep(r*1.26,r*3+.24,dist).oneMinus();
      const w=receive.mul(falloff).div(n).toConst();
      weight.addAssign(w);
      bounce.addAssign(source.sample(q).rgb.min(1.8).mul(w));
    }
    const fade=smoothstep(9,28,p.z.negate()).oneMinus();
    const reflection=bounce.mul(.34).mul(fade);
    const transmitted=base.rgb.mul(weight.mul(fade).mul(.67).oneMinus());
    return vec4(transmitted.add(reflection.mul(base.rgb.min(.48).add(.044).sqrt())),base.a);
  })();
}
