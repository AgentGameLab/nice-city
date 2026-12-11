import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { atomicWrite, desk, stateDir } from '../server/lib/common.mjs';
import { withLock } from '../server/lib/lock.mjs';
import { measureGltf, readGltf } from '../server/lib/gltf-bounds.mjs';

const round = (value) => Number(value.toFixed(6)) || 0;
const labelFields = ['cat', 'tags', 'alias', 'front', 'placeOn', 'wallHug', 'variantGroup', 'lightSocket'];
const cacheVersion = 1; // Bump when mesh measurement changes.
const licenses = new Set(['CC0', 'CC BY']);

// Longest matching filename prefix wins. "edge" denotes a floor item with a wall preference.
const names = new Map(Object.entries({
  armchair: ['chair', '扶手椅', 'armchair'],
  base: ['floor', '地基块', 'city base tile'],
  bed: ['bed', '床', 'bed'],
  bench: ['chair', '长椅', 'bench'],
  book: ['book', '书', 'book', 'surface'],
  bowl: ['tableware', '碗', 'bowl', 'surface'],
  box: ['crate', '箱子', 'box'],
  bridge: ['bridge', '桥', 'bridge'],
  building: ['building', '建筑', 'building'],
  bush: ['plant', '灌木', 'bush'],
  cabinet: ['cabinet', '柜子', 'cabinet', 'edge'],
  cactus: ['plant', '仙人掌', 'cactus', 'surface'],
  campfire: ['light', '篝火', 'campfire'],
  candle: ['light', '蜡烛', 'candle', 'surface'],
  canoe: ['vehicle', '独木舟', 'canoe'],
  canoe_paddle: ['prop', '船桨', 'canoe paddle', 'surface'],
  car: ['vehicle', '汽车', 'car'],
  chair: ['chair', '椅子', 'chair'],
  chair_stool: ['chair', '凳子', 'stool'],
  cliff: ['rock', '悬崖石', 'cliff rock'],
  couch: ['sofa', '沙发', 'couch'],
  crate: ['crate', '板条箱', 'crate'],
  crops: ['plant', '农作物', 'crops'],
  cuttingboard: ['cookware', '砧板', 'cutting board', 'surface'],
  dishrack: ['tableware', '沥水架', 'dish rack', 'surface'],
  door: ['door', '门', 'door', 'wall'],
  dumpster: ['prop', '垃圾箱', 'dumpster', 'edge'],
  extractorhood: ['appliance', '抽油烟机', 'extractor hood', 'wall'],
  fence: ['fence', '围栏', 'fence'],
  firehydrant: ['prop', '消防栓', 'fire hydrant'],
  floor: ['floor', '地板', 'floor'],
  flower: ['plant', '花朵', 'flower'],
  food: ['food', '食物', 'food', 'surface'],
  food_ingredient: ['food', '食材', 'ingredient', 'surface'],
  fridge: ['appliance', '冰箱', 'fridge', 'edge'],
  grass: ['plant', '草丛', 'grass'],
  ground_path: ['path', '林间小路', 'path tile'],
  ground_river: ['water', '河道块', 'river tile'],
  hanging_moss: ['plant', '垂吊青苔', 'hanging moss', 'wall'],
  jar: ['container', '罐子', 'jar', 'surface'],
  ketchup: ['condiment', '番茄酱', 'ketchup', 'surface'],
  kitchencabinet: ['cabinet', '厨房吊柜', 'kitchen cabinet', 'wall'],
  kitchencounter: ['counter', '厨房台面', 'kitchen counter', 'edge'],
  kitchentable: ['table', '厨房桌子', 'kitchen table'],
  knife: ['cookware', '厨刀', 'kitchen knife', 'surface'],
  knight: ['character', '骑士', 'knight'],
  lamp: ['light', '灯', 'lamp'],
  lamp_standing: ['light', '落地灯', 'floor lamp'],
  lamp_table: ['light', '台灯', 'table lamp', 'surface'],
  lantern: ['light', '灯笼', 'lantern', 'surface'],
  lid: ['cookware', '锅盖', 'pot lid', 'surface'],
  lily: ['plant', '睡莲', 'water lily'],
  littlest_tokyo: ['scene', '小东京', 'Littlest Tokyo'],
  log: ['nature', '原木', 'log'],
  mage: ['character', '法师', 'mage'],
  menu: ['menu', '菜单', 'menu', 'surface'],
  mushroom: ['plant', '蘑菇', 'mushroom'],
  mustard: ['condiment', '芥末酱', 'mustard', 'surface'],
  oven: ['appliance', '烤箱', 'oven', 'edge'],
  pan: ['cookware', '平底锅', 'pan', 'surface'],
  papertowel: ['kitchenware', '厨房纸', 'paper towel', 'surface'],
  path_stone: ['path', '石板路', 'stone path'],
  pictureframe: ['decor', '相框', 'picture frame', 'wall'],
  pictureframe_standing: ['decor', '立式相框', 'standing picture frame', 'surface'],
  pillar: ['pillar', '柱子', 'pillar'],
  pillow: ['decor', '抱枕', 'pillow', 'surface'],
  plant_bush: ['plant', '灌木', 'bush'],
  plate: ['tableware', '盘子', 'plate', 'surface'],
  pot: ['cookware', '锅', 'pot', 'surface'],
  road: ['road', '道路', 'road'],
  rock: ['rock', '岩石', 'rock'],
  rogue: ['character', '游侠', 'rogue'],
  rug: ['rug', '地毯', 'rug'],
  shelf: ['shelf', '架子', 'shelf', 'edge'],
  shelf_papertowel: ['shelf', '厨房纸架', 'paper towel shelf', 'wall'],
  statue: ['decor', '雕像', 'statue'],
  stew_bowl: ['food', '炖菜碗', 'bowl of stew', 'surface'],
  stew_pot: ['food', '炖菜锅', 'pot of stew', 'surface'],
  stone: ['rock', '石头', 'stone'],
  stove: ['appliance', '炉灶', 'stove', 'edge'],
  stove_multi_countertop: ['appliance', '台式多头炉灶', 'multi-burner countertop stove', 'surface'],
  stove_single_countertop: ['appliance', '台式单头炉灶', 'single-burner countertop stove', 'surface'],
  streetlight: ['light', '路灯', 'street light'],
  stump: ['nature', '树桩', 'tree stump'],
  table: ['table', '桌子', 'table'],
  table_round: ['table', '圆桌', 'round table'],
  tent: ['building', '帐篷', 'tent'],
  towelrail: ['kitchenware', '毛巾杆', 'towel rail', 'wall'],
  trafficlight: ['light', '红绿灯', 'traffic light'],
  trash: ['prop', '垃圾桶', 'trash bin'],
  tree: ['tree', '树', 'tree'],
  tree_oak: ['tree', '橡树', 'oak tree'],
  tree_palm: ['tree', '棕榈树', 'palm tree'],
  tree_pine: ['tree', '松树', 'pine tree'],
  wall: ['wall', '墙', 'wall'],
  watertower: ['building', '水塔', 'water tower'],
}));

