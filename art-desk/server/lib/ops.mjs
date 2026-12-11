import { validateScene } from './scene.mjs';
const clone = (value) => structuredClone(value);
const allowedSetRoots = new Set(['transform', 'params', 'overrides', 'name', 'parent']);
function node(scene, id) { const found = scene.nodes.find((item) => item.id === id); if (!found) throw new Error(`节点不存在: ${id}`); return found; }
function parts(path) { const value = String(path || '').split('.'); if (!value[0] || !allowedSetRoots.has(value[0])) throw new Error('set path 无效'); return value; }
function get(object, path) { return path.reduce((value, key) => value?.[key], object); }
function put(object, path, value) { let target = object; for (const key of path.slice(0, -1)) { if (!target[key] || typeof target[key] !== 'object') target[key] = {}; target = target[key]; } target[path.at(-1)] = clone(value); }
function descendants(scene, id) { const found = []; const visit = (current) => { found.push(node(scene, current)); for (const item of scene.nodes.filter((n) => n.parent === current)) visit(item.id); }; visit(id); return found; }
const optionalRoots = new Set(['params', 'overrides']);
function envRoot(scene, p) { return String(p || '').startsWith('camera.') ? scene.camera : scene.env; }
function envPath(p) { const value = String(p || '').replace(/^camera\./, '').split('.'); if (!value[0]) throw new Error('env path 无效'); return value; }
// 第一次写深层键时，撤销要删掉「最浅的那个原本不存在的键」，不留空对象
function firstMissing(object, path) { for (let i = 1; i <= path.length; i++) if (get(object, path.slice(0, i)) === undefined) return path.slice(0, i); return null; }
function drop(object, path) { const parent = get(object, path.slice(0, -1)); if (parent && typeof parent === 'object') delete parent[path.at(-1)]; }
export function applyBatch(before, ops) {
  if (!Array.isArray(ops) || !ops.length) throw new Error('ops 必须为非空数组');
  const scene = clone(before); const inverse = [];
  for (const op of ops) {
    if (!op || typeof op !== 'object') throw new Error('op 无效');
    if (op.op === 'add') { if (!op.node || scene.nodes.some((n) => n.id === op.node.id)) throw new Error('add 节点无效或已存在'); scene.nodes.push(clone(op.node)); inverse.unshift({ op: 'remove', id: op.node.id }); }
    else if (op.op === 'remove') { const removed = descendants(scene, op.id).map(clone); scene.nodes = scene.nodes.filter((n) => !removed.some((r) => r.id === n.id)); inverse.unshift(...removed.map((n) => ({ op: 'add', node: n }))); }
    else if (op.op === 'set') {
      const target = node(scene, op.id); const path = parts(op.path); const previous = get(target, path);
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
      if (op.id) { const path = parts(op.path); if (!optionalRoots.has(path[0])) throw new Error('unset 只能用于 params / overrides'); const target = node(scene, op.id); const previous = get(target, path); drop(target, path); if (previous !== undefined) inverse.unshift({ op: 'set', id: op.id, path: op.path, value: clone(previous) }); }
      else { const root = envRoot(scene, op.path); const path = envPath(op.path); const previous = get(root, path); drop(root, path); if (previous !== undefined) inverse.unshift({ op: 'env', path: op.path, value: clone(previous) }); }
    }
    else throw new Error('未知 op');
  }
  validateScene(scene, scene.id);
  return { scene, inverse };
}
