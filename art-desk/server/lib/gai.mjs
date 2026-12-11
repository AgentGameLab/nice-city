import fs from 'node:fs/promises';
import { isSceneId } from './common.mjs';
import { withLock } from './lock.mjs';
import { getScene, listHistory, rollbackScene, submitOps } from './store.mjs';
import {
  claimTicket,
  finishTicket,
  getTicket,
  hasTicketShot,
  imagePath,
  listTickets,
  reapExpiredLeases,
  updateTicketProgress,
} from './tickets.mjs';
import { readCatalog, readSceneModels, searchCatalog, solvePlan } from './solver.mjs';
import { findFlat, findPeak, groundInfo, prepareTerrainPlan } from './terrain.mjs';

const ACTION_TYPES = 'claim,progress,solve_plan,apply_ops,fail,rollback';
const HEARTBEAT_MS = 15_000;

function sendJson(response, code, body, extraHeaders = {}) {
  response.writeHead(code, { 'content-type': 'application/json; charset=utf-8', ...extraHeaders });
  response.end(JSON.stringify(body));
}

function gaiError(response, status, code, message, details = undefined) {
  const error = details !== undefined ? { code, message, details } : { code, message };
  return sendJson(response, status, { success: false, error });
}

function gaiOk(response, data, status = 200) {
  return sendJson(response, status, { success: true, data });
}

export function buildWorkzoneEvent(ticket) {
  return {
    type: 'workzone',
    sceneId: ticket.sceneId,
    ticketId: ticket.id,
    status: ticket.status,
    authorId: ticket.authorId ?? null,
    authorName: ticket.authorName ?? null,
    authorColor: ticket.authorColor ?? null,
    targetAgentId: ticket.targetAgentId ?? null,
    targetAgentName: ticket.targetAgentName ?? null,
    progressText: ticket.progressText ?? null,
    hit: ticket.target?.hit ?? null,
    region: ticket.target?.region ?? null,
    say: ticket.say ?? '',
  };
}

function formatVec(v) {
  if (!Array.isArray(v)) return 'null';
  return `[${v.map((n) => (Number.isFinite(n) ? Number(n.toFixed(2)) : n)).join(', ')}]`;
}

