import { readFile } from 'node:fs/promises';
import {
  record, text, count, vector, issue, validateSceneGeometry,
} from '../../tools/wishdesk-contract.mjs';
export {
  ALLOWED_BEHAVIOR_TYPES, BUILTIN_PUBLIC_KINDS, BUILTIN_KIND_BUDGETS,
  CHUNK_BUDGET_LIMITS, PARCEL_BUDGET_LIMITS, validateOpsBatchPayload,
} from '../../tools/wishdesk-contract.mjs';

export const FORBIDDEN_ASSET_PATTERNS = Object.freeze([
  /polyfork|teardown-vault|mama-(?:chars|parts|refs)/i,
  /^(?:[/\\]|[a-z]:)/i,
  /(?:^|\/)\.(?:\/|$)|\/(?:\/|$)/,
  /\.\.|[\\%?#\p{C}\s]/u,
  /https?:\/\/|data:|javascript:|:/i,
]);
export const ALLOWED_PUBLIC_LICENSES = Object.freeze(['CC0', 'CC-BY-4.0', 'CC BY', 'MIT']);
export const DEFAULT_CONSERVATIVE_ASSET_BUDGET = Object.freeze({ triangles: 2400, drawCalls: 2 });

const LICENSES = new Set(ALLOWED_PUBLIC_LICENSES);
const CATEGORY_CONSERVATIVE_BUDGETS = Object.freeze({
  building: Object.freeze({ triangles: 2400, drawCalls: 2 }),
  character: Object.freeze({ triangles: 2500, drawCalls: 2 }),
  vehicle: Object.freeze({ triangles: 2000, drawCalls: 2 }),
  road: Object.freeze({ triangles: 400, drawCalls: 1 }),
  floor: Object.freeze({ triangles: 200, drawCalls: 1 }),
  light: Object.freeze({ triangles: 800, drawCalls: 1 }),
  prop: Object.freeze({ triangles: 800, drawCalls: 1 }),
  plant: Object.freeze({ triangles: 800, drawCalls: 1 }),
  chair: Object.freeze({ triangles: 800, drawCalls: 1 }),
  crate: Object.freeze({ triangles: 400, drawCalls: 1 }),
});
const EMPTY_ERRORS = Object.freeze([]);
const CATALOG_INDEX_CACHE = new WeakMap();
const SOURCE_ERRORS_CACHE = new WeakMap();

const own = (value, key) => Object.hasOwn(value ?? {}, key) ? value[key] : undefined;
const forbidden = (value) => FORBIDDEN_ASSET_PATTERNS.some((pattern) => pattern.test(value));

function publicSourceUrl(value) {
  if (!text(value) || !/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password && !FORBIDDEN_ASSET_PATTERNS[0].test(decodeURIComponent(value));
  } catch {
    return false;
  }
}

function lookupTrusted(trustedSources, key) {
  if (!trustedSources || typeof trustedSources !== 'object') return undefined;
  return trustedSources instanceof Map ? trustedSources.get(key) : own(trustedSources, key);
}

function computeSourceErrors(asset, trustedSources) {
  if (!record(asset)) return [issue('INVALID_ASSET_ENTRY', [])];
  const errors = [];
  for (const key of ['id', 'src', 'pack']) {
    if (key === 'pack' && !Object.hasOwn(asset, key)) continue;
    if (!text(asset[key])) errors.push(issue('INVALID_ASSET_ENTRY', [key]));
    else if (forbidden(asset[key])) errors.push(issue('FORBIDDEN_ASSET_REFERENCE', [key]));
  }
  if (!LICENSES.has(asset.license)) errors.push(issue('LICENSE_NOT_ALLOWED', ['license']));
  const key = asset.id;
  const observed = lookupTrusted(trustedSources, key);
  if (!record(observed) || observed.src !== asset.src || observed.license !== asset.license
    || !publicSourceUrl(observed.sourceUrl) || !text(observed.licenseHash) || !text(observed.verifiedBy)) {
    errors.push(issue('UNTRUSTED_ASSET_SOURCE', []));
  } else {
    for (const name of ['sourceUrl', 'licenseHash', 'verifiedBy']) {
      if (Object.hasOwn(asset, name) && asset[name] !== observed[name]) {
        errors.push(issue('ASSET_PROVENANCE_MISMATCH', [name]));
      }
    }
  }
  return errors.length === 0 ? EMPTY_ERRORS : Object.freeze(errors);
}

function sourceErrorsCached(asset, trustedSources) {
  if (!record(asset) || !trustedSources || typeof trustedSources !== 'object') {
    return computeSourceErrors(asset, trustedSources);
  }
  let perAsset = SOURCE_ERRORS_CACHE.get(trustedSources);
  if (!perAsset) {
    perAsset = new WeakMap();
    SOURCE_ERRORS_CACHE.set(trustedSources, perAsset);
  }
  const observed = lookupTrusted(trustedSources, asset.id);
  const hasPack = Object.hasOwn(asset, 'pack');
  const hasSourceUrl = Object.hasOwn(asset, 'sourceUrl');
  const hasLicenseHash = Object.hasOwn(asset, 'licenseHash');
  const hasVerifiedBy = Object.hasOwn(asset, 'verifiedBy');
  const cached = perAsset.get(asset);
  if (
    cached
    && cached.id === asset.id
    && cached.src === asset.src
    && cached.license === asset.license
    && cached.hasPack === hasPack
    && cached.pack === asset.pack
    && cached.hasSourceUrl === hasSourceUrl
    && cached.sourceUrl === asset.sourceUrl
    && cached.hasLicenseHash === hasLicenseHash
    && cached.licenseHash === asset.licenseHash
    && cached.hasVerifiedBy === hasVerifiedBy
    && cached.verifiedBy === asset.verifiedBy
    && cached.observed === observed
    && (!observed || (
      cached.obsSrc === observed.src
      && cached.obsLicense === observed.license
      && cached.obsSourceUrl === observed.sourceUrl
      && cached.obsLicenseHash === observed.licenseHash
      && cached.obsVerifiedBy === observed.verifiedBy
    ))
  ) {
    return cached.errors;
  }
  const errors = computeSourceErrors(asset, trustedSources);
  perAsset.set(asset, {
    id: asset.id,
    src: asset.src,
    license: asset.license,
    hasPack,
    pack: asset.pack,
    hasSourceUrl,
    sourceUrl: asset.sourceUrl,
    hasLicenseHash,
    licenseHash: asset.licenseHash,
    hasVerifiedBy,
    verifiedBy: asset.verifiedBy,
    observed,
    obsSrc: observed?.src,
    obsLicense: observed?.license,
    obsSourceUrl: observed?.sourceUrl,
    obsLicenseHash: observed?.licenseHash,
    obsVerifiedBy: observed?.verifiedBy,
    errors,
  });
  return errors;
}

// Server-owned registry, keyed by catalog ID. Each record binds the exact src,
// license, sourceUrl, licenseHash and verifiedBy. Catalog claims cannot enroll an asset.
export function validatePublicAssetSource(assetEntry, trustedSources) {
  const errors = sourceErrorsCached(assetEntry, trustedSources);
  return { ok: errors.length === 0, errors: errors.length === 0 ? [] : [...errors] };
}

function buildCatalogIndex(items) {
  const index = new Map();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const id = item?.id;
    const src = item?.src;
    if (text(id)) index.set(id, index.has(id) ? null : item);
    if (text(src) && src !== id) index.set(src, index.has(src) ? null : item);
  }
  return index;
}

