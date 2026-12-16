// Replaceable client. Only public HTTP, the portable v4 contract and Node built-ins.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import {
  isMoonTemplate, canonicalJson, ALLOWED_BEHAVIOR_TYPES, BUILTIN_PUBLIC_KINDS, HAVEN_CAPABILITIES, inspectLifeNode, validateOpsBatchPayload,
} from './wishdesk-contract.mjs';

// staticGrips: the release may carry public sit/lie/lean grips. Never holders, slots, items or rights.
// staticMachines: the release may carry the standard meta.machine blueprints its public render already
// declares (interactive + machineHash). Open copies start fresh; private copies keep geometry only.
// polite-coast@11 is built from scenes/polite-coast.json; repin sha256 whenever that scene changes before release.
export const COAST = Object.freeze({
  id: 'polite-coast@11', version: 11, sourceWorldSlug: 'polite-coast', sourceRev: 1, staticGrips: true, staticMachines: true,
  url: '/api/v4/public/templates/polite-coast@11.json',
  sha256: '657d01cfd26c6cccd64c295aca8b6c38196d1aeaff080b329556e12c954e582a',
});
export const COAST_V10 = Object.freeze({
  id: 'polite-coast@10', version: 10, sourceWorldSlug: 'polite-coast', sourceRev: 1, staticGrips: true, staticMachines: true,
  url: '/api/v4/public/templates/polite-coast@10.json',
  sha256: '47ae5d5909b30be6ab66b7612a4d58b7d4e43584fde01b812242ee4ec2f9b127',
});
export const COAST_V9 = Object.freeze({
  id: 'polite-coast@9', version: 9, sourceWorldSlug: 'polite-coast', sourceRev: 1, staticGrips: true, staticMachines: true,
  url: '/api/v4/public/templates/polite-coast@9.json',
  sha256: 'b0c1e693fcf08da28315c34b27ec3c1169c41eae066fe1d59dde8e223a7f36bc',
});
export const COAST_V8 = Object.freeze({
  id: 'polite-coast@8', version: 8, sourceWorldSlug: 'polite-coast', sourceRev: 1, staticGrips: true,
  url: '/api/v4/public/templates/polite-coast@8.json',
  sha256: 'a6a8bb423063fe4091529f735d4abb2f9ed3b99925adf4d69bd7237a2ed05d5e',
});
export const COAST_V7 = Object.freeze({
  id: 'polite-coast@7', version: 7, sourceWorldSlug: 'polite-coast', sourceRev: 1, staticGrips: true,
  url: '/api/v4/public/templates/polite-coast@7.json',
  sha256: '8c853cea507ad28c236e4e4dc9184d1d4d4c0c2bf040b2270bfbd5074bfcb255',
});
export const COAST_V6 = Object.freeze({
  id: 'polite-coast@6', version: 6, sourceWorldSlug: 'polite-coast', sourceRev: 1, staticGrips: true,
  url: '/api/v4/public/templates/polite-coast@6.json',
  sha256: '3d3e2ce56d2dcc704ecaa9fd5fa553008129bd99627b9cc40d433624373d0079',
});
export const COAST_V5 = Object.freeze({
  id: 'polite-coast@5', version: 5, sourceWorldSlug: 'polite-coast', sourceRev: 1,
  url: '/api/v4/public/templates/polite-coast@5.json',
  sha256: 'e245fb11fb0c583f3a4c1945457cda40725e5f659ff36eefdb3e1e3c905ce308',
});
export const COAST_V4 = Object.freeze({
  id: 'polite-coast@4', version: 4, sourceWorldSlug: 'polite-coast', sourceRev: 1,
  url: '/api/v4/public/templates/polite-coast@4.json',
  sha256: 'ed98c5503bfe67271dfa6a7f22042003517b405411c5aae788fc7b1660435a87',
});
export const COAST_V3 = Object.freeze({
  id: 'polite-coast@3', version: 3, sourceWorldSlug: 'polite-coast', sourceRev: 1,
  url: '/api/v4/public/templates/polite-coast@3.json',
  sha256: 'b8605448f60169ad67b1c7410c675193b15293ceb31be83c3cce4ca42714429c',
});
export const COAST_V2 = Object.freeze({
  id: 'polite-coast@2', version: 2, sourceWorldSlug: 'polite-coast', sourceRev: 1,
  url: '/api/v4/public/templates/polite-coast@2.json',
  sha256: '5de8105815942750d2e19cb60977913cf72067654493d6f76eab1428c3743517',
});
export const COAST_V1 = Object.freeze({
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
const RELEASES = Object.freeze([COAST, COAST_V10, COAST_V9, COAST_V8, COAST_V7, COAST_V6, COAST_V5, COAST_V4, COAST_V3, COAST_V2, COAST_V1, MOON_BAY, MOON_V1]);
export const WORLD_TEMPLATES = Object.freeze([Object.freeze({ id: 'blank', version: 1 }), ...RELEASES]);
export const releaseById = id => RELEASES.find(release => release.id === id);
export const MOON_FRONTIER = 'p_2_-1';
export const isMoonFrontier = (world, parcelId) => isMoonTemplate(world.template?.id) && parcelId === MOON_FRONTIER;
export const SCENE_CAPABILITIES = Object.freeze({
  kinds: Object.freeze([...BUILTIN_PUBLIC_KINDS, 'asset']),
  behaviors: ALLOWED_BEHAVIOR_TYPES, assetLicenses: Object.freeze(['CC0']),
});
export const templateDigest = value => createHash('sha256').update(canonicalJson(value)).digest('hex');
export const STATIC_GRIP_POSES = Object.freeze(['sit', 'lie', 'lean']);
const TEMPLATE_META = Object.freeze(['workId', 'subjectRev', 'allowRemix', 'parcelId', 'titleI18n', 'behaviors', 'approach', 'attribution']);

// A staticMachines package states what a copy can carry. Seats and machines run only in open copies,
// each machine from its initial state in a world of its own; a private copy keeps geometry only.
export const MACHINE_TEMPLATE_SCOPE = Object.freeze({
  open: Object.freeze(['geometry', 'grips', 'machines']), private: Object.freeze(['geometry']), runtime: 'fresh',
});
const MACHINE_KEYS = Object.freeze(['initial', 'states', 'labels', 'chorus']);
const MACHINE_STATE_KEYS = Object.freeze(['id', 'visual', 'on']);

function check(condition, code = 'WORLD_TEMPLATE_UNAVAILABLE') {
  if (!condition) throw Object.assign(new Error(code), { code });
}

const plain = value => !!value && typeof value === 'object' && !Array.isArray(value);
const within = (value, keys) => plain(value) && Object.keys(value).every(k => keys.includes(k));

// Shape only: a declarative blueprint on a credited root work. The receiving server compiles it again.
function machineShape(node) {
  const { meta, parent } = node;
  const m = meta.machine;
  return !!meta.workId && parent == null && within(m, MACHINE_KEYS) && typeof m.initial === 'string'
    && Array.isArray(m.states) && m.states.length > 0
    && m.states.every(st => within(st, MACHINE_STATE_KEYS) && typeof st.id === 'string'
      && (st.visual === undefined || typeof st.visual === 'string') && plain(st.on)
      && Object.values(st.on).every(target => typeof target === 'string'))
    && (m.labels === undefined || plain(m.labels)) && (m.chorus === undefined || within(m.chorus, ['event', 'goal']));
}

// The site's own machine limits. A blueprint above them is incompatible with that site.
function machineFits(machine, caps) {
  const limits = caps.machine?.limits;
  const edges = machine.states.reduce((sum, st) => sum + Object.keys(st.on).length, 0);
  return caps.machine?.publish === 'meta.machine' && !!caps.actionKinds?.includes('world.interact') && !!limits
    && machine.states.length <= limits.states && edges <= limits.edges
    && machine.states.every(st => Object.keys(st.on).length <= limits.outgoing)
    && new TextEncoder().encode(JSON.stringify(machine)).length <= limits.machineBytes;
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

// Coast releases only (Moon Bay keeps its own recipe). Runs before the digest pin, so a
// tampered or foreign package names its actual fault. Only a staticGrips release may
// carry grips, and only as unoccupied public sit/lie/lean seats on a credited root node.
// Only a staticMachines release may carry meta.machine, and only as a declarative blueprint
// on a credited root node, alongside the pinned scope statement.
export function checkTemplateGrips(pack, release = releaseById(pack?.id)) {
  check(release);
  if (release.sourceWorldSlug !== COAST.sourceWorldSlug) return;
  const keys = [...TEMPLATE_META, ...(release.staticGrips ? ['grips'] : []), ...(release.staticMachines ? ['machine'] : [])];
  check(Array.isArray(pack.batches));
  check(release.staticMachines ? canonicalJson(pack.scope ?? null) === canonicalJson(MACHINE_TEMPLATE_SCOPE)
    : pack.scope === undefined, 'WORLD_TEMPLATE_MACHINE_DENIED');
  for (const batch of pack.batches) {
    check(Array.isArray(batch?.nodes));
    for (const node of batch.nodes) {
      const meta = node?.meta || {};
      if (Object.hasOwn(meta, 'machine')) check(release.staticMachines && machineShape(node), 'WORLD_TEMPLATE_MACHINE_DENIED');
      check(Object.keys(meta).every(k => keys.includes(k)), 'WORLD_TEMPLATE_LIFE_DENIED');
      if (meta.grips === undefined) continue;
      const spec = inspectLifeNode(node);
      check(meta.workId && node.parent == null && spec && !spec.code && !spec.portable && !spec.slots.length
        && spec.grips.every(g => STATIC_GRIP_POSES.includes(g.pose)), 'WORLD_TEMPLATE_LIFE_DENIED');
    }
  }
}

// `release` defaults to the published descriptor of pack.id; the caller's caps must pin it either way.
export function verifyWorldTemplate(pack, caps, release = releaseById(pack?.id)) {
  check(release && release.id === pack?.id);
  const pin = (caps?.worldTemplates ?? caps?.publicReleases)?.find(item => item.id === release.id);
  check(pin && Object.keys(release).every(k => pin[k] === release[k]));
  checkTemplateGrips(pack, release);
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
      if (meta.machine) check(machineFits(meta.machine, caps), 'WORLD_TEMPLATE_INCOMPATIBLE');
      if (meta.machine?.chorus) {
        check(caps.machine?.chorus?.maxOwners >= meta.machine.chorus.goal, 'WORLD_TEMPLATE_INCOMPATIBLE');
      }
      if (kind === 'asset') check(assets.has(params.asset));
      if (meta.workId) check(meta.allowRemix === true && meta.attribution?.ownerId === 'u_ameng');
      if (meta.grips) {
        check(['world.grip', 'world.release'].every(kind => caps.life?.actions?.includes(kind)), 'WORLD_TEMPLATE_INCOMPATIBLE');
      }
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
