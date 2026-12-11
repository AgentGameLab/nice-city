import fs from 'node:fs/promises';
import path from 'node:path';
import { stateDir, atomicWrite, isSceneId } from './common.mjs';
import { withLock } from './lock.mjs';
import { readScene, validateScene, writeScene } from './scene.mjs';
import { applyBatch } from './ops.mjs';
import { getTicket, saveTicket } from './tickets.mjs';

const journalPath = (id) => path.join(stateDir, `${id}.journal.jsonl`);
function historyPath(id) {
  if (!isSceneId(id)) throw Object.assign(new Error('sceneId 无效'), { status: 400 });
  return path.join(stateDir, `${id}.history.json`);
}
export async function readSceneRev(id) { return (await readHistory(id)).rev; }
async function readHistory(id) { try { return JSON.parse(await fs.readFile(historyPath(id), 'utf8')); } catch (error) { if (error.code === 'ENOENT') return { rev: 0, undo: [], redo: [] }; throw error; } }
async function saveHistory(id, history) { await atomicWrite(historyPath(id), `${JSON.stringify(history)}\n`); }
async function appendJournal(id, entry) { await fs.mkdir(stateDir, { recursive: true }); await fs.appendFile(journalPath(id), `${JSON.stringify(entry)}\n`, 'utf8'); }
async function readJournal(id) {
  const text = await fs.readFile(journalPath(id), 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  return text.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
}
export async function getScene(id, options) { const [loaded, history] = await Promise.all([readScene(id, options), readHistory(id)]); return { rev: history.rev, scene: loaded.scene, lastGood: loaded.lastGood }; }

function applyChange(before, { ops, snapshot, nodeOrder }) {
  if (snapshot) return { scene: validateScene(snapshot, before.id) };
  const result = applyBatch(before, ops);
  if (nodeOrder) {
    const rank = new Map(nodeOrder.map((id, index) => [id, index]));
    result.scene.nodes.sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
  }
  return result;
}

function summarize(before, after, entry) {
  const previous = new Map(before.nodes.map((node) => [node.id, node]));
  const next = new Map(after.nodes.map((node) => [node.id, node]));
  const groups = new Set();
  const touched = new Set();
  for (const id of new Set([...previous.keys(), ...next.keys()])) {
    if (JSON.stringify(previous.get(id)) !== JSON.stringify(next.get(id))) touched.add(id);
  }
  for (const op of entry.ops ?? []) {
    if (op.id || op.node?.id) touched.add(op.id ?? op.node.id);
  }
  for (const id of touched) {
    for (const nodes of [previous, next]) {
      for (let node = nodes.get(id); node; node = nodes.get(node.parent)) {
        if (node.kind === 'group') groups.add(node.id);
      }
    }
  }
  const summary = {
    rev: entry.rev,
    summary: entry.label,
    ticketId: entry.ticket ?? null,
    groupIds: [...groups],
    touchedNodeIds: [...touched],
  };
  if (entry.authorId) summary.authorId = entry.authorId;
  if (entry.authorName) summary.authorName = entry.authorName;
  return summary;
}

function reverse(scene, entry) {
  return applyChange(scene, { ops: entry.inverse, snapshot: entry.previousScene, nodeOrder: entry.previousNodeOrder }).scene;
}

export async function recentHistory(id, scene, rev) {
  const entries = (await readJournal(id)).filter((entry) => entry.rev <= rev).slice(-5);
  const summaries = [];
  for (const entry of entries.reverse()) {
    const before = reverse(scene, entry);
    summaries.unshift(summarize(before, scene, entry));
    scene = before;
  }
  return summaries;
}

function countTouchedNodes(entry) {
  if (entry.snapshot && entry.previousScene) {
    const previous = new Map(entry.previousScene.nodes.map((node) => [node.id, node]));
    const next = new Map(entry.snapshot.nodes.map((node) => [node.id, node]));
    let count = 0;
    for (const id of new Set([...previous.keys(), ...next.keys()])) {
      if (JSON.stringify(previous.get(id)) !== JSON.stringify(next.get(id))) count++;
    }
    return count;
  }

  const ids = new Set();
  for (const op of [...(entry.ops ?? []), ...(entry.inverse ?? [])]) {
    const id = op.id ?? op.node?.id;
    if (id != null) ids.add(id);
  }
  return ids.size;
}

export async function listHistory(id, limit = 25) {
  await readScene(id);
  const history = await readHistory(id);
  const journal = await readJournal(id);
  const entries = journal.filter((entry) => entry.rev <= history.rev)
    .sort((a, b) => b.rev - a.rev)
    .slice(0, limit)
    .map((entry) => {
      const item = {
        rev: entry.rev,
        summary: entry.label || '编辑场景',
        time: entry.ts ?? null,
        ticketId: entry.ticket ?? null,
        touchedCount: countTouchedNodes(entry),
      };
      if (entry.authorId) item.authorId = entry.authorId;
      if (entry.authorName) item.authorName = entry.authorName;
      return item;
    });
  return { sceneId: id, rev: history.rev, entries };
}

// ---------- Write Set 乐观合并与冲突分析 ----------

function pathsOverlap(a, b) {
  return a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);
}

