// W6 packages are derived from the checked-in release only. No running world or player state.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { bundledCatalog } from './public-write-gate.mjs';
import { machineCapabilities } from './gai-machine.mjs';
import { worldToChunk, validateCommitSpatialScope } from './spatial.mjs';
import {
  COAST, WORLD_TEMPLATES, SCENE_CAPABILITIES, templateDigest, templateBatches, verifyWorldTemplate,
} from '../../tools/world-template.mjs';

export const templateCapabilities = enabled => ({
  scene: SCENE_CAPABILITIES, ...(enabled && { worldTemplates: WORLD_TEMPLATES }),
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

export function buildCoastPackage(source, readRender, assets) {
  const { id, version, sourceWorldSlug, sourceRev } = COAST;
  const { chunks } = readRender('render-' + sourceRev + '.json');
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
  return { format: 'nc-world-template/1', id, version, sourceWorldSlug, sourceRev,
    sourceSha256: templateDigest(source), license: 'Apache-2.0', nodeSchema: 4,
    camera: { pos, target, fov }, assets: [...used].sort().map(id => assetRecord(id, catalog)), batches };
}

export function planCoast(pack) {
  verifyWorldTemplate(pack, { ...machineCapabilities(), ...templateCapabilities(true) });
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
  const { url, ...descriptor } = COAST;
  return { template: { ...descriptor, camera: pack.camera }, batches, lineage };
}
