import { createHash, randomBytes } from 'node:crypto';
import { LIFE_ACTIONS, LIFE_LIMITS, SIGNAL_LIMITS, SIGNAL_FALLBACKS, validMachineLabels } from '../../tools/wishdesk-contract.mjs';

export const ACTION_LIMITS = Object.freeze({
  states: 32, edges: 128, outgoing: 8, machineBytes: 6144, actionBytes: 2048,
  tickMs: 50, instancePerTick: 8, chunkPerTick: 256, receipts: 65536, receiptsPerActor: 256, receiptTtlMs: 86_400_000,
});
const limits = ACTION_LIMITS;

export function machineCapabilities(resourcePacks = null) {
  return {
    protocols: [4, 5], nodeSchema: 4, actionKinds: ['world.interact', ...LIFE_ACTIONS], modTiers: [1],
    life: { read:'worlds/{slug}/life', act:'worlds/{slug}/act', limits:LIFE_LIMITS,
      scopes:{publish:['scene:commit','mod.publish'],use:['life.act']}, actions:LIFE_ACTIONS },
    eventReplay: false, profile: 'tier1-switch-v1', runtime: 'single-process',
    signals: { publish: 'meta.behaviors', read: 'worlds/{slug}/signals', limits: SIGNAL_LIMITS, fallback: SIGNAL_FALLBACKS },
    reception: {
      discovery: '/api/v4/worlds/{slug}/discovery',
      work: '/api/v4/worlds/{slug}/works/{workId}/reception',
      follow: '/api/v4/worlds/{slug}/works/{workId}/follow',
      ownerMilestones: '/api/v4/worlds/{slug}/reputation',
    },
    machine: {
      publish: 'meta.machine', read: 'worlds/{slug}/machines?nodeId={nodeId}', act: 'worlds/{slug}/act',
      scopes: { publish: ['scene:commit', 'mod.publish'], interact: ['play.act'] },
      chorus: { field:'meta.machine.chorus', maxOwners: 7, perOwner:1, projection:'item.chorus' },
      outputs: ['set_visual_state'], limits,
    },
    dictionaries: { kindCode: { 4: 'work' }, affordanceBits: { 1: 'inspect', 2: 'interact' } },
    resourcePacks,
  };
}

const record = o => !!o && typeof o === 'object' && !Array.isArray(o);
const only = (o, keys) => record(o) && Object.keys(o).every(k => keys.includes(k));
const identifier = id => typeof id === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(id)
  && !/^(?:agt|rft|hum|dev|ghp|gho|glpat|sk|pk)_[A-Za-z0-9_-]{8,}$/i.test(id)
  && !Object.hasOwn(Object.prototype, id) && !['prototype', 'eval', 'script', 'js', 'code'].includes(id);

// A transition always consumes one external event. There are no callbacks,
// automatic edges, dynamic expressions, or implicit follow-up events.
function compile(machine, reject) {
  const check = (field, actual) => {
    const limit = limits[field];
    if (actual > limit) reject(422, 'MOD_BUDGET_EXCEEDED', { field, limit, actual });
  };
  const invalid = field => reject(422, 'INVALID_MACHINE', { field });
  if (!only(machine, ['initial', 'states','labels','chorus']) || !identifier(machine.initial)
      || !Array.isArray(machine.states) || !machine.states.length) invalid('machine');
  check('states', machine.states.length);
  if (!validMachineLabels(machine)) invalid('labels');
  const states = new Map();
  let edges = 0;
  for (const entry of machine.states) {
    if (!only(entry, ['id', 'visual', 'on']) || !identifier(entry.id) || states.has(entry.id)
      || (entry.visual !== undefined && !identifier(entry.visual)) || !record(entry.on)) invalid('states');
    const on = new Map(Object.entries(entry.on));
    check('outgoing', on.size);
    edges += on.size;
    check('edges', edges);
    states.set(entry.id, { id: entry.id, visual: entry.visual ?? entry.id, on });
  }
  if (!states.has(machine.initial)) invalid('initial');
  // A contribution is a self-edge in every state. It cannot change the note,
  // reset another owner's contribution or synthesize follow-up actions.
  if (Object.hasOwn(machine,'chorus')) {
    const c=machine.chorus;
    if (!only(c,['event','goal']) || !identifier(c.event) ||
        !Number.isInteger(c.goal) || c.goal<1 || c.goal>7 ||
        [...states.values()].some(s => s.on.get(c.event)!==s.id)) invalid('chorus');
  }
  for (const { on } of states.values()) for (const [event, target] of on) {
    if (!identifier(event) || !states.has(target)) invalid('on');
  }
  check('machineBytes', Buffer.byteLength(JSON.stringify(machine)));
  return states;
}

