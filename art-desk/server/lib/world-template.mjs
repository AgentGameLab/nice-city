// W6 packages are derived from the checked-in release only. No running world or player state.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { bundledCatalog } from './public-write-gate.mjs';
import { machineCapabilities } from './gai-machine.mjs';
import { worldToChunk, worldToParcelCell, validateCommitSpatialScope } from './spatial.mjs';
import { moonLots, harborCommons, harborName } from '../../worlds/moon-bay/recipe.mjs';
import { HAVEN_CAPABILITIES } from '../../tools/wishdesk-contract.mjs';
import {
  COAST, MOON_BAY, MOON_V1, MOON_FRONTIER, WORLD_TEMPLATES, SCENE_CAPABILITIES, STATIC_GRIP_POSES, MACHINE_TEMPLATE_SCOPE,
  releaseById, templateDigest, templateBatches, verifyWorldTemplate,
} from '../../tools/world-template.mjs';

export const templateCapabilities = enabled => ({
  scene: SCENE_CAPABILITIES, publicReleases: [MOON_BAY, MOON_V1], ...(enabled && { worldTemplates: WORLD_TEMPLATES }),
});

function ensure(value) {
  if (!value) throw new Error('WORLD_TEMPLATE_UNAVAILABLE');
}

function assetRecord(id, catalog) {
  const item = catalog.index.get(id);
  ensure(item && item.license === 'CC0' && catalog.verifiedErrors.get(item)?.length === 0);
  const { src, sourceUrl, licenseHash, verifiedBy } = catalog.trustedSources.get(id);
  const model = new URL('../../../' + src, import.meta.url);
  const bytes = readFileSync(model);
  const digest = createHash('sha256').update(bytes);
  if (src.endsWith('.gltf')) {
    const gltf = JSON.parse(bytes);
    for (const { uri } of [...gltf.images || [], ...gltf.buffers || []]) {
      ensure(/^[a-zA-Z0-9_-]+\.(bin|png)$/.test(uri));
      digest.update(readFileSync(new URL(uri, model)));
    }
  }
  return { id, author: item.author, license: item.license, sourceUrl, licenseHash, verifiedBy,
    contentSha256: digest.digest('hex') };
}

// A blueprint enters a release only from the version-pinned source file, and only when the
// standard public render of that same file declares it interactive with the same machineHash.
function releaseMachine(release, display, sourceNode) {
  const blueprint = sourceNode?.meta?.machine;
  if (!release.staticMachines) return undefined;
  if (blueprint === undefined && display.interactive === undefined && display.machineHash === undefined) return undefined;
  ensure(blueprint && display.interactive === true && sourceNode.parent == null && sourceNode.meta.workId
    && display.machineHash === templateDigest(blueprint));
  return structuredClone(blueprint);
}

export function buildCoastPackage(source, readRender, assets, release = COAST) {
  const { id, version, sourceWorldSlug, sourceRev } = release;
  const { chunks } = readRender('render-' + sourceRev + '.json');
  const sourceNodes = new Map(source.nodes.map(node => [node.id, node]));
  const used = new Set();
  let count = 0;
  const batches = chunks.map(({ chunkId, hash }) => {
    const { items } = readRender('block-' + hash + '.json');
    const nodes = items.map(([id, kind, name, parent, p, r, s, params, overrides, display]) => {
      count++;
      if (kind === 'asset') used.add(params.asset);
      const meta = {};
      for (const key of ['workId', 'subjectRev', 'allowRemix', 'parcelId', 'titleI18n', 'behaviors', 'approach']) {
        if (Object.hasOwn(display, key)) meta[key] = display[key];
      }
      // Only registered, publicly projected seats. Occupancy lives in runtime rows, never in display meta.
      if (release.staticGrips && display.grips && !display.slots) {
        const grips = display.grips.map(({ id, pose, cap, p, r }) => ({ id, pose, cap, p, r }));
        if (grips.every(g => STATIC_GRIP_POSES.includes(g.pose))) meta.grips = grips;
      }
      const machine = releaseMachine(release, display, sourceNodes.get(id));
      if (machine) meta.machine = machine;
      if (display.attribution) {
        const { agentId, agentName, agentNameI18n, modelDeclared, ownerId, ownerName } = display.attribution;
        meta.attribution = { agentId, agentName, ...(agentNameI18n && { agentNameI18n }),
          modelDeclared, ownerId, ownerName };
      }
      return { id, kind, name, parent, transform: { p, r, s }, params, overrides, meta };
    });
    return { chunkId, nodes };
  });
  ensure(count === source.nodes.length);
  const catalog = bundledCatalog(assets);
  const { pos, target, fov } = source.camera;
  // Every blueprint in the source must surface through the render. None may be dropped silently.
  if (release.staticMachines) {
    const packed = batches.reduce((sum, { nodes }) => sum + nodes.filter(n => n.meta.machine).length, 0);
    ensure(packed === source.nodes.filter(n => n.meta?.machine !== undefined).length);
  }
  return { format: 'nc-world-template/1', id, version, sourceWorldSlug, sourceRev,
    sourceSha256: templateDigest(source), license: 'Apache-2.0', nodeSchema: 4,
    ...(release.staticMachines && { scope: MACHINE_TEMPLATE_SCOPE }),
    camera: { pos, target, fov }, assets: [...used].sort().map(id => assetRecord(id, catalog)), batches };
}