function extractEntryWriteSet(entry) {
  const added = new Set();
  const removed = new Set();
  const props = new Map(); // nodeId -> Set<path>
  const envs = new Set();
  const parentDeps = new Set();
  const addProp = (id, p) => {
    let set = props.get(id);
    if (!set) { set = new Set(); props.set(id, set); }
    set.add(p);
  };
  for (const op of entry.ops ?? []) {
    if (!op || typeof op !== 'object') continue;
    if (op.op === 'add' && op.node?.id) {
      added.add(op.node.id);
      if (op.node.parent) parentDeps.add(op.node.parent);
    } else if (op.op === 'remove' && op.id) {
      removed.add(op.id);
    } else if ((op.op === 'set' || op.op === 'unset') && op.id) {
      addProp(op.id, String(op.path || ''));
    } else if (op.op === 'env' || (op.op === 'unset' && !op.id)) {
      envs.add(String(op.path || ''));
    }
  }
  // 对于 remove 产生的 inverse，包含被删子树所有节点 id
  for (const inv of entry.inverse ?? []) {
    if (inv?.op === 'add' && inv.node?.id) removed.add(inv.node.id);
  }
  return { added, removed, props, envs, parentDeps };
}

function entryTouchedKeys(entry) {
  const keys = new Set();
  if (entry.snapshot && entry.previousScene) {
    const prev = new Map(entry.previousScene.nodes.map((n) => [n.id, n]));
    const next = new Map(entry.snapshot.nodes.map((n) => [n.id, n]));
    for (const id of new Set([...prev.keys(), ...next.keys()])) {
      if (JSON.stringify(prev.get(id)) !== JSON.stringify(next.get(id))) keys.add(id);
    }
    if (JSON.stringify(entry.previousScene.env) !== JSON.stringify(entry.snapshot.env)) keys.add('env');
    if (JSON.stringify(entry.previousScene.camera) !== JSON.stringify(entry.snapshot.camera)) keys.add('camera');
    return keys;
  }
  const ws = extractEntryWriteSet(entry);
  for (const id of ws.added) keys.add(id);
  for (const id of ws.removed) keys.add(id);
  for (const id of ws.props.keys()) keys.add(id);
  for (const p of ws.envs) keys.add(`env:${p}`);
  return keys;
}

function arrayPrefixEqual(prefix, full) {
  if (!Array.isArray(prefix) || !Array.isArray(full) || full.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (JSON.stringify(prefix[i]) !== JSON.stringify(full[i])) return false;
  }
  return true;
}

function computeBaseScene(currentScene, intervening) {
  let scene = structuredClone(currentScene);
  for (let i = intervening.length - 1; i >= 0; i--) {
    scene = reverse(scene, intervening[i]);
  }
  return scene;
}