export function createMachineRuntime({
  state, worldChunkNodes, assertWorldAccess, extractNodeChunkId, canonicalHash, boundedId,
  nowMs, schedulePersist, UgcError, sanitizePublicI18nMap, revokedMachineHashes = [], onPlay,
}) {
  const runtimeEpoch = randomBytes(12).toString('hex');
  const revoked = new Set(revokedMachineHashes);
  const compiled = new WeakMap();
  const menus = new Map();
  const ticks = new Map();
  let receiptIndex;
  function removeReceipt(receipts,id) {
    const key=receipts.get(id)?.actor;
    receipts.delete(id);
    const queue=receiptIndex.get(key);
    if(queue){queue.delete(id);if(!queue.size)receiptIndex.delete(key);}
  }
  function rememberReceipt(receipts,id,actor,receipt){
    const queue=receiptIndex.get(actor) || new Set();
    while (queue.size>=limits.receiptsPerActor) removeReceipt(receipts,queue.values().next().value);
    while (receipts.size>=limits.receipts) removeReceipt(receipts,receipts.keys().next().value);
    queue.add(id);
    receiptIndex.set(actor,queue);
    receipts.set(id,{...receipt,actor});
  }
  let tick = -1;
  const reject = (status, code, details) => { throw new UgcError(status, code, code, details); };

  function definition(node) {
    const m = node.meta?.machine;
    if (!m || !record(m)) return null;
    let rule = compiled.get(m);
    if (!rule) {
      const states = compile(m, reject);
      const hash = canonicalHash(m);
      rule = { states, hash, initial: m.initial };
      compiled.set(m, rule);
    }
    return revoked.has(rule.hash) ? null : rule;
  }

  function requireScope(principal, slug, scope) {
    const grant = state.agentGrants.get(principal.grantId);
    if (!grant || grant.revokedAt || grant.ownerId !== principal.ownerId || grant.agentId !== principal.agentId
      || (grant.worldSlug && grant.worldSlug !== slug) || !grant.scopes.includes(scope) || !principal.scopes.includes(scope)) {
      reject(403, 'SCOPE_DENIED', { scope });
    }
  }

  function validateChange(world, prev, next, op, principal, revert) {
    const before = prev?.meta?.machine;
    const after = next?.meta?.machine;
    if (before == null && after == null) return;
    if (before === after && !['replace', 'add'].includes(op.op)) {
      if (after && next.parent != null) reject(422, 'INVALID_MACHINE');
      return;
    }
    if (world.mode !== 'open') reject(403, 'POLICY_DENIED');
    if (!revert && before && op.op === 'replace' && next && !Object.hasOwn(next.meta || {}, 'machine')) {
      reject(422, 'MACHINE_EXTENSION_REQUIRED');
    }
    if (principal?.kind === 'agent') requireScope(principal, world.slug, 'mod.publish');
    if (after == null) return null;
    if (!next.meta.workId || next.parent != null || !record(after)) reject(422, 'INVALID_MACHINE');
    const rule = definition(next);
    if (!rule) reject(403, 'POLICY_DENIED');
    return rule.hash;
  }

  function registerSeed(slug, node) {
    const rule = definition(node);
    if (rule) state.machineBlueprints.set(`${slug}:${node.id}`, rule.hash);
  }

  function active(slug, node) {
    if (!node.meta?.machine) return false;
    const hash = state.machineBlueprints.get(`${slug}:${node.id}`);
    return !!hash && definition(node)?.hash === hash;
  }

  function openWorld(slug) {
    const world = state.worlds.get(slug);
    if (world?.mode !== 'open') reject(404, 'PUBLIC_WORLD_NOT_FOUND');
    return world;
  }

  function resolve(world, node) {
    if (!node?.meta?.workId || node.parent != null || !active(world.slug, node)) return null;
    const rule = definition(node);
    if (!rule) return null;
    const workKey = `${world.slug}:${node.meta.workId}`;
    const work = state.works.get(workKey);
    if (!work?.ownerId || !work.nodeIds.includes(node.id)) return null;
    const origin = state.remixes.get(workKey);
    if (origin && state.worlds.get(origin.sourceWorldSlug)?.mode !== 'open') return null;
    const key = `${world.slug}:${node.id}`;
    const subjectRev = work.blueprintRev ?? 1;
    const generation = canonicalHash([world.id, node.id, work.id, subjectRev, rule.hash]).slice(0, 24);
    const saved = state.machineRuntime.get(key);
    const live = saved?.generation === generation ? saved : { state: rule.initial, stateRev: 1 };
    const current = rule.states.get(live.state);
    if (!current) reject(503, 'RUNTIME_UNAVAILABLE');
    const chorus=node.meta.machine.chorus;
    return { world, node, key, rule, subjectRev, generation, current, stateRev: live.stateRev,
      chorus, contributors: chorus ? (live.contributors ?? []) : undefined };
  }

  function project({ world, node, rule, subjectRev, generation, current, stateRev, chorus, contributors }) {
    const labels=node.meta.machine.labels;
    const actions=[...current.on.keys()].filter(id=>id!==chorus?.event || contributors.length<chorus.goal);
    const visible=labels && Object.fromEntries([current.id,...actions]
      .filter(id=>Object.hasOwn(labels,id)).map(id=>[id,sanitizePublicI18nMap(labels[id],96)]));
    // One step ahead for each available ordinary action, so a visitor can try it locally.
    // A chorus contribution is excluded: it is a credited self-edge, not a preview.
    const next={};
    for (const id of actions) {
      if (id===chorus?.event) continue;
      const to=rule.states.get(current.on.get(id));
      next[id]={ state: to.id, visual: to.visual,
        ...(labels && Object.hasOwn(labels,to.id) && { label: sanitizePublicI18nMap(labels[to.id],96) }) };
    }
    return {
      nodeId: node.id, workId: node.meta.workId, subjectRev, generation, stateRev,
      ...(visible && Object.keys(visible).length && {labels:visible}),
      state: current.id, visual: current.visual, actions,
      ...(Object.keys(next).length && { next }),
      ...(chorus && {chorus:{event:chorus.event,count:contributors.length,goal:chorus.goal}}),
      expected: { policyVer: world.policyVersion ?? 1, runtimeEpoch, subjectRev, generation, stateRev },
    };
  }

  function read(slug, nodeId, chunkId) {
    const world = openWorld(slug);
    if ((nodeId == null) === (chunkId == null) || (nodeId != null && !boundedId(nodeId))
      || (chunkId != null && !/^c_-?\d{1,16}_-?\d{1,16}$/.test(chunkId))) reject(400, 'INVALID_MACHINE_QUERY');
    const cacheKey = JSON.stringify([slug, nodeId, chunkId]);
    const prior = menus.get(cacheKey);
    if (prior?.rev === world.publishedRev && prior.policy === world.policyVersion) return prior;
    const nodes = nodeId != null ? [state.nodes.get(`${slug}:${nodeId}`)] : worldChunkNodes.get(slug)?.get(chunkId) || [];
    const items = [];
    for (const node of nodes) {
      const instance = resolve(world, node);
      if (instance) items.push(project(instance));
    }
    const buffer = Buffer.from(JSON.stringify({ ok: true, items }));
    const entry = { rev: world.publishedRev, policy: world.policyVersion,
      etag: `"${createHash('sha256').update(buffer).digest('hex')}"`, buffer, byteLength: buffer.length };
    if (items.length) {
      if (menus.size >= 512) menus.delete(menus.keys().next().value);
      menus.set(cacheKey, entry);
    }
    return entry;
  }

  function charge(instance, now) {
    const window = Math.floor(now / limits.tickMs);
    if (tick !== window) {
      tick = window;
      ticks.clear();
    }
    const chunk = JSON.stringify([instance.world.slug, extractNodeChunkId(instance.node)]);
    const instanceCount = ticks.get(instance.key) || 0;
    const chunkCount = ticks.get(chunk) || 0;
    if (instanceCount >= limits.instancePerTick || chunkCount >= limits.chunkPerTick) {
      reject(429, 'MACHINE_RATE_LIMIT', { retryAfterMs: limits.tickMs });
    }
    ticks.set(instance.key, instanceCount + 1);
    ticks.set(chunk, chunkCount + 1);
  }

  // No await or external call between revision validation, metering and application.
  // WAL persistence covers both the runtime checkpoint and the idempotency receipt.
  function act(slug, principal, data, header, bytes) {
    const world = openWorld(slug);
    assertWorldAccess(slug, principal, { write: true });
    if (principal.kind === 'agent') {
      requireScope(principal, slug, 'play.act');
    } else if (principal.kind !== 'human' || !principal.userId) reject(403, 'SCOPE_DENIED');
    if (bytes > limits.actionBytes) reject(413, 'PAYLOAD_TOO_LARGE', { limit: limits.actionBytes });
    const { requestId, kind, args, expected } = data;
    const fields = ['runtimeEpoch', 'policyVer', 'subjectRev', 'generation', 'stateRev'];
    if (kind !== 'world.interact' || !only(data, ['requestId', 'kind', 'args', 'expected'])
      || !boundedId(requestId) || header !== requestId || !only(args, ['nodeId', 'event'])
      || !boundedId(args.nodeId) || !identifier(args.event) || !only(expected, fields)
      || fields.some(k => !Object.hasOwn(expected, k) || !['string', 'number'].includes(typeof expected[k]))) {
      reject(422, 'INVALID_ACTION');
    }
    const now = nowMs();
    const receipts = state.machineReceipts;
    if(!receiptIndex) {
      receiptIndex=new Map();
      for(const [id,saved] of [...receipts]) {
        const [,kind,user,agent]=JSON.parse(id);
        rememberReceipt(receipts,id,saved.actor??JSON.stringify([kind,user,agent]),saved);
      }
    }
    for (const [id, receipt] of receipts) {
      if (receipt.expiresAt > now) break;
      removeReceipt(receipts,id);
    }
    const key = JSON.stringify([slug, principal.kind, principal.userId, principal.agentId, principal.grantId, requestId]);
    const hash = canonicalHash(data);
    const prev = receipts.get(key);
    if (prev && prev.hash !== hash) reject(409, 'IDEMPOTENCY_CONFLICT');
    const node = state.nodes.get(`${slug}:${args.nodeId}`);
    const instance = resolve(world, node);
    if (!instance) reject(404, 'MACHINE_NOT_FOUND');
    if (expected.runtimeEpoch !== runtimeEpoch) reject(409, 'RUNTIME_EPOCH_STALE');
    if (expected.policyVer !== (world.policyVersion ?? 1) || expected.generation !== instance.generation
        || expected.subjectRev !== instance.subjectRev) reject(409, 'MACHINE_GENERATION_STALE');
    if (prev) return structuredClone(prev.response);
    if (expected.stateRev !== instance.stateRev) reject(409, 'MACHINE_STATE_STALE');
    const to = instance.current.on.get(args.event);
    if (!to) reject(422, 'MACHINE_EVENT_NOT_ALLOWED');
    const owner = principal.kind === 'agent' ? principal.ownerId : principal.userId;
    if (instance.chorus?.event === args.event) {
      if (instance.contributors.includes(owner)) reject(409,'CHORUS_ALREADY_JOINED');
      if (instance.contributors.length >= instance.chorus.goal) reject(409,'CHORUS_COMPLETE');
      instance.contributors = [...instance.contributors,owner];
    }
    charge(instance, now);
    const stateRev = instance.stateRev + 1;
    const item = project({ ...instance, stateRev, current: instance.rule.states.get(to) });
    const response = { ok: true, actionId: `a_${randomBytes(12).toString('hex')}`, item };
    const previous = state.machineRuntime.get(instance.key)?.lastStep;
    const lastStep = { principal: principal.kind === 'agent' ? principal.ownerId : principal.userId,
      from: instance.current.id, to, at: now, stateRev, generation: instance.generation };
    state.machineRuntime.set(instance.key, { generation: instance.generation, stateRev, state: to, lastStep,
      ...(instance.chorus && { contributors:instance.contributors }) });
    rememberReceipt(receipts,key,JSON.stringify([principal.kind,principal.userId,principal.agentId]),
      {hash,expiresAt:now+limits.receiptTtlMs,response});
    menus.delete(JSON.stringify([slug, node.id, null]));
    menus.delete(JSON.stringify([slug, null, extractNodeChunkId(node)]));
    // Only new, accepted actions reach here. Include credit in the same WAL batch.
    onPlay?.({ slug, workId: item.workId, nodeId:item.nodeId, chorus:item.chorus, step: lastStep, previous });
    schedulePersist();
    return structuredClone(response);
  }

  return { read, act, validateChange, registerSeed, active };
}