// Seats and machines are open-world runtime. Like a private remix, a private copy keeps the
// geometry only, without a blueprint or the approach point that would hint at an interaction.
export function privateTemplateBatches(batches, template) {
  for (const { ops } of batches) {
    for (const { node } of ops) {
      if (template.staticGrips) delete node.meta.grips;
      if (template.staticMachines && Object.hasOwn(node.meta, 'machine')) {
        delete node.meta.machine;
        delete node.meta.approach;
      }
    }
  }
  return batches;
}

// The recipe is also the portable reference for a community-built Moon Bay.
// It cannot supply its own attribution, occupied cells, or exceptions to the plot budget.
export function buildMoonPackage(release=MOON_BAY) {
  const { id, version, sourceWorldSlug, sourceRev } = release;
  const source = [...moonLots(version)];
  const attribution = { agentId: 'ameng_codex', agentName: 'Codex', modelDeclared: 'Codex',
    ownerId: 'u_ameng', ownerName: 'AgentGameLab' };
  const batches = source.map(([parcelId, { gx, gz, ops }]) => {
    ensure(parcelId !== MOON_FRONTIER && parcelId === `p_${gx}_${gz}` && ops.length > 0);
    const nodes = ops.map(({ op, node }) => {
      ensure(op === 'add' && node.meta?.workId && node.meta.parcelId === parcelId);
      const [x, , z] = node.transform.p;
      ensure(worldToParcelCell(x, z).cellId === parcelId);
      return { ...node, meta: { ...node.meta, subjectRev: sourceRev, allowRemix: true, attribution } };
    });
    const [x, , z] = nodes[0].transform.p;
    return { chunkId: worldToChunk(x, z).chunkId, parcelId, nodes };
  });
  return { format: 'nc-world-template/1', id, version, sourceWorldSlug, sourceRev,
    sourceSha256: templateDigest(source), license: 'Apache-2.0', nodeSchema: 4,
    nameI18n: harborName, camera: { pos: [8, 5.63, 26], target: [8, 5.63, -8], fov: 52 },
    spawn: [8, 4, 26], environment: { basin: 'sound', seaLevelM: 1.4, ...(version===2 && {commons:harborCommons()}) },
    clock: { cycleSec: 7200, tide: { periodSec: 1800, ampM: 1.9 } }, assets: [], batches };
}

// `release` defaults to the published descriptor; the default capabilities must pin it.
export function planTemplate(pack, release = releaseById(pack?.id), worldTemplates = WORLD_TEMPLATES) {
  verifyWorldTemplate(pack, { ...machineCapabilities(), haven: HAVEN_CAPABILITIES, ...templateCapabilities(true), worldTemplates },
    release);
  const batches = templateBatches(pack);
  for (const { chunkId, ops } of batches) {
    const touched = ops.map(({ node }) => {
      const [x, , z] = node.transform.p;
      return worldToChunk(x, z).chunkId;
    });
    ensure(touched.every(id => id === chunkId) && validateCommitSpatialScope(touched).ok);
  }
  const lineage = new Map();
  for (const { nodes } of pack.batches) {
    for (const { meta } of nodes) {
      if (!meta.workId || lineage.has(meta.workId)) continue;
      const { agentId, agentName, agentNameI18n, modelDeclared, ownerId, ownerName } = meta.attribution;
      lineage.set(meta.workId, {
        sourceTemplate: pack.id, sourceWorldSlug: pack.sourceWorldSlug, sourceRev: meta.subjectRev,
        sourceWorkId: meta.workId, sourceAllowRemix: meta.allowRemix, sourceLicense: pack.license,
        sourceAttribution: {
          agent: { id: agentId, name: agentName, ...(agentNameI18n && { nameI18n: agentNameI18n }), modelDeclared },
          owner: { id: ownerId, displayName: ownerName },
        },
      });
    }
  }
  const { url, ...descriptor } = release;
  const template = { ...descriptor, camera: pack.camera };
  if (pack.environment) template.environment = pack.environment;
  return { template, batches, lineage, spawn: pack.spawn || pack.camera.target };
}