function tryRebaseOps(incomingOps, currentScene, intervening) {
  const opsCopy = structuredClone(incomingOps);
  const incomingWs = extractEntryWriteSet({ ops: opsCopy });
  const mergedPadKeys = new Set(); // nodeId whose params.pads was cleanly append-merged
  let baseScene = null;

  // 先尝试识别并合并 terrain.params.pads 纯追加
  for (let i = 0; i < opsCopy.length; i++) {
    const op = opsCopy[i];
    if (op?.op !== 'set' || op.path !== 'params.pads' || !op.id || !Array.isArray(op.value)) continue;
    const currentNode = currentScene.nodes.find((n) => n.id === op.id);
    if (!currentNode || currentNode.kind !== 'terrain') continue;
    const touchedInBetween = intervening.some((entry) => {
      const ws = extractEntryWriteSet(entry);
      return ws.props.get(op.id)?.has('params.pads');
    });
    if (!touchedInBetween) continue;
    try {
      baseScene ??= computeBaseScene(currentScene, intervening);
    } catch {
      continue;
    }
    const baseNode = baseScene.nodes.find((n) => n.id === op.id);
    const basePads = Array.isArray(baseNode?.params?.pads) ? baseNode.params.pads : [];
    const currentPads = Array.isArray(currentNode.params?.pads) ? currentNode.params.pads : [];
    if (arrayPrefixEqual(basePads, op.value) && arrayPrefixEqual(basePads, currentPads)) {
      const addedPads = op.value.slice(basePads.length);
      opsCopy[i] = { ...op, value: [...currentPads, ...addedPads] };
      mergedPadKeys.add(op.id);
    }
  }

  const conflictNodesSet = new Set();
  const byAuthor = [];

  for (const entry of intervening) {
    if (entry.snapshot) {
      // 全量回滚/快照无法做细粒度合并
      const touched = [...entryTouchedKeys(entry)];
      const nodes = touched.length ? touched : ['*'];
      for (const k of nodes) conflictNodesSet.add(k);
      byAuthor.push({ authorId: entry.authorId ?? null, authorName: entry.authorName ?? entry.source ?? '未知', rev: entry.rev, nodes });
      continue;
    }
    const ws = extractEntryWriteSet(entry);
    const hitNodes = new Set();

    // 1. 双方 add 同一个 id
    for (const id of incomingWs.added) {
      if (ws.added.has(id)) hitNodes.add(id);
    }
    // 2. incoming 依赖的 parent 被中间删了
    for (const pid of incomingWs.parentDeps) {
      if (ws.removed.has(pid)) hitNodes.add(pid);
    }
    // 3. incoming remove 的节点被中间动过（add / remove / prop / parentDep）
    for (const id of incomingWs.removed) {
      if (ws.removed.has(id) || ws.added.has(id) || ws.props.has(id) || ws.parentDeps.has(id)) hitNodes.add(id);
    }
    // 4. incoming 改属性的节点被中间删了，或改了重叠属性
    for (const [id, inPaths] of incomingWs.props.entries()) {
      if (ws.removed.has(id)) {
        hitNodes.add(id);
        continue;
      }
      const otherPaths = ws.props.get(id);
      if (!otherPaths) continue;
      for (const ip of inPaths) {
        if (ip === 'params.pads' && mergedPadKeys.has(id)) continue;
        for (const op of otherPaths) {
          if (pathsOverlap(ip, op)) {
            hitNodes.add(id);
            break;
          }
        }
      }
    }
    // 5. env / camera 路径重叠
    for (const ip of incomingWs.envs) {
      for (const op of ws.envs) {
        if (pathsOverlap(ip, op)) {
          hitNodes.add(`env:${ip}`);
          break;
        }
      }
    }

    if (hitNodes.size) {
      const nodes = [...hitNodes];
      for (const k of nodes) conflictNodesSet.add(k);
      byAuthor.push({
        authorId: entry.authorId ?? null,
        authorName: entry.authorName ?? entry.source ?? '未知',
        rev: entry.rev,
        nodes,
      });
    }
  }

  if (conflictNodesSet.size) {
    return { conflict: true, conflictNodes: [...conflictNodesSet], byAuthor };
  }
  return { conflict: false, ops: opsCopy };
}