function getCatalogIndex(items) {
  const len = items.length;
  const first = len > 0 ? items[0] : undefined;
  const mid = len > 2 ? items[len >> 1] : undefined;
  const last = len > 1 ? items[len - 1] : undefined;
  const cached = CATALOG_INDEX_CACHE.get(items);
  if (cached && cached.length === len && cached.first === first && cached.mid === mid && cached.last === last) {
    return cached.index;
  }
  const index = buildCatalogIndex(items);
  CATALOG_INDEX_CACHE.set(items, { length: len, first, mid, last, index });
  return index;
}

export function compileTrustedCatalog(catalogItems, trustedSources) {
  if (!Array.isArray(catalogItems)) throw new TypeError('Invalid asset catalog');
  const index = buildCatalogIndex(catalogItems);
  const verifiedErrors = new Map();
  for (let i = 0; i < catalogItems.length; i++) {
    const item = catalogItems[i];
    if (item && !verifiedErrors.has(item)) {
      verifiedErrors.set(item, sourceErrorsCached(item, trustedSources));
    }
  }
  return Object.freeze({ index, trustedSources, verifiedErrors });
}

export function resolveAssetBudget(asset, options) {
  if (!vector(asset.min) || !vector(asset.max)
    || asset.min[0] > asset.max[0] || asset.min[1] > asset.max[1] || asset.min[2] > asset.max[2]) {
    return null;
  }
  const budgetMap = options?.budgetMap;
  if (budgetMap) {
    const mapped = budgetMap instanceof Map ? budgetMap.get(asset.id) : own(budgetMap, asset.id);
    if (mapped !== undefined) {
      return record(mapped) && count(mapped.triangles) && count(mapped.drawCalls)
        ? { triangles: mapped.triangles, drawCalls: mapped.drawCalls }
        : null;
    }
  }
  if (Object.hasOwn(asset, 'triangles') || Object.hasOwn(asset, 'drawCalls')) {
    return count(asset.triangles) && count(asset.drawCalls)
      ? { triangles: asset.triangles, drawCalls: asset.drawCalls }
      : null;
  }
  const fallback = options?.defaultAssetBudget;
  if (fallback === false) return null;
  if (record(fallback)) {
    return count(fallback.triangles) && count(fallback.drawCalls)
      ? { triangles: fallback.triangles, drawCalls: fallback.drawCalls }
      : null;
  }
  if (!LICENSES.has(asset.license)) return null;
  return own(CATEGORY_CONSERVATIVE_BUDGETS, asset.cat) ?? DEFAULT_CONSERVATIVE_ASSET_BUDGET;
}

