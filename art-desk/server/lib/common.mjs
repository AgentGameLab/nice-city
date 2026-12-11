import fs from 'node:fs/promises';
import path from 'node:path';

export const root = path.resolve(import.meta.dirname, '../../..');
export const desk = path.join(root, 'art-desk');
export const builtinScenesDir = path.join(desk, 'scenes');
const SEED_SCENES = ['sandbox.json', 'open-world.json', 'showcase.json', 'tokyo.json'];
const dataRoot = process.env.WISH_DATA_DIR || process.env.WISHDESK_DATA_DIR;
export const scenesDir = dataRoot ? path.resolve(dataRoot, 'scenes') : builtinScenesDir;
// 测试用 ART_DESK_STATE 指到临时目录，别清掉正在跑的服务的工单与撤销日志
export const stateDir = process.env.ART_DESK_STATE
  ? path.resolve(process.env.ART_DESK_STATE)
  : (dataRoot ? path.resolve(dataRoot, '.state') : path.join(desk, '.state'));
export const ticketsDir = path.join(stateDir, 'tickets');
export const scenePath = (id) => path.join(scenesDir, `${id}.json`);
export const isSceneId = (id) => typeof id === 'string' && /^[a-z][a-z0-9-]*$/.test(id);

export async function ensureDirs() {
  await fs.mkdir(scenesDir, { recursive: true });
  await fs.mkdir(ticketsDir, { recursive: true });
  if (scenesDir !== builtinScenesDir) {
    const existing = (await fs.readdir(scenesDir).catch(() => [])).filter((name) => name.endsWith('.json'));
    if (!existing.length) {
      const builtin = await fs.readdir(builtinScenesDir).catch(() => []);
      const candidates = SEED_SCENES.filter((name) => builtin.includes(name));
      const toCopy = candidates.length ? candidates : builtin.filter((name) => name.endsWith('.json') && isSceneId(name.slice(0, -5)));
      for (const name of toCopy) {
        await fs.copyFile(path.join(builtinScenesDir, name), path.join(scenesDir, name), fs.constants.COPYFILE_EXCL).catch((error) => {
          if (error.code !== 'EEXIST') throw error;
        });
      }
    }
  }
}
export async function atomicWrite(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  await fs.writeFile(temp, data, 'utf8');
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(temp, file);
      return;
    } catch (error) {
      if ((error.code === 'EPERM' || error.code === 'EBUSY' || error.code === 'EACCES') && attempt < 5) {
        await new Promise((resolve) => setTimeout(resolve, 15 * (attempt + 1)));
        continue;
      }
      await fs.rm(temp, { force: true }).catch(() => {});
      throw error;
    }
  }
}
export function jsonError(error) {
  const match = /position (\d+)/.exec(error.message);
  const position = match ? Number(match[1]) : 0;
  return { error: '场景 JSON 无效', position };
}
export function lineColumn(text, position) {
  const before = text.slice(0, position); const lines = before.split('\n');
  return { line: lines.length, column: lines.at(-1).length + 1 };
}
