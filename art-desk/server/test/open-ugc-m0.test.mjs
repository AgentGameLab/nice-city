import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  aabbToChunks, aabbToParcelCells, validateCommitSpatialScope, worldToChunk, worldToParcelCell,
} from '../lib/spatial.mjs';
import {
  ALLOWED_BEHAVIOR_TYPES, ALLOWED_PUBLIC_LICENSES, BUILTIN_PUBLIC_KINDS, PARCEL_BUDGET_LIMITS,
  buildPublicManifestAllowlist, compileTrustedCatalog, validateOpsBatchPayload, validateParcelSceneManifest,
  validatePublicAssetSource, validatePublicSceneManifest,
} from '../lib/public-asset-gate.mjs';

const catalogPath = new URL('../../assets/catalog.json', import.meta.url);
const { items } = JSON.parse(await readFile(catalogPath, 'utf8'));
const kaykit = { ...items.find(({ id }) => id === 'kaykit-characters/knight'), triangles: 1000, drawCalls: 2 };
const kenney = items.find(({ id }) => id === 'kenney-nature/bridge_center_stone');
const provenance = (asset, sourceUrl) => ({
  src: asset.src, license: asset.license, sourceUrl, licenseHash: 'test-license-digest', verifiedBy: 'test-reviewer',
});
const trusted = new Map([
  [kaykit.id, provenance(kaykit, 'https://example.test/kaykit')],
  [kenney.id, provenance(kenney, 'https://example.test/kenney')],
]);
const model = (extra = {}) => ({ kind: 'asset', params: { asset: kaykit.id }, transform: { p: [12, 0, 12] }, ...extra });
const light = (params = {}) => ({ kind: 'light', transform: { p: [12, 3, 12] }, params });
const manifest = (nodes, asset = kaykit) => validatePublicSceneManifest({ nodes }, [asset], trusted);
const ops = (value, bytes = Buffer.byteLength(JSON.stringify(value))) => validateOpsBatchPayload(value, bytes);

function rejects(result, code) {
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.code === code), JSON.stringify(result.errors));
}

test('chunk and parcel coordinates floor across negative edges', () => {
  assert.deepEqual(worldToChunk(-0.01, -64), { cx: -1, cz: -1, chunkId: 'c_-1_-1' });
  assert.deepEqual(worldToChunk(-64.01, 64), { cx: -2, cz: 1, chunkId: 'c_-2_1' });
  assert.deepEqual(worldToChunk(-0, 0), { cx: 0, cz: 0, chunkId: 'c_0_0' });
  assert.deepEqual(worldToParcelCell(-16.01, -0.01), { gx: -2, gz: -1, cellId: 'p_-2_-1' });
  assert.deepEqual(worldToParcelCell(-16, 16), { gx: -1, gz: 1, cellId: 'p_-1_1' });
  assert.throws(() => worldToChunk(NaN, 0), RangeError);
});

test('closed AABBs include both boundary cells and return unique IDs in coordinate order', () => {
  const chunks = aabbToChunks({ x: -64, z: -1 }, { x: 0, z: 0 });
  assert.deepEqual(chunks, ['c_-1_-1', 'c_-1_0', 'c_0_-1', 'c_0_0']);
  assert.deepEqual(aabbToChunks([-64, 2, 64], [-64, 2, 64]), ['c_-1_1']);
  assert.deepEqual(aabbToParcelCells([-16, -0.01], [0, 0]), ['p_-1_-1', 'p_-1_0', 'p_0_-1', 'p_0_0']);
  assert.deepEqual(aabbToParcelCells([-16, -16], [-16, -16]), ['p_-1_-1']);
  assert.throws(() => aabbToChunks([1, 1], [0, 1]), RangeError);
  assert.throws(() => aabbToParcelCells([0, 0], [Infinity, 1]), RangeError);
  assert.throws(() => aabbToChunks([0, 0, null], [1, 1, 1]), RangeError);
});