const modifiers = new Map(Object.entries({
  backsplash: '防溅板', bamboo: '竹子', bank: '岸边', bend: '弯道', big: '大号',
  block: '方石', blocks: '方块', bottom: '底层', bricks: '砖石', buns: '面包胚', bun: '面包胚',
  burger: '汉堡', carrot: '胡萝卜', carrots: '胡萝卜', center: '中段', cheese: '奶酪',
  chopped: '切碎', circle: '环形', closed: '关闭', column: '石柱', cone: '锥形',
  cooked: '煮熟', corn: '玉米', corner: '转角', cross: '十字', crossing: '斑马线',
  curved: '弧形', damaged: '残损', decorated: '带装饰', detailed: '精细', diagonal: '斜向',
  dinner: '晚餐', dirt: '泥土', dirty: '脏', doorway: '门洞', double: '双人', end: '尽头',
  fat: '粗壮', flat: '扁平', gate: '栅栏门', group: '成簇', half: '半高', ham: '火腿',
  hatchback: '两厢', head: '石像头', high: '高', innercorner: '内角', junction: '路口',
  kitchen: '厨房', large: '大号', leafs: '叶片', lettuce: '生菜', lid: '盖子',
  logs: '原木', long: '加长', low: '矮', mashed: '压泥', medium: '中号', multi: '多头',
  narrow: '窄', obelisk: '方尖碑', old: '老', onion: '洋葱', onions: '洋葱', open: '开启',
  orderwindow: '点餐窗口', outercorner: '外角', oval: '椭圆', pieces: '切块',
  pillows: '带抱枕', planks: '木板', plateau: '平顶', plates: '带盘子', police: '警用',
  potato: '土豆', potatoes: '土豆', purple: '紫色', rectangle: '矩形', red: '红色',
  ring: '石环', rings: '圈', rocks: '带石', round: '圆形', row: '成排', sedan: '轿车',
  set: '成套', short: '矮', side: '侧段', simple: '简约', single: '单个', sink: '水槽',
  slice: '切片', slices: '切片', small: '小号', split: '岔口', square: '方形',
  stack: '堆叠', stationwagon: '旅行车', steak: '牛排', stew: '炖菜', stone: '石制',
  stones: '石头', straight: '直台', stripes: '条纹', tall: '高大', tan: '浅褐',
  taxi: '出租', thin: '细长', tile: '地块', tomato: '番茄', tomatoes: '番茄',
  top: '顶层', trash: '废弃', triangle: '三角', tsplit: '丁字口', uncooked: '生',
  vegetableburger: '蔬菜汉堡', wheat: '小麦', wide: '宽', window: '窗户', wood: '木制',
  yellow: '黄色',
}));

