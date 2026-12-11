import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as vaultModule from '../lib/vault-sink.mjs';
import {
  createVaultSink,
  exportTrainableDataset,
  recordCameraFraming,
  recordEnvironmentSnapshot,
  recordExecutionVisualValidation,
  recordHardNegative,
  recordHumanCorrectionDelta,
  recordMultiTurnCritique,
  recordPlayTelemetry,
  recordSceneEvolution,
  recordTrajectoryEvent,
  recordVideoActionSegment,
  recordWishTrajectory,
  sanitizeForTraining,
} from '../lib/vault-sink.mjs';

test('vault-sink exposes strictly write-only recording APIs plus offline compliance export', async () => {
  const sink = createVaultSink();
  const publicQueryPattern = /^(?:get|list|query|read|find|fetch|search)/i;
  for (const name of [...Object.keys(vaultModule), ...Object.keys(sink)]) {
    assert.equal(publicQueryPattern.test(name), false, `unexpected public query method: ${name}`);
  }
  const receipt = await recordWishTrajectory({
    world_id: 'w_open_01',
    world_mode: 'open',
    data_license_tier: 'open_trainable',
    wish_text: 'Add a sunset neon cafe',
    secret: 'top-secret-should-not-echo',
  }, sink);
  assert.equal(receipt.ok, true);
  assert.equal(receipt.table, 'wish_trajectories');
  assert.equal(receipt.data_license_tier, 'open_trainable');
  assert.equal('wish_text' in receipt, false);
  assert.equal('secret' in receipt, false);
});

test('private_strict records are never exported and private/team worlds cannot forge open_trainable', async () => {
  const sink = createVaultSink();
  await assert.rejects(
    () => recordWishTrajectory({
      world_id: 'w_priv_01',
      world_mode: 'private',
      data_license_tier: 'open_trainable',
      wish_text: 'forged private wish',
    }, sink),
    RangeError,
  );
  await assert.rejects(
    () => recordSceneEvolution({
      world_id: 'w_team_01',
      world_mode: 'team',
      data_license_tier: 'open_trainable',
      step_index: 1,
      growth_snapshot: {},
    }, sink),
    RangeError,
  );

  await recordWishTrajectory({
    world_id: 'w_priv_01',
    world_mode: 'private',
    data_license_tier: 'private_strict',
    wish_text: 'Confidential studio layout',
  }, sink);
  const teamDefault = await recordHumanCorrectionDelta({
    world_id: 'w_team_01',
    world_mode: 'team',
    ai_state: { x: 0 },
    human_refined_state: { x: 1 },
  }, sink);
  assert.equal(teamDefault.data_license_tier, 'private_process_telemetry');
  await recordCameraFraming({
    world_id: 'w_unknown_01',
    // Omitting both world_mode and data_license_tier must fail closed to private_strict.
    camera_pos: [10, 5, 10],
    camera_target: [0, 0, 0],
    fov: 45,
  }, sink);

  await recordWishTrajectory({
    world_id: 'w_open_01',
    world_mode: 'open',
    data_license_tier: 'open_trainable',
    wish_text: 'Open harbor lighthouse',
    was_undone: false,
    retained_7d: true,
    likes_7d: 42,
  }, sink);

  const exported = await exportTrainableDataset({ sink });
  assert.equal(exported.records.length, 1);
  assert.equal(exported.stats.exported, 1);
  assert.equal(exported.stats.skippedPrivateStrict, 3);
  assert.equal(exported.records[0].world_id, 'w_open_01');
  assert.equal(exported.records[0].data_license_tier, 'open_trainable');
  assert.ok(exported.records.every((row) => row.data_license_tier === 'open_trainable'));
});

