// 场景与底子：列出已有场景、列出底子模板、从底子新建场景（新文件，不覆盖已有）。
import fs from 'node:fs/promises';
import path from 'node:path';
import { desk, scenesDir, scenePath, isSceneId } from './common.mjs';
import { withLock } from './lock.mjs';
import { writeScene } from './scene.mjs';

export const basesDir = path.join(desk, 'bases');
async function readJsonDir(dir) {
  const names = (await fs.readdir(dir).catch(() => [])).filter((n) => /^[a-z][a-z0-9-]*\.json$/.test(n));
  const out = [];
  for (const name of names) {
    try { const data = JSON.parse(await fs.readFile(path.join(dir, name), 'utf8')); out.push({ id: name.slice(0, -5), name: data.name || name.slice(0, -5), blurb: data.blurb || '', data }); }
    catch { out.push({ id: name.slice(0, -5), name: `${name}（文件坏了）`, blurb: '', data: null }); }
  }
  return out;
}
export async function listScenes() { return (await readJsonDir(scenesDir)).map(({ id, name, blurb }) => ({ id, name, blurb })); }
export async function listBases() { return (await readJsonDir(basesDir)).filter((b) => b.data).map(({ id, name, blurb }) => ({ id, name, blurb })); }
export async function createScene({ from, name } = {}) {
  if (!isSceneId(from)) throw Object.assign(new Error('底子 id 无效'), { status: 400 });
  const base = JSON.parse(await fs.readFile(path.join(basesDir, `${from}.json`), 'utf8').catch(() => { throw Object.assign(new Error(`没有这个底子：${from}`), { status: 404 }); }));
  return withLock(async () => {
    let n = 1; let id = from;
    for (;;) { try { await fs.access(scenePath(id)); id = `${from}-${++n}`; } catch { break; } }
    const scene = { ...structuredClone(base), id, name: name || (n > 1 ? `${base.name || from} ${n}` : base.name || from) };
    delete scene.blurb;
    await writeScene(id, scene);
    return { id, name: scene.name };
  });
}
