#!/usr/bin/env node
// Read-only road clearance audit. Lists nodes whose current footprint overlaps a
// public asphalt road under the rule the server enforces on new writes. It never
// writes: existing nodes are reported, not moved or deleted.
//
//   node art-desk/tools/road-clearance-audit.mjs --scene art-desk/scenes/polite-coast.json
//   node art-desk/tools/road-clearance-audit.mjs --snapshot <ugc-snapshot.json> --world polite-coast [--json]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROAD_CLEARANCE, isRoadSurface } from './wishdesk-contract.mjs';
import { readCatalog, roadBand, roadConflicts, roadFootprint } from '../server/lib/solver.mjs';

// Snapshot plus WAL, parsed in memory only. A torn trailing WAL line is ignored.
function readSnapshotTables(snapshotPath) {
  const parsed = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
  const tables = {};
  for (const name of ['worlds', 'nodes', 'works', 'users']) tables[name] = new Map(parsed[name] ?? []);
  const walPath = `${snapshotPath}.wal`;
  if (fs.existsSync(walPath)) {
    let seq = parsed.walSeq ?? 0;
    for (const line of fs.readFileSync(walPath, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let entry;
      try { entry = JSON.parse(line); } catch { break; }
      if (!(entry.seq > seq)) continue;
      seq = entry.seq;
      const table = tables[entry.table];
      if (!table) continue;
      if (entry.op === 'set') table.set(entry.key, entry.value);
      else if (entry.op === 'del') table.delete(entry.key);
      else if (entry.op === 'clr') table.clear();
    }
  }
  return tables;
}

export function auditRoadClearance(nodes, { catalog, works = new Map(), users = new Map() } = {}) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const get = (id) => byId.get(id);
  const bands = [];
  for (const road of nodes.filter(isRoadSurface)) {
    try {
      bands.push(roadBand(road, get));
    } catch {
      // A road with a broken parent chain is not rendered either.
    }
  }
  const names = new Map(nodes.filter(isRoadSurface).map((road) => [road.id, road.name ?? null]));
  const ramps = nodes.filter((node) => node.meta?.behaviors?.some?.((b) => b?.type === ROAD_CLEARANCE.jumpPad.behavior));
  const subjects = nodes.filter((node) => {
    try {
      roadFootprint(node, get, catalog);
      return true;
    } catch {
      return false;
    }
  });
  const conflicts = roadConflicts(subjects, bands, { get, catalog, rule: ROAD_CLEARANCE, ramps });
  return {
    clearanceM: ROAD_CLEARANCE.clearanceM,
    roads: bands.map(({ id }) => ({ id, name: names.get(id) })),
    conflicts: conflicts.map(({ nodeId, roadId }) => {
      const node = byId.get(nodeId);
      const workId = node.meta?.workId ?? null;
      const work = workId ? works.get(workId) : null;
      const ownerId = work?.ownerId ?? node.meta?.attribution?.ownerId ?? null;
      return {
        nodeId, kind: node.kind, name: node.name ?? null, workId,
        ownerName: work?.ownerName ?? users.get(ownerId)?.displayName ?? node.meta?.attribution?.ownerName ?? null,
        roadId, roadName: names.get(roadId),
      };
    }),
  };
}

async function main(argv) {
  const flag = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const scenePath = flag('--scene');
  const snapshotPath = flag('--snapshot');
  const worldSlug = flag('--world');
  if (!scenePath === !snapshotPath || (snapshotPath && !worldSlug)) {
    console.error('Usage: road-clearance-audit.mjs --scene <scene.json> | --snapshot <snapshot.json> --world <slug> [--json]');
    return 2;
  }
  const catalogData = await readCatalog();
  const catalog = new Map(catalogData.items.map((item) => [item.id, item]));
  let report;
  if (scenePath) {
    const scene = JSON.parse(fs.readFileSync(path.resolve(scenePath), 'utf8'));
    report = { source: scenePath, ...auditRoadClearance(scene.nodes ?? [], { catalog }) };
  } else {
    const tables = readSnapshotTables(path.resolve(snapshotPath));
    if (!tables.worlds.has(worldSlug)) {
      console.error(`World not found in snapshot: ${worldSlug}`);
      return 2;
    }
    const prefix = `${worldSlug}:`;
    const pick = (table) => new Map([...table].filter(([key]) => key.startsWith(prefix))
      .map(([key, value]) => [key.slice(prefix.length), value]));
    report = { source: snapshotPath, worldSlug, ...auditRoadClearance([...pick(tables.nodes).values()], {
      catalog, works: pick(tables.works), users: tables.users,
    }) };
  }
  if (argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`roads ${report.roads.length} · clearance ${report.clearanceM} m · conflicts ${report.conflicts.length}`);
    for (const c of report.conflicts) {
      console.log(`${c.nodeId}\t${c.kind}\t${c.name ?? ''}\twork=${c.workId ?? '-'}\towner=${c.ownerName ?? '-'}\troad=${c.roadId} ${c.roadName ?? ''}`);
    }
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await main(process.argv.slice(2));
}
