// Times are seconds. Each key is [time, eye in m, focal point in m, vertical FOV in degrees].
const shots=[
 [[0,-35.85,7.52,12.19,-5.65,5.11,5.1,43],[2.45,-28.33,6.6,10.73,-7.05,5.2,6.92,43],
  [5.31,-20.71,4.83,7.77,-8.16,4.86,7.24,43],[8,-14.85,4.23,5.21,-8.4,5.04,6.21,43]],
 [[8,2.5,5.1,23.62,5.36,5.009,20.98,35],[11,4.56,5.24,22.41,5.24,4.985,21.16,34],[14,6.69,5.55,22.23,7.57,5.61,15.47,45]],
 [[14,8.66,5.65,15.98,6.07,6.46,.51,45],[15.4,8.44,5.99,13.69,5.39,6.69,1.37,45],
  [17.38,7.46,6.37,9.89,1.02,5.49,2.46,45],[18.43,6.99,6.41,8.27,-.38,5.09,3.08,45],
  [19.74,6.93,6.31,6.44,7.03,6.46,-3.02,45],[21.45,7.76,6.04,2.82,9.19,6.29,-4.27,45],
  [23.54,8.42,5.56,-1.35,7.86,5.36,-6.37,45],[24.69,8.27,5.55,-3.58,7.6,5.39,-9.59,45],
  [26,7.61,5.57,-5.76,6.06,5.1,-9.2,45]],
 [[26,7.37,5.43,-6.59,5.85,5.21,-8.27,38],[28.38,6.91,5.58,-7.23,5.965,5.116,-8.011,37],[30,6.95,5.66,-7.64,5.958,5.1,-8.034,37]],
 [[30,6.69,5.22,-7.85,7.98,5.35,-10.32,38],[31.9,7.26,5.39,-8.33,8.03,5.43,-10.38,39],[33.8,8.24,5.54,-8.56,8.06,5.4,-10.27,39]],
 [[33.8,8.01,5.46,-7.52,10.95,4.99,-6.91,40],[36,9.13,5.15,-6.33,10.97,4.93,-6.9,38]],
 [[36,23.17,5.45,15.77,25.47,4.01,7.59,50],[37.54,23.26,4.41,13.93,24.51,2.58,9.79,50],
  [38.84,23.54,3.42,12.49,22.84,2.81,5.54,50],[39.81,23.72,3.02,11.06,23.89,3.36,4.26,50],
  [41.33,24.22,2.98,8.61,26.73,2.91,6.3,50],[42.18,24.69,2.89,7.36,27.27,2.54,6.34,50],
  [43,24.97,2.74,6.74,27.22,2.36,6.25,50]],
 [[43,21.99,4.04,9.57,24,4.08,12.91,54],[46,22.57,4.44,6.92,24.04,3.96,10.17,57],[49,22.79,4.84,2.56,24.21,3.95,4.54,60]],
 [[49,13.75,5.49,22.45,10.89,5.26,20.1,42],[52.1,10.8,5.94,23.91,10.74,5.41,19.98,43],[55,6.23,6.37,24.7,7.29,9.04,11.68,56]],
 [[55,8.38,7.3,16.1,6.1,9.9,1.1,53],[57.25,10,10.2,19.04,7.36,12.1,1.52,55],[60,13.13,13.8,24.5,7.32,13.23,-3.67,52]]
];
function at(t,lens) {
 const keys=shots.find(s=>t<s.at(-1)[0])||shots.at(-1);
 // Ease the hips into a planted turn. The glance takes less time
 // than the change of direction, and the last step ends at rest.
 const seconds=t;
 const turn=(u,span)=>u*Math.exp(-((u/span)**2));
 if(t>=14&&t<26)t-=.82*turn(t-18.37,.63)+.87*turn(t-23.58,.62);
 if(t>=36&&t<43){
    t-=.88*turn(t-39.28,.62);
    // Come to rest before the last glance under the arcade.
    const r=Math.min(1,Math.max(0,(t-41.41)/1.17));
    if(t>41.41)t=Math.min(43,41.41+1.59*(r*.736+1.528*r*r-1.264*r*r*r));
 }
 const i=t>=keys.at(-1)[0]?keys.length-1:Math.max(1,keys.findIndex(k=>k[0]>t));
 const a=keys[i-1],b=keys[i],p=keys[i-2]||a,n=keys[i+1]||b;
 const d=b[0]-a[0],r=(t-a[0])/d,s=r*r,u=s*r;
 const v=a.map((x,j)=>(2*u-3*s+1)*x+(u-2*s+r)*d*(b[j]-p[j])/(b[0]-p[0])+
   (3*s-2*u)*b[j]+(u-s)*d*(n[j]-x)/(n[0]-a[0]));
 // Footfalls follow distance covered. Shorter strides on the steep
 // slip, with the operator looking into a turn before stepping into it.
 if(seconds>=14&&seconds<26||seconds>=36&&seconds<43){
    const ramp=t>=36;
    const travel=(ramp?15.77:15.98)-v[3];
    const stride=ramp?1.21:1.68;
    const a=travel*2*Math.PI/stride+.12*Math.sin(4.13*seconds);
    const end=ramp?Math.max(0,Math.min(1,(42.58-seconds)*2.14)):1;
    const plant=(.9+.17*Math.sin(seconds*1.23)+.13*Math.cos(2.17*seconds))*end;
    const shoulder=.044*Math.sin(3.73*seconds)+.015*Math.sin(a+.25);
    const dip=-plant*((ramp?.057:.046)*Math.cos(a*2)+.011*Math.cos(a*4)+.013*Math.sin(a));
    const lateral=plant*(.052*Math.cos(a)+.009*Math.sin(a*2.1));
    v[1]+=lateral+shoulder;
    v[2]+=dip;
    v[3]+=.017*Math.sin(a*2-.51);
    const depth=Math.hypot(v[4]-v[1],v[6]-v[3]);
    v[4]+=.37*lateral+shoulder+depth*(.0115*plant*Math.sin(a-.72)+.0064*Math.sin(seconds*2.68));
    v[5]+=dip*.59+depth*(plant*(.008*Math.sin(a*2-.3)+.0027*Math.sin(a*4-.7))+.0082*Math.cos(seconds*2.09));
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
      absorb(38.79,1.12,-1);absorb(41.007,.49,1);absorb(42.341,1.49,1);
    }else{
      absorb(18.014,.63,-1);absorb(19.91,.48,1);absorb(23.303,.91,1);
    }
    if(lens){
      // Load the downhill shoulder, then unwind into the look to the right.
      // Alternating weights follow the planted feet, including at a stop.
      const lean=ramp?-.026*Math.exp(-(((seconds-40.87)/.7)**2)):
        .016*Math.exp(-(((seconds-19.06)/.52)**2));
      lens.roll=lean+(lens.check||0)+plant*((ramp?.014:.008)*Math.sin(a-.57)
        +.0036*Math.sin(2*a-.13)+.0041*Math.sin(seconds*2.31));
    }
 }
 if(seconds>=43&&seconds<49){
    v[2]+=.041*Math.sin((t-43)*2.3)+.029*Math.cos(3.16*t);
    v[4]+=.14*Math.sin(t*2.09);
    v[5]+=.064*Math.cos(t*1.87);
    if(lens)lens.roll=.013*Math.sin(2.3*t)+.007*Math.cos(t*3.16);
 }
 const distance=Math.hypot(v[4]-v[1],v[5]-v[2],v[6]-v[3]);
 v[4]+=distance*(.00156*Math.sin(t*3.61)+.00078*Math.cos(t*7.93));
 v[5]+=distance*(.00118*Math.cos(t*2.71)+.00065*Math.sin(t*5.94));
 return [v.slice(1,4),v.slice(4,7),v[7]];
}
module.exports={shots,at};