function autoLabel(file, pack, max) {
  const stem = path.basename(file, path.extname(file)).replace(/([a-z])([A-Z])/g, '$1_$2');
  const tokens = stem.toLowerCase().split(/[_-]+/);
  const matched = tokens.findLastIndex((_, i) => names.has(tokens.slice(0, i + 1).join('_')));
  if (matched === -1) return { cat: 'unlabeled' };
  const prefix = tokens.slice(0, matched + 1).join('_');
  const [cat, zh, en, placement = 'floor'] = names.get(prefix);
  const suffix = tokens.slice(matched + 1).filter((token) => modifiers.has(token));
  const alias = new Set([zh, en]);
  if (suffix.length) {
    alias.add(`${zh}（${suffix.map((token) => modifiers.get(token)).join('、')}）`);
    alias.add(`${en} (${suffix.join(' ')})`);
  }
  const tags = new Set([cat, ...en.toLowerCase().split(' '), ...suffix]);
  if (cat === 'table' || cat === 'chair') {
    alias.add(cat === 'table' ? '桌子' : '椅子');
    alias.add(cat);
    if (pack === 'kaykit-restaurant') tags.add('cafe');
  }
  const variantGroup = prefix === 'food' || prefix === 'food_ingredient'
    ? [prefix, suffix[0]].filter(Boolean).join('_')
    : prefix;
  const label = {
    cat, alias: [...alias], tags: [...tags], variantGroup,
    placeOn: [placement === 'edge' ? 'floor' : placement],
    wallHug: placement === 'edge' || placement === 'wall',
  };
  if (cat === 'light') label.lightSocket = [0, max[1], 0];
  return label;
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return fallback;
  }
}

