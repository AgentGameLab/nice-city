export const PARAMS = [
  { key: 'height', label: '碑身高度', type: 'number', min: 4, max: 18, step: .1, default: 10.2 },
  { key: 'twist', label: '扭转圈数', type: 'number', min: -1.5, max: 1.5, step: .01, default: .43 },
  { key: 'broken', label: '残损', type: 'number', min: 0, max: .55, step: .01, default: 0 },
  { key: 'detail', label: '细节', type: 'number', min: .3, max: 1, step: .01, default: .5 },
  { key: 'material', label: '配方', type: 'hidden', default: 'obsidianGold' },
];
export const footprint = () => 2.1;
export const build = (params, { kit }) => kit.heroes.obelisk(params);
