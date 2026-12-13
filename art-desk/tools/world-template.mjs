// Replaceable client. Only public HTTP, the portable v4 contract and Node built-ins.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import {
  isMoonTemplate, canonicalJson, ALLOWED_BEHAVIOR_TYPES, BUILTIN_PUBLIC_KINDS, HAVEN_CAPABILITIES, validateOpsBatchPayload,
} from './wishdesk-contract.mjs';

export const COAST = Object.freeze({
  id: 'polite-coast@1', version: 1, sourceWorldSlug: 'polite-coast', sourceRev: 1,
  url: '/api/v4/public/templates/polite-coast@1.json',
  sha256: '3385b36b40b80cf7f94665542a1ce5c38e706e2a8d488185f0dc39b2f56c89df',
});
export const MOON_BAY = Object.freeze({
  id: 'moon-bay@2', version: 2, sourceWorldSlug: 'moon-bay', sourceRev: 1, openOnly: true,
  url: '/api/v4/public/templates/moon-bay@2.json',
  sha256: '80406535405ef62d895990bda5d5206dc42e0f856269174894d7b9b493d72130',
});
export const MOON_V1 = Object.freeze({
  id: 'moon-bay@1', version: 1, sourceWorldSlug: 'moon-bay', sourceRev: 1, openOnly: true,
  url: '/api/v4/public/templates/moon-bay@1.json',
  sha256: '89b9836649826f436f28c2b8594bd80265fb8bdd436a4258dfa208ec305f2a91',
});
export const WORLD_TEMPLATES = Object.freeze([Object.freeze({ id: 'blank', version: 1 }), COAST, MOON_BAY, MOON_V1]);
export const releaseById = id => [COAST, MOON_BAY, MOON_V1].find(release => release.id === id);
export const MOON_FRONTIER = 'p_2_-1';
export const isMoonFrontier = (world, parcelId) => isMoonTemplate(world.template?.id) && parcelId === MOON_FRONTIER;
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
  return pack.batches.map(({ chunkId, parcelId, nodes }) => ({
    chunkId, ...(parcelId && { parcelId }),
    ops: nodes.map(node => {
      const { attribution, subjectRev, allowRemix, ...meta } = node.meta;
      return { op: 'add', node: { ...node, id: node.kind === 'terrain' ? 'n_ground' : node.id, meta } };
    }),
  }));
}

export function verifyWorldTemplate(pack, caps) {
  const release = releaseById(pack?.id);
  check(release);
  const pin = (caps?.worldTemplates ?? caps?.publicReleases)?.find(item => item.id === release.id);
  check(pin && Object.keys(release).every(k => pin[k] === release[k]));
  check(templateDigest(pack) === release.sha256
    && pack.format === 'nc-world-template/1' && pack.version === release.version
    && pack.sourceRev === release.sourceRev && pack.sourceWorldSlug === release.sourceWorldSlug);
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
      if (params?.haven) {
        const component = params.haven.kind;
        check(caps.haven?.format === HAVEN_CAPABILITIES.format && caps.haven.components?.[component]
          && canonicalJson(caps.haven.components[component]) === canonicalJson(HAVEN_CAPABILITIES.components[component]),
          'WORLD_TEMPLATE_INCOMPATIBLE');
      }
      if (meta.machine?.chorus) {
        check(caps.machine?.chorus?.maxOwners >= meta.machine.chorus.goal, 'WORLD_TEMPLATE_INCOMPATIBLE');
      }
      if (kind === 'asset') check(assets.has(params.asset));
      if (meta.workId) check(meta.allowRemix === true && meta.attribution?.ownerId === 'u_ameng');
    }
  }
  const ids = new Set();
  for (const { chunkId, parcelId, ops } of templateBatches(pack)) {
    const payload = { requestId: 'template-' + (parcelId || chunkId), ops };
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

export async function readWorldTemplate(origin, request = fetch, id = COAST.id) {
  const release = releaseById(id);
  check(release, 'WORLD_TEMPLATE_NOT_FOUND');
  const caps = await json(request, origin, '/gai/v5/capabilities');
  const pack = await json(request, origin, release.url);
  check(pack?.id === id);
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
  const [, , command, origin, file, id] = process.argv;
  check(file && ['export', 'verify'].includes(command), 'Usage: world-template.mjs export|verify <origin> <file> [template@version]');
  let pack;
  if (command === 'export') {
    pack = await readWorldTemplate(origin, fetch, id);
    await writeFile(file, JSON.stringify(pack) + '\n', { encoding: 'utf8', flag: 'wx' });
  } else {
    const caps = await json(fetch, origin, '/gai/v5/capabilities');
    pack = verifyWorldTemplate(JSON.parse(await readFile(file, 'utf8')), caps);
    if (id) check(pack.id === id);
  }
  console.log(pack.id, templateDigest(pack));
}
