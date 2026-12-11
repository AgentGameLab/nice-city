export const PARAMS = [
  { key: 'radius', label: '半径', type: 'number', min: 2.5, max: 12, step: .1, default: 4.6 },
  { key: 'columns', label: '柱数', type: 'number', min: 6, max: 24, step: 1, default: 10 },
  { key: 'colH', label: '柱高', type: 'number', min: 2.6, max: 10, step: .1, default: 4.9 },
  { key: 'steps', label: '台阶数', type: 'number', min: 1, max: 8, step: 1, default: 4 },
  { key: 'gild', label: '鎏金', type: 'number', min: 0, max: 1, step: .01, default: 1 },
  { key: 'detail', label: '细节', type: 'number', min: .3, max: 1, step: .01, default: .58 },
  { key: 'material', label: '配方', type: 'hidden', default: 'marble' },
];
export const footprint = (params = {}) => Math.min(12,Math.max(2.5,params.radius??4.6))+1.8;
export function build(params,{kit}) {
  const safe={...params};
  for (const {key,min,max,step,default:value} of PARAMS) if (min!==undefined) {
    let number=Number.isFinite(params[key])?params[key]:value;
    if(step===1)number=Math.round(number);
    safe[key]=Math.min(max,Math.max(min,number));
  }
  return kit.heroes.tholos(safe);
}
