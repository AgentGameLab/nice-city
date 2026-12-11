export const PARAMS = [
  { key: 'height', label: '瓶高', type: 'number', min: .1, max: 3, step: .01, default: 1.6 },
  { key: 'facets', label: '切面数', type: 'number', min: 6, max: 12, step: 1, default: 8 },
  { key: 'glass', label: '玻璃色', type: 'color', default: '#f4fbff' },
  { key: 'liquid', label: '液体色', type: 'color', default: '#995512' },
  { key: 'cap', label: '瓶塞', type: 'boolean', default: true },
];
export const footprint = (params = {}) => .4*Math.min(3,Math.max(.1,params.height??1.6));
export function build(params,{kit}) {
  return kit.heroes.flacon({...params,height:footprint(params)/.4,facets:Math.min(12,Math.max(6,Math.round(params.facets??8)))});
}
