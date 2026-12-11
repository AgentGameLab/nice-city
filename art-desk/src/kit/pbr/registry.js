import { greek } from './recipes/greek.glsl.js';
import { house } from './recipes/house.glsl.js';
import { belle } from './recipes/belle.glsl.js';

const groups = [
  [greek, 2, [
    ['marble', '大理石', '#b9aa93', .58, 0], ['obsidianGold', '黑曜鎏金', '#3f3431', .25, .3],
    ['patinaBronze', '青铜', '#987553', .44, 1], ['basaltMoss', '苔藓玄武岩', '#4f6140', .74, 0],
    ['terracotta', '赤陶', '#9d5839', .64, 0], ['mithrilRune', '秘银符文', '#424c52', .52, .3],
  ]],
  [house, 1, [
    ['terrazzo', '水磨石', '#c6bba9', .4, 0], ['tile', '瓷砖', '#ded9c5', .36, 0],
    ['limewall', '石灰墙', '#fff9ed', .9, 0], ['paint', '漆面', '#fffdf5', .42, 0],
    ['varnishwood', '清漆木', '#f3dfba', .41, 0], ['enamel', '搪瓷', '#faf6eb', .13, 0],
    ['fabric', '织物', '#ede6da', .9, 0], ['metal', '金属', '#f5f1e8', .33, 1],
    ['redwood', '红木', '#a04d3a', .41, 0],
  ]],
  [belle, 1, [
    ['wetCobble', '湿卵石', '#444b50', .25, 0], ['whiteMarble', '白大理石', '#ece6db', .37, 0],
    ['gildedRelief', '鎏金浮雕', '#a56830', .35, .55], ['navyVelvet', '藏蓝天鹅绒', '#1d3148', .73, 0],
    ['walnutCarved', '雕花胡桃木', '#644229', .47, 0],
  ]],
];
export const recipes = Object.freeze(groups.flatMap(([shader, metres, rows]) => rows.map(([id, label, color, roughness, metalness], index) => Object.freeze({ id, label, color, roughness, metalness, metres, shader, index }))));
const byId = new Map(recipes.map(recipe => [recipe.id, recipe]));
export const recipeById = id => byId.get(id);
