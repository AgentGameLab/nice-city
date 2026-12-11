// athenaion-fast@ffa53ea; chips: mama@b14f63a; cellsBelle: prince@f78ecc9.
export const OPS = /* glsl */ `
ivec2 wrapCell(ivec2 p, int n) { return (p % n + n) % n; }
float hash(ivec2 p) {
  uint h = uint(p.x) * 1597334677u ^ uint(p.y) * 3812015801u;
  h = (h ^ (h >> 16u)) * 2246822519u;
  return float(h >> 8u) / 16777216.0;
}
float noiseP(vec2 uv, int n) {
  vec2 p = uv * float(n), f = fract(p);
  ivec2 i = ivec2(floor(p));
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(wrapCell(i,n)),hash(wrapCell(i+ivec2(1,0),n)),f.x),
    mix(hash(wrapCell(i+ivec2(0,1),n)),hash(wrapCell(i+1,n)),f.x),f.y);
}
float fbm(vec2 p, int n) {
  return noiseP(p,n)*0.55 + noiseP(p,n*2)*0.28 + noiseP(p,n*4)*0.12 + noiseP(p,n*8)*0.05;
}
vec2 cells(vec2 uv, int n) {
  vec2 p = uv * float(n);
  ivec2 i = ivec2(floor(p));
  vec2 f = fract(p), result = vec2(8.0);
  for (int y=-1;y<=1;y++) for (int x=-1;x<=1;x++) {
    ivec2 k = ivec2(x,y), id = wrapCell(i+k,n);
    vec2 q = vec2(k) + vec2(hash(id),hash(id+83))*0.8+0.1-f;
    float d = dot(q,q);
    result = d < result.x ? vec2(d,result.x) : vec2(result.x,min(result.y,d));
  }
  return sqrt(result);
}
float segment(vec2 p, vec2 a, vec2 b) {
  vec2 e = b-a;
  return length(p-a-e*clamp(dot(p-a,e)/dot(e,e),0.0,1.0));
}
float meander(vec2 uv) {
  vec2 p = vec2(fract(uv.x*4.0), abs(fract(uv.y*2.0)-0.5)*2.0);
  float d = min(segment(p,vec2(0,.25),vec2(.82,.25)),segment(p,vec2(.82,.25),vec2(.82,.77)));
  d = min(d,segment(p,vec2(.82,.77),vec2(.23,.77)));
  d = min(d,segment(p,vec2(.23,.77),vec2(.23,.48)));
  return min(d,min(segment(p,vec2(.23,.48),vec2(.59,.48)),segment(p,vec2(.99,.25),vec2(1.0,.25))));
}
float masonry(vec2 uv, vec2 size, float stagger) {
  vec2 p = uv*size;
  p.x += mod(floor(p.y),2.0)*stagger;
  vec2 d = (0.5-abs(fract(p)-0.5))/size;
  return min(d.x,d.y);
}
float mosaic(vec2 uv) { return masonry(uv,vec2(32.0),0.0); }
float scallop(vec2 uv) {
  vec2 p = uv*vec2(8.0,12.0);
  const float radius = .63;
  const float endY = .384057287;
  float d = 2.0;
  for (int row=-1; row<=1; row++) {
    float y = floor(p.y)+float(row);
    vec2 q = vec2(abs(fract(p.x+mod(y,2.0)*.5)-.5),p.y-y);
    float lengthQ = length(q);
    float arc = q.y >= (endY/radius)*lengthQ ? abs(lengthQ-radius) : length(q-vec2(.5,endY));
    d = min(d,arc);
  }
  return d;
}
float rivet(vec2 uv) { return length(fract(uv*vec2(12.0,4.0))-.5)-.12; }
float rune(vec2 uv) {
  vec2 q = fract(uv)*vec2(1.0,3.0);
  vec2 p = fract(q);
  float row = floor(q.y);
  float d = segment(p,vec2(.50,.21),vec2(.50,.80));
  d = min(d,segment(p,vec2(.50,.77),vec2(.25,.52+row*.075)));
  d = min(d,segment(p,vec2(.50,.54),vec2(.74,.72-row*.11)));
  return min(d,segment(p,vec2(.50,.35),vec2(.67,.24+row*.1)));
}
float chisel(vec2 p) {
  float pits = 1.0-smoothstep(.025,.13,cells(p,39).x);
  float teeth = pow(.5+.5*cos(6.283185*(p.y*91.0+p.x*17.0)),12.0);
  return pits*.6+teeth*smoothstep(.56,.7,noiseP(p,19))*.4;
}
float hammer(vec2 p) { return 1.0-smoothstep(.03,.42,cells(p,32).x); }
float cracks(vec2 p) { vec2 c = cells(p,8); return 1.0-smoothstep(.007,.055,c.y-c.x); }
float veins(vec2 p) {
  float wave = sin(6.283185*(p.x*3.0+p.y*2.0+fbm(p,5)*1.45));
  return exp(-abs(wave)*8.0);
}
vec2 chips(vec2 uv) {
  vec2 p = uv * 68.0, f = fract(p);
  ivec2 i = ivec2(floor(p));
  vec2 hit = vec2(8.0,0.0);
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++) {
    ivec2 k=ivec2(x,y), id=wrapCell(i+k,68);
    vec2 q=vec2(k)+vec2(hash(id),hash(id+83))*.8+.1-f;
    float d=(abs(q.x+.32*q.y)+abs(q.y-.45*q.x))*(.85+hash(id+23)*.68);
    if(d<hit.x) hit=vec2(d,hash(id+43));
  }
  return hit;
}
vec2 cellsBelle(vec2 uv, int n) {
  vec2 p=uv*float(n), f=fract(p), result=vec2(8.);
  ivec2 i=ivec2(floor(p));
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    ivec2 k=ivec2(x,y), id=wrapCell(i+k,n);
    vec2 q=vec2(k)+vec2(hash(id),hash(id+83))*.66+.17-f;
    float d=dot(q,q);
    result=d<result.x?vec2(d,result.x):vec2(result.x,min(result.y,d));
  }
  return sqrt(result);
}
`;
