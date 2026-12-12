// Replaceable client. Only public HTTP, the portable v4 contract and Node built-ins.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import {
  canonicalJson, ALLOWED_BEHAVIOR_TYPES, BUILTIN_PUBLIC_KINDS, validateOpsBatchPayload,
} from './wishdesk-contract.mjs';

export const COAST = Object.freeze({
  id: 'polite-coast@1', version: 1, sourceWorldSlug: 'polite-coast', sourceRev: 1,
  url: '/api/v4/public/templates/polite-coast@1.json',
  sha256: '3385b36b40b80cf7f94665542a1ce5c38e706e2a8d488185f0dc39b2f56c89df',
});
export const WORLD_TEMPLATES = Object.freeze([Object.freeze({ id: 'blank', version: 1 }), COAST]);
export const SCENE_CAPABILITIES = Object.freeze({
  kinds: Object.freeze([...BUILTIN_PUBLIC_KINDS, 'asset']),
  behaviors: ALLOWED_BEHAVIOR_TYPES, assetLicenses: Object.freeze(['CC0']),
});
export const templateDigest = value => createHash('sha256').update(canonicalJson(value)).digest('hex');

function check(condition, code = 'WORLD_TEMPLATE_UNAVAILABLE') {
  if (!condition) throw Object.assign(new Error(code), { code });
}

// Never submit attribution, rights or revision metadata as an editable operation.
export function templateBatches(pack) {
  return pack.batches.map(({ chunkId, nodes }) => ({
    chunkId,
    ops: nodes.map(node => {
      const { attribution, subjectRev, allowRemix, ...meta } = node.meta;
      return { op: 'add', node: { ...node, id: node.kind === 'terrain' ? 'n_ground' : node.id, meta } };
    }),
  }));
}

export function verifyWorldTemplate(pack, caps) {
  const pin = caps?.worldTemplates?.find(item => item.id === COAST.id);
  check(pin && Object.keys(COAST).every(k => pin[k] === COAST[k]));
  check(pack && templateDigest(pack) === COAST.sha256 && pack.id === COAST.id
    && pack.format === 'nc-world-template/1' && pack.version === COAST.version
    && pack.sourceRev === COAST.sourceRev && pack.sourceWorldSlug === COAST.sourceWorldSlug);
  check(caps.protocols?.includes(4) && caps.nodeSchema === pack.nodeSchema, 'WORLD_TEMPLATE_INCOMPATIBLE');
  const assets = new Set();
  for (const { id, license } of pack.assets) {
    check(license === 'CC0' && caps.scene?.assetLicenses?.includes(license), 'WORLD_TEMPLATE_INCOMPATIBLE');
    assets.add(id);
  }
  for (const { nodes } of pack.batches) {
    for (const { kind, params, meta } of nodes) {
      check(caps.scene?.kinds?.includes(kind)
        && (meta.behaviors || []).every(b => caps.scene.behaviors?.includes(b.type)), 'WORLD_TEMPLATE_INCOMPATIBLE');
      if (kind === 'asset') check(assets.has(params.asset));
      if (meta.workId) check(meta.allowRemix === true && meta.attribution?.ownerId === 'u_ameng');
    }
  }
  const ids = new Set();
  for (const { chunkId, ops } of templateBatches(pack)) {
    const payload = { requestId: 'template-' + chunkId, ops };
    const result = validateOpsBatchPayload(payload, Buffer.byteLength(JSON.stringify(payload)));
    check(ops.length && result.ok, result.code || 'EMPTY_OPS');
    for (const { node } of ops) {
      check(!ids.has(node.id) && !node.parent);
      ids.add(node.id);
    }
  }
  return pack;
}

async function json(request, origin, path, init) {
  const url = new URL(path, origin);
  check(['https:', 'http:'].includes(url.protocol) && !url.username && !url.password, 'INVALID_ORIGIN');
  const response = await request(url, { ...init, redirect: 'error' });
  const body = await response.json();
  check(response.ok, body.error?.code || body.code || 'HTTP_' + response.status);
  return body;
}

export async function readWorldTemplate(origin, request = fetch) {
  const caps = await json(request, origin, '/gai/v5/capabilities');
  const pack = await json(request, origin, COAST.url);
  return verifyWorldTemplate(pack, caps);
}

// The caller supplies its human session transport. Credentials never enter files or CLI arguments.
export async function publishWorldTemplate(origin, pack, { slug, name, mode, clock, openConsent }, request) {
  verifyWorldTemplate(pack, await json(request, origin, '/gai/v5/capabilities'));
  return json(request, origin, '/api/v4/worlds', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ selfServe: true, slug, name, mode, openConsent,
      worldManifest: { version: pack.version, template: pack.id, clock } }),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , command, origin, file] = process.argv;
  check(file && ['export', 'verify'].includes(command), 'Usage: world-template.mjs export|verify <origin> <file>');
  if (command === 'export') {
    const pack = await readWorldTemplate(origin);
    await writeFile(file, JSON.stringify(pack) + '\n', { encoding: 'utf8', flag: 'wx' });
  } else {
    const caps = await json(fetch, origin, '/gai/v5/capabilities');
    verifyWorldTemplate(JSON.parse(await readFile(file, 'utf8')), caps);
  }
  console.log(COAST.id, COAST.sha256);
}