async function commit(id, payload, history, { move = 'normal', target, change = { ops: payload.ops } } = {}) {
  const { scene: before } = await readScene(id);
  const { scene, inverse } = applyChange(before, change);
  history.rev += 1;
  const entry = {
    rev: history.rev,
    ts: new Date().toISOString(),
    label: payload.label || '编辑场景',
    source: payload.source || 'desk',
    ticket: payload.ticket,
    authorId: payload.authorId ?? null,
    authorName: payload.authorName ?? null,
    agentId: payload.agentId ?? null,
    ...change,
    inverse,
  };
  if (change.snapshot) entry.previousScene = before;
  else if (change.ops.some((op) => op.op === 'remove')) entry.previousNodeOrder = before.nodes.map((node) => node.id);
  await writeScene(id, scene);
  await appendJournal(id, entry);
  if (move === 'normal') { history.undo.push(entry); history.redo = []; }
  else if (move === 'undo') history.redo.push(target);
  else history.undo.push(target);
  await saveHistory(id, history);
  return entry;
}

export async function submitOps(payload, { finish, strictBaseRev = false } = {}) {
  return withLock(async () => {
    const id = payload.sceneId;
    const history = await readHistory(id);
    let opsToApply = payload.ops;
    let rebased = false;

    if (payload.baseRev !== undefined && payload.baseRev !== history.rev) {
      if (strictBaseRev || !Number.isInteger(payload.baseRev) || payload.baseRev < 0 || payload.baseRev > history.rev) {
        return { conflict: true, rev: history.rev, conflictNodes: [], byAuthor: [] };
      }
      const journal = (await readJournal(id)).filter((entry) => entry.rev > payload.baseRev && entry.rev <= history.rev);
      if (journal.length !== history.rev - payload.baseRev) {
        return { conflict: true, rev: history.rev, conflictNodes: ['*'], byAuthor: [] };
      }
      const { scene: currentScene } = await readScene(id);
      const merge = tryRebaseOps(payload.ops, currentScene, journal);
      if (merge.conflict) {
        return { conflict: true, rev: history.rev, conflictNodes: merge.conflictNodes, byAuthor: merge.byAuthor };
      }
      opsToApply = merge.ops;
      rebased = true;
    }

    const ticket = finish ? await getTicket(payload.ticket) : null;
    if (ticket && (ticket.sceneId !== id || (ticket.status !== 'claimed' && !(finish.allowQueued && ticket.status === 'queued')))) {
      throw Object.assign(new Error('工单状态无效或不属于该场景'), { status: 400 });
    }
    let entry;
    try {
      entry = await commit(id, { ...payload, ops: opsToApply, label: payload.label ?? ticket?.say }, history);
    } catch (error) {
      error.index ??= await findBadIndex(id, opsToApply);
      throw error;
    }
    if (ticket) {
      await saveTicket({
        ...ticket,
        status: 'done',
        reply: finish.reply,
        rev: entry.rev,
        leaseUntil: null,
        finishedAt: new Date().toISOString(),
      });
    }
    return rebased ? { rev: entry.rev, rebased: true } : { rev: entry.rev };
  });
}

async function findBadIndex(id, ops) {
  let current = (await readScene(id)).scene;
  for (let index = 0; index < ops.length; index += 1) {
    try { current = applyBatch(current, [ops[index]]).scene; } catch { return index; }
  }
  return 0;
}

function sanitizeForcedInverse(scene, ops) {
  const existing = new Set(scene.nodes.map((n) => n.id));
  const out = [];
  for (const op of ops ?? []) {
    if (!op) continue;
    if (op.op === 'add' && op.node?.id) {
      if (existing.has(op.node.id)) {
        out.push({ op: 'remove', id: op.node.id });
      }
      out.push(op);
      existing.add(op.node.id);
    } else if (op.op === 'remove' && op.id) {
      if (existing.has(op.id)) {
        out.push(op);
        existing.delete(op.id);
      }
    } else if ((op.op === 'set' || op.op === 'unset') && op.id) {
      if (existing.has(op.id)) out.push(op);
    } else {
      out.push(op);
    }
  }
  return out;
}