test('private process export requires explicit active consent and projects only de-identified process signals', async () => {
  const sink = createVaultSink();
  const consent = { research_trainable: true, third_party_asset_cleared: true, private_strict: false };
  const process = {
    world_id: 'private-world-id',
    world_mode: 'private',
    stage: 'committed',
    opsCount: 4,
    ownerId: 'private-owner',
    wish_text: 'Private studio design',
    before_shot_key: 'r2://private-shot',
    final_ops: [{ name: 'Private asset' }],
  };
  for (const overrides of [
    {},
    { consent: { ...consent, withdrawn_at: '2026-12-11T12:00:00Z' } },
    { consent: { ...consent, third_party_asset_cleared: false } },
    { consent: { ...consent, private_strict: true } },
    { consent: { ...consent, private_strict: undefined } },
    { consent: { ...consent, research_trainable: false } },
    { consent: { ...consent, evaluation_only: true } },
    { consent, event_type: 'consent_recorded' },
    { consent, data_license_tier: 'private_strict' },
    { consent, data_license_tier: 'private_process_telemetry', world_mode: undefined },
    { consent, data_license_tier: 'open_trainable', world_mode: 'unknown' },
  ]) {
    await recordWishTrajectory({ ...process, ...overrides }, sink);
  }
  const authorized = await recordWishTrajectory({ ...process, consent }, sink);
  assert.equal(authorized.data_license_tier, 'private_process_telemetry');
  await recordPlayTelemetry({
    world_id: 'team-world-id', world_mode: 'team', locomotion_mode: 'walk',
    consent: { ...consent, research_trainable: false, commercial_trainable: true },
  }, sink);

  const exported = await exportTrainableDataset({ sink });
  assert.deepEqual(exported.records, [
    { table: 'wish_trajectories', data_license_tier: 'private_process_telemetry', opsCount: 4, stage: 'committed' },
    { table: 'play_telemetry_traces', data_license_tier: 'private_process_telemetry', locomotion_mode: 'walk' },
  ]);
});

test('exportTrainableDataset strips sensitive keys and redacts embedded PII without harming 3D metrics', async () => {
  const sink = createVaultSink();
  await recordHardNegative({
    world_id: 'w_open_01',
    world_mode: 'open',
    data_license_tier: 'open_trainable',
    failure_kind: 'proposal_rejected',
    rejection_reason: 'Contact alice@example.com from 192.168.1.55 with Bearer secretToken123456',
    email: 'owner@example.com',
    token: 'tok_live_abc',
    ip: '203.0.113.9',
    secret: 'shh',
    zero_clip_rate: 0.98,
    description: 'Neon coastline tip clip check',
    nested: {
      userEmail: 'nested@example.com',
      access_token: 'jwt_123',
      clientIp: '10.0.0.4',
      webhookSecret: 'whsec_999',
      flip_x: false,
      keep: 'ok',
    },
  }, sink);

  const exported = await exportTrainableDataset({ sink });
  assert.equal(exported.records.length, 1);
  const row = exported.records[0];
  for (const forbiddenKey of ['email', 'token', 'ip', 'secret']) {
    assert.equal(forbiddenKey in row, false, `top-level sensitive key leaked: ${forbiddenKey}`);
  }
  for (const forbiddenKey of ['userEmail', 'access_token', 'clientIp', 'webhookSecret']) {
    assert.equal(forbiddenKey in row.nested, false, `nested sensitive key leaked: ${forbiddenKey}`);
  }
  assert.equal(row.zero_clip_rate, 0.98);
  assert.equal(row.description, 'Neon coastline tip clip check');
  assert.equal(row.nested.flip_x, false);
  assert.equal(row.nested.keep, 'ok');
  assert.doesNotMatch(row.rejection_reason, /alice@example\.com|192\.168\.1\.55|secretToken123456/);
  assert.match(row.rejection_reason, /\[REDACTED_EMAIL\]/);
  assert.match(row.rejection_reason, /\[REDACTED_IP\]/);
  assert.match(row.rejection_reason, /\[REDACTED_TOKEN\]/);
  assert.ok(exported.stats.strippedKeys >= 8);
  assert.ok(exported.stats.redactedValues >= 1);

  const directClean = sanitizeForTraining({ api_secret: 'x', authorization: 'Bearer y', safe: 1 });
  assert.deepEqual(directClean, { safe: 1 });
});

