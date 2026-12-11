export const PARAMS = [
  { key: 'rings', label: '环数', type: 'number', min: 5, max: 7, step: 1, default: 6 },
  { key: 'broken', label: '断裂', type: 'boolean', default: false },
  { key: 'material', label: '配方', type: 'hidden', default: 'patinaBronze' },
];
export const footprint = () => 3.7;
export const build = (params, { kit }) => kit.heroes.armillary(params);
