import { normalizeReaction } from '../../tools/wishdesk-contract.mjs';

// The registry indexes public declarations only. A visitor triggering a
// reaction never contacts this registry, emits an SSE event or writes the WAL.
export function createSignals({ state, machines, emitEvent, nowIso, assertWorldAccess, UgcError }) {
  const worlds = new Map();
  const notices = state.signalNotices;
  const key = (slug, id) => slug + ':' + id;

  function describe(slug, id) {
    const node = state.nodes.get(key(slug, id));
    const workId = node?.meta?.workId;
    if (!workId || (!node.meta.machine && !Array.isArray(node.meta.behaviors))) return null;
    const workKey = key(slug, workId);
    const work = state.works.get(workKey);
    const source = state.remixes.get(workKey);
    if (!work?.ownerId || !work.nodeIds.includes(id)
      || (source && state.worlds.get(source.sourceWorldSlug)?.mode !== 'open')) return null;
    const rule = Array.isArray(node.meta.behaviors)
      ? normalizeReaction(node.meta.behaviors.find(b => b?.type === 'reaction')) : null;
    const outputs = new Set();
    if (rule?.emit) outputs.add(workId + '/' + rule.emit);
    if (rule?.relay) outputs.add(workId + '/' + rule.relay);
    // Machine visuals have their own state budget. They can be observed, but
    // subscriptions cannot advance the machine or inject an additional edge.
    if (machines.active(slug, node)) {
      for (const entry of node.meta.machine.states) outputs.add(workId + '/' + (entry.visual || entry.id));
    }
    if (!outputs.size && !rule?.listen) return null;
    return { workId, outputs, listen: rule?.listen, fallback: rule?.fallback };
  }

  function link(index, channel, id, add) {
    if (add) {
      if (!index.has(channel)) index.set(channel, new Set());
      index.get(channel).add(id);
    } else {
      const members = index.get(channel);
      members?.delete(id);
      if (!members?.size) index.delete(channel);
    }
  }

  // Install an atomic final projection first. Deleting and re-adding the same
  // output within one commit must not generate a false break/reconnect pair.
  function sync(world, ids, rebuilding = false) {
    const { slug, publishedRev } = world;
    const affected = new Set();
    if (world.mode !== 'open') return affected;
    if (!worlds.has(slug)) worlds.set(slug, { entries: new Map(), outputs: new Map(), watchers: new Map() });
    const { entries, outputs, watchers } = worlds.get(slug);
    const channels = new Set(), check = new Set();
    for (const id of ids) {
      const before = entries.get(id);
      const after = describe(slug, id);
      for (const [entry, add] of [[before, false], [after, true]]) {
        if (!entry) continue;
        for (const channel of entry.outputs) {
          channels.add(channel);
          link(outputs, channel, id, add);
        }
        if (entry.listen) {
          link(watchers, entry.listen, id, add);
          check.add(id);
        }
      }
      if (after) entries.set(id, after);
      else entries.delete(id);
    }
    for (const channel of channels) for (const id of watchers.get(channel) || []) check.add(id);
    for (const id of check) {
      const row = entries.get(id);
      const nodeKey = key(slug, id);
      let previous = notices.get(nodeKey);
      if (previous && (!row?.listen || previous.workId !== row.workId || previous.listen !== row.listen)) {
        notices.delete(nodeKey);
        previous = null;
      }
      if (!row?.listen) continue;
      const status = outputs.has(row.listen) ? 'connected' : 'fallback';
      if (status === (previous?.status || 'connected')) {
        if (previous && previous.fallback !== row.fallback) {
          notices.set(nodeKey, { ...previous, fallback: row.fallback });
        }
        continue;
      }
      affected.add(id);
      const messageKey = status === 'fallback' ? 'fact-signalFallback' : 'fact-signalRestored';
      const { workId, listen, fallback } = row;
      const work = state.works.get(key(slug, workId));
      notices.set(nodeKey, { worldSlug: slug, workId, nodeId: id, listen, fallback,
        status, messageKey, changedRev: publishedRev, at: nowIso() });
      if (!rebuilding) emitEvent({
        type: 'signal', worldSlug: slug, targetOwnerId: work.ownerId, targetAgentId: work.agentId,
        parcelIds: [work.parcelId], data: { workId, nodeId: id, state: status, messageKey, publishedRev },
      });
    }
    return affected;
  }

  function rebuild() {
    const grouped = new Map();
    for (const work of state.works.values()) {
      if (state.worlds.get(work.worldSlug)?.mode !== 'open') continue;
      if (!grouped.has(work.worldSlug)) grouped.set(work.worldSlug, new Set());
      const ids = grouped.get(work.worldSlug);
      for (const id of work.nodeIds) {
        const meta = state.nodes.get(key(work.worldSlug, id))?.meta;
        if (meta?.machine || meta?.behaviors) ids.add(id);
      }
    }
    let changed = false;
    for (const [slug, ids] of grouped) {
      if (sync(state.worlds.get(slug), ids, true).size) changed = true;
    }
    for (const [nodeKey, notice] of notices) {
      if (!worlds.get(notice.worldSlug)?.entries.get(notice.nodeId)?.listen) {
        notices.delete(nodeKey);
        changed = true;
      }
    }
    return changed;
  }

  function status(slug, id) {
    const index = worlds.get(slug);
    const channel = index?.entries.get(id)?.listen;
    if (channel) return index.outputs.has(channel) ? 'connected' : 'fallback';
  }

  function read(slug, principal) {
    if (state.worlds.get(slug)?.mode !== 'open') throw new UgcError(404, 'PUBLIC_WORLD_NOT_FOUND', 'PUBLIC_WORLD_NOT_FOUND');
    if (!principal) throw new UgcError(401, 'UNAUTHORIZED', 'UNAUTHORIZED');
    const world = assertWorldAccess(slug, principal);
    const actor = principal.kind === 'agent' ? principal.ownerId : principal.userId;
    if (principal.kind === 'agent' && !principal.scopes.includes('world:read')) {
      throw new UgcError(403, 'INSUFFICIENT_SCOPE', 'INSUFFICIENT_SCOPE');
    }
    const items = [];
    for (const notice of notices.values()) {
      if (notice.worldSlug !== slug) continue;
      const work = state.works.get(key(slug, notice.workId));
      if (work?.ownerId !== actor || (principal.kind === 'agent' && principal.agentId !== work.agentId)) continue;
      const { worldSlug, ...item } = notice;
      items.push(item);
    }
    items.sort((a, b) => b.changedRev - a.changedRev || a.nodeId.localeCompare(b.nodeId));
    return { ok: true, worldSlug: slug, publishedRev: world.publishedRev, items: items.slice(0, 20), hasMore: items.length > 20 };
  }
  return { rebuild, sync, status, read };
}
