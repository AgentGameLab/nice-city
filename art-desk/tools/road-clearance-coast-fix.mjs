#!/usr/bin/env node
// Prepares, never sends, the ops that move four harbour buildings of an existing
// polite-coast world off the asphalt road n_ap002. The target placement is the
// current scene source (scenes/polite-coast.json). Submit the printed file through
// the ordinary public commit path as the world owner; the server checks it like
// any other write. See docs/road-clearance-coast-fix.md.
//
//   node art-desk/tools/road-clearance-coast-fix.mjs --out road-fix.json
//   node art-desk/tools/road-clearance-coast-fix.mjs --snapshot <ugc-snapshot.json> --world polite-coast --out road-fix.json
//
// Without --snapshot the "before" placement is the frozen polite-coast@9 release.
// With --snapshot (read only) each live node must still sit where that release put
// it; a node someone has since edited is refused, not overwritten.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { canonicalJson } from './wishdesk-contract.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const COAST_ROAD_FIX_IDS = Object.freeze(['n_tw014a', 'n_tw016a', 'n_ap003', 'n_ma002']);
// Never on the road: the roof terrace and the balcony follow their buildings so the facades stay flush.
export const COAST_ROAD_FIX_COMPANION_IDS = Object.freeze(['n_tw014b', 'n_ma003']);
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

// Only the placement fields the fix changes: transform p/s and params.size.
const placement = (node) => ({ p: node?.transform?.p, s: node?.transform?.s, size: node?.params?.size });

export function coastRoadFixOps({ target, before, live = null }) {
  const ops = [], refused = [];
  const find = (nodes, id) => nodes.find((node) => node.id === id);
  for (const id of [...COAST_ROAD_FIX_IDS, ...COAST_ROAD_FIX_COMPANION_IDS]) {
    const want = find(target, id), was = find(before, id);
    if (!want || !was) throw new Error(`missing ${id} in scene source or release`);
    const current = live ? live.get(id) : was;
    if (!current || canonicalJson(placement(current)) !== canonicalJson(placement(was))) {
      refused.push({ id, reason: current ? 'edited since release' : 'not in world' });
      continue;
    }
    const patch = {};
    const to = placement(want), from = placement(was);
    const transform = {};
    for (const key of ['p', 's']) if (canonicalJson(to[key]) !== canonicalJson(from[key])) transform[key] = to[key];
    if (Object.keys(transform).length) patch.transform = transform;
    if (canonicalJson(to.size) !== canonicalJson(from.size)) patch.params = { size: to.size };
    if (Object.keys(patch).length) ops.push({ op: 'patch', id, patch });
  }
  return { ops, refused };
}

function liveNodes(snapshotPath, slug) {
  const parsed = readJson(snapshotPath);
  const nodes = new Map((parsed.nodes ?? []).filter(([key]) => key.startsWith(`${slug}:`))
    .map(([key, value]) => [key.slice(slug.length + 1), value]));
  const walPath = `${snapshotPath}.wal`;
  if (fs.existsSync(walPath)) {
    let seq = parsed.walSeq ?? 0;
    for (const line of fs.readFileSync(walPath, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let entry;
      try { entry = JSON.parse(line); } catch { break; }
      if (!(entry.seq > seq)) continue;
      seq = entry.seq;
      if (entry.table === 'nodes' && String(entry.key).startsWith(`${slug}:`)) {
        const id = String(entry.key).slice(slug.length + 1);
        if (entry.op === 'set') nodes.set(id, entry.value);
        else if (entry.op === 'del') nodes.delete(id);
      } else if (entry.table === 'nodes' && entry.op === 'clr') nodes.clear();
    }
  }
  return nodes;
}

function main(argv) {
  const flag = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const snapshot = flag('--snapshot'), slug = flag('--world'), out = flag('--out');
  if (Boolean(snapshot) !== Boolean(slug)) {
    console.error('Usage: road-clearance-coast-fix.mjs [--snapshot <snapshot.json> --world <slug>] [--out <ops.json>]');
    return 2;
  }
  const target = readJson(path.join(root, 'scenes', 'polite-coast.json')).nodes;
  const before = readJson(path.join(root, 'server', 'templates', 'polite-coast@9.json')).nodes;
  const live = snapshot ? liveNodes(path.resolve(snapshot), slug) : null;
  const { ops, refused } = coastRoadFixOps({ target, before, live });
  for (const { id, reason } of refused) console.error(`refused ${id}: ${reason}`);
  const text = JSON.stringify({ ops }, null, 2) + '\n';
  if (out) fs.writeFileSync(path.resolve(out), text, 'utf8');
  else process.stdout.write(text);
  console.error(`ops ${ops.length} · refused ${refused.length}${out ? ` · wrote ${out}` : ''}`);
  return refused.length ? 3 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = main(process.argv.slice(2));
}