test('commit scope counts distinct chunks and rejects the fifth', () => {
  const chunks = ['c_-1_-1', 'c_0_0', 'c_0_1', 'c_1_0'];
  assert.deepEqual(validateCommitSpatialScope([...chunks, chunks[0]]), { ok: true, count: 4, maxChunks: 4 });
  assert.deepEqual(validateCommitSpatialScope([...chunks, 'c_1_1']), {
    ok: false, count: 5, maxChunks: 4, code: 'CHUNK_SCOPE_EXCEEDED',
  });
  assert.equal(validateCommitSpatialScope(chunks, 3).ok, false);
});

test('registered KayKit and Kenney entries pass with all supported license spellings', () => {
  for (const asset of [kaykit, kenney]) assert.deepEqual(validatePublicAssetSource(asset, trusted), { ok: true, errors: [] });
  for (const license of ALLOWED_PUBLIC_LICENSES) {
    const asset = { ...kaykit, license };
    const registry = { [asset.id]: provenance(asset, 'https://example.test/catalog') };
    assert.equal(validatePublicAssetSource(asset, registry).ok, true);
  }
});

test('isolation blocks prohibited packs, paths, schemes and encoded paths even when registered', () => {
  for (const src of [
    'assets/polyfork/a.glb', 'assets/teardown-vault/a.glb', 'assets/mama-chars/a.glb',
    'assets/mama-parts/a.glb', 'assets/mama-refs/a.glb', 'C:/assets/a.glb',
    '\\\\server\\assets\\a.glb', '/assets/a.glb', '../a.glb', 'assets/../a.glb',
    'http://example.test/a.glb', 'https://example.test/a.glb',
    'data:model/gltf-binary;base64,AA', 'javascript:blocked', 'assets/%2e%2e/a.glb',
  ]) {
    const asset = { ...kaykit, src };
    const registry = new Map([[asset.id, provenance(asset, 'https://example.test/catalog')]]);
    rejects(validatePublicAssetSource(asset, registry), 'FORBIDDEN_ASSET_REFERENCE');
  }
  rejects(validatePublicAssetSource({ ...kaykit, pack: 'PolyFork' }, trusted), 'FORBIDDEN_ASSET_REFERENCE');
  rejects(validatePublicAssetSource({ ...kaykit, id: 'mama-chars/model' }, trusted), 'FORBIDDEN_ASSET_REFERENCE');
});

test('self-declared CC0, altered registrations and unapproved licenses fail closed', () => {
  rejects(validatePublicAssetSource({ ...kaykit, ...trusted.get(kaykit.id) }, new Map()), 'UNTRUSTED_ASSET_SOURCE');
  rejects(validatePublicAssetSource({ ...kaykit, src: 'assets/other.glb' }, trusted), 'UNTRUSTED_ASSET_SOURCE');
  rejects(validatePublicAssetSource({ ...kaykit, licenseHash: 'different' }, trusted), 'ASSET_PROVENANCE_MISMATCH');
  rejects(validatePublicAssetSource({ ...kaykit, license: 'All rights reserved' }, trusted), 'LICENSE_NOT_ALLOWED');
  for (const field of ['sourceUrl', 'licenseHash', 'verifiedBy']) {
    const registry = new Map([[kaykit.id, { ...trusted.get(kaykit.id), [field]: '' }]]);
    rejects(validatePublicAssetSource(kaykit, registry), 'UNTRUSTED_ASSET_SOURCE');
  }
});

test('real catalog report includes only reviewed entries and records quarantine reasons', async () => {
  const report = await buildPublicManifestAllowlist(catalogPath, trusted);
  assert.deepEqual(new Set(report.allowed.map(({ id }) => id)), new Set([kaykit.id, kenney.id]));
  assert.equal(report.allowed.length + report.quarantined.length, items.length);
  assert.ok(report.allowed.every(({ licenseHash, verifiedBy }) => licenseHash && verifiedBy));
  assert.ok(report.quarantined.some(({ errors }) => errors.some(({ code }) => code === 'UNTRUSTED_ASSET_SOURCE')));
  assert.ok(report.quarantined.every(({ errors }) => errors.length > 0));
});

