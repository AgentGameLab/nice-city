// Times are seconds. Each key is [time, eye in m, focal point in m, vertical FOV in degrees].
const shots=[
 [[0,-35.85,7.52,12.19,-5.65,5.11,5.1,43],[2.45,-28.33,6.6,10.73,-7.05,5.2,6.92,43],
  [5.31,-20.71,4.83,7.77,-8.16,4.86,7.24,43],[8,-14.85,4.23,5.21,-8.4,5.04,6.21,43]],
 [[8,2.5,5.1,23.62,5.36,5.009,20.98,35],[11,4.56,5.24,22.41,5.24,4.985,21.16,34],[14,6.69,5.55,22.23,7.57,5.61,15.47,45]],
 // Walk to the crown and lean on the upstream rail. Resume below
 // the arch on the far bank, at a normal pace through the door.
 [[14,8.45,5.867,14.51,5.42,6.34,1.44,46],[15.27,7.996,6.1,12.69,5.73,6.39,.22,46],
  [16.51,7.27,6.33,10.964,3.58,5.807,3.92,46],[17.64,6.68,6.382,9.336,2.31,5.388,4.73,46],
  [18.32,6.456,6.274,8.828,-.211,4.635,5.591,46],[18.94,6.362,6.211,8.796,-3.56,4.582,5.797,46],
  [19.5,6.38,6.245,8.769,-5.32,4.57,5.913,46]],
 [[19.5,7.005,6.148,3.693,8.51,6.62,-3.974,44],[20.904,7.356,5.785,1.493,8.04,6.286,-4.93,44],
  [22.34,8.013,5.585,-.601,7.664,5.724,-5.28,44],[23.53,8.359,5.604,-2.426,7.937,5.397,-7.373,44],
  [24.468,8.438,5.488,-3.833,8.253,5.359,-9.516,44],[25.196,8.234,5.509,-4.776,7.856,5.341,-9.826,44],
  [26,7.985,5.494,-5.739,6.397,5.172,-9.264,44]],
 [[26,7.37,5.43,-6.59,5.85,5.21,-8.27,38],[28.38,6.91,5.58,-7.23,5.965,5.116,-8.011,37],[30,6.95,5.66,-7.64,5.958,5.1,-8.034,37]],
 // Start on the sill, then let the clockwork draw the operator's eye.
 [[30,6.853,5.234,-7.925,7.743,5.172,-10.155,38],[30.94,7.093,5.282,-8.176,7.826,5.197,-10.214,38],
  [31.69,7.217,5.376,-8.371,7.971,5.254,-10.284,38],[32.245,7.395,5.452,-8.563,8.184,5.478,-10.389,38],
  [32.785,7.505,5.515,-8.579,8.226,5.462,-10.385,38],[33.8,7.598,5.493,-8.54,8.144,5.351,-10.366,38]],
 [[33.8,8.01,5.46,-7.52,10.95,4.99,-6.91,40],[36,9.13,5.15,-6.33,10.97,4.93,-6.9,38]],
 // Follow the grade underfoot. The camera settles at the edge of
 // the working stall while the operator looks to the shelves.
 [[36,23.646,4.608,14.43,24.28,3.391,8.14,47],[37.13,23.583,3.834,13.08,23.74,2.885,6.61,47],
  [38.27,23.541,3.105,11.686,23.93,2.888,5.677,47],[39.56,23.814,2.927,9.961,24.92,2.896,5.3,47],
  [40.55,24.087,2.964,8.74,26.211,2.751,5.468,47],[41.733,24.819,2.985,7.435,27.5,2.793,6.073,47],
  [42.44,25.102,2.832,6.969,27.471,2.646,6.195,47],[43,25.177,2.793,6.931,27.314,2.495,6.299,47]],
 // Keep a common bank behind the lens. Let the crossing overtake the
 // observer, then pick up the bow from the next landing downstream.
 [[43,21.655,4.49,9.478,24.103,3.907,12.806,53],[44.314,21.706,4.508,9.554,24.046,3.848,12.315,53],
  [45.48,21.708,4.425,9.675,23.989,3.734,10.969,53],[46.25,21.624,4.448,9.691,24.053,3.707,10.174,53]],
 [[46.25,21.148,4.732,5.548,24.004,3.963,9.217,52],[47.45,21.317,4.658,5.701,24.115,3.607,7.413,52],
  [48.36,21.376,4.599,5.803,23.937,3.611,6.039,52],[49,21.425,4.671,5.788,24.083,3.689,5.415,52]],
 [[49,13.75,5.49,22.45,10.89,5.26,20.1,42],[52.1,10.8,5.94,23.91,10.74,5.41,19.98,43],[55,6.23,6.37,24.7,7.29,9.04,11.68,56]],
 [[55,8.38,7.3,16.1,6.1,9.9,1.1,53],[57.25,10,10.2,19.04,7.36,12.1,1.52,55],[60,13.13,13.8,24.5,7.32,13.23,-3.67,52]]
];
function at(t,lens) {
 const keys=shots.find(s=>t<s.at(-1)[0])||shots.at(-1);
 const seconds=t;
 const i=t>=keys.at(-1)[0]?keys.length-1:Math.max(1,keys.findIndex(k=>k[0]>t));
 const a=keys[i-1],b=keys[i],p=keys[i-2]||a,n=keys[i+1]||b;
 const d=b[0]-a[0],r=(t-a[0])/d,s=r*r,u=s*r;
 const v=a.map((x,j)=>(2*u-3*s+1)*x+(u-2*s+r)*d*(b[j]-p[j])/(b[0]-p[0])+
   (3*s-2*u)*b[j]+(u-s)*d*(n[j]-x)/(n[0]-a[0]));
 // Footfalls follow distance covered. Shorter strides on the steep
 // slip, with the operator looking into a turn before stepping into it.
 if(seconds>=14&&seconds<26||seconds>=36&&seconds<43){
    const ramp=t>=36;
    const landing=t>=19.5 && !ramp;
    const travel=(ramp?14.43:landing?3.693:14.51)-v[3];
    const stride=ramp?1.242:landing?1.534:1.596;
    const cadence=travel*2*Math.PI/stride;
    const a=cadence+.18*Math.sin(3.62*seconds)+.14*Math.sin(1.87*seconds+.52);
    const stopping=ramp?42.58:landing?26.38:18.535;
    const end=Math.max(0,Math.min(1,(stopping-seconds)*1.618));
    const plant=(.9+.17*Math.sin(seconds*1.23)+.13*Math.cos(2.17*seconds))*end;
    const shoulder=.021*Math.sin(3.73*seconds)+.025*plant*Math.sin(a+.25);
    const dip=-plant*((ramp?.057:.046)*Math.cos(a*2)+.011*Math.cos(a*4)+.013*Math.sin(a));
    const lateral=plant*(.052*Math.cos(a)+.009*Math.sin(a*2.1));
    v[1]+=lateral+shoulder;
    v[2]+=dip;
    v[3]+=.017*Math.sin(a*2-.51);
    const depth=Math.hypot(v[4]-v[1],v[6]-v[3]);
    v[4]+=.37*lateral+shoulder+depth*(.0115*plant*Math.sin(a-.72)+.0064*Math.sin(seconds*2.68));
    v[5]+=dip*.47+depth*(plant*(.008*Math.sin(a*2-.3)+.0027*Math.sin(a*4-.7))+.0082*Math.cos(seconds*2.09));
    // The head carries past a braking foot. Absorb the heel strike and
    // settle without restarting a walking cycle during a pause.
    const absorb=(time,amount,sign)=>{
      const u=seconds-time;
      if(u<=0||u>=1.48)return;
      const drift=Math.sin(9.63*u)*Math.exp(-3.81*u)*(1-u/1.48);
      const recoil=Math.sin(7.28*u)*Math.exp(-3.56*u)*(1-u/1.48);
      v[2]-=amount*.114*drift;
      v[3]-=amount*.098*recoil;
      v[5]-=depth*.054*amount*drift;
      v[4]+=depth*.073*amount*sign*recoil;
      if(lens)lens.check=sign*amount*.039*recoil;
    };
    if(ramp){
      absorb(38.612,.87,-1);absorb(40.626,.52,1);absorb(42.053,1.14,1);
    }else{
      absorb(17.922,.95,-1);absorb(20.31,.32,1);absorb(24.129,.7,-1);
    }
    if(lens){
      // Load the downhill shoulder, then unwind into the look to the right.
      // Alternating weights follow the planted feet, including at a stop.
      const lean=ramp?-.026*Math.exp(-(((seconds-40.87)/.7)**2)):
        .028*Math.exp(-(((seconds-18.45)/.73)**2))-.009*Math.exp(-(((seconds-24.81)/.67)**2));
      lens.roll=lean+(lens.check||0)+plant*((ramp?.014:.008)*Math.sin(a-.57)
        +.0036*Math.sin(2*a-.13)+.0041*Math.sin(seconds*2.31));
    }
 }
 if(t>=26&&t<36){
    const breath=.017*Math.sin(2.387*t)+.011*Math.sin(1.12*t);
    v[1]+=breath+.0037*Math.sin(t*6.78);
    v[2]+=.012*Math.cos(t*2.32);
    v[3]+=.014*Math.cos(t*1.89+.36);
    v[4]+=.011*Math.sin(t*3.761)+.004*Math.cos(t*7.38);
    v[5]+=.016*Math.sin(t*2.81)+.003*Math.cos(t*8.66);
    if(lens)lens.roll=-.005+.008*Math.sin(t*1.921)+.002*Math.sin(t*5.221);
 }
 if(seconds>=43&&seconds<49){
    v[2]+=.012*Math.sin((t-43)*2.3)+.007*Math.cos(3.16*t);
    v[4]+=.038*Math.sin(t*2.09);
    v[5]+=.031*Math.cos(t*1.87);
    if(lens)lens.roll=.013*Math.sin(2.3*t)+.007*Math.cos(t*3.16);
 }
 const distance=Math.hypot(v[4]-v[1],v[5]-v[2],v[6]-v[3]);
 v[4]+=distance*(.00156*Math.sin(t*3.61)+.00078*Math.cos(t*7.93));
 v[5]+=distance*(.00118*Math.cos(t*2.71)+.00065*Math.sin(t*5.94));
 return [v.slice(1,4),v.slice(4,7),v[7]];
}
module.exports={shots,at};
