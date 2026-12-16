#!/usr/bin/env node
// Bring the live coast up to the scene source for homes (GAI v5 §3.2.3) through the public commit
// channel only: `meta.housing` on the Bayview tower and `allowHomeDisplay` on the chosen official works.
// No bootstrap migration and no direct state write. The server re-runs every public check.
//
// Dry run (default): prints the planned commits after local contract checks.
//   node art-desk/tools/publish-housing.mjs
// Execute (needs a human decision first; reads the Agent token from the environment, never argv or a file):
//   NC_AGENT_TOKEN=... node art-desk/tools/publish-housing.mjs --execute --origin https://agentgamelab.com
// The token must belong to an Agent of the world owner with scope scene:commit. Each commit spans at
// most four chunks. The live world may since have changed (budgets, edits); a rejected commit stops the run.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { worldToChunk, MAX_CHUNKS_PER_COMMIT } from '../server/lib/spatial.mjs';
import { inspectHousingNode, validateOpsBatchPayload } from './wishdesk-contract.mjs';
import { loadHomePlans } from '../server/lib/gai-housing.mjs';

const WORLD = 'polite-coast';
const args = process.argv.slice(2);
const execute = args.includes('--execute');
const origin = args.includes('--origin') ? args[args.indexOf('--origin') + 1] : null;
const scene = JSON.parse(readFileSync(new URL('../scenes/polite-coast.json', import.meta.url), 'utf8'));
const planIds = [...loadHomePlans().keys()];

export function planHousingCommits(nodes = scene.nodes) {
  const ops = [];
  for (const node of nodes) {
    const meta = {};
    if (node.meta?.housing != null) {
      const check = inspectHousingNode(node, planIds);
      if (!check?.ok) throw new Error(`Scene declaration on ${node.id} is invalid: ${check?.field}`);
      meta.housing = node.meta.housing;
    }
    if (node.meta?.allowHomeDisplay === true) meta.allowHomeDisplay = true;
    if (Object.keys(meta).length) ops.push({ chunk: worldToChunk(node.transform.p[0], node.transform.p[2]).chunkId, op: { op: 'patch', id: node.id, patch: { meta } } });
  }
  const commits = [];
  for (const { chunk, op } of ops) {
    let commit = commits.find(c => c.chunks.has(chunk) || c.chunks.size < MAX_CHUNKS_PER_COMMIT);
    if (!commit) commits.push(commit = { chunks: new Set(), ops: [] });
    commit.chunks.add(chunk);
    commit.ops.push(op);
  }
  return commits.map((c, i) => {
    const body = { requestId: `homes-v1-${i + 1}`, summary: 'Homes: Bayview tower housing and home-display permissions', ops: c.ops };
    const check = validateOpsBatchPayload({ ops: body.ops }, Buffer.byteLength(JSON.stringify(body)));
    if (!check.ok) throw new Error(`Local preflight failed: ${check.code}`);
    return { chunks: [...c.chunks].sort(), body };
  });
}

async function main() {
  const commits = planHousingCommits();
  console.log(JSON.stringify({ world: WORLD, execute, commits }, null, 2));
  if (!execute) return;
  const token = process.env.NC_AGENT_TOKEN;
  if (!origin || !/^https:\/\//.test(origin) || !token) throw new Error('--execute needs --origin https://... and NC_AGENT_TOKEN');
  for (const { body } of commits) {
    const res = await fetch(new URL(`/api/v4/worlds/${WORLD}/commits`, origin), {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${body.requestId} rejected: ${res.status} ${json.error?.code ?? ''}`);
    console.log(body.requestId, 'committed', json.commitId ?? '');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