export async function undo(id, { authorId = null, authorName = null, force = false } = {}) {
  return withLock(async () => {
    const history = await readHistory(id);
    let targetIndex = -1;
    if (authorId) {
      for (let i = history.undo.length - 1; i >= 0; i--) {
        if (history.undo[i]?.authorId === authorId) { targetIndex = i; break; }
      }
    } else {
      targetIndex = history.undo.length - 1;
    }
    if (targetIndex < 0) throw Object.assign(new Error('没有可撤销操作'), { status: 400 });

    const target = history.undo[targetIndex];
    if (authorId) {
      const targetKeys = entryTouchedKeys(target);
      const journal = (await readJournal(id)).filter((e) => e.rev > target.rev && e.rev <= history.rev && e.authorId !== authorId);
      const touchedBy = [];
      for (const later of journal) {
        const laterKeys = entryTouchedKeys(later);
        const overlap = [...targetKeys].filter((k) => laterKeys.has(k));
        if (overlap.length) {
          touchedBy.push({
            authorId: later.authorId ?? null,
            authorName: later.authorName ?? later.source ?? '其他成员',
            rev: later.rev,
            nodes: overlap,
          });
        }
      }
      if (touchedBy.length && !force) {
        return {
          needsConfirm: true,
          targetRev: target.rev,
          targetLabel: target.label,
          touchedBy,
        };
      }
    }

    history.undo.splice(targetIndex, 1);
    const isTop = targetIndex === history.undo.length;
    let change;
    if (isTop) {
      change = { ops: target.inverse, snapshot: target.previousScene, nodeOrder: target.previousNodeOrder };
    } else if (target.previousScene) {
      change = { snapshot: target.previousScene };
    } else {
      const { scene: currentScene } = await readScene(id);
      const safeOps = force ? sanitizeForcedInverse(currentScene, target.inverse) : target.inverse;
      if (!safeOps.length) throw Object.assign(new Error('目标变更已被后续操作覆盖，无可撤销项'), { status: 409 });
      change = { ops: safeOps };
    }

    const entry = await commit(id, {
      label: `撤销：${target.label}`,
      authorId: authorId ?? target.authorId ?? null,
      authorName: authorName ?? target.authorName ?? null,
    }, history, { move: 'undo', target, change });
    return { rev: entry.rev, undone: target.rev };
  });
}

export async function redo(id, { authorId = null, authorName = null } = {}) {
  return withLock(async () => {
    const history = await readHistory(id);
    let targetIndex = -1;
    if (authorId) {
      for (let i = history.redo.length - 1; i >= 0; i--) {
        if (history.redo[i]?.authorId === authorId) { targetIndex = i; break; }
      }
    } else {
      targetIndex = history.redo.length - 1;
    }
    if (targetIndex < 0) throw Object.assign(new Error('没有可重做操作'), { status: 400 });
    const [target] = history.redo.splice(targetIndex, 1);
    const change = { ops: target.ops, snapshot: target.snapshot, nodeOrder: target.nodeOrder };
    const entry = await commit(id, {
      label: `重做：${target.label}`,
      authorId: authorId ?? target.authorId ?? null,
      authorName: authorName ?? target.authorName ?? null,
    }, history, { move: 'redo', target, change });
    return { rev: entry.rev, redone: target.rev };
  });
}

export async function rollback(id, { rev, ticket, authorId = null, authorName = null } = {}) {
  return withLock(async () => {
    const history = await readHistory(id);
    const journal = (await readJournal(id)).filter((entry) => entry.rev <= history.rev);
    if (ticket !== undefined) {
      const first = journal.find((entry) => entry.ticket === ticket);
      if (!first) throw new Error('该场景没有这个工单的提交');
      rev = first.rev - 1;
    }
    if (!Number.isSafeInteger(rev) || rev < 0 || rev > history.rev) throw new Error('目标 revision 无效');
    let { scene } = await readScene(id);
    let current = history.rev;
    for (const entry of journal.reverse()) {
      if (current === rev) break;
      if (entry.rev !== current) throw new Error('提交日志不连续，无法回滚');
      scene = reverse(scene, entry);
      current--;
    }
    if (current !== rev) throw new Error('提交日志缺失，无法回滚');
    const entry = await commit(id, {
      label: `回滚到 rev ${rev}`,
      source: 'session',
      authorId,
      authorName,
    }, history, { change: { snapshot: scene } });
    return { rev: entry.rev, restoredRev: rev };
  });
}
export const rollbackScene = rollback;
