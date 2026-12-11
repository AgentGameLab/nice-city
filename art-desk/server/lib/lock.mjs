import fs from 'node:fs/promises';
import path from 'node:path';
import { stateDir } from './common.mjs';

const lockPath = path.join(stateDir, 'scene.lock');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function ownerAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}
export async function acquireLock({ timeout = 10_000 } = {}) {
  await fs.mkdir(stateDir, { recursive: true });
  const started = Date.now();
  for (;;) {
    try {
      const handle = await fs.open(lockPath, 'wx');
      await handle.writeFile(JSON.stringify({ pid: process.pid, ts: new Date().toISOString() }), 'utf8');
      return async () => { try { await handle.close(); } finally { await fs.unlink(lockPath).catch(() => {}); } };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        const owner = JSON.parse(await fs.readFile(lockPath, 'utf8'));
        if (!(await ownerAlive(owner.pid))) await fs.unlink(lockPath).catch(() => {});
      } catch (readError) { if (readError.code !== 'ENOENT') await fs.unlink(lockPath).catch(() => {}); }
      if (Date.now() - started >= timeout) throw Object.assign(new Error('场景文件锁超时'), { code: 'LOCK_TIMEOUT' });
      await delay(50);
    }
  }
}
export async function withLock(fn) { const release = await acquireLock(); try { return await fn(); } finally { await release(); } }
