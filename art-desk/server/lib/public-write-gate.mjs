import { createHash } from 'node:crypto';
import {
  canonicalJson, checkSignalCounts, HAVEN_CAPABILITIES, isRoadSurface, ROAD_CLEARANCE, TERRAIN_GRID_LIMIT, validateSceneGeometry,
} from '../../tools/wishdesk-contract.mjs';
import { roadBand, roadConflicts } from './solver.mjs';
import { readFileSync } from 'node:fs';
import {
  compileTrustedCatalog, validateParcelSceneManifest, CHUNK_BUDGET_LIMITS, PARCEL_BUDGET_LIMITS,
} from './public-asset-gate.mjs';
import { worldToParcelCell } from './spatial.mjs';
import { isMoonFrontier } from '../../tools/world-template.mjs';

// Bundled CC0 inventory in assets/kaykit-CREDITS.md. Never use submitted provenance.
const sources = {
  'kaykit-furniture': 'https://github.com/KayKit-Game-Assets/KayKit-Furniture-Bits-1.0',
  'kaykit-restaurant': 'https://github.com/KayKit-Game-Assets/KayKit-Restaurant-Bits-1.0',
  'kaykit-city': 'https://github.com/KayKit-Game-Assets/KayKit-City-Builder-Bits-1.0',
  'kaykit-characters': 'https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0',
  'kenney-nature': 'https://kenney.nl/assets/nature-kit',
};
let compiledCatalog;
export function bundledCatalog(items) {
  if (compiledCatalog) return compiledCatalog;
  const hashes = new Map();
  const registry = new Map();
  for (const { id, pack, src, license } of items) {
    if (!sources[pack]) continue;
    if (!hashes.has(pack)) {
      const bytes = readFileSync(new URL(`../../assets/${pack}/LICENSE.txt`, import.meta.url));
      hashes.set(pack, createHash('sha256').update(bytes).digest('hex'));
    }
    registry.set(id, { src, license, sourceUrl: sources[pack], licenseHash: hashes.get(pack),
      verifiedBy: 'art-desk/assets/kaykit-CREDITS.md' });
  }
  return compiledCatalog = compileTrustedCatalog(items, registry);
}

export function patchNode(prev, patch) {
  const next = { ...prev };
  if (patch.name !== undefined) next.name = patch.name;
  for (const k of ['transform', 'params', 'overrides', 'meta']) {
    if (patch[k] !== undefined) next[k] = { ...prev[k], ...patch[k] };
  }
  return next;
}

const vector = v => Array.isArray(v) && v.length === 3 && v.every(x => Number.isFinite(x) && Math.abs(x) <= 1e6);
const labels = { nodes: 'NODE', triangles: 'TRIANGLE', drawCalls: 'DRAW_CALL', dynamicLights: 'LIGHT', behaviors: 'BEHAVIOR',
  havenTriangles: 'HAVEN_TRIANGLE', havenDrawCalls: 'HAVEN_DRAW_CALL' };
const parcelLimits = Object.entries({ ...PARCEL_BUDGET_LIMITS, ...HAVEN_CAPABILITIES.parcel });
const chunkLimits = Object.entries({ ...CHUNK_BUDGET_LIMITS, ...HAVEN_CAPABILITIES.chunk });
const hasHaven = node => node?.params?.haven !== undefined;
const isRamp = node => Array.isArray(node?.meta?.behaviors)
  && node.meta.behaviors.some(b => b?.type === ROAD_CLEARANCE.jumpPad.behavior);

