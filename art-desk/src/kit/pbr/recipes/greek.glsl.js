// athenaion-fast@ffa53ea.
export const greek = `
vec4 kitHeight(vec2 p) {
    float n = fbm(p,11), h = .5+(n-.5)*.19, mask = 0.0, secondary = 0.0;
    if (uRecipe == 0) {
      mask = 1.0-smoothstep(.001,.006,masonry(p,vec2(2,4),.5));
      secondary = veins(p);
      h += -mask*.22-chisel(p)*.17;
    } else if (uRecipe == 1) {
      float d = meander(p);
      mask = 1.0-smoothstep(.048,.053,d);
      secondary = exp(-pow((d-.067)*68.0,2.0));
      h = .49+mask*.32-secondary*.13-.008*exp(-scallop(p*4.0)*22.0)
        +.0105*sin(30.0*length(sin(p*6.283185))+n*8.0);
    } else if (uRecipe == 2) {
      float pin = rivet(p);
      mask = 1.0-smoothstep(-.055,.015,pin);
      secondary = hammer(p);
      h = .5+mask*.115-.035*exp(-pow((pin-.035)*27.0,2.0))-secondary*.037;
    } else if (uRecipe == 3) {
      mask = cracks(p);
      secondary = smoothstep(.48,.63,n);
      h += secondary*.13-mask*.25-chisel(p)*.23;
    } else if (uRecipe == 4) {
      mask = (1.0-smoothstep(.038,.069,meander(p)))*smoothstep(.26,.46,n);
      secondary = 1.0-smoothstep(.018,.09,scallop(p));
      h += mask*.025-secondary*.23+.05*sin(p.y*6.283185*96.0);
    } else {
      float d = rune(p);
      mask = 1.0-smoothstep(.016,.024,d);
      secondary = 1.0-smoothstep(.026,.049,d);
      h = .51-secondary*.18-cracks(p)*.086-chisel(p)*.19+(fbm(p,67)-.5)*.067;
    }
  return vec4(h,mask,secondary,n);
}
KitSurface kitShade(vec4 detail, float aoIn) {
  float mask=detail.g, secondary=detail.b, n=detail.a;
  float ao=aoIn;
  float rough, metal = 0.0, pore, glow = 0.0, inlay = 0.0;
  vec3 color;
  if (uRecipe == 0) {
    color = mix(vec3(.75,.665,.53),vec3(.37,.32,.25),secondary*.55+mask*.33);
    rough=mix(.36,.77,n); pore=.38;
  } else if (uRecipe == 1) {
    inlay=mask; metal=step(.5,mask);
    color=mix(vec3(.015,.018,.022)*(1.0-secondary*.58),vec3(.80,.52,.18),mask);
    rough=mix(mix(.08,.15,n),.25,mask); pore=.17;
    // Use B as the relief footprint here; it is removed before the emissive stage.
    glow = max(mask,smoothstep(.004,.07,secondary));
  } else if (uRecipe == 2) {
    metal=1.0; inlay=mask;
    color=mix(vec3(.36,.25,.14),vec3(.48,.34,.195),mask);
    rough=mix(.35,.50,clamp(n*.55+secondary*.5,0.0,1.0)); pore=.31;
  } else if (uRecipe == 3) {
    color=mix(vec3(.038,.041,.045),vec3(.095,.147,.046),secondary); rough=mix(.83,.48,secondary); pore=.82;
  } else if (uRecipe == 4) {
    color=mix(vec3(.40,.145,.07),vec3(.075,.18,.21),mask); rough=mix(.72,.35,mask); pore=.56;
  } else {
    inlay=secondary; metal=mask; glow=mask;
    color=mix(vec3(.023,.027,.032)*(1.0-secondary*.48),vec3(.48,.66,.73),mask);
    rough=mix(.79,.28,mask); pore=.48;
  }
  color *= mix(.71,1.16,n)*mix(.66,1.0,ao);
  return KitSurface(clamp(color,.001,.9),rough,metal,glow,.009,-1.0);
}
`;
