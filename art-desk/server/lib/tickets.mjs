import fs from 'node:fs/promises';
import path from 'node:path';
import { ticketsDir, atomicWrite, isSceneId } from './common.mjs';
import { withLock } from './lock.mjs';

export const DEFAULT_LEASE_SECONDS = 180;

const ticketPath = (id) => path.join(ticketsDir, `${id}.json`);
const imagePath = (id) => path.join(ticketsDir, `${id}.png`);
const heartbeatPath = path.join(ticketsDir, '..', 'heartbeat');
const ticketCache = new Map();
const heartbeatCache = new Map();

export async function readCachedFile(cache, file, read) {
  try {
    const { mtimeNs, ctimeNs, ino, size } = await fs.stat(file, { bigint: true });
    const stamp = `${mtimeNs}:${ctimeNs}:${ino}:${size}`;
    const cached = cache.get(file);
    if (cached?.stamp === stamp) return cached.value;
    const value = await read(file);
    cache.set(file, { stamp, value });
    return value;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    cache.delete(file);
    return undefined;
  }
}

export { ticketPath, imagePath };

export async function createTicket(input) {
  if (!input?.sceneId || !input?.say) throw Object.assign(new Error('sceneId 和 say 必填'), { status: 400 });
  const local = input.local === true;
  if (local && (!isSceneId(input.sceneId) || typeof input.say !== 'string' || typeof input.reply !== 'string' || !input.reply.trim() || !Number.isSafeInteger(input.rev) || input.rev < 0)) {
    throw Object.assign(new Error('即时工单需要有效的场景、答复和 rev'), { status: 400 });
  }
  return withLock(async () => {
    await fs.mkdir(ticketsDir, { recursive: true });
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const createdAt = new Date().toISOString();
    const ticket = {
      id,
      sceneId: input.sceneId,
      say: input.say,
      target: input.target ?? null,
      camera: input.camera ?? null,
      layout: Array.isArray(input.layout) ? input.layout : null,
      status: 'queued',
      createdAt,
      authorId: input.authorId ?? null,
      authorName: input.authorName ?? null,
      authorColor: input.authorColor ?? null,
      targetAgentId: input.targetAgentId ?? null,
      targetAgentName: input.targetAgentName ?? null,
      clientSessionId: input.clientSessionId ?? null,
      claimedByAgentId: null,
      leaseUntil: null,
      progressText: null,
    };
    if (local) Object.assign(ticket, { local: true, status: 'done', reply: input.reply, rev: input.rev, finishedAt: createdAt });
    await atomicWrite(ticketPath(id), `${JSON.stringify(ticket, null, 2)}\n`);
    if (!local && typeof input.shot === 'string' && input.shot.startsWith('data:image/png;base64,')) {
      await fs.writeFile(imagePath(id), Buffer.from(input.shot.slice('data:image/png;base64,'.length), 'base64'));
    }
    return ticket;
  });
}