test('public scenes accept every allowlisted behavior and aggregate only trusted asset costs', () => {
  const behaviors = ALLOWED_BEHAVIOR_TYPES.map((type) => ({ type }));
  const result = manifest([model({ behaviors }), light(), light({ castShadow: false })]);
  assert.deepEqual(result, {
    ok: true, errors: [], stats: { nodes: 3, chunks: { c_0_0: { nodes: 3, triangles: 1000, drawCalls: 2, dynamicLights: 2 } } },
  });
  const edge = manifest([model({ transform: { p: [0, 0, 0] } })]);
  assert.equal(edge.ok, true);
  assert.deepEqual(Object.keys(edge.stats.chunks), ['c_-1_-1', 'c_-1_0', 'c_0_-1', 'c_0_0']);
  assert.ok(Object.values(edge.stats.chunks).every(({ triangles }) => triangles === kaykit.triangles));
});

test('scene rejects untrusted, unknown, multiple, ambiguous and overlarge asset references', () => {
  rejects(validatePublicSceneManifest({ nodes: [model()] }, [kaykit], {}), 'UNTRUSTED_ASSET_SOURCE');
  rejects(manifest([model({ assetId: 'other/model' })]), 'UNKNOWN_ASSET_REFERENCE');
  rejects(manifest([model({ texture: 'https://example.test/texture' })]), 'FORBIDDEN_ASSET_REFERENCE');
  rejects(manifest([model()], { ...kaykit, triangles: undefined }), 'MISSING_ASSET_BUDGET');
  rejects(validatePublicSceneManifest({ nodes: [model()] }, [kaykit, { ...kaykit }], trusted), 'UNKNOWN_ASSET_REFERENCE');
  rejects(validatePublicSceneManifest({ nodes: [model({ texture: kenney.id })] }, [kaykit, kenney], trusted), 'MULTIPLE_NODE_ASSETS');
  rejects(manifest([model({ transform: { s: [1000, 1, 1000] } })]), 'NODE_SPATIAL_SCOPE_EXCEEDED');
});

test('scene rejects executable, unknown, malformed and deeply nested behavior data', () => {
  for (const key of ['script', 'code', 'eval', 'js']) {
    rejects(manifest([model({ behaviors: [{ type: 'toggle_door', params: { [key]: 'blocked' } }] })]), 'EXECUTABLE_FIELD_FORBIDDEN');
  }
  rejects(manifest([model({ behaviors: [{ type: 'unknown' }] })]), 'BEHAVIOR_TYPE_NOT_ALLOWED');
  rejects(manifest([model({ behaviors: {} })]), 'INVALID_BEHAVIORS');
  rejects(manifest([model({ params: { asset: kaykit.id, prototype: {} } })]), 'PROTOTYPE_PATH_FORBIDDEN');
  rejects(manifest([model({ transform: { p: [NaN, 0, 0] } })]), 'NON_FINITE_NUMBER');
  rejects(manifest([model({ parent: 'other-node' })]), 'INVALID_SCENE_NODE');
  let nested = {};
  for (let n = 0; n < 16; n++) nested = { nested };
  rejects(manifest([model({ nested })]), 'MAX_DEPTH_EXCEEDED');
});