export function createGaiHandler({
  auth,
  readBody,
  broadcast,
  getPresenceUsers,
  markAgentSeen,
  onStreamOpen,
  onStreamClose,
  onSceneRev,
  settingsOps,
}) {
  const streams = new Set(); // { response, sceneId, agentId, lastSig, lastPending }

  async function computeAgentSnapshot(sceneId, agentId) {
    const allActive = await listTickets(sceneId === '*' ? undefined : sceneId, {
      limit: Infinity,
      statuses: ['queued', 'claimed'],
    });
    const mine = allActive.filter((t) => t.targetAgentId === agentId);
    const others = allActive.filter((t) => t.targetAgentId !== agentId);
    let rev = 0;
    if (sceneId !== '*') {
      try {
        rev = (await getScene(sceneId)).rev;
      } catch {
        rev = 0;
      }
    }
    const yourTurn = mine.length > 0 ? 1 : 0;
    const canSubmit = mine.length > 0 ? 1 : 0;
    const settled = mine.length === 0 ? 1 : 0;
    return {
      sceneId,
      agentId,
      yourTurn,
      canSubmit,
      settled,
      pendingCount: mine.length,
      rev,
      ticketIds: mine.map((t) => t.id),
      mine,
      others,
    };
  }

  async function notifyStreams(changedSceneId = null) {
    if (!streams.size) return;
    await Promise.all([...streams].map(async (sub) => {
      if (changedSceneId && sub.sceneId !== '*' && sub.sceneId !== changedSceneId) return;
      if (sub.response.destroyed || sub.response.writableEnded) {
        streams.delete(sub);
        return;
      }
      try {
        const snap = await computeAgentSnapshot(sub.sceneId, sub.agentId);
        const payload = {
          sceneId: snap.sceneId,
          agentId: snap.agentId,
          yourTurn: snap.yourTurn,
          canSubmit: snap.canSubmit,
          settled: snap.settled,
          pendingCount: snap.pendingCount,
          rev: snap.rev,
          ticketIds: snap.ticketIds,
        };
        const sig = JSON.stringify(payload);
        if (sig !== sub.lastSig) {
          sub.response.write(`event: state\ndata: ${sig}\n\n`);
          if (sub.lastPending > 0 && snap.pendingCount === 0) {
            sub.response.write(`event: settled\ndata: ${JSON.stringify({ sceneId: snap.sceneId, agentId: snap.agentId, ts: new Date().toISOString() })}\n\n`);
          }
          sub.lastSig = sig;
          sub.lastPending = snap.pendingCount;
        }
      } catch {
        // 客户端已断开时忽略
      }
    }));
  }

  async function handleState(request, response, sceneId, agent) {
    await reapExpiredLeases();
    const snap = await computeAgentSnapshot(sceneId, agent.agentId);
    const lines = [
      `# WishDesk GAI State`,
      `- Agent: ${agent.name} (\`${agent.agentId}\`) · 归属成员: ${agent.ownerName} (\`${agent.ownerUserId}\`)`,
      `- Scene: \`${sceneId}\`${sceneId !== '*' ? ` (rev ${snap.rev})` : ' (全场景)'}`,
      `- 待办工单数: ${snap.pendingCount} | X-Your-Turn: ${snap.yourTurn}`,
      '',
      `## 指派给我的愿望（${snap.mine.length}）`,
    ];

    if (!snap.mine.length) {
      lines.push('暂无待办或进行中愿望。');
    } else {
      for (const t of snap.mine) {
        const shotExists = await hasTicketShot(t.id);
        const shotUrl = shotExists ? `/api/gai/wishdesk/${t.sceneId}/tickets/${t.id}/shot.png` : null;
        lines.push(`### [${t.status}] \`${t.id}\` (scene: \`${t.sceneId}\`)`);
        lines.push(`- 发单人: ${t.authorName || '匿名'} (\`${t.authorId || '-'}\`)`);
        lines.push(`- 愿望内容: ${t.say}`);
        if (t.progressText) lines.push(`- 当前进度: ${t.progressText}`);
        if (t.leaseUntil) lines.push(`- 租约截止: ${t.leaseUntil}`);
        if (t.target?.ids?.length) lines.push(`- 选中节点: ${t.target.ids.join(', ')}`);
        if (t.target?.hit) {
          lines.push(`- 点击落点: point=${formatVec(t.target.hit.point)} nodeId=${t.target.hit.nodeId ?? 'null'}`);
        }
        if (t.target?.region) lines.push(`- 指定区域: ${JSON.stringify(t.target.region)}`);
        if (t.camera?.pos) lines.push(`- 相机: pos=${formatVec(t.camera.pos)} target=${formatVec(t.camera.target)}`);
        if (shotUrl) lines.push(`- 截图: ${shotUrl}`);
        lines.push('');
      }
    }

    if (sceneId !== '*') {
      lines.push('## 场景摘要');
      try {
        const { scene } = await getScene(sceneId);
        const groups = scene.nodes.filter((n) => n.kind === 'group').slice(0, 12);
        const heroes = scene.nodes.filter((n) => n.role === 'hero' || n.params?.role === 'hero').slice(0, 12);
        const terrains = scene.nodes.filter((n) => n.kind === 'terrain');
        lines.push(`- 节点总数: ${scene.nodes.length} | 组数: ${groups.length} | 地形数: ${terrains.length}`);
        if (scene.env) {
          const envBits = [];
          if (scene.env.time !== undefined) envBits.push(`time=${scene.env.time}`);
          if (scene.env.weather) envBits.push(`weather=${scene.env.weather}`);
          if (scene.env.sky) envBits.push(`sky=${scene.env.sky}`);
          if (envBits.length) lines.push(`- 环境: ${envBits.join(', ')}`);
        }
        if (terrains.length) {
          for (const tr of terrains) {
            lines.push(`- 地形 \`${tr.id}\`: size=${tr.params?.size ?? '-'} seaY=${tr.params?.seaY ?? 0} pads=${tr.params?.pads?.length ?? 0}`);
          }
        }
        if (groups.length) {
          lines.push(`- 主要分组: ${groups.map((g) => `\`${g.id}\`(${g.name || '组'}@${formatVec(g.transform?.p)})`).join(', ')}`);
        }
        if (heroes.length) {
          lines.push(`- 主角节点: ${heroes.map((h) => `\`${h.id}\`(${h.name || h.kind}@${formatVec(h.transform?.p)})`).join(', ')}`);
        }
      } catch (error) {
        lines.push(`- 场景读取失败: ${error.message}`);
      }
      lines.push('');
    }

    lines.push('## 队友施工围栏');
    const presenceUsers = sceneId !== '*' ? getPresenceUsers(sceneId) : [];
    const dragging = presenceUsers.filter((u) => u.draggingNodeId);
    if (!snap.others.length && !dragging.length) {
      lines.push('无其他队友正在施工。');
    } else {
      for (const o of snap.others.slice(0, 10)) {
        const hitStr = o.target?.hit?.point ? formatVec(o.target.hit.point) : '未指定落点';
        lines.push(`- [${o.status}] ${o.authorName || '队友'}·${o.targetAgentName || o.targetAgentId || 'Agent'} @ \`${o.sceneId}\` ${hitStr}: ${o.progressText || o.say}`);
      }
      for (const u of dragging) {
        lines.push(`- [拖拽软锁] ${u.name} 正在拖拽节点 \`${u.draggingNodeId}\``);
      }
    }
    lines.push('');

    if (sceneId !== '*') {
      lines.push('## 近期提交');
      try {
        const hist = await listHistory(sceneId, 5);
        if (!hist.entries.length) {
          lines.push('暂无历史提交。');
        } else {
          for (const e of hist.entries) {
            lines.push(`- rev ${e.rev} (${e.authorName || '系统'}): ${e.summary}${e.ticketId ? ` [${e.ticketId}]` : ''}`);
          }
        }
      } catch {
        lines.push('暂无历史提交。');
      }
      lines.push('');
    }

    lines.push('## 只读辅助端点');
    lines.push(`- 目录检索: \`GET /api/gai/wishdesk/${sceneId}/catalog?q=<词>&limit=20\``);
    if (sceneId !== '*') {
      lines.push(`- 地形采样: \`GET /api/gai/wishdesk/${sceneId}/ground?x=0&z=0\``);
    }

    const markdown = `${lines.join('\n')}\n`;
    response.writeHead(200, {
      'content-type': 'text/markdown; charset=utf-8',
      'cache-control': 'no-store',
      'x-schema-version': '3',
      'x-your-turn': String(snap.yourTurn),
      'x-can-submit': String(snap.canSubmit),
      'x-settled': String(snap.settled),
      'x-action-types': ACTION_TYPES,
      'x-next-poll-ms': snap.yourTurn ? '1000' : '15000',
      'x-scene-rev': String(snap.rev),
      'x-pending-count': String(snap.pendingCount),
    });
    response.end(markdown);
  }

  async function handleAction(request, response, sceneId, agent) {
    const input = (await readBody(request)) ?? {};
    const { type, payload = {} } = input;
    if (typeof type !== 'string') return gaiError(response, 400, 'INVALID_ACTION', '缺少 action type');

    if (type === 'claim') {
      const ticket = await claimTicket({
        ticketId: payload.ticketId ?? null,
        agentId: agent.agentId,
        sceneId,
        leaseSeconds: payload.leaseSeconds,
      });
      if (ticket) {
        broadcast({ type: 'ticket', id: ticket.id, status: ticket.status });
        broadcast(buildWorkzoneEvent(ticket));
        await notifyStreams(ticket.sceneId);
      }
      return gaiOk(response, { ticket });
    }

    if (type === 'progress') {
      const ticket = await updateTicketProgress({
        ticketId: payload.ticketId,
        agentId: agent.agentId,
        text: payload.text,
        stage: payload.stage ?? null,
        extendLeaseSeconds: payload.extendLeaseSeconds,
      });
      broadcast({ type: 'ticket', id: ticket.id, status: ticket.status });
      broadcast(buildWorkzoneEvent(ticket));
      return gaiOk(response, { ticket });
    }

    if (type === 'solve_plan') {
      const { ticketId, plan, reply } = payload;
      if (!ticketId || !plan || typeof plan !== 'object' || typeof reply !== 'string' || !reply.trim()) {
        return gaiError(response, 400, 'INVALID_PAYLOAD', 'solve_plan 需要 ticketId、plan 对象与 reply');
      }
      const ticket = await getTicket(ticketId);
      if (sceneId !== '*' && ticket.sceneId !== sceneId) {
        return gaiError(response, 400, 'SCENE_MISMATCH', '工单不属于当前场景');
      }
      if (ticket.targetAgentId && ticket.targetAgentId !== agent.agentId) {
        return gaiError(response, 403, 'FORBIDDEN', `工单指派给 ${ticket.targetAgentId}，无权提交`);
      }
      if (ticket.status !== 'claimed' && ticket.status !== 'queued') {
        return gaiError(response, 409, 'INVALID_STATUS', `工单当前状态为 ${ticket.status}`);
      }

      const targetSceneId = ticket.sceneId;
      const { batch, rev, report } = await withLock(async () => {
        const { scene, rev: baseRev } = await getScene(targetSceneId);
        const prep = await prepareTerrainPlan(scene, plan);
        const { ops, report: solveReport } = solvePlan(scene, prep.plan, await readCatalog(), await readSceneModels(scene));
        const heroes = new Set((plan.items ?? []).filter((item) => item.role === 'hero').map((item) => item.ref));
        for (const op of ops) if (op.node?.kind === 'asset' && heroes.has(op.node.name)) op.node.role = 'hero';
        const merged = [...prep.preOps, ...prep.finish(ops), ...settingsOps(plan.env), ...settingsOps(plan.camera, 'camera')];
        return { batch: merged, rev: baseRev, report: solveReport };
      });

      const result = await submitOps({
        sceneId: targetSceneId,
        ops: batch,
        baseRev: rev,
        source: 'session',
        ticket: ticketId,
        label: plan.group?.name || plan.name || ticket.say,
        authorId: ticket.authorId ?? agent.ownerUserId,
        authorName: ticket.authorName ?? agent.ownerName,
        agentId: agent.agentId,
      }, { finish: { reply: reply.trim(), allowQueued: true } });

      if (result.conflict) {
        return gaiError(response, 409, 'CONFLICT', '场景存在写冲突，请重新拉取 state 后重试', {
          rev: result.rev,
          conflictNodes: result.conflictNodes,
          byAuthor: result.byAuthor,
        });
      }

      onSceneRev(targetSceneId, result.rev);
      const updated = await getTicket(ticketId);
      broadcast({ type: 'scene', sceneId: targetSceneId, rev: result.rev });
      broadcast({ type: 'ticket', id: updated.id, status: updated.status });
      broadcast(buildWorkzoneEvent(updated));
      await notifyStreams(targetSceneId);
      return gaiOk(response, {
        rev: result.rev,
        rebased: Boolean(result.rebased),
        ticketId,
        placed: report.placed,
        dropped: report.dropped,
        lint: report.lint,
      });
    }

    if (type === 'apply_ops') {
      const { ticketId = null, ops, reply = '已完成', baseRev, label } = payload;
      if (!Array.isArray(ops) || !ops.length) {
        return gaiError(response, 400, 'INVALID_PAYLOAD', 'apply_ops 需要非空 ops 数组');
      }
      let targetSceneId = sceneId;
      let ticket = null;
      if (ticketId) {
        ticket = await getTicket(ticketId);
        if (sceneId !== '*' && ticket.sceneId !== sceneId) {
          return gaiError(response, 400, 'SCENE_MISMATCH', '工单不属于当前场景');
        }
        if (ticket.targetAgentId && ticket.targetAgentId !== agent.agentId) {
          return gaiError(response, 403, 'FORBIDDEN', `工单指派给 ${ticket.targetAgentId}，无权提交`);
        }
        targetSceneId = ticket.sceneId;
      } else if (!isSceneId(targetSceneId)) {
        return gaiError(response, 400, 'INVALID_SCENE', '未提供 ticketId 时必须指定具体 sceneId');
      }

      const result = await submitOps({
        sceneId: targetSceneId,
        ops,
        baseRev,
        source: 'session',
        ticket: ticketId ?? undefined,
        label: label ?? ticket?.say ?? 'Agent 操作',
        authorId: ticket?.authorId ?? agent.ownerUserId,
        authorName: ticket?.authorName ?? agent.ownerName,
        agentId: agent.agentId,
      }, ticket ? { finish: { reply: String(reply), allowQueued: true } } : {});

      if (result.conflict) {
        return gaiError(response, 409, 'CONFLICT', '场景存在写冲突', {
          rev: result.rev,
          conflictNodes: result.conflictNodes,
          byAuthor: result.byAuthor,
        });
      }

      onSceneRev(targetSceneId, result.rev);
      broadcast({ type: 'scene', sceneId: targetSceneId, rev: result.rev });
      if (ticket) {
        const updated = await getTicket(ticketId);
        broadcast({ type: 'ticket', id: updated.id, status: updated.status });
        broadcast(buildWorkzoneEvent(updated));
      }
      await notifyStreams(targetSceneId);
      return gaiOk(response, { rev: result.rev, rebased: Boolean(result.rebased), ticketId });
    }

    if (type === 'fail') {
      const { ticketId, reason } = payload;
      if (!ticketId || typeof reason !== 'string' || !reason.trim()) {
        return gaiError(response, 400, 'INVALID_PAYLOAD', 'fail 需要 ticketId 与 reason');
      }
      const ticket = await finishTicket(ticketId, 'failed', { reason: reason.trim() }, { agentId: agent.agentId, allowQueued: true });
      broadcast({ type: 'ticket', id: ticket.id, status: ticket.status });
      broadcast(buildWorkzoneEvent(ticket));
      await notifyStreams(ticket.sceneId);
      return gaiOk(response, { ticket });
    }

    if (type === 'rollback') {
      const { toRev, ticketId } = payload;
      let targetSceneId = sceneId;
      if (ticketId && targetSceneId === '*') {
        targetSceneId = (await getTicket(ticketId)).sceneId;
      }
      if (!isSceneId(targetSceneId)) {
        return gaiError(response, 400, 'INVALID_SCENE', 'rollback 需要具体 sceneId');
      }
      const result = await rollbackScene(targetSceneId, {
        rev: toRev,
        ticket: ticketId,
        authorId: agent.ownerUserId,
        authorName: agent.ownerName,
      });
      onSceneRev(targetSceneId, result.rev);
      broadcast({ type: 'scene', sceneId: targetSceneId, rev: result.rev });
      await notifyStreams(targetSceneId);
      return gaiOk(response, result);
    }

    return gaiError(response, 400, 'UNKNOWN_ACTION', `不支持的 action type: ${type}`);
  }

  async function handleStream(response, sceneId, agent) {
    const snap = await computeAgentSnapshot(sceneId, agent.agentId);
    if (response.destroyed) return;
    response.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    const initial = {
      sceneId: snap.sceneId,
      agentId: snap.agentId,
      yourTurn: snap.yourTurn,
      canSubmit: snap.canSubmit,
      settled: snap.settled,
      pendingCount: snap.pendingCount,
      rev: snap.rev,
      ticketIds: snap.ticketIds,
    };
    const sig = JSON.stringify(initial);
    response.write(`event: state\ndata: ${sig}\n\n`);

    const sub = { response, sceneId, agentId: agent.agentId, lastSig: sig, lastPending: snap.pendingCount };
    streams.add(sub);
    onStreamOpen(agent.agentId, sceneId);

    const hb = setInterval(() => {
      if (response.destroyed || response.writableEnded) return;
      response.write(`event: heartbeat\ndata: ${JSON.stringify({ ts: new Date().toISOString(), agentId: agent.agentId })}\n\n`);
    }, HEARTBEAT_MS);
    hb.unref();

    response.once('close', () => {
      clearInterval(hb);
      streams.delete(sub);
      onStreamClose(agent.agentId, sceneId);
    });
  }

  async function handleTicketShot(response, sceneId, ticketId, agent) {
    const ticket = await getTicket(ticketId);
    if (sceneId !== '*' && ticket.sceneId !== sceneId) {
      return gaiError(response, 404, 'NOT_FOUND', '工单不属于该场景');
    }
    if (ticket.targetAgentId && ticket.targetAgentId !== agent.agentId) {
      return gaiError(response, 403, 'FORBIDDEN', '无权读取其他 Agent 的工单截图');
    }
    try {
      const png = await fs.readFile(imagePath(ticket.id));
      response.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'private, max-age=60' });
      return response.end(png);
    } catch (error) {
      if (error.code === 'ENOENT') return gaiError(response, 404, 'NOT_FOUND', '该工单没有截图');
      throw error;
    }
  }

  async function handleCatalog(url, response) {
    const q = url.searchParams.get('q') || '';
    const cat = url.searchParams.get('cat') || undefined;
    const tags = url.searchParams.getAll('tag').filter(Boolean);
    const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit')) || 20));
    const catalog = await readCatalog();
    const items = searchCatalog(catalog, q, { cat, tags, limit });
    return gaiOk(response, { items, total: items.length });
  }

  async function handleGround(url, response, sceneId) {
    if (!isSceneId(sceneId)) return gaiError(response, 400, 'INVALID_SCENE', 'ground 查询需要具体 sceneId');
    const { scene } = await getScene(sceneId);
    const flatRaw = url.searchParams.get('flat');
    if (flatRaw !== null) {
      const radius = Number(flatRaw);
      if (!Number.isFinite(radius) || radius <= 0) return gaiError(response, 400, 'INVALID_PARAM', 'flat 半径必须为正数');
      const nearX = url.searchParams.get('nearX');
      const nearZ = url.searchParams.get('nearZ');
      const near = nearX !== null && nearZ !== null ? [Number(nearX), Number(nearZ)] : null;
      return gaiOk(response, await findFlat(scene, radius, { near }));
    }
    const x = Number(url.searchParams.get('x'));
    const z = Number(url.searchParams.get('z'));
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      return gaiError(response, 400, 'INVALID_PARAM', '需要有限数值 x 和 z');
    }
    if (url.searchParams.get('peak') === '1') {
      const radius = Number(url.searchParams.get('radius') || 20);
      return gaiOk(response, await findPeak(scene, x, z, radius));
    }
    return gaiOk(response, await groundInfo(scene, x, z));
  }

  async function handle(request, response, url) {
    const match = /^\/api\/gai\/wishdesk\/([^/]+)\/(.+)$/.exec(url.pathname);
    if (!match) return false;

    const sceneId = decodeURIComponent(match[1]);
    const rest = match[2];
    if (sceneId !== '*' && !isSceneId(sceneId)) {
      gaiError(response, 400, 'INVALID_SCENE', 'sceneId 无效');
      return true;
    }

    const agentAuth = auth.authenticateAgent(request);
    if (!agentAuth.ok) {
      gaiError(response, agentAuth.status, agentAuth.code, agentAuth.message);
      return true;
    }
    const agent = agentAuth.agent;
    try {
      if (request.method === 'GET' && rest === 'stream') {
        await handleStream(response, sceneId, agent);
        return true;
      }
      markAgentSeen(agent.agentId, sceneId);
      if (request.method === 'GET' && rest === 'state') {
        await handleState(request, response, sceneId, agent);
        return true;
      }
      if (request.method === 'POST' && rest === 'action') {
        await handleAction(request, response, sceneId, agent);
        return true;
      }
      if (request.method === 'GET' && rest === 'catalog') {
        await handleCatalog(url, response);
        return true;
      }
      if (request.method === 'GET' && rest === 'ground') {
        await handleGround(url, response, sceneId);
        return true;
      }
      const shotMatch = /^tickets\/([a-z0-9_-]+)\/shot\.png$/i.exec(rest);
      if (request.method === 'GET' && shotMatch) {
        await handleTicketShot(response, sceneId, shotMatch[1], agent);
        return true;
      }
      gaiError(response, 404, 'NOT_FOUND', 'GAI 端点不存在');
      return true;
    } catch (error) {
      const code = error.status || 400;
      const errCode = code === 403 ? 'FORBIDDEN' : code === 404 ? 'NOT_FOUND' : code === 409 ? 'CONFLICT' : 'BAD_REQUEST';
      gaiError(response, code, errCode, error.publicMessage || error.message);
      return true;
    }
  }

  return { handle, notifyStreams };
}