test('all 11 vault recorders persist to private JSONL directory and offline export enforces compliance', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'art-desk-vault-'));
  try {
    const sink = createVaultSink({ dir, memory: false });
    await recordWishTrajectory({ world_id: 'w_open', world_mode: 'open', wish_text: 'w1', email: 'a@b.com' }, sink);
    await recordHumanCorrectionDelta({ world_id: 'w_open', world_mode: 'open', ai_state: { y: 0 }, human_refined_state: { y: 1 } }, sink);
    await recordCameraFraming({ world_id: 'w_open', world_mode: 'open', camera_pos: [1, 2, 3], camera_target: [0, 0, 0], fov: 45 }, sink);
    await recordHardNegative({ world_id: 'w_open', world_mode: 'open', failure_kind: 'undo', ip_address: '1.2.3.4' }, sink);
    await recordPlayTelemetry({ world_id: 'w_open', world_mode: 'open', locomotion_mode: 'drive', path_samples: [[0, 0, 0]] }, sink);
    await recordSceneEvolution({ world_id: 'w_open', world_mode: 'open', step_index: 0, growth_snapshot: { nodes: 4 } }, sink);
    await recordMultiTurnCritique({ world_id: 'w_open', world_mode: 'open', thread_id: 't1', turn_index: 1, critique_text: 'warmer light' }, sink);
    await recordEnvironmentSnapshot({
      world_id: 'w_open', world_mode: 'open', scene_snapshot_uri: 'r2://private/snaps/s1.json',
      scene_snapshot_sha256: 'sha256:s1', environment_build_id: 'b1', engine_version: '0.4.0',
      physics_config_hash: 'h1', asset_manifest_hash: 'm1', random_seed: 42, reset_state_hash: 'r1', evaluator_version: 'ev1',
    }, sink);
    await recordTrajectoryEvent({
      world_id: 'w_open', world_mode: 'open', trajectory_id: 'tr_1', sequence_no: 0,
      t_monotonic_ns: 1000000, actor_type: 'agent', event_type: 'tool_call', tool_name: 'place_node', result_status: 'ok',
    }, sink);
    await recordVideoActionSegment({
      world_id: 'w_open', world_mode: 'open', video_uri: 'r2://private/vid/v1.mp4', video_sha256: 'sha256:v1',
      source_fps: 30, start_pts_ms: 0, end_pts_ms: 5000, input_sample_hz: 60,
      input_events_ref: 'r2://private/inp/i1.jsonl', dropped_frames: 0, consent_record_id: 'cr_1',
    }, sink);
    await recordExecutionVisualValidation({
      world_id: 'w_open', world_mode: 'open', causal_parent_event_id: 'ev_1',
      patch_sha256: 'sha256:p1', exit_code: 0, visual_diff_ref: 'r2://private/diff/d1.png', human_review_status: 'passed',
    }, sink);
    // Add one private_strict record via ingest() to verify JSONL offline filtering too.
    await sink.ingest({
      kind: 'camera_framing',
      world_id: 'w_private',
      world_mode: 'private',
      data_license_tier: 'private_strict',
      camera_pos: [9, 9, 9],
      camera_target: [0, 0, 0],
      fov: 50,
    });

    const exported = await exportTrainableDataset({ dir });
    assert.equal(exported.stats.exported, 11);
    assert.equal(exported.stats.skippedPrivateStrict, 1);
    for (const table of vaultModule.VAULT_TABLES) {
      assert.equal(exported.byTable[table].length, 1, `expected 1 exported row in ${table}`);
    }
    const serialized = JSON.stringify(exported.records);
    assert.doesNotMatch(serialized, /w_private|a@b\.com|1\.2\.3\.4/);
    await sink.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('exportTrainableDataset enforces rights propagation: blocks uncleared third-party assets, withdrawn consent and evaluation-only rows', async () => {
  const sink = createVaultSink();
  await recordVideoActionSegment({
    world_id: 'w_open', world_mode: 'open', data_license_tier: 'open_trainable',
    video_uri: 'r2://private/vid/uncleared.mp4', third_party_asset_cleared: false,
  }, sink);
  await recordTrajectoryEvent({
    world_id: 'w_open', world_mode: 'open', data_license_tier: 'open_trainable',
    trajectory_id: 'tr_withdrawn', sequence_no: 0, withdrawn_at: '2026-12-11T12:00:00Z',
  }, sink);
  await recordExecutionVisualValidation({
    world_id: 'w_open', world_mode: 'open', data_license_tier: 'open_trainable',
    causal_parent_event_id: 'ev_nested_blocked',
    consent: { research_trainable: true, third_party_asset_cleared: false },
  }, sink);
  await recordEnvironmentSnapshot({
    world_id: 'w_open', world_mode: 'open', data_license_tier: 'open_trainable',
    scene_snapshot_uri: 'r2://private/snaps/eval_only.json',
    consent: { evaluation_only: true, research_trainable: false, commercial_trainable: false, third_party_asset_cleared: true },
  }, sink);
  await recordEnvironmentSnapshot({
    world_id: 'w_open', world_mode: 'open', data_license_tier: 'open_trainable',
    scene_snapshot_uri: 'r2://private/snaps/cleared_ok.json',
    third_party_asset_cleared: true,
    consent: { research_trainable: true, third_party_asset_cleared: true, private_strict: false, withdrawn_at: null },
  }, sink);

  const exported = await exportTrainableDataset({ sink });
  assert.equal(exported.stats.exported, 1);
  assert.equal(exported.stats.skippedUnclearedAssets, 2);
  assert.equal(exported.stats.skippedWithdrawn, 1);
  assert.equal(exported.stats.skippedPrivateStrict, 1);
  assert.equal(exported.records[0].scene_snapshot_uri, 'r2://private/snaps/cleared_ok.json');
});

test('vault-sink micro-batches concurrent disk writes, flushes cleanly on close and rejects writes after close', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'art-desk-vault-batch-'));
  try {
    const sink = createVaultSink({ dir, memory: false, flushIntervalMs: 50, flushThresholdBytes: 65536 });
    const receipts = await Promise.all(Array.from({ length: 600 }, (_, i) => sink.ingest({
      kind: 'play_telemetry',
      world_id: 'w_open_batch',
      world_mode: 'open',
      data_license_tier: 'open_trainable',
      locomotion_mode: 'drive',
      path_samples: [[i, 0, i]],
      email: `driver${i}@example.com`,
    })));
    assert.equal(receipts.length, 600);
    assert.ok(receipts.every((r) => r.ok && r.table === 'play_telemetry_traces'));

    const closeRes = await sink.close();
    assert.equal(closeRes.ok, true);
    // 600 writes (~120 KiB total) must coalesce into a handful of micro-batches, never 600 appendFile calls.
    assert.ok(closeRes.flushes >= 1 && closeRes.flushes <= 10, `expected coalesced flushes, got ${closeRes.flushes}`);
    await assert.rejects(() => sink.ingest({
      kind: 'play_telemetry', world_id: 'w_open_batch', world_mode: 'open', locomotion_mode: 'walk',
    }), /closed/i);

    const exported = await exportTrainableDataset({ dir, tables: ['play_telemetry_traces'] });
    assert.equal(exported.stats.exported, 600);
    assert.equal(exported.stats.strippedKeys, 600);
    assert.equal(exported.records[0].path_samples[0][0], 0);
    assert.equal(exported.records[599].path_samples[0][0], 599);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('schema.sql declares all 13 private vault/RLVR tables, work_comments, license tier guard and export view', async () => {
  const schema = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8');
  const expectedVaultTables = [
    'consent_records',
    'environment_snapshots',
    'wish_trajectories',
    'trajectory_events',
    'video_action_segments',
    'execution_visual_validations',
    'human_correction_deltas',
    'camera_framing_samples',
    'hard_negative_pairs',
    'play_telemetry_traces',
    'scene_graph_evolution',
    'multi_turn_critiques',
    'model_arena_metrics',
  ];
  for (const table of expectedVaultTables) {
    assert.match(schema, new RegExp(`CREATE TABLE ${table} \\(`), `missing vault table ${table}`);
  }
  assert.match(schema, /CREATE TABLE work_comments \(/);
  assert.match(schema, /CREATE TRIGGER worlds_default_license_tier BEFORE INSERT ON worlds/);
  assert.match(schema, /CREATE TRIGGER environment_snapshots_immutable BEFORE UPDATE OR DELETE ON environment_snapshots/);
  assert.match(schema, /CREATE VIEW private_export_trainable_trajectories AS/);
  const tierCheck = /CHECK \(data_license_tier IN \('open_trainable', 'private_process_telemetry', 'private_strict'\)\)/g;
  assert.equal([...schema.matchAll(tierCheck)].length, expectedVaultTables.length + 1);
  assert.match(schema, /CHECK \(mode = 'open' OR data_license_tier IN \('private_process_telemetry', 'private_strict'\)\)/);
  assert.match(schema, /CREATE VIEW exportable_rlvr_training_events AS/);
});