test('scene enforces inclusive per-chunk budgets with precise errors', () => {
  const groups = (length) => Array.from({ length }, () => ({ kind: 'group' }));
  assert.equal(manifest(groups(512)).ok, true);
  rejects(manifest(groups(513)), 'CHUNK_NODE_LIMIT_EXCEEDED');
  const shifted = { kind: 'group', transform: { p: [64, 0, 0] } };
  assert.equal(manifest([...groups(512), shifted]).ok, true);
  rejects(manifest([...groups(512), { kind: 'group', chunkId: 'c_1_0' }]), 'CHUNK_NODE_LIMIT_EXCEEDED');
  assert.equal(manifest([model()], { ...kaykit, triangles: 100000, drawCalls: 80 }).ok, true);
  rejects(manifest([model({ triangles: 0 })], { ...kaykit, triangles: 100001 }), 'CHUNK_TRIANGLE_LIMIT_EXCEEDED');
  rejects(manifest([model({ drawCalls: 0 })], { ...kaykit, drawCalls: 81 }), 'CHUNK_DRAW_CALL_LIMIT_EXCEEDED');
  rejects(manifest([light(), light(), light()]), 'CHUNK_LIGHT_LIMIT_EXCEEDED');
  rejects(manifest([light({ castShadow: true })]), 'DYNAMIC_SHADOW_FORBIDDEN');
});

test('ops accept exact byte, op, text and container depth limits', () => {
  const op = { op: 'set', path: 'name', value: '🌱'.repeat(512) };
  const json = JSON.stringify({ ops: [op] });
  const padded = json + ' '.repeat(262144 - Buffer.byteLength(json));
  assert.deepEqual(ops(JSON.parse(padded), Buffer.byteLength(padded)), { ok: true, status: 200, code: null, errors: [] });
  assert.equal(ops({ ops: Array.from({ length: 128 }, () => ({ ...op, value: 'x' })) }).ok, true);
  let value = {};
  for (let n = 0; n < 12; n++) value = { nested: value };
  assert.equal(ops({ ops: [{ op: 'set', value }] }).ok, true);
  const deep = ops({ ops: [{ op: 'set', value: { nested: value } }] });
  assert.equal(deep.status, 422);
  assert.equal(deep.code, 'MAX_DEPTH_EXCEEDED');
});

test('ops return 413 for oversized JSON and 422 for invalid bounded input', () => {
  const oversize = ops({ ops: [{ op: 'set', value: 'x'.repeat(262144) }] });
  assert.equal(oversize.status, 413);
  assert.equal(oversize.code, 'PAYLOAD_TOO_LARGE');
  const cases = [
    [{ ops: Array.from({ length: 129 }, () => ({ op: 'remove' })) }, 'OPS_LIMIT_EXCEEDED'],
    [{ ops: [{ op: 'add', node: { position: [0, NaN, 0] } }] }, 'NON_FINITE_NUMBER'],
    [{ ops: [{ op: 'set', value: Infinity }] }, 'NON_FINITE_NUMBER'],
    [{ ops: [{ op: 'set', value: '🌱'.repeat(513) }] }, 'TEXT_TOO_LONG'],
    [{ ops: [{ op: 'set', path: ['params', 'prototype'] }] }, 'PROTOTYPE_PATH_FORBIDDEN'],
    [{ ops: [{ op: 'set', path: 'params["constructor"]' }] }, 'PROTOTYPE_PATH_FORBIDDEN'],
    [{ ops: [{ op: 'set', path: 'params.script' }] }, 'EXECUTABLE_FIELD_FORBIDDEN'],
    [{ ops: [{ op: 'set', value: JSON.parse('{"__proto__":{}}') }] }, 'PROTOTYPE_PATH_FORBIDDEN'],
    [{}, 'INVALID_OPS'],
  ];
  for (const [payload, code] of cases) {
    const result = ops(payload);
    assert.equal(result.status, 422);
    assert.equal(result.code, code);
  }
});

