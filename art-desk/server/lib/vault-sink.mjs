import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';

export const DATA_LICENSE_TIERS = Object.freeze(['open_trainable', 'private_process_telemetry', 'private_strict']);
export const VAULT_TABLES = Object.freeze([
  'wish_trajectories',
  'human_correction_deltas',
  'camera_framing_samples',
  'hard_negative_pairs',
  'play_telemetry_traces',
  'scene_graph_evolution',
  'multi_turn_critiques',
  'environment_snapshots',
  'trajectory_events',
  'video_action_segments',
  'execution_visual_validations',
]);
export const DEFAULT_FLUSH_INTERVAL_MS = 50;
export const DEFAULT_FLUSH_THRESHOLD_BYTES = 65536;

const LICENSE_SET = new Set(DATA_LICENSE_TIERS);
const PRIVATE_MODES = new Set(['private', 'team']);
const SENSITIVE_TOKENS = new Set([
  'email', 'mail', 'token', 'ip', 'ipv4', 'ipv6', 'secret', 'password', 'passwd',
  'pwd', 'cookie', 'authorization', 'apikey', 'credential', 'credentials',
  'privatekey', 'ssn', 'phone', 'mobile', 'bearer',
]);
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const BEARER_OR_KEY_RE = /\b(?:Bearer\s+[A-Za-z0-9._~+/=-]{8,}|(?:sk|pk|ghp|gho|glpat|xoxb|xoxp)_[A-Za-z0-9_-]{8,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g;
const IPV4_RE = /\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g;

// Internal symbol keeps raw private records inaccessible to casual property reads.
const INTERNAL_STATE = Symbol('vault_sink_internal_state');
// Tracks live disk-backed sinks so offline exportTrainableDataset({ dir }) flushes buffered batches first.
const activeSinksByDir = new Map();

function isPlainObject(value) {
  return value !== null && typeof value === 'object'
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function keyTokens(key) {
  return String(key)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function isSensitiveKey(key) {
  const normalized = String(key).toLowerCase().replace(/[^a-z0-9]/g, '');
  if (SENSITIVE_TOKENS.has(normalized)) return true;
  return keyTokens(key).some((token) => SENSITIVE_TOKENS.has(token));
}

function redactStringValue(value) {
  let out = value
    .replace(EMAIL_RE, '[REDACTED_EMAIL]')
    .replace(BEARER_OR_KEY_RE, '[REDACTED_TOKEN]');
  out = out.replace(IPV4_RE, (match, a, b, c, d) => {
    const octets = [a, b, c, d].map(Number);
    return octets.every((n) => n >= 0 && n <= 255) ? '[REDACTED_IP]' : match;
  });
  return out;
}

export function sanitizeForTraining(value, stats = { strippedKeys: 0, redactedValues: 0 }) {
  if (value === null || value === undefined || typeof value === 'boolean' || typeof value === 'number') {
    return value;
  }
  if (typeof value === 'string') {
    const cleaned = redactStringValue(value);
    if (cleaned !== value) stats.redactedValues++;
    return cleaned;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForTraining(item, stats));
  }
  if (isPlainObject(value)) {
    const clean = {};
    for (const [key, child] of Object.entries(value)) {
      if (isSensitiveKey(key)) {
        stats.strippedKeys++;
        continue;
      }
      clean[key] = sanitizeForTraining(child, stats);
    }
    return clean;
  }
  return undefined;
}

function resolveLicenseTier(entry) {
  const worldMode = entry.world_mode ?? entry.worldMode ?? null;
  const rawTier = entry.data_license_tier ?? entry.dataLicenseTier;
  if (rawTier !== undefined && !LICENSE_SET.has(rawTier)) {
    throw new RangeError(`Invalid data_license_tier: ${String(rawTier)}`);
  }
  if (PRIVATE_MODES.has(worldMode)) {
    if (rawTier === 'open_trainable') {
      throw new RangeError(`World mode "${worldMode}" cannot use open_trainable data_license_tier`);
    }
    return rawTier ?? 'private_process_telemetry';
  }
  return worldMode === 'open' ? (rawTier ?? 'open_trainable') : 'private_strict';
}

function serializeNormalizedRecord(table, entry) {
  if (!isPlainObject(entry)) {
    throw new TypeError(`${table} entry must be a plain object`);
  }
  const worldId = entry.world_id ?? entry.worldId;
  if (typeof worldId !== 'string' || worldId.trim().length === 0) {
    throw new RangeError(`${table} entry requires a non-empty world_id`);
  }
  const data_license_tier = resolveLicenseTier(entry);
  const world_mode = entry.world_mode ?? entry.worldMode ?? null;
  const id = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : randomUUID();
  const recorded_at = typeof entry.recorded_at === 'string' && entry.recorded_at.trim()
    ? entry.recorded_at
    : new Date().toISOString();

  // Single shallow build + single JSON.stringify eliminates structuredClone overhead
  // while keeping stored records immutable against caller-side mutation.
  const normalized = {};
  for (const key in entry) {
    if (!Object.hasOwn(entry, key)) continue;
    if (key === 'worldId' || key === 'dataLicenseTier' || key === 'worldMode') continue;
    normalized[key] = entry[key];
  }
  normalized.id = id;
  normalized.table = table;
  normalized.world_id = worldId.trim();
  normalized.world_mode = world_mode;
  normalized.data_license_tier = data_license_tier;
  normalized.recorded_at = recorded_at;

  const json = JSON.stringify(normalized);
  return { id, table, data_license_tier, recorded_at, json };
}

function evaluateExportEligibility(record) {
  if (!isPlainObject(record)) return 'private_strict';
  const isOpen = record.world_mode === 'open';
  const isPrivateProcess = record.data_license_tier === 'private_process_telemetry'
    && (isOpen || PRIVATE_MODES.has(record.world_mode));
  if (!isPrivateProcess && !(isOpen && record.data_license_tier === 'open_trainable')) {
    return 'private_strict';
  }
  const consent = isPlainObject(record.consent) ? record.consent : null;
  if (record.private_strict === true || consent?.private_strict === true) {
    return 'private_strict';
  }
  if (record.evaluation_only === true || consent?.evaluation_only === true) {
    return 'private_strict';
  }
  if (isPrivateProcess && (consent?.private_strict !== false || record.event_type === 'consent_recorded')) {
    return 'private_strict';
  }
  if (
    record.withdrawn === true
    || Boolean(record.withdrawn_at)
    || Boolean(record.withdrawnAt)
    || record.withdrawal_state === 'withdrawn'
    || consent?.withdrawn === true
    || consent?.withdrawal_state === 'withdrawn'
    || Boolean(consent?.withdrawn_at)
    || Boolean(consent?.withdrawnAt)
  ) {
    return 'withdrawn';
  }
  if (
    record.third_party_asset_cleared === false
    || record.thirdPartyAssetCleared === false
    || consent?.third_party_asset_cleared === false
    || consent?.thirdPartyAssetCleared === false
    || (isPrivateProcess && consent?.third_party_asset_cleared !== true)
  ) {
    return 'uncleared_asset';
  }
  if (
    (isPrivateProcess || (consent
      && (Object.hasOwn(consent, 'research_trainable') || Object.hasOwn(consent, 'commercial_trainable'))))
    && consent?.research_trainable !== true
    && consent?.commercial_trainable !== true
  ) {
    return 'private_strict';
  }
  return 'ok';
}

function projectPrivateProcessSignals(record) {
  // Private exports contain structured process signals, without source IDs, text, asset references or scene payloads.
  const projected = { table: record.table, data_license_tier: record.data_license_tier };
  for (const key of ['sequence_no', 'opsCount', 'step_index', 'source_fps', 'input_sample_hz', 'dropped_frames', 'exit_code']) {
    if (Number.isFinite(record[key])) projected[key] = record[key];
  }
  for (const key of ['was_undone', 'retained_7d']) {
    if (typeof record[key] === 'boolean') projected[key] = record[key];
  }
  if (['created', 'committed'].includes(record.stage)) projected.stage = record.stage;
  const fov = record.fov ?? record.camera?.fov;
  if (Number.isFinite(fov)) projected.fov = fov;
  if (['walk', 'drive', 'mixed'].includes(record.locomotion_mode)) projected.locomotion_mode = record.locomotion_mode;
  if (['human', 'agent', 'system', 'evaluator'].includes(record.actor_type)) projected.actor_type = record.actor_type;
  if (['ok', 'error', 'retried', 'undone', 'pending'].includes(record.result_status)) projected.result_status = record.result_status;
  return projected;
}

const KIND_TO_TABLE = Object.freeze({
  wish_trajectory: 'wish_trajectories',
  wish_trajectories: 'wish_trajectories',
  human_correction: 'human_correction_deltas',
  human_correction_delta: 'human_correction_deltas',
  human_correction_deltas: 'human_correction_deltas',
  camera_framing: 'camera_framing_samples',
  camera_framing_sample: 'camera_framing_samples',
  camera_framing_samples: 'camera_framing_samples',
  hard_negative: 'hard_negative_pairs',
  hard_negative_pair: 'hard_negative_pairs',
  hard_negative_pairs: 'hard_negative_pairs',
  play_telemetry: 'play_telemetry_traces',
  play_telemetry_trace: 'play_telemetry_traces',
  play_telemetry_traces: 'play_telemetry_traces',
  play_sample: 'play_telemetry_traces',
  scene_evolution: 'scene_graph_evolution',
  scene_graph_evolution: 'scene_graph_evolution',
  multi_turn_critique: 'multi_turn_critiques',
  multi_turn_critiques: 'multi_turn_critiques',
  environment_snapshot: 'environment_snapshots',
  environment_snapshots: 'environment_snapshots',
  trajectory_event: 'trajectory_events',
  trajectory_events: 'trajectory_events',
  video_action_segment: 'video_action_segments',
  video_action_segments: 'video_action_segments',
  execution_visual_validation: 'execution_visual_validations',
  execution_visual_validations: 'execution_visual_validations',
});

async function readJsonlRecords(dir, tables) {
  const rows = [];
  for (const table of tables) {
    const filePath = path.join(dir, `${table}.jsonl`);
    let raw;
    try {
      raw = await readFile(filePath, 'utf8');
    } catch (error) {
      if (error?.code === 'ENOENT') continue;
      throw error;
    }
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parsed = JSON.parse(trimmed);
      rows.push({ table, ...parsed });
    }
  }
  return rows;
}

export function createVaultSink(options = {}) {
  const dir = typeof options.dir === 'string' && options.dir.trim() ? options.dir.trim() : null;
  const resolvedDir = dir ? path.resolve(dir) : null;
  const keepInMemory = options.memory !== false;
  const flushIntervalMs = Number.isFinite(options.flushIntervalMs) && options.flushIntervalMs >= 1
    ? options.flushIntervalMs
    : DEFAULT_FLUSH_INTERVAL_MS;
  const flushThresholdBytes = Number.isFinite(options.flushThresholdBytes) && options.flushThresholdBytes >= 1
    ? options.flushThresholdBytes
    : DEFAULT_FLUSH_THRESHOLD_BYTES;

  const filePaths = dir
    ? new Map(VAULT_TABLES.map((table) => [table, path.join(dir, `${table}.jsonl`)]))
    : null;

  const state = {
    dir,
    resolvedDir,
    keepInMemory,
    buffers: new Map(VAULT_TABLES.map((table) => [table, []])),
    pendingByTable: new Map(VAULT_TABLES.map((table) => [table, []])),
    pendingBytes: 0,
    timer: null,
    dirReady: null,
    flushChain: Promise.resolve(),
    closed: false,
    flushCount: 0,
  };

  function clearTimer() {
    if (state.timer !== null) {
      clearTimeout(state.timer);
      state.timer = null;
    }
  }

  function ensureDirReady() {
    if (!state.dirReady) {
      state.dirReady = mkdir(state.dir, { recursive: true });
    }
    return state.dirReady;
  }

  function takePendingBatch() {
    if (state.pendingBytes === 0) return null;
    const batch = [];
    for (const [table, lines] of state.pendingByTable) {
      if (lines.length === 0) continue;
      batch.push([table, lines.join('')]);
      state.pendingByTable.set(table, []);
    }
    state.pendingBytes = 0;
    return batch.length > 0 ? batch : null;
  }

  function drainDiskBatches() {
    if (!state.dir) return Promise.resolve();
    clearTimer();
    const run = async () => {
      let batch = takePendingBatch();
      if (!batch) return;
      await ensureDirReady();
      while (batch) {
        await Promise.all(
          batch.map(([table, payload]) => appendFile(filePaths.get(table), payload, 'utf8')),
        );
        state.flushCount++;
        batch = takePendingBatch();
      }
    };
    state.flushChain = state.flushChain.then(run, run);
    return state.flushChain;
  }

  function scheduleFlush() {
    if (!state.dir) return;
    if (state.pendingBytes >= flushThresholdBytes) {
      // Trigger micro-batch flush immediately when buffer reaches threshold.
      void drainDiskBatches();
      return;
    }
    if (state.timer === null) {
      state.timer = setTimeout(() => {
        state.timer = null;
        void drainDiskBatches();
      }, flushIntervalMs);
      state.timer.unref?.();
    }
  }

  function appendRecord(table, entry) {
    if (state.closed) {
      return Promise.reject(new Error('Vault sink is closed'));
    }
    let serialized;
    try {
      serialized = serializeNormalizedRecord(table, entry);
    } catch (error) {
      return Promise.reject(error);
    }
    if (state.keepInMemory) {
      state.buffers.get(table).push(serialized.json);
    }
    if (state.dir) {
      const line = `${serialized.json}\n`;
      state.pendingByTable.get(table).push(line);
      state.pendingBytes += Buffer.byteLength(line, 'utf8');
      scheduleFlush();
    }
    // Write-only receipt: never echo private payloads back to callers.
    return Promise.resolve({
      ok: true,
      id: serialized.id,
      table,
      data_license_tier: serialized.data_license_tier,
      recorded_at: serialized.recorded_at,
    });
  }

  async function flush() {
    await drainDiskBatches();
    return { ok: true, flushes: state.flushCount };
  }

  async function close() {
    state.closed = true;
    clearTimer();
    try {
      await drainDiskBatches();
    } finally {
      if (resolvedDir) {
        const set = activeSinksByDir.get(resolvedDir);
        if (set) {
          set.delete(sink);
          if (set.size === 0) activeSinksByDir.delete(resolvedDir);
        }
      }
    }
    return { ok: true, flushes: state.flushCount };
  }

  async function exportFromSink(exportOptions = {}) {
    return exportTrainableDataset({ ...exportOptions, sink });
  }

  // Strictly write-only surface for online callers plus lifecycle flush/close and offline compliance export.
  // No public GET / query / list / read methods are exposed.
  const sink = {
    [INTERNAL_STATE]: state,
    recordWishTrajectory: (entry) => appendRecord('wish_trajectories', entry),
    recordHumanCorrectionDelta: (entry) => appendRecord('human_correction_deltas', entry),
    recordCameraFraming: (entry) => appendRecord('camera_framing_samples', entry),
    recordHardNegative: (entry) => appendRecord('hard_negative_pairs', entry),
    recordPlayTelemetry: (entry) => appendRecord('play_telemetry_traces', entry),
    recordSceneEvolution: (entry) => appendRecord('scene_graph_evolution', entry),
    recordMultiTurnCritique: (entry) => appendRecord('multi_turn_critiques', entry),
    recordEnvironmentSnapshot: (entry) => appendRecord('environment_snapshots', entry),
    recordTrajectoryEvent: (entry) => appendRecord('trajectory_events', entry),
    recordVideoActionSegment: (entry) => appendRecord('video_action_segments', entry),
    recordExecutionVisualValidation: (entry) => appendRecord('execution_visual_validations', entry),
    ingest: (payload) => {
      if (!isPlainObject(payload)) return Promise.reject(new TypeError('Telemetry payload must be a plain object'));
      const kind = payload.table ?? payload.kind ?? payload.type;
      const table = KIND_TO_TABLE[kind];
      if (!table) return Promise.reject(new RangeError(`Unsupported vault telemetry kind: ${String(kind)}`));
      const body = isPlainObject(payload.data)
        ? { ...payload, ...payload.data }
        : payload;
      return appendRecord(table, body);
    },
    flush,
    close,
    exportTrainableDataset: exportFromSink,
  };

  if (resolvedDir) {
    let set = activeSinksByDir.get(resolvedDir);
    if (!set) {
      set = new Set();
      activeSinksByDir.set(resolvedDir, set);
    }
    set.add(sink);
  }

  return Object.freeze(sink);
}

const defaultSink = createVaultSink();

function resolveSink(sinkOrOptions) {
  if (sinkOrOptions && sinkOrOptions[INTERNAL_STATE]) return sinkOrOptions;
  if (isPlainObject(sinkOrOptions) && sinkOrOptions.sink?.[INTERNAL_STATE]) return sinkOrOptions.sink;
  return defaultSink;
}

export function recordWishTrajectory(entry, sinkOrOptions) {
  return resolveSink(sinkOrOptions).recordWishTrajectory(entry);
}

export function recordHumanCorrectionDelta(entry, sinkOrOptions) {
  return resolveSink(sinkOrOptions).recordHumanCorrectionDelta(entry);
}

export function recordCameraFraming(entry, sinkOrOptions) {
  return resolveSink(sinkOrOptions).recordCameraFraming(entry);
}

export function recordHardNegative(entry, sinkOrOptions) {
  return resolveSink(sinkOrOptions).recordHardNegative(entry);
}

export function recordPlayTelemetry(entry, sinkOrOptions) {
  return resolveSink(sinkOrOptions).recordPlayTelemetry(entry);
}

export function recordSceneEvolution(entry, sinkOrOptions) {
  return resolveSink(sinkOrOptions).recordSceneEvolution(entry);
}

export function recordMultiTurnCritique(entry, sinkOrOptions) {
  return resolveSink(sinkOrOptions).recordMultiTurnCritique(entry);
}

export function recordEnvironmentSnapshot(entry, sinkOrOptions) {
  return resolveSink(sinkOrOptions).recordEnvironmentSnapshot(entry);
}

export function recordTrajectoryEvent(entry, sinkOrOptions) {
  return resolveSink(sinkOrOptions).recordTrajectoryEvent(entry);
}

export function recordVideoActionSegment(entry, sinkOrOptions) {
  return resolveSink(sinkOrOptions).recordVideoActionSegment(entry);
}

export function recordExecutionVisualValidation(entry, sinkOrOptions) {
  return resolveSink(sinkOrOptions).recordExecutionVisualValidation(entry);
}

// Offline compliance export: sanitize open records and project authorized private process signals.
export async function exportTrainableDataset(options = {}) {
  const selectedTables = Array.isArray(options.tables) && options.tables.length > 0
    ? options.tables.filter((t) => VAULT_TABLES.includes(t))
    : [...VAULT_TABLES];

  let rawRecords = [];
  if (typeof options.dir === 'string' && options.dir.trim()) {
    const resolvedDir = path.resolve(options.dir.trim());
    const liveSinks = activeSinksByDir.get(resolvedDir);
    if (liveSinks && liveSinks.size > 0) {
      await Promise.all([...liveSinks].map((s) => s.flush()));
    }
    rawRecords = await readJsonlRecords(options.dir.trim(), selectedTables);
  } else {
    const sink = resolveSink(options);
    const state = sink[INTERNAL_STATE];
    if (state.dir && !state.keepInMemory) {
      await sink.flush();
      rawRecords = await readJsonlRecords(state.dir, selectedTables);
    } else {
      for (const table of selectedTables) {
        const lines = state.buffers.get(table);
        for (let i = 0; i < lines.length; i++) {
          rawRecords.push(JSON.parse(lines[i]));
        }
      }
    }
  }

  const records = [];
  const byTable = Object.fromEntries(selectedTables.map((t) => [t, []]));
  let skippedPrivateStrict = 0;
  let skippedUnclearedAssets = 0;
  let skippedWithdrawn = 0;
  const sanitizeStats = { strippedKeys: 0, redactedValues: 0 };

  for (let i = 0; i < rawRecords.length; i++) {
    const raw = rawRecords[i];
    const verdict = evaluateExportEligibility(raw);
    if (verdict !== 'ok') {
      if (verdict === 'uncleared_asset') skippedUnclearedAssets++;
      else if (verdict === 'withdrawn') skippedWithdrawn++;
      else skippedPrivateStrict++;
      continue;
    }
    const sanitized = raw.data_license_tier === 'private_process_telemetry'
      ? projectPrivateProcessSignals(raw)
      : sanitizeForTraining(raw, sanitizeStats);
    records.push(sanitized);
    if (byTable[sanitized.table]) byTable[sanitized.table].push(sanitized);
  }

  return {
    records,
    byTable,
    stats: {
      exported: records.length,
      skippedPrivateStrict,
      skippedUnclearedAssets,
      skippedWithdrawn,
      strippedKeys: sanitizeStats.strippedKeys,
      redactedValues: sanitizeStats.redactedValues,
    },
  };
}
