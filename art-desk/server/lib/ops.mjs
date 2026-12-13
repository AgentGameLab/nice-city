import { validateScene } from './scene.mjs';
const clone = (value) => structuredClone(value);
const allowedSetRoots = new Set(['transform', 'params', 'overrides', 'name', 'parent']);
function node(scene, id, index) { const found = index ? index.get(id) : scene.nodes.find((item) => item.id === id); if (!found) throw new Error(`节点不存在: ${id}`); return found; }
// 批内 id → 节点索引：前几次查找走线性 find，查多了才一次建表，单次和小批量不多付建表成本。
// 只收首个同 id 节点并排除 NaN，与 find / some 的 === 语义一致；节点 id 在批内不可改，只需跟随 add / remove 维护。
const LINEAR_LOOKUPS = 8;
function nodeIndex(scene) {
  let map = null; let lookups = 0;
  // 存档里混入 null 节点时 find 的报错时机取决于位置，此时保持线性查找不建表
  const build = () => { if (scene.nodes.some((item) => item == null)) { lookups = -Infinity; return; } map = new Map(); for (const item of scene.nodes) if (item.id === item.id && !map.has(item.id)) map.set(item.id, item); };
  const ready = () => { if (!map && ++lookups > LINEAR_LOOKUPS) build(); return map; };
  return {
    get(id) { const map = ready(); return map ? (id === id ? map.get(id) : undefined) : scene.nodes.find((item) => item.id === id); },
    has(id) { const map = ready(); return map ? id === id && map.has(id) : scene.nodes.some((item) => item.id === id); },
    added(item) { if (map && item.id === item.id && !map.has(item.id)) map.set(item.id, item); },
    removed(ids) { if (map) for (const id of ids) map.delete(id); },
  };
}
function parts(path) { const value = String(path || '').split('.'); if (!value[0] || !allowedSetRoots.has(value[0])) throw new Error('set path 无效'); return value; }
function get(object, path) { return path.reduce((value, key) => value?.[key], object); }
function put(object, path, value) { let target = object; for (const key of path.slice(0, -1)) { if (!target[key] || typeof target[key] !== 'object') target[key] = {}; target = target[key]; } target[path.at(-1)] = clone(value); }
function descendants(scene, id, index) { const found = []; const visit = (current) => { found.push(node(scene, current, index)); for (const item of scene.nodes.filter((n) => n.parent === current)) visit(item.id); }; visit(id); return found; }
const optionalRoots = new Set(['params', 'overrides']);
function envRoot(scene, p) { return String(p || '').startsWith('camera.') ? scene.camera : scene.env; }
function envPath(p) { const value = String(p || '').replace(/^camera\./, '').split('.'); if (!value[0]) throw new Error('env path 无效'); return value; }
// 第一次写深层键时，撤销要删掉「最浅的那个原本不存在的键」，不留空对象
function firstMissing(object, path) { for (let i = 1; i <= path.length; i++) if (get(object, path.slice(0, i)) === undefined) return path.slice(0, i); return null; }
function drop(object, path) { const parent = get(object, path.slice(0, -1)); if (parent && typeof parent === 'object') delete parent[path.at(-1)]; }
export function applyBatch(before, ops) {
  if (!Array.isArray(ops) || !ops.length) throw new Error('ops 必须为非空数组');
  const scene = clone(before); const inverse = []; const index = nodeIndex(scene);
  for (const op of ops) {
    if (!op || typeof op !== 'object') throw new Error('op 无效');
    if (op.op === 'add') { if (!op.node || index.has(op.node.id)) throw new Error('add 节点无效或已存在'); const added = clone(op.node); scene.nodes.push(added); index.added(added); inverse.unshift({ op: 'remove', id: op.node.id }); }
    else if (op.op === 'remove') { const removed = descendants(scene, op.id, index).map(clone); const removedIds = new Set(removed.map((r) => r.id)); scene.nodes = scene.nodes.filter((n) => !removedIds.has(n.id)); index.removed(removedIds); inverse.unshift(...removed.map((n) => ({ op: 'add', node: n }))); }
    else if (op.op === 'set') {
      const target = node(scene, op.id, index); const path = parts(op.path); const previous = get(target, path);
      // params / overrides 只存改过的键：第一次改某个键时原值不存在，撤销时恢复为「未设置」
      if (previous === undefined && !optionalRoots.has(path[0])) throw new Error('set 目标不存在');
      if (op.value === undefined) throw new Error('set 缺少 value');
      const missing = firstMissing(target, path);
      put(target, path, op.value);
      inverse.unshift(previous === undefined ? { op: 'unset', id: op.id, path: missing.join('.') } : { op: 'set', id: op.id, path: op.path, value: clone(previous) });
    }
    else if (op.op === 'env') {
      const root = envRoot(scene, op.path); const path = envPath(op.path); const previous = get(root, path);
      if (op.value === undefined) throw new Error('env 缺少 value');
      const missing = firstMissing(root, path);
      put(root, path, op.value);
      const prefix = String(op.path).startsWith('camera.') ? 'camera.' : '';
      inverse.unshift(previous === undefined ? { op: 'unset', path: prefix + missing.join('.') } : { op: 'env', path: op.path, value: clone(previous) });
    }
    else if (op.op === 'unset') {
      // 只由撤销产生：删掉一个此前不存在的键
      if (op.id) { const path = parts(op.path); if (!optionalRoots.has(path[0])) throw new Error('unset 只能用于 params / overrides'); const target = node(scene, op.id, index); const previous = get(target, path); drop(target, path); if (previous !== undefined) inverse.unshift({ op: 'set', id: op.id, path: op.path, value: clone(previous) }); }
      else { const root = envRoot(scene, op.path); const path = envPath(op.path); const previous = get(root, path); drop(root, path); if (previous !== undefined) inverse.unshift({ op: 'env', path: op.path, value: clone(previous) }); }
    }
    else throw new Error('未知 op');
  }
  validateScene(scene, scene.id);
  return { scene, inverse };
}