test('schema has every core table, balanced declarations and world-scoped keys', async () => {
  const schema = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8');
  const globalTables = ['users', 'oauth_identities', 'agents', 'agent_grants', 'teams', 'team_members', 'invites', 'worlds', 'asset_sources'];
  const worldTables = [
    'world_acl', 'world_policy_versions', 'parcels', 'parcel_cells', 'chunks', 'works', 'nodes', 'node_chunks',
    'blueprint_revs', 'credits', 'wishes', 'tickets', 'leases', 'proposals', 'reviews', 'commits', 'chunk_deltas',
    'journal_items', 'outbox', 'world_snapshots', 'snapshot_pages', 'likes', 'remixes', 'contribution_ledger',
    'ranking_buckets', 'moderation_cases', 'work_comments',
    'consent_records', 'environment_snapshots', 'wish_trajectories', 'trajectory_events',
    'video_action_segments', 'execution_visual_validations',
    'human_correction_deltas', 'camera_framing_samples', 'hard_negative_pairs',
    'play_telemetry_traces', 'scene_graph_evolution', 'multi_turn_critiques', 'model_arena_metrics',
  ];
  const vaultTables = [
    'consent_records', 'environment_snapshots', 'wish_trajectories', 'trajectory_events',
    'video_action_segments', 'execution_visual_validations',
    'human_correction_deltas', 'camera_framing_samples', 'hard_negative_pairs',
    'play_telemetry_traces', 'scene_graph_evolution', 'multi_turn_critiques', 'model_arena_metrics',
  ];
  const tables = new Map(Array.from(schema.matchAll(/^CREATE TABLE (\w+) \(([\s\S]*?)^\);/gm), ([, name, body]) => [name, body]));
  assert.deepEqual(new Set(tables.keys()), new Set([...globalTables, ...worldTables]));
  for (const [name, body] of tables) {
    let depth = 0;
    for (const ch of body.replace(/'(?:[^']|'')*'/g, '')) {
      if (ch === '(') depth++;
      if (ch === ')') assert.ok(--depth >= 0, name);
    }
    assert.equal(depth, 0, name);
    if (worldTables.includes(name)) {
      assert.match(body, /\bworld_id uuid NOT NULL\b/, name);
      assert.match(body, /PRIMARY KEY \(world_id, /, name);
      assert.match(body, /(?:REFERENCES worlds \(id\)|FOREIGN KEY \(world_id, [^)]*\) REFERENCES \w+ \(world_id, [^)]*\))/, name);
    }
    if (vaultTables.includes(name)) {
      assert.match(body, /\bdata_license_tier text NOT NULL CHECK \(data_license_tier IN \('open_trainable', 'private_process_telemetry', 'private_strict'\)\)/, name);
      assert.match(body, /FOREIGN KEY \(world_id, data_license_tier\) REFERENCES worlds \(id, data_license_tier\)/, name);
    }
  }
  assert.match(tables.get('worlds'), /data_license_tier text NOT NULL CHECK \(data_license_tier IN \('open_trainable', 'private_process_telemetry', 'private_strict'\)\)/);
  assert.match(tables.get('worlds'), /CHECK \(mode = 'open' OR data_license_tier IN \('private_process_telemetry', 'private_strict'\)\)/);
  assert.match(tables.get('work_comments'), /kind text NOT NULL DEFAULT 'comment' CHECK \(kind IN \('comment', 'thanks', 'collab_request'\)\)/);
  assert.match(tables.get('work_comments'), /status text NOT NULL DEFAULT 'open' CHECK \(status IN \('open', 'approved', 'rejected', 'expired'\)\)/);
  assert.match(tables.get('work_comments'), /\bproposed_diff_hash text\b/);
  assert.match(tables.get('work_comments'), /\bapproved_by_owner_id uuid REFERENCES users \(id\)/);
  assert.match(tables.get('work_comments'), /\bgrant_expires_at timestamptz\b/);
  assert.match(schema, /CREATE VIEW private_export_trainable_trajectories AS[^;]*WHERE wt\.data_license_tier = 'open_trainable'\s+AND w\.data_license_tier = 'open_trainable'\s+AND w\.mode = 'open'/);
  assert.match(schema, /CREATE VIEW exportable_rlvr_training_events AS[^;]*WHERE \(\s*\(te\.data_license_tier = 'open_trainable' AND w\.mode = 'open'\)\s+OR \(\s*te\.data_license_tier = 'private_process_telemetry'\s+AND COALESCE\(te\.consent_record_id, wt\.consent_record_id\) IS NOT NULL\s*\)\s*\)\s+AND NOT EXISTS/);
  assert.match(schema, /CREATE TRIGGER environment_snapshots_immutable BEFORE UPDATE OR DELETE ON environment_snapshots/);
  assert.match(tables.get('consent_records'), /\bthird_party_asset_cleared boolean NOT NULL\b/);
  assert.match(tables.get('consent_records'), /\bwithdrawn_at timestamptz\b/);
  assert.match(tables.get('environment_snapshots'), /\bscene_snapshot_sha256 text NOT NULL\b/);
  assert.match(tables.get('trajectory_events'), /\bt_monotonic_ns bigint NOT NULL\b/);
  assert.match(tables.get('video_action_segments'), /\bconsent_record_id uuid NOT NULL\b/);
  assert.match(tables.get('execution_visual_validations'), /\bcausal_parent_event_id uuid NOT NULL\b/);
  assert.match(tables.get('oauth_identities'), /PRIMARY KEY \(provider, subject\)/);
  assert.match(tables.get('parcel_cells'), /PRIMARY KEY \(world_id, gx, gz\)/);
  assert.match(tables.get('chunks'), /PRIMARY KEY \(world_id, cx, cz\)/);
  assert.match(tables.get('nodes'), /FOREIGN KEY \(world_id, home_chunk\) REFERENCES chunks \(world_id, chunk_id\)/);
  assert.match(tables.get('chunk_deltas'), /PRIMARY KEY \(world_id, chunk_id, to_rev\)/);
  assert.match(tables.get('likes'), /PRIMARY KEY \(world_id, work_id, user_id\)/);
  assert.match(tables.get('contribution_ledger'), /FOREIGN KEY \(world_id, reverses_id\)/);
  assert.match(schema, /FOREIGN KEY \(id, published_head\) REFERENCES commits \(world_id, id\)/);
  assert.match(schema, /CREATE INDEX node_chunks_reverse_idx ON node_chunks \(world_id, chunk_id, node_id\)/);
  assert.match(schema, /SELECT \* INTO chosen FROM invites .* FOR UPDATE/);
  assert.match(schema, /CREATE TRIGGER lease_epoch_guard BEFORE UPDATE OR DELETE ON leases/);
  assert.match(schema, /CREATE TRIGGER credits_frozen BEFORE UPDATE OR DELETE ON credits/);
});