// Store-local, rebuilt lazily after restart. Stage deltas without mutating the live index.
export function createWriteGate({ state, worldChunkNodes, publicAssets, UgcError, validCell, boundedId, machines, life, housing }) {
  const worlds = new Map();
  const reject = (code, details, status = 422) => { throw new UgcError(status, code, code, details); };
  // Private and team studios do not run the public catalog/parcel gate. Still
  // validate the resulting recipes there, including a remix or a size-only edit.
  function checkStudioHaven(slug, ops) {
    const changes = new Map();
    for (const op of ops) {
      const id = op.op === 'add' ? op.node?.id :
        op.op === 'replace' ? op.id || op.node?.id : op.id || op.nodeId;
      const prev = changes.has(id) ? changes.get(id) : state.nodes.get(`${slug}:${id}`);
      const next = ['remove','delete'].includes(op.op) ? null :
        ['add','replace'].includes(op.op) ? op.node : prev && patchNode(prev, op.patch || op.value || {});
      changes.set(id, next);
    }
    const nodes = [...changes.values()].filter(hasHaven);
    if (!nodes.length) return;
    for (const list of worldChunkNodes.get(slug)?.values() || []) {
      for (const node of list) if (hasHaven(node) && !changes.has(node.id)) nodes.push(node);
    }
    const { errors } = validateSceneGeometry({ nodes }, { enforceParcelBudget: true });
    if (errors.length) reject(errors[0].code, { errors });
  }
  // A road whose parent chain is broken is not rendered either, so it has no band.
  function bandOf(node, get) {
    try {
      return roadBand(node, get);
    } catch {
      return null;
    }
  }
  // `template` marks the one-off instantiation of a pinned world template. Its
  // nodes are existing map content: roads are indexed, nothing is road-checked.
  return function preflight(world, ops, actor, { grant, revert, remix, principal, templateClaims, template = false } = {}) {
    if (world.mode !== 'open') {
      if (ops.some(op => [op.node?.meta,(op.patch || op.value)?.meta].some(m=>m?.grips != null || m?.slots != null || m?.housing != null))) {
        reject('POLICY_DENIED', {}, 403);
      }
      if (ops.some(op => op.node?.meta?.machine != null || (op.patch || op.value)?.meta?.machine != null)) {
        reject('POLICY_DENIED', {}, 403);
      }
      checkStudioHaven(world.slug, ops);
      return () => {};
    }
    const { slug } = world;
    const owner = grant?.baseOwnerId || actor;
    if (!owner || !actor) reject('UNAUTHORIZED', {}, 401);
    if (!ops.length) reject('EMPTY_OPS');
    const changes = new Map();
    const machineUpdates = new Map();
    const get = id => changes.has(id) ? changes.get(id) : state.nodes.get(`${slug}:${id}`);
    const checkStandaloneOwner = id => {
      if ((state.nodeOwners.get(`${slug}:${id}`) || world.ownerId) !== owner) {
        reject('WORK_EDIT_REQUIRES_APPROVAL', { nodeId: id }, 403);
      }
    };
    const compiledCatalog = bundledCatalog(publicAssets());
    // Only freshly created worlds can bring pinned template claims into this
    // transaction. Never shadow a real claim, or write during validation.
    const claimFor = parcelId => state.parcelCells.get(`${slug}:${parcelId}`) ?? templateClaims?.get(parcelId);
    const checkClaim = parcelId => {
      if (!parcelId) return;
      const claim = claimFor(parcelId);
      if (isMoonFrontier(world, parcelId)) {
        if (world.firstMoon !== true) reject('FIRST_MOON_REQUIRED', { parcelId }, 403);
        if (!claim) reject('PARCEL_EDIT_FORBIDDEN', { parcelId }, 403);
      }
      if ((claim && claim.ownerId !== owner) || (remix && !claim)) {
        reject(remix ? 'REMIX_PARCEL_FORBIDDEN' : 'PARCEL_EDIT_FORBIDDEN', { parcelId }, 403);
      }
    };
    function measure(node, strict) {
      let p = node.transform?.p ?? node.transform?.position ?? node.position ?? [0, 0, 0];
      let s = node.transform?.s ?? node.transform?.scale ?? [1, 1, 1];
      const invalid = () => reject('INVALID_NODE_TRANSFORM', { nodeId: node.id });
      if (!vector(p) || !vector(s)) invalid();
      let depth = 0;
      for (let id = node.parent; id != null;) {
        const parent = get(id);
        if (!parent || parent.meta?.workId !== node.meta?.workId || ++depth > 16) invalid();
        if (strict && Array.isArray(parent.meta?.grips) && parent.meta.grips.some(g=>['wear','hold'].includes(g?.pose))) {
          reject('INVALID_GRIP',{nodeId:parent.id});
        }
        if (strict && !parent.meta?.workId && !changes.has(id)) checkStandaloneOwner(id);
        const t = parent.transform || {};
        const pos = t.p ?? t.position ?? parent.position ?? [0, 0, 0];
        const scale = t.s ?? t.scale ?? [1, 1, 1];
        const rot = t.r ?? t.rotation ?? [0, 0, 0];
        if (![pos, scale, rot].every(vector)) invalid();
        p = p.map((v, i) => v * scale[i]);
        s = s.map((v, i) => v * scale[i]);
        for (let i = 2; i >= 0; i--) {
          const a = (i + 1) % 3, b = (i + 2) % 3, angle = rot[i] * Math.PI / 180;
          const c = Math.cos(angle), d = Math.sin(angle);
          [p[a], p[b]] = [p[a] * c - p[b] * d, p[a] * d + p[b] * c];
        }
        p = p.map((v, i) => v + pos[i]);
        if (!vector(p) || !vector(s)) invalid();
        id = parent.parent;
      }
      const parcelId = worldToParcelCell(p[0], p[2]).cellId;
      if (strict) {
        checkClaim(parcelId);
        checkClaim(node.meta?.parcelId);
        if (node.meta?.parcelId != null && !validCell(node.meta.parcelId)) reject('INVALID_PARCEL');
        if (node.meta?.workId != null && !boundedId(node.meta.workId)) reject('INVALID_OP_ID');
        if ([node.meta, node.params, node.transform, node.overrides].some(v => v !== undefined &&
          (!v || typeof v !== 'object' || Array.isArray(v)))) reject('INVALID_SCENE_NODE');
        if (node.overrides?.pbrMaps || node.params?.pbrMaps) reject('FORBIDDEN_ASSET_REFERENCE');
        if (!node.kind) reject('NODE_KIND_NOT_ALLOWED');
        if (hasHaven(node) && !claimFor(parcelId)) {
          reject('PARCEL_EDIT_FORBIDDEN', { parcelId }, 403);
        }
        if (node.kind === 'box' && !hasHaven(node) && node.params?.size !== undefined &&
          (!vector(node.params.size) || node.params.size.some(x => x < 0.02 || x > 20))) reject('BOX_SIZE_EXPECTED');
        const params = node.params || {};
        if (node.kind === 'sign' && params.emissive !== undefined && typeof params.emissive !== 'boolean') {
          reject('INVALID_SIGN_EMISSIVE', { nodeId: node.id });
        }
        if (node.kind === 'path' && params.points !== undefined && (!Array.isArray(params.points)
          || params.points.length < 2 || params.points.some(pt => !Array.isArray(pt) || ![2, 3].includes(pt.length)
            || !pt.every(x => Number.isFinite(x) && Math.abs(x) <= 1e6)))) reject('PATH_POINTS_EXPECTED');
        if (node.kind === 'vehicle') {
          if (params.style !== undefined && !['coupe', 'convertible', 'buggy'].includes(params.style)) reject('VEHICLE_STYLE');
          if (params.maxSpeed !== undefined && (!Number.isFinite(params.maxSpeed)
            || params.maxSpeed < 12 || params.maxSpeed > 42)) reject('VEHICLE_SPEED');
          if (params.drivable !== undefined && typeof params.drivable !== 'boolean') reject('BOOLEAN_EXPECTED');
        }
        if (Array.isArray(node.meta?.behaviors)) for (const b of node.meta.behaviors) {
          const ranges = {
            jump_pad: { boostY: [4, 18], boostForward: [0, 24], radius: [1.5, 8] },
            hover_spin: { speedDegPerSec: [-180, 180], bobAmp: [0, 1.5] },
            proximity_bubble: { radius: [2, 24] }, toggle_door: { radius: [2, 10], angleDeg: [-120, 120] },
            night_emissive: { intensity: [0, 4] },
          };
          for (const [key, [min, max]] of Object.entries(ranges[b?.type] || {})) {
            if (b[key] !== undefined && (!Number.isFinite(b[key]) || b[key] < min || b[key] > max)) {
              reject('INVALID_BEHAVIOR_PARAM', { key });
            }
          }
        }
      }
      // Never fill in a missing binding or erase a parent on a root-only recipe.
      const flat = hasHaven(node) ? { ...node } :
        { ...node, parent: null, transform: { ...node.transform, p, s }, meta: { ...node.meta, parcelId } };
      if (node.kind === 'lamp') flat.params = { ...node.params, light: true, emissiveOnly: false };
      const { stats, errors } = validateParcelSceneManifest({ nodes: [flat] }, null, null, { compiledCatalog });
      if (node.meta?.machine && stats.parcels?.[parcelId]) stats.parcels[parcelId].behaviors++;
      if (strict && errors.length) reject(errors[0].code, { nodeId: node.id, errors });
      if (strict && node.kind === 'asset' && (!node.params?.asset || compiledCatalog.index.get(node.params.asset)?.id !== node.params.asset)) {
        reject('UNKNOWN_ASSET_REFERENCE', { nodeId: node.id });
      }
      return { parent: node.parent, parcelId, costs: { ...stats.parcels, ...stats.chunks, ...(stats.terrain && { terrain: stats.terrain }) } };
    }
    let cache = worlds.get(slug);
    const adjust = (totals, entry, sign) => {
      for (const [id, cost] of Object.entries(entry?.costs || {})) {
        const total = totals.get(id) || { ...cache.totals.get(id) };
        for (const key of Object.keys(cost)) total[key] = (total[key] || 0) + sign * cost[key];
        totals.set(id, total);
      }
    };
    function remember(id, entry) {
      const old = cache.nodes.get(id);
      if (old?.parent) cache.children.get(old.parent)?.delete(id);
      if (!entry) return cache.nodes.delete(id);
      cache.nodes.set(id, entry);
      if (entry.parent) {
        if (!cache.children.has(entry.parent)) cache.children.set(entry.parent, new Set());
        cache.children.get(entry.parent).add(id);
      }
    }
    if (!cache) {
      cache = { nodes: new Map(), totals: new Map(), children: new Map(), roads: new Map(), ramps: new Set() };
      const stored = id => state.nodes.get(`${slug}:${id}`);
      for (const list of worldChunkNodes.get(slug)?.values() || []) for (const node of list) {
        const entry = measure(node, false);
        remember(node.id, entry);
        adjust(cache.totals, entry, 1);
        if (isRoadSurface(node)) {
          const band = bandOf(node, stored);
          if (band) cache.roads.set(node.id, band);
        }
        if (isRamp(node)) cache.ramps.add(node.id);
      }
      worlds.set(slug, cache);
    }
    for (const op of ops) {
      const id = op.id || op.nodeId || op.node?.id;
      const prev = get(id);
      const patch = op.patch || op.value || {};
      if (!boundedId(id) || [op.id, op.nodeId, op.node?.id].some(v => v != null && v !== id)
        || (op.op === 'add' && op.node?.id !== id)) reject('INVALID_OP_ID');
      if (op.op === 'replace' && op.node?.id !== id) reject('INVALID_OP_ID');
      if (op.op === 'add' && prev) reject('WRITE_CONFLICT', { nodeId: id }, 409);
      if (op.op !== 'add' && !prev && !(revert && op.op === 'replace')) reject('NODE_NOT_FOUND', { nodeId: id }, 404);
      const next = ['remove', 'delete'].includes(op.op) ? null
        : ['add', 'replace'].includes(op.op) ? op.node : patchNode(prev, patch);
      const workId = (prev || next)?.meta?.workId;
      const work = workId && state.works.get(`${slug}:${workId}`);
      if (prev && !workId && state.nodes.has(`${slug}:${id}`)) checkStandaloneOwner(id);
      if (prev && workId && !work && !changes.has(id)) reject('WORK_EDIT_REQUIRES_APPROVAL', {}, 403);
      if (grant && workId !== grant.workId) reject('COLLAB_WORK_SCOPE_MISMATCH');
      if (work && work.ownerId !== owner) reject('WORK_EDIT_REQUIRES_APPROVAL', {}, 403);
      if (work && hasHaven(next) && next.meta?.parcelId !== work.parcelId) reject('HAVEN_BINDING', { nodeId:id });
      if (next && next.meta?.workId !== workId) reject('WORK_BINDING_IMMUTABLE');
      if (grant && (op.node?.meta?.allowRemix !== undefined || patch.meta?.allowRemix !== undefined)) {
        reject('REMIX_POLICY_FORBIDDEN', {}, 403);
      }
      if (grant && (op.node?.meta?.allowHomeDisplay !== undefined || patch.meta?.allowHomeDisplay !== undefined)) {
        reject('HOME_DISPLAY_POLICY_FORBIDDEN', {}, 403);
      }
      if (prev && next && !revert) {
        for (const k of ['attribution', 'lineage', 'subjectRev', 'parcelId']) {
          if (JSON.stringify(prev.meta?.[k]) !== JSON.stringify(next.meta?.[k])) reject('WORK_BINDING_IMMUTABLE');
        }
      }
      const registration = machines.validateChange(world, prev, next, op, principal, revert);
      if (registration !== undefined) machineUpdates.set(id, registration);
      changes.set(id, next);
    }
    // Final state per affected work. This includes old nodes in other parcels
    // and permits an atomic replacement at the limit, regardless of op order.
    const affectedSignals = new Set();
    const signalNodes = [];
    for (const node of changes.values()) {
      if (Array.isArray(node?.meta?.behaviors) && node.meta.behaviors.some(b =>
        b?.type === 'reaction' && (b.emit != null || b.listen != null))) {
        affectedSignals.add(node.meta.workId);
        signalNodes.push(node);
      }
    }
    for (const workId of affectedSignals) {
      for (const id of state.works.get(`${slug}:${workId}`)?.nodeIds || []) {
        if (!changes.has(id)) signalNodes.push(get(id));
      }
    }
    const [signalError] = checkSignalCounts(signalNodes);
    if (signalError) reject(signalError.code, signalError);
    const entries = new Map(), totals = new Map();
    const registerLife = life.preflight(world, changes, principal, owner);
    housing?.preflight(world, changes, owner);
    for (const [id, node] of changes) {
      for (const child of cache.children.get(id) || []) if (!changes.has(child)) changes.set(child, get(child));
      const old = cache.nodes.get(id);
      checkClaim(old?.parcelId);
      const entry = node && measure(node, true);
      adjust(totals, old, -1);
      adjust(totals, entry, 1);
      entries.set(id, entry);
    }
    for (const [id, total] of totals) {
      if (id === 'terrain') {
        const previous = cache.totals.get(id);
        if ((total.nodes > 1 && total.nodes > (previous?.nodes || 0)) ||
            (total.triangles > TERRAIN_GRID_LIMIT && total.triangles > (previous?.triangles || 0))) {
          reject('TERRAIN_GRID_LIMIT_EXCEEDED', total);
        }
        continue;
      }
      const parcel = id.startsWith('p_');
      for (const [key, limit] of parcel ? parcelLimits : chunkLimits) {
        if (total[key] > limit && total[key] > (cache.totals.get(id)?.[key] || 0)) {
          reject(`${parcel ? 'PARCEL' : 'CHUNK'}_${labels[key]}_LIMIT_EXCEEDED`,
            { [parcel ? 'parcelId' : 'chunkId']: id, limit, actual: total[key] });
        }
      }
    }
    // Public roads: final road and ramp sets, then every node this batch adds,
    // edits or moves through an edited ancestor. Untouched nodes keep their place.
    const roads = new Map(cache.roads), ramps = new Set(cache.ramps), edited = new Set();
    for (const [id, node] of changes) {
      roads.delete(id);
      ramps.delete(id);
      if (!node) continue;
      if (isRoadSurface(node)) {
        const band = bandOf(node, get);
        if (band) roads.set(id, band);
      }
      if (isRamp(node)) ramps.add(id);
      const before = state.nodes.get(`${slug}:${id}`);
      if (!before || canonicalJson(before) !== canonicalJson(node)) edited.add(id);
    }
    if (!template && roads.size && edited.size) {
      const subjects = [];
      for (const node of changes.values()) {
        if (!node) continue;
        let moved = edited.has(node.id);
        for (let id = node.parent, depth = 0; !moved && id != null && depth <= 16; depth++) {
          moved = edited.has(id);
          id = get(id)?.parent;
        }
        if (moved) subjects.push(node);
      }
      const conflicts = roadConflicts(subjects, [...roads.values()], {
        get, catalog: compiledCatalog.index, rule: ROAD_CLEARANCE, limit: ROAD_CLEARANCE.maxConflicts,
        ramps: [...ramps].map(get).filter(Boolean),
      });
      if (conflicts.length) {
        reject(ROAD_CLEARANCE.code, { nodeId: conflicts[0].nodeId, roadId: conflicts[0].roadId,
          clearanceM: ROAD_CLEARANCE.clearanceM, conflicts }, ROAD_CLEARANCE.status);
      }
    }
    return () => {
      cache.roads = roads;
      cache.ramps = ramps;
      registerLife();
      for (const [id, hash] of machineUpdates) {
        const key = `${slug}:${id}`;
        if (hash) state.machineBlueprints.set(key, hash);
        else state.machineBlueprints.delete(key);
      }
      for (const [id, entry] of entries) {
        remember(id, entry);
        const key = `${slug}:${id}`;
        if (entry && !changes.get(id)?.meta?.workId) state.nodeOwners.set(key, owner);
        else state.nodeOwners.delete(key);
      }
      for (const [id, total] of totals) total.nodes ? cache.totals.set(id, total) : cache.totals.delete(id);
    };
  };
}
