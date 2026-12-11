import { OPS } from './ops.glsl.js';

const vertex = `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0.,1.);}`;
const fragment = recipe => `#version 300 es
precision highp float;
precision highp int;
uniform int uRecipe,uSize,uPass;
uniform sampler2D uHeight;
layout(location=0) out vec4 albedo;
layout(location=1) out vec4 tangentNormal;
layout(location=2) out vec4 orm;
layout(location=3) out vec4 aux;
struct KitSurface { vec3 color; float rough,metal,emissive,normalMul,ao; };
${OPS}
${recipe}
float heightAt(ivec2 p){return texelFetch(uHeight,wrapCell(p,uSize),0).r;}
vec3 srgb(vec3 c){c=clamp(c,0.,1.);return mix(1.055*pow(c,vec3(1./2.4))-.055,c*12.92,lessThanEqual(c,vec3(.0031308)));}
void main(){
  ivec2 px=ivec2(gl_FragCoord.xy);
  if(uPass==0){albedo=kitHeight(gl_FragCoord.xy/float(uSize));return;}
  vec4 detail=texelFetch(uHeight,px,0);
  float l=heightAt(px+ivec2(-1,0)),r=heightAt(px+ivec2(1,0)),d=heightAt(px+ivec2(0,-1)),u=heightAt(px+ivec2(0,1));
  float horizon=0.;
  for(int i=0;i<8;i++){
    float a=float(i)*.78539816;
    ivec2 ray=ivec2(round(vec2(cos(a),sin(a))*float(uSize)*(5./512.)));
    horizon+=max(0.,max(heightAt(px+ray)-detail.r,(heightAt(px+ray*3)-detail.r)*.34));
  }
  float ao=clamp(1.-2.*max((l+r+d+u)*.25-detail.r,0.)-.63*horizon,.22,1.);
  KitSurface s=kitShade(detail,ao);
  vec2 slope=vec2(r-l,u-d)*(float(uSize)*.5);
  vec3 n=normalize(vec3(-slope*s.normalMul,1.));
  albedo=vec4(srgb(s.color),1.);tangentNormal=vec4(n*.5+.5,1.);
  orm=vec4(s.ao>=0.?s.ao:ao,s.rough,s.metal,1.);aux=vec4(detail.r,detail.g,s.emissive,1.);
}`;

let context;
function getContext() {
  if (context || typeof document === 'undefined') return context;
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false });
  if (!gl) return null;
  context = { gl, programs: new Map(), float: !!gl.getExtension('EXT_color_buffer_float') };
  canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); if (context?.gl === gl) context = null; });
  return context;
}

function programFor(gl, programs, source) {
  if (programs.has(source)) return programs.get(source);
  const program = gl.createProgram();
  const shaders = [];
  try {
    for (const [type, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment(source)]]) {
      const shader = gl.createShader(type);
      shaders.push(shader);
      gl.shaderSource(shader, code); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    const uniforms = Object.fromEntries(['uPass', 'uSize', 'uRecipe', 'uHeight'].map(key => [key, gl.getUniformLocation(program, key)]));
    const result = { program, uniforms };
    programs.set(source, result);
    return result;
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  } finally { for (const shader of shaders) gl.deleteShader(shader); }
}

export function bake(recipe, size) {
  const state = getContext();
  if (!state?.float) return null;
  const { gl, programs } = state;
  const { program, uniforms } = programFor(gl, programs, recipe.shader);
  const textures = [], framebuffers = [];
  function target(format, count) {
    const framebuffer = gl.createFramebuffer(); framebuffers.push(framebuffer); gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    const attachments = Array.from({ length: count }, (_, index) => {
      const texture = gl.createTexture(); textures.push(texture); gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, format, size, size);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      const attachment = gl.COLOR_ATTACHMENT0 + index;
      gl.framebufferTexture2D(gl.FRAMEBUFFER, attachment, gl.TEXTURE_2D, texture, 0);
      return attachment;
    });
    gl.drawBuffers(attachments);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('PBR framebuffer incomplete');
  }
  try {
    gl.useProgram(program); gl.activeTexture(gl.TEXTURE0); gl.viewport(0, 0, size, size);
    gl.uniform1i(uniforms.uSize, size); gl.uniform1i(uniforms.uRecipe, recipe.index);
    target(gl.RGBA16F, 1);
    target(gl.RGBA8, 4);
    gl.bindTexture(gl.TEXTURE_2D, textures[1]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffers[0]); gl.uniform1i(uniforms.uPass, 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffers[1]); gl.bindTexture(gl.TEXTURE_2D, textures[0]);
    gl.uniform1i(uniforms.uPass, 1); gl.drawArrays(gl.TRIANGLES, 0, 3);
    const result = { size };
    for (const [index, key] of ['albedo', 'normal', 'orm', 'aux'].entries()) {
      const bytes = new Uint8Array(size * size * 4);
      gl.readBuffer(gl.COLOR_ATTACHMENT0 + index); gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
      result[key] = bytes;
    }
    const error = gl.getError();
    if (error !== gl.NO_ERROR) throw Error(`PBR GL error ${error}: ${recipe.id}`);
    return result;
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindTexture(gl.TEXTURE_2D, null);
    for (const framebuffer of framebuffers) gl.deleteFramebuffer(framebuffer);
    for (const texture of textures) gl.deleteTexture(texture);
  }
}