test('polite-coast.json passes public asset gate with trusted CC0 sources and conservative budgets', async () => {
  const politeCoastPath = new URL('../../scenes/polite-coast.json', import.meta.url);
  const politeCoast = JSON.parse(await readFile(politeCoastPath, 'utf8'));
  const cc0Trusted = new Map(
    items
      .filter((item) => item.license === 'CC0' && !/polyfork|teardown-vault|mama-/i.test(`${item.id}/${item.src}/${item.pack ?? ''}`))
      .map((item) => [item.id, provenance(item, `https://example.test/cc0/${item.pack ?? 'misc'}`)]),
  );
  const result = validatePublicSceneManifest(politeCoast, items, cc0Trusted);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.stats.nodes, politeCoast.nodes.length);
  assert.ok(result.stats.parcels && Object.keys(result.stats.parcels).length > 0);
  // Strict opt-out requires explicit budgetMap or catalog triangles/drawCalls.
  rejects(
    validatePublicSceneManifest(politeCoast, items, cc0Trusted, { defaultAssetBudget: false }),
    'MISSING_ASSET_BUDGET',
  );
  // Fixture values exercise the strict override path for every asset in the current scene.
  // The earlier assertion still requires provisional budgets to be rejected in strict mode.
  const sceneAssetIds = new Set(politeCoast.nodes.filter((node) => node.kind === 'asset').map((node) => node.params.asset));
  const budgetMap = new Map(
    [...sceneAssetIds].map((id) => [id, { triangles: 1200, drawCalls: 1 }]),
  );
  const withBudgetMap = validatePublicSceneManifest(politeCoast, items, cc0Trusted, {
    defaultAssetBudget: false,
    budgetMap,
  });
  assert.equal(withBudgetMap.ok, true, JSON.stringify(withBudgetMap.errors));
  // Precompiled catalog produces identical validation result.
  const compiled = compileTrustedCatalog(items, cc0Trusted);
  const withCompiled = validatePublicSceneManifest(politeCoast, items, cc0Trusted, { compiledCatalog: compiled });
  assert.equal(withCompiled.ok, true, JSON.stringify(withCompiled.errors));
  assert.deepEqual(withCompiled.stats, result.stats);
});

