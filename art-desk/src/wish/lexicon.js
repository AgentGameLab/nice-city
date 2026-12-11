import * as obelisk from '../objects/obelisk.js';
import * as armillary from '../objects/armillary.js';
import * as tholos from '../objects/tholos.js';
import * as flacon from '../objects/flacon.js';
import * as form from '../objects/procedural-form.js';
import { recipes } from '../kit/pbr/registry.js';

export const kinds = new Map([
  ['方尖碑', ['obelisk', obelisk]], ['浑天仪', ['armillary', armillary]], ['圆神庙', ['tholos', tholos]],
  ['香水瓶', ['flacon', flacon]], ['组合形体', ['procedural-form', form]],
]);
export const materials = new Map(recipes.flatMap(recipe => [[recipe.id.toLowerCase(), recipe.id], [recipe.label, recipe.id]]));
export const times = { 清晨: 6.5, 中午: 12, 傍晚: 17.5, 黄昏: 17.5, 晚上: 21 };
export const weather = { 晴天:'clear', 多云:'cloudy', 下雨:'rain', 下雪:'snow', 起雾:'fog' };
export const views = { 成片:'final', 线框:'wire', 白模:'clay', 反照率:'albedo', 扫屏:'split' };
export const parameters = { 高度:'height', 扭转:'twist', 残损:'broken', 环数:'rings', 半径:'radius', 柱数:'columns', 柱高:'colH', 台阶数:'steps', 鎏金:'gild', 细节:'detail', 切面数:'facets' };
