import fs from 'node:fs/promises';
import { scenePath, isSceneId, atomicWrite, jsonError, lineColumn } from './common.mjs';
import { GENERATOR_KINDS, kindParams } from '../../src/objects/generators-core.js';

const lastGood = new Map();
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const color = (v) => typeof v === 'string' && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(v);
const nonnegative = (v) => Number.isFinite(v) && v >= 0;
const bool = (v) => typeof v === 'boolean';
const oneOf = (...values) => (v) => values.includes(v);
const vector = (v, ...sizes) => Array.isArray(v) && sizes.includes(v.length) && Array.from(v).every(Number.isFinite);

export function validateGenerator(kind, params) {
  if (!object(params)) throw new Error(`${kind}.params 无效`);
  for (const field of kindParams(kind)) {
    const { key, type, min, max, options, step } = field;
    const value = params[key];
    if (value === undefined) continue;
    // Existing scenes may request counts beyond the rendering cap. Expansion clamps them.
    const valid = key === 'count' ? Number.isSafeInteger(value) && value > 0
      : type === 'select' ? options.some(([option]) => option === value)
      : type === 'number' ? Number.isFinite(value) && value >= min && value <= max && (step !== 1 || Number.isInteger(value))
      : type === 'bool' ? bool(value)
      : type === 'color' ? color(value)
      : type === 'text' ? typeof value === 'string'
      : key === 'points' ? Array.isArray(value) && value.length >= 2 && Array.from(value).every((point) => vector(point, 2, 3))
      : key === 'bounds' ? value === null || (vector(value, 2) && value.every((n) => n > 0))
      : value === null || (kind === 'arch' ? object(value) && Object.values(value).every(color)
        : Array.isArray(value) && Array.from(value).every(color));
    if (!valid) throw new Error(`${kind}.params.${key} 无效`);
  }
  if (kind === 'scatter' && (params.minSlope ?? 0) > (params.maxSlope ?? 0.6)) throw new Error('scatter.params 坡度范围无效');
  if (params.seed !== undefined && (!Number.isInteger(params.seed) || params.seed < 1 || params.seed > 9999)) {
    throw new Error(`${kind}.params.seed 无效`);
  }
}

function validateFields(label, value, fields) {
  if (value === undefined) return;
  if (!object(value)) throw new Error(`${label} 无效`);
  for (const [key, valid] of Object.entries(fields)) {
    if (value[key] !== undefined && !valid(value[key])) throw new Error(`${label}.${key} 无效`);
  }
}

const motionFields = { type: oneOf('float', 'spin', 'sway', 'breathe', 'orbit'), speed: Number.isFinite,
  amp: nonnegative, axis: oneOf('x', 'y', 'z'), phase: Number.isFinite };
const emitFields = { color, intensity: nonnegative, autoNight: bool };
const outlineFields = { thickness: nonnegative, color, strength: nonnegative };
const lookFields = { preset: oneOf('natural', 'warm', 'cool', 'cinematic', 'stylized'), saturation: nonnegative,
  contrast: nonnegative, vignette: nonnegative, outline: (v) => bool(v) || object(v) };
const validSurface = oneOf('auto', 'stone', 'wood', 'lawn', 'gravel', 'sand');

export function validateScene(scene, expectedId) {
  if (!scene || typeof scene !== 'object' || Array.isArray(scene)) throw new Error('场景必须是对象');
  if (scene.version !== 1 || !isSceneId(scene.id) || (expectedId && scene.id !== expectedId)) throw new Error('场景 id 或版本无效');
  if (!scene.env || !scene.camera || !Array.isArray(scene.nodes)) throw new Error('场景缺少 env、camera 或 nodes');
  validateFields('env.look', scene.env.look, lookFields);
  if (object(scene.env.look?.outline)) validateFields('env.look.outline', scene.env.look.outline, outlineFields);
  const ids = new Set();
  for (const node of scene.nodes) {
    if (!node || !/^n_[a-z0-9]{6}$/.test(node.id || '') || ids.has(node.id)) throw new Error('节点 id 无效或重复');
    ids.add(node.id);
    if (!/^[a-z][a-z0-9-]*$/.test(node.kind || '') || typeof node.params !== 'object' || !node.params || Array.isArray(node.params)) throw new Error(`节点 ${node.id} 无效`);
    if (GENERATOR_KINDS.includes(node.kind)) validateGenerator(node.kind, node.params);
    validateFields('overrides.motion', node.overrides?.motion, motionFields);
    validateFields('overrides.emit', node.overrides?.emit, emitFields);
    if (node.kind === 'terrain' && Array.isArray(node.params.pads)) {
      for (const pad of node.params.pads) {
        const surface = Array.isArray(pad) ? pad[5] : pad?.surface;
        if (surface !== undefined && !validSurface(surface)) throw new Error('terrain.params.pads surface 无效');
      }
    }
  }
  for (const node of scene.nodes) if (node.parent !== null && !ids.has(node.parent)) throw new Error(`节点 ${node.id} 的 parent 无效`);
  for (const node of scene.nodes) { const seen = new Set([node.id]); let parent = node.parent; while (parent) { if (seen.has(parent)) throw new Error('节点 parent 形成环'); seen.add(parent); parent = scene.nodes.find((n) => n.id === parent).parent; } }
  validateAssets(scene);
  return scene;
}
function validateAssets(value) {
  if (Array.isArray(value)) return value.forEach((v) => validateAssets(v));
  if (!value || typeof value !== 'object') return;
  for (const [name, child] of Object.entries(value)) {
    if (typeof child === 'string' && /(?:src|texture|model|asset)$/.test(name)) {
      const catalogId = /asset$/.test(name) && /^[\w-]+\/[\w-]+$/.test(child);
      const assetPath = child.startsWith('art-desk/assets/') && child.length > 'art-desk/assets/'.length;
      if ((!assetPath && !catalogId) || /(?:\.\.|teardown-vault|[\\:%?#\0]|^\/)/i.test(child)) throw new Error(`资产路径无效: ${name}`);
    }
    validateAssets(child);
  }
}
export async function readScene(id, { allowLastGood = false } = {}) {
  if (!isSceneId(id)) throw Object.assign(new Error('sceneId 无效'), { status: 400 });
  const file = scenePath(id); let text;
  try { text = await fs.readFile(file, 'utf8'); const scene = validateScene(JSON.parse(text), id); lastGood.set(id, scene); return { scene, text }; }
  catch (error) {
    if (allowLastGood && lastGood.has(id)) return { scene: lastGood.get(id), text: null, lastGood: true };
    if (error instanceof SyntaxError) { const parsed = jsonError(error); Object.assign(error, { status: 422, ...lineColumn(text || '', parsed.position), publicMessage: parsed.error }); }
    else if (!error.status) error.status = error.code === 'ENOENT' ? 404 : 422;
    throw error;
  }
}
export async function writeScene(id, scene) { validateScene(scene, id); const text = `${JSON.stringify(scene, null, 2)}\n`; await atomicWrite(scenePath(id), text); lastGood.set(id, scene); return text; }
