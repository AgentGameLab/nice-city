// mama@b14f63a.
export const house = `
vec4 kitHeight(vec2 p) {
    float n=fbm(p,12), h=.5, m=0.0, s=0.0;
    if(uRecipe<=1) {
      vec2 c=chips(p);
      m=1.0-smoothstep(.25,.49,c.x);
      s=1.0-smoothstep(.003,.007,masonry(p,vec2(uRecipe==0?1.0:4.0),0.0));
      n=c.y;
      h+=m*.025-s*.025;
    } else if(uRecipe<=3) {
      h+=(fbm(p*vec2(1,4),8)-.5)*.075+(n-.5)*.035;
    } else if(uRecipe==4 || uRecipe==8) {
      m=.5+.5*sin(6.283185*(p.x*26.0+fbm(p*vec2(3,1),7)*1.45));
      s=1.0-smoothstep(.002,.005,masonry(p,vec2(6,2),.5));
      h+=m*.010-(uRecipe==8?s*.031:0.0);
    } else if(uRecipe==5) {
      m=smoothstep(.78,.88,noiseP(p,36))*smoothstep(.54,.72,n);
      h-=m*.11;
    } else if(uRecipe==6) {
      vec2 w=p*6.283185*196.0;
      h+=.014*(sin(w.x)*(.6+.4*cos(w.y*.5))+sin(w.y)*(.6-.4*cos(w.x*.5)));
    } else {
      h+=.019*sin(p.x*6.283185*164.0+fbm(p,22)*2.0);
    }
  return vec4(h,m,s,n);
}
KitSurface kitShade(vec4 detail, float aoIn) {
  float m=detail.g, s=detail.b, n=detail.a;
  vec3 color=vec3(.96,.94,.89);
  float rough=.9, metal=0.0;
  if(uRecipe<=1) {
    vec3 ash=n<.21?vec3(.40,.37,.33):n<.40?vec3(.90,.87,.80):n<.58?vec3(.63,.41,.34):n<.74?vec3(.50,.51,.43):vec3(.78,.70,.59);
    color=mix(uRecipe==0?vec3(.75,.69,.60):vec3(.86,.85,.79),ash,m*(uRecipe==0?.92:.22));
    color=mix(color,uRecipe==0?vec3(.63,.46,.23):vec3(.57,.54,.46),s);
    rough=mix(mix(.4,.25,m),uRecipe==0?.32:.76,s);
    metal=uRecipe==0?s:0.0;
  } else if(uRecipe<=3) {
    color*=.89+.11*n;
    rough=uRecipe==2?.9:mix(.35,.45,n);
  } else if(uRecipe==4 || uRecipe==8) {
    color=(uRecipe==4?vec3(.97,.89,.79):vec3(.76,.42,.34))*(.87+.085*m+.045*n);
    if(uRecipe==8) color*=1.0-s*.39;
    rough=mix(.31,.49,n);
  } else if(uRecipe==5) {
    color=mix(vec3(.99,.97,.93),vec3(.14,.12,.10),m);
    rough=mix(mix(.08,.15,n),.55,m);
    metal=m;
  } else if(uRecipe==6) {
    color*=.92+.08*n;
    rough=mix(.85,.95,n);
  } else {
    color*=.91+.09*n;
    rough=mix(.25,.40,n);
    metal=1.0;
  }
  return KitSurface(pow(color,vec3(2.2)),rough,metal,0.,.013,-1.);
}
`;