export async function getTicket(id) {
  if (typeof id !== 'string' || !/^[a-z0-9_-]+$/i.test(id)) throw Object.assign(new Error('工单 id 无效'), { status: 400 });
  try {
    return JSON.parse(await fs.readFile(ticketPath(id), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') throw Object.assign(new Error(`工单不存在: ${id}`), { status: 404 });
    throw error;
  }
}

export async function saveTicket(ticket) {
  await atomicWrite(ticketPath(ticket.id), `${JSON.stringify(ticket, null, 2)}\n`);
}

export async function hasTicketShot(id) {
  try {
    await fs.access(imagePath(id));
    return true;
  } catch {
    return false;
  }
}

export async function listTickets(sceneId, { limit = 50, targetAgentId = null, statuses = null } = {}) {
  const names = await fs.readdir(ticketsDir).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const files = new Set(names.filter((name) => name.endsWith('.json')).map((name) => path.join(ticketsDir, name)));
  for (const file of ticketCache.keys()) if (!files.has(file)) ticketCache.delete(file);
  const tickets = await Promise.all([...files].map((file) => readCachedFile(ticketCache, file, async () => JSON.parse(await fs.readFile(file, 'utf8')))));
  const statusSet = Array.isArray(statuses) ? new Set(statuses) : null;
  return tickets
    .filter((ticket) => {
      if (!ticket) return false;
      if (sceneId && sceneId !== '*' && ticket.sceneId !== sceneId) return false;
      if (targetAgentId && ticket.targetAgentId !== targetAgentId) return false;
      if (statusSet && !statusSet.has(ticket.status)) return false;
      return true;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit);
}

/** 扫描并自动释放超时的 claimed 工单回 queued */
export async function reapExpiredLeases(now = Date.now()) {
  const all = await listTickets(undefined, { limit: Infinity });
  const expired = all.filter((t) => t.status === 'claimed' && t.leaseUntil && Date.parse(t.leaseUntil) <= now);
  if (!expired.length) return [];
  return withLock(async () => {
    const released = [];
    for (const item of expired) {
      let current;
      try { current = await getTicket(item.id); } catch { continue; }
      if (current.status !== 'claimed' || !current.leaseUntil || Date.parse(current.leaseUntil) > now) continue;
      const updated = {
        ...current,
        status: 'queued',
        claimedByAgentId: null,
        leaseUntil: null,
        progressText: null,
        requeuedAt: new Date(now).toISOString(),
        requeueCount: (current.requeueCount ?? 0) + 1,
      };
      await saveTicket(updated);
      released.push(updated);
    }
    return released;
  });
}

export async function claimNext({ agentId = null, sceneId = null, leaseSeconds = DEFAULT_LEASE_SECONDS } = {}) {
  await reapExpiredLeases();
  return withLock(async () => {
    const all = await listTickets(sceneId || undefined, { limit: Infinity });
    const ticket = all.findLast((item) => {
      if (item.status !== 'queued') return false;
      if (agentId && item.targetAgentId && item.targetAgentId !== agentId) return false;
      if (agentId && !item.targetAgentId) return false;
      return true;
    });
    if (!ticket) return null;
    const now = Date.now();
    const ttlMs = Math.max(10, Math.min(3600, Number(leaseSeconds) || DEFAULT_LEASE_SECONDS)) * 1000;
    const claimed = {
      ...ticket,
      status: 'claimed',
      claimedAt: new Date(now).toISOString(),
      claimedByAgentId: agentId ?? ticket.targetAgentId ?? null,
      leaseUntil: new Date(now + ttlMs).toISOString(),
    };
    await saveTicket(claimed);
    return claimed;
  });
}

export async function claimTicket({ ticketId = null, agentId, sceneId = null, leaseSeconds = DEFAULT_LEASE_SECONDS } = {}) {
  if (!agentId) throw Object.assign(new Error('缺少 agentId'), { status: 400 });
  if (!ticketId) return claimNext({ agentId, sceneId, leaseSeconds });
  await reapExpiredLeases();
  return withLock(async () => {
    const ticket = await getTicket(ticketId);
    if (sceneId && sceneId !== '*' && ticket.sceneId !== sceneId) {
      throw Object.assign(new Error('工单不属于该场景'), { status: 400 });
    }
    if (ticket.targetAgentId && ticket.targetAgentId !== agentId) {
      throw Object.assign(new Error(`工单指派给 ${ticket.targetAgentId}，${agentId} 无权领取`), { status: 403 });
    }
    if (ticket.status !== 'queued') {
      throw Object.assign(new Error(`工单当前状态为 ${ticket.status}，无法领取`), { status: 409 });
    }
    const now = Date.now();
    const ttlMs = Math.max(10, Math.min(3600, Number(leaseSeconds) || DEFAULT_LEASE_SECONDS)) * 1000;
    const claimed = {
      ...ticket,
      status: 'claimed',
      claimedAt: new Date(now).toISOString(),
      claimedByAgentId: agentId,
      leaseUntil: new Date(now + ttlMs).toISOString(),
    };
    await saveTicket(claimed);
    return claimed;
  });
}

export async function updateTicketProgress({ ticketId, agentId, text, stage = null, extendLeaseSeconds = DEFAULT_LEASE_SECONDS } = {}) {
  if (!ticketId || typeof text !== 'string' || !text.trim()) {
    throw Object.assign(new Error('ticketId 与 progress text 必填'), { status: 400 });
  }
  return withLock(async () => {
    const ticket = await getTicket(ticketId);
    if (agentId && ticket.targetAgentId && ticket.targetAgentId !== agentId) {
      throw Object.assign(new Error(`工单归属 ${ticket.targetAgentId}，无权更新进度`), { status: 403 });
    }
    if (ticket.status !== 'claimed') {
      throw Object.assign(new Error(`工单状态为 ${ticket.status}，需先 claim 才能上报进度`), { status: 409 });
    }
    const now = Date.now();
    const ttlMs = Math.max(10, Math.min(3600, Number(extendLeaseSeconds) || DEFAULT_LEASE_SECONDS)) * 1000;
    const updated = {
      ...ticket,
      progressText: text.trim().slice(0, 200),
      progressStage: typeof stage === 'string' ? stage.trim().slice(0, 40) : ticket.progressStage ?? null,
      progressAt: new Date(now).toISOString(),
      leaseUntil: new Date(now + ttlMs).toISOString(),
    };
    await saveTicket(updated);
    return updated;
  });
}

export async function finishTicket(id, status, extra = {}, { agentId = null, allowQueued = false } = {}) {
  return withLock(async () => {
    const ticket = await getTicket(id);
    if (agentId && ticket.targetAgentId && ticket.targetAgentId !== agentId) {
      throw Object.assign(new Error(`工单归属 ${ticket.targetAgentId}，无权结束`), { status: 403 });
    }
    if (ticket.status !== 'claimed' && !(allowQueued && ticket.status === 'queued')) {
      throw Object.assign(new Error('工单未被接单'), { status: 400 });
    }
    const updated = {
      ...ticket,
      status,
      ...extra,
      leaseUntil: null,
      finishedAt: new Date().toISOString(),
    };
    await saveTicket(updated);
    return updated;
  });
}

export async function status(tickets = undefined) {
  tickets ??= await listTickets();
  const claimed = tickets.filter((ticket) => ticket.status === 'claimed').length;
  const heartbeat = await readCachedFile(heartbeatCache, heartbeatPath, async (file) => (await fs.readFile(file, 'utf8')).trim()) ?? null;
  const recentClaim = tickets.some((ticket) => ticket.status === 'claimed' && Date.now() - Date.parse(ticket.claimedAt) < 600_000);
  const alive = (heartbeat && Date.now() - Date.parse(heartbeat) < 15_000) || recentClaim;
  return { sessionAlive: Boolean(alive), lastHeartbeat: heartbeat, claimed };
}

export async function heartbeat() {
  await atomicWrite(heartbeatPath, new Date().toISOString());
}