test('WeakMap provenance cache invalidates immediately when asset or trusted registry mutates in place', () => {
  const mutableAsset = { ...kaykit };
  const mutableTrusted = new Map([[mutableAsset.id, provenance(mutableAsset, 'https://example.test/kaykit')]]);
  assert.equal(validatePublicSceneManifest({ nodes: [model()] }, [mutableAsset], mutableTrusted).ok, true);
  // In-place tamper of license must never hit stale cache.
  mutableAsset.license = 'Proprietary';
  rejects(validatePublicSceneManifest({ nodes: [model()] }, [mutableAsset], mutableTrusted), 'LICENSE_NOT_ALLOWED');
  // Restore asset, tamper trusted registry in place.
  mutableAsset.license = 'CC0';
  assert.equal(validatePublicSceneManifest({ nodes: [model()] }, [mutableAsset], mutableTrusted).ok, true);
  mutableTrusted.get(mutableAsset.id).verifiedBy = '';
  rejects(validatePublicSceneManifest({ nodes: [model()] }, [mutableAsset], mutableTrusted), 'UNTRUSTED_ASSET_SOURCE');
});

test('builtin public kinds whitelist allows procedural primitives and blocks internal mama/char modules', () => {
  for (const kind of ['terrain', 'box', 'vehicle', 'sign', 'obelisk', 'arch', 'path', 'scatter', 'lamp', 'fx', 'group', 'plinth', 'tholos']) {
    assert.ok(BUILTIN_PUBLIC_KINDS.includes(kind), `missing builtin kind: ${kind}`);
  }
  for (const internalKind of ['mama-char', 'mama-prop', 'mama-wall', 'modular-char', 'sdf-char']) {
    assert.equal(BUILTIN_PUBLIC_KINDS.includes(internalKind), false, `internal kind leaked: ${internalKind}`);
    rejects(
      validatePublicSceneManifest({ nodes: [{ kind: internalKind, transform: { p: [0, 0, 0] } }] }, [kaykit], trusted),
      'NODE_KIND_NOT_ALLOWED',
    );
  }
  rejects(
    validateParcelSceneManifest({ nodes: [{ kind: 'lamp', transform: { p: [4, 0, 4] }, params: { castShadow: true } }] }, [kaykit], trusted),
    'DYNAMIC_SHADOW_FORBIDDEN',
  );
});