async function discoverAssets(assets) {
  const models = [];
  const packs = new Set();
  const dirs = (await fs.readdir(assets, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  for (const folder of dirs) {
    const dir = path.join(assets, folder);
    const manifest = path.join(dir, 'pack.json');
    const fallback = folder.startsWith('kaykit-') ? {
      id: folder, license: 'CC0', author: 'Kay Lousberg', creditRequired: false, globs: ['**/*.gltf'],
    } : undefined;
    const pack = await readJson(manifest, fallback);
    if (pack === undefined) continue;
    if (!licenses.has(pack?.license)) throw new Error(`${manifest}: invalid license`);
    if (typeof pack.author !== 'string' || !pack.author.trim()) throw new Error(`${manifest}: missing author`);
    if (pack.license === 'CC BY' && pack.creditRequired !== true) throw new Error(`${manifest}: creditRequired must be true for CC BY`);
    if (typeof pack.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(pack.id) || packs.has(pack.id)) {
      throw new Error(`${manifest}: invalid or duplicate pack id`);
    }
    if (!Array.isArray(pack.globs) || !pack.globs.length ||
        !pack.globs.every((glob) => typeof glob === 'string' && glob.trim() &&
          !path.isAbsolute(glob) && !glob.split(/[/\\]/).includes('..'))) {
      throw new Error(`${manifest}: invalid globs`);
    }
    packs.add(pack.id);
    const files = new Set();
    for await (const entry of fs.glob(pack.globs, { cwd: dir, withFileTypes: true })) {
      if (!entry.isFile() || !/\.(gltf|glb)$/i.test(entry.name)) continue;
      files.add(path.relative(dir, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
    }
    for (const file of [...files].sort()) models.push({ dir, folder, pack, file });
  }
  return models;
}

async function build(assets) {
  const [assetsPath, statePath] = await Promise.all([fs.realpath(assets), fs.realpath(stateDir)]);
  const stateRelative = path.relative(assetsPath, statePath);
  if (!path.isAbsolute(stateRelative) && stateRelative.split(path.sep)[0] !== '..') {
    throw new Error('ART_DESK_STATE must be outside the assets directory');
  }
  const data = await readJson(path.join(assets, 'catalog-labels.json'), {});
  const entries = data.items ?? data;
  const labels = Array.isArray(entries) ? Object.fromEntries(entries.map((item) => [item.id, item])) : entries;
  const models = await discoverAssets(assets);
  const cachePath = path.join(stateDir, 'catalog-cache.json');
  let stored;
  try {
    stored = await readJson(cachePath);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  const cache = stored?.version === cacheVersion && stored.meshes ? stored.meshes : {};
  let changed = false;
  const items = [];
  for (let start = 0; start < models.length; start += 16) {
    const batch = await Promise.all(models.slice(start, start + 16).map(async ({ dir, folder, pack, file }) => {
      const model = path.join(dir, file);
      const extension = path.extname(file);
      const document = await readGltf(model);
      const hash = createHash('sha256').update(extension.toLowerCase()).update(document.data);
      const externalBuffers = new Map();
      for (const { uri } of document.gltf.buffers ?? []) {
        if (uri === undefined || uri.startsWith('data:')) continue;
        const bytes = externalBuffers.get(uri) ?? await fs.readFile(path.join(path.dirname(model), decodeURIComponent(uri)));
        externalBuffers.set(uri, bytes);
        hash.update(createHash('sha256').update(bytes).digest());
      }
      const key = hash.digest('hex');
      let mesh = cache[key];
      if (!mesh) {
        mesh = await measureGltf(model, { surfaces: true, document, externalBuffers });
        cache[key] = mesh;
        changed = true;
      }
      const id = `${pack.id}/${file.slice(0, -extension.length)}`;
      const size = mesh.max.map((v, i) => round(v - mesh.min[i]));
      const offset = [-(mesh.min[0] + mesh.max[0]) / 2, -mesh.min[1], -(mesh.min[2] + mesh.max[2]) / 2];
      const align = (point) => point.map((v, i) => round(v + offset[i]));
      const max = align(mesh.max);
      const surfaces = mesh.surfaces.map(({ y, rect }) => ({
        y: round(y + offset[1]),
        rect: rect.map((v, i) => round(v + offset[i % 2 === 0 ? 0 : 2])),
      }));
      const item = {
        id, src: `art-desk/assets/${folder}/${file}`, pack: pack.id, license: pack.license,
        author: pack.author, creditRequired: pack.creditRequired === true,
        size, min: align(mesh.min), max, surfaces, ...autoLabel(file, pack.id, max),
      };
      if (offset.map(round).some(Boolean)) item.offset = offset.map(round);
      for (const field of labelFields) {
        if (Object.hasOwn(labels[id] ?? {}, field)) item[field] = labels[id][field];
      }
      return item;
    }));
    items.push(...batch);
  }
  if (changed) await atomicWrite(cachePath, JSON.stringify({ version: cacheVersion, meshes: cache }));
  return { version: 1, items };
}

export async function buildCatalog(assets = path.join(desk, 'assets')) {
  return withLock(() => build(path.resolve(assets)));
}

const isMain = import.meta.main ??
  (process.argv[1] && await fs.realpath(process.argv[1]) === fileURLToPath(import.meta.url));
if (isMain) {
  try {
    const assets = path.join(desk, 'assets');
    const catalog = await withLock(async () => {
      const result = await build(assets);
      const rows = result.items.map((item) => `    ${JSON.stringify(item)}`).join(',\n');
      await atomicWrite(path.join(assets, 'catalog.json'), `{\n  "version": ${result.version},\n  "items": [\n${rows}\n  ]\n}\n`);
      return result;
    });
    process.stdout.write(`${JSON.stringify({ items: catalog.items.length })}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
}
