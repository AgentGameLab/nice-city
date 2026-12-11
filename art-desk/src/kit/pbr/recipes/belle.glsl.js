// prince@f78ecc9.
export const belle = `
struct Surface { vec3 color; float h; float ao; float rough; float metal; float pattern; };
float relief(vec2 uv) {
  vec2 p=fract(uv*vec2(2.,2.))-.5;
  float r=length(p*vec2(1.,.83));
  float curl=atan(p.y,p.x)+21.*r;
  float stem=exp(-18.*abs(sin(curl)))*(1.-smoothstep(.14,.48,r));
  float acanthus=pow(.5+.5*cos(7.*curl),4.)*exp(-52.*abs(r-.22));
  vec2 q=vec2(fract(uv.x*8.)-.5,abs(p.y)-.395);
  float egg=exp(-45.*abs(length(q*vec2(.48,1.))-.061));
  float dart=exp(-80.*abs(abs(q.x)-.42+abs(q.y)*1.7));
  return clamp(stem*.75+acanthus*.6+(egg*.65+dart*.38)*smoothstep(.30,.36,abs(p.y)),0.,1.);
}
Surface recipe(vec2 uv, int id) {
  float n=fbm(uv,7), fine=noiseP(uv,151);
  if(id==0){
    vec2 c=cellsBelle(uv,15);
    float grout=smoothstep(.014,.105,c.y-c.x);
    float water=smoothstep(.48,.64,fbm(uv,3));
    float crown=grout*(.55+.45*(1.-smoothstep(.13,.71,c.x)));
    return Surface(mix(vec3(.040,.046,.051),vec3(.16,.174,.181)*(n+.55),grout)*.55*(1.-.24*water),
      mix(crown*.74+fine*.022,.28,water),mix(.59,1.,grout+water*(1.-grout)),
      mix(mix(.35,.50,n),mix(.05,.12,n),water),0.,water);
  }
  if(id==1){
    float flow=6.283185*(uv.x*2.+uv.y*3.+fbm(uv,5)*1.8);
    float vein=exp(-abs(sin(flow))*12.)*(.35+.65*n);
    float hair=exp(-abs(sin(flow*2.+n*5.))*30.);
    return Surface(mix(vec3(.79,.76,.69),vec3(.37,.39,.40),vein*.65+hair*.10)*(.87+.13*n),
      .42+.012*n-.018*vein,.96,mix(.22,.48,n)+vein*.07,0.,vein);
  }
  if(id==2){
    float h=relief(uv);
    float gild=smoothstep(.11,.48,h);
    return Surface(mix(vec3(.13,.033,.013),vec3(.82,.50,.19),gild)*(.92+.08*fine),
      h*.59+fine*.005,mix(.66,1.,gild),mix(.45,.18,gild),gild,h);
  }
  if(id==3){
    float damask=smoothstep(.08,.48,relief(uv));
    float pile=sin(uv.x*6.283185*143.)*sin(uv.y*6.283185*173.);
    return Surface(vec3(.012,.027,.064)*(.94+.10*n+.09*damask),.42+.009*pile,.96,mix(.91,.57,damask),0.,damask);
  }
  float grain=.5+.5*sin(6.283185*(uv.x*33.+uv.y+fbm(uv*vec2(1.,.25),4)*3.));
  float carved=relief(uv);
  return Surface(mix(vec3(.030,.012,.006),vec3(.17,.072,.028),grain*.65+n*.25),
    .25+carved*.40+grain*.027,mix(.73,1.,carved),mix(.34,.58,grain),0.,carved);
}
vec4 kitHeight(vec2 p) {
  Surface detail=recipe(p,uRecipe);
  return vec4(detail.h,detail.pattern,0.,fbm(p,7));
}
KitSurface kitShade(vec4 detail,float aoIn) {
  Surface surface=recipe(gl_FragCoord.xy/float(uSize),uRecipe);
  float strength=uRecipe==0?12.*(1.-detail.g):uRecipe==2?8.:uRecipe==4?5.:2.;
  return KitSurface(surface.color,surface.rough,surface.metal,0.,strength/512.,surface.ao);
}
`;