test('16m parcel budget rejects oversized node/triangle/drawCall/light/behavior counts alongside 64m chunk limits', () => {
  assert.deepEqual(PARCEL_BUDGET_LIMITS, { nodes: 96, triangles: 25000, drawCalls: 20, dynamicLights: 1, behaviors: 8 });
  const parcelBoxes = (length) => Array.from({ length }, () => ({
    kind: 'box', transform: { p: [4, 0, 4] }, meta: { parcelId: 'p_0_0' },
  }));
  // 96 boxes would exceed drawCalls (96 > 20), so test node limit with 0-DC groups.
  const parcelGroups = (length) => Array.from({ length }, () => ({
    kind: 'group', transform: { p: [4, 0, 4] }, meta: { parcelId: 'p_0_0' },
  }));
  assert.equal(validateParcelSceneManifest({ nodes: parcelGroups(96) }, [kaykit], trusted).ok, true);
  rejects(validateParcelSceneManifest({ nodes: parcelGroups(97) }, [kaykit], trusted), 'PARCEL_NODE_LIMIT_EXCEEDED');

  assert.equal(validateParcelSceneManifest({ nodes: parcelBoxes(20) }, [kaykit], trusted).ok, true);
  rejects(validateParcelSceneManifest({ nodes: parcelBoxes(21) }, [kaykit], trusted), 'PARCEL_DRAW_CALL_LIMIT_EXCEEDED');

  const heavyAsset = { ...kaykit, triangles: 25000, drawCalls: 10 };
  assert.equal(validateParcelSceneManifest({ nodes: [model({ meta: { parcelId: 'p_0_0' } })] }, [heavyAsset], trusted).ok, true);
  rejects(
    validateParcelSceneManifest({ nodes: [model({ meta: { parcelId: 'p_0_0' } })] }, [{ ...kaykit, triangles: 25001, drawCalls: 10 }], trusted),
    'PARCEL_TRIANGLE_LIMIT_EXCEEDED',
  );

  // Parcel allows at most 1 dynamic local light (and no shadows); 2 lights in same parcel rejected even though chunk allows 2.
  assert.equal(validateParcelSceneManifest({ nodes: [light({ castShadow: false })] }, [kaykit], trusted).ok, true);
  rejects(
    validateParcelSceneManifest({ nodes: [light({ castShadow: false }), light({ castShadow: false })] }, [kaykit], trusted),
    'PARCEL_LIGHT_LIMIT_EXCEEDED',
  );
  // 2 lights in two distinct parcels inside the same 64m chunk pass both parcel (1 each) and chunk (2 total) limits.
  const twoParcelLights = [
    { kind: 'light', transform: { p: [4, 3, 4] }, params: { castShadow: false } },
    { kind: 'light', transform: { p: [20, 3, 4] }, params: { castShadow: false } },
  ];
  assert.equal(validateParcelSceneManifest({ nodes: twoParcelLights }, [kaykit], trusted).ok, true);
  // 3 lights across 3 distinct parcels in the same 64m chunk pass parcel limits but still trip 64m chunk hard ceiling!
  const threeParcelLights = [
    ...twoParcelLights,
    { kind: 'light', transform: { p: [36, 3, 4] }, params: { castShadow: false } },
  ];
  rejects(validateParcelSceneManifest({ nodes: threeParcelLights }, [kaykit], trusted), 'CHUNK_LIGHT_LIMIT_EXCEEDED');

  // Behaviors counted from both node.behaviors and node.meta.behaviors (limit 8 per parcel).
  const eightBehaviors = Array.from({ length: 8 }, () => ({ type: 'hover_spin' }));
  const okBehaviors = validateParcelSceneManifest({
    nodes: [{ kind: 'box', transform: { p: [4, 0, 4] }, meta: { parcelId: 'p_0_0', behaviors: eightBehaviors } }],
  }, [kaykit], trusted);
  assert.equal(okBehaviors.ok, true);
  rejects(validateParcelSceneManifest({
    nodes: [
      { kind: 'box', transform: { p: [4, 0, 4] }, behaviors: [{ type: 'night_emissive' }], meta: { parcelId: 'p_0_0', behaviors: eightBehaviors } },
    ],
  }, [kaykit], trusted), 'PARCEL_BEHAVIOR_LIMIT_EXCEEDED');
});
