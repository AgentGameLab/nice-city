import { defaultParts } from '../kit/modeling/form-graph.js';

export const PARAMS = [
  { key: 'material', label: '配方', type: 'hidden', default: 'marble' },
  { key: 'parts', label: '形体图', type: 'hidden', default: defaultParts },
];
export const build = (params,{kit}) => kit.forms.graph(params.parts??defaultParts,params.material??'marble');
export function footprint(params = {}, context) {
  if (!context) return Math.max(...(params.parts??defaultParts).map(part=>Math.hypot(part.at?.[0]??0,part.at?.[2]??0)+Math.max(part.width??1,part.depth??1,2*(part.radius??0))/2));
  const root=build(params,context),box=new context.THREE.Box3().setFromObject(root);
  root.traverse(mesh=>{mesh.geometry?.dispose();mesh.material?.dispose();});
  return Math.hypot(box.max.x-box.min.x,box.max.z-box.min.z)/2;
}