export function validatePublicSceneManifest(scene, catalogItems, trustedSources, options = {}) {
  if (!record(scene) || !Array.isArray(scene.nodes)) return validateSceneGeometry(scene);
  const compiled = options?.compiledCatalog;
  if (!compiled && !Array.isArray(catalogItems)) {
    return { ok: false, errors: [issue('INVALID_ASSET_CATALOG', [])], stats: { nodes: 0, chunks: {} } };
  }
  const index = compiled ? compiled.index : getCatalogIndex(catalogItems);
  const verifiedCache = compiled ? compiled.verifiedErrors : null;
  const effectiveTrusted = compiled ? compiled.trustedSources : trustedSources;
  // The resolver is constructed locally. No client-provided source, license or budget is trusted.
  return validateSceneGeometry(scene, options, {
    index, forbidden,
    sourceErrors: (asset) => verifiedCache?.get(asset) ?? sourceErrorsCached(asset, effectiveTrusted),
    budget: (asset) => resolveAssetBudget(asset, options),
  });
}

export function validateParcelSceneManifest(scene, catalogItems, trustedSources, options = {}) {
  return validatePublicSceneManifest(scene, catalogItems, trustedSources, { ...options, enforceParcelBudget: true });
}

export async function buildPublicManifestAllowlist(catalogPath, trustedSources) {
  const { items } = JSON.parse(await readFile(catalogPath, 'utf8'));
  if (!Array.isArray(items)) throw new TypeError('Invalid asset catalog');
  const index = buildCatalogIndex(items);
  const allowed = [];
  const quarantined = [];
  for (const asset of items) {
    const { ok, errors } = validatePublicAssetSource(asset, trustedSources);
    if (ok && (index.get(asset.id) !== asset || index.get(asset.src) !== asset)) {
      errors.push(issue('AMBIGUOUS_ASSET_REFERENCE', []));
    }
    if (errors.length) quarantined.push({ id: asset?.id ?? null, errors });
    else {
      const { id, src, license, author } = asset;
      const verified = lookupTrusted(trustedSources, id);
      const { sourceUrl, licenseHash, verifiedBy } = verified;
      allowed.push({ id, src, license, author, sourceUrl, licenseHash, verifiedBy });
    }
  }
  return { allowed, quarantined };
}
