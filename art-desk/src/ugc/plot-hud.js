// Open UGC 地块交互 HUD：16m×16m 地块建造预算能量条 + 资产双署名与留言板（含 collab_request 一键 Approve）+ 电影级 1200×675 X 炫耀卡导出器 + 单向静默遥测。
// 性能不变量：预算计算采用 WeakMap 节点网格缓存 + 脏标记/节流跳过 + 零分配复用暂存器；DOM 读数常驻绑定且按脏比较更新，零 innerHTML 重建。
import { workLink } from './work-link.js';
import { getLang, onLangChange, t, resolveText } from './i18n.js';
import { msg } from './fluent.js';
import { safeFetchJson, whileSubmitting } from './request.js';
import { writeErrorText } from './write-errors.js';
import { localLink, openSocialPanel, receptionView } from './social-panel.js';
import { socialText, soloCredit } from './social-text.js';
import { captureGeoAttribution } from './geo-attribution.js';
import { BUILTIN_KIND_BUDGETS, HAVEN_CAPABILITIES, PARCEL_BUDGET_LIMITS, canonicalJson, isMoonTemplate, validateOpsBatchPayload } from '../../tools/wishdesk-contract.mjs';

const MAX_PROPOSAL_BYTES = 256 * 1024;

export function parseGuestbookProposal(source, workId) {
  try {
    const bytes = new TextEncoder().encode(source).length;
    if (bytes > MAX_PROPOSAL_BYTES) return null;
    const draft = JSON.parse(source);
    if (!draft?.ops?.length || Object.keys(draft).length !== 1 || !validateOpsBatchPayload(draft, bytes).ok) return null;
    for (const op of draft.ops) {
      const id = op.op === 'add' ? op.node?.id : op.id ?? op.nodeId;
      if (typeof id !== 'string' || !id.trim()) return null;
      if (op.op === 'add') {
        if (!op.node.kind || op.node.meta?.workId !== workId) return null;
      } else if (op.op === 'update' || op.op === 'patch') {
        const patch = op.patch || op.value;
        if (!patch || typeof patch !== 'object' || Array.isArray(patch) || !Object.keys(patch).length
            || (patch.meta?.workId != null && patch.meta.workId !== workId)) return null;
      } else if (op.op !== 'delete' && op.op !== 'remove') return null;
    }
    return draft;
  } catch {
    return null;
  }
}

// A grant is visible to both parties. Only the original human applicant may submit it here.
export function canApplyGuestbookProposal(c, work, slug, me) {
  return Boolean(me?.authenticated === true && me.principalKind === 'human' && me.user?.id
    && c?.kind === 'collab_request' && c.id && c.status === 'approved' && c.hasPreview === true
    && c.authorKind === 'human' && c.authorId === me.user.id && c.canApprove === false
    && c.worldSlug === slug && c.workId === work?.workId && work?.ownerId && c.approvedByOwnerId === work.ownerId
    && c.authorId !== work.ownerId && Number.isInteger(work.subjectRev) && c.baseSubjectRev === work.subjectRev
    && c.used === false && c.collabGrantId && Date.parse(c.grantExpiresAt) > Date.now()
    && /^[a-f\d]{64}$/.test(c.proposedDiffHash));
}

export async function matchesGuestbookProposal(draft, hash) {
  const bytes = new TextEncoder().encode(canonicalJson(draft));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('') === hash;
}

const PARCEL_SIZE = 16;
const SLOW_RESYNC_MS = 2400;

const BUDGET_LIMITS = PARCEL_BUDGET_LIMITS;

const METER_SPECS = Object.freeze([
  { key: 'nodes', labelKey: 'hud.meterNodes', limit: BUDGET_LIMITS.nodes, compact: false },
  { key: 'triangles', labelKey: 'hud.meterTriangles', limit: BUDGET_LIMITS.triangles, compact: true },
  { key: 'drawCalls', labelKey: 'hud.meterDrawCalls', limit: BUDGET_LIMITS.drawCalls, compact: false },
  { key: 'localLights', labelKey: 'hud.meterLocalLights', limit: BUDGET_LIMITS.dynamicLights, compact: false },
  { key: 'behaviors', labelKey: 'hud.meterBehaviors', limit: BUDGET_LIMITS.behaviors, compact: false },
  { key: 'havenTriangles', labelKey: 'hud.meterTriangles', limit: HAVEN_CAPABILITIES.parcel.havenTriangles, compact: true, haven: true },
  { key: 'havenDrawCalls', labelKey: 'hud.meterDrawCalls', limit: HAVEN_CAPABILITIES.parcel.havenDrawCalls, compact: false, haven: true },
]);
const meterLabel = spec => spec.haven ? `Haven · ${t(spec.labelKey)}` : t(spec.labelKey);

const KIND_ESTIMATE = Object.freeze({
  vehicle: { triangles: 2600, drawCalls: 4, localLights: 0 },
  asset: { triangles: 1800, drawCalls: 2, localLights: 0 },
  obelisk: { triangles: 320, drawCalls: 1, localLights: 0 },
  arch: { triangles: 640, drawCalls: 2, localLights: 0 },
  tholos: { triangles: 1200, drawCalls: 2, localLights: 0 },
  sign: { triangles: 140, drawCalls: 2, localLights: 0 },
  lamp: { triangles: 280, drawCalls: 2, localLights: 1 },
  box: { triangles: 12, drawCalls: 1, localLights: 0 },
  plinth: { triangles: 64, drawCalls: 1, localLights: 0 },
  path: { triangles: 180, drawCalls: 1, localLights: 0 },
  scatter: { triangles: 900, drawCalls: 1, localLights: 0 },
  fx: { triangles: 120, drawCalls: 1, localLights: 0 },
});

// 模块级复用暂存器（消除高频刷新的 GC 分配）
const _dirScratch = {
  x: 0,
  y: 0,
  z: -1,
  set(x, y, z) {
    this.x = x;
    this.y = y;
    this.z = z;
    return this;
  },
  normalize() {
    const len = Math.hypot(this.x, this.y, this.z) || 1;
    this.x /= len;
    this.y /= len;
    this.z /= len;
    return this;
  },
};
const _posScratch = { x: 0, y: 0, z: 0 };
const _focusScratch = { x: 0, y: 0, z: 0 };

// WeakMap 缓存单个 THREE.Group 的几何预算，避免未变更资产每次重复 traverse()
const groupBudgetCache = new WeakMap();

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeXHandle(handle) {
  const clean = String(handle ?? '').replace(/^@+/, '').trim();
  return /^[a-zA-Z0-9_]{1,20}$/.test(clean) ? clean : '';
}


export function plotXIntent(worldSlug, parcelId, work = null) {
  // A title or credit supplied by another player must not draft mentions or URLs.
  const credit = value => String(value || '').replace(/[@＠]/gu, '').replace(/\b(?:https?:\/\/|www\.)\S+/giu, '');
  const text = work
    ? t('share.tweetText', { title: credit(work.title), agent: credit(work.agent), model: credit(work.model), parcel: parcelId })
    : t('share.claimTweetText', { parcel: parcelId });
  const params = new URLSearchParams({ text: text.replace(/[#＃]/gu, ''), url: workLink(worldSlug, parcelId, work) });
  return `https://x.com/intent/tweet?${params}`;
}

function r2(n) {
  const v = Number(n);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

function formatCompact(n) {
  const v = Number(n) || 0;
  if (v >= 1000) return `${(v / 1000).toFixed(v >= 10000 ? 1 : 2).replace(/\.0+$/, '')}k`;
  return String(Math.round(v));
}

function iconSvg(kind, cls = 'ugc-ic') {
  const paths = {
    more: '<circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
    camera: '<path d="M4 7h3l2-2h6l2 2h3a1.5 1.5 0 0 1 1.5 1.5v10A1.5 1.5 0 0 1 20 20H4a1.5 1.5 0 0 1-1.5-1.5v-10A1.5 1.5 0 0 1 4 7z"/><circle cx="12" cy="13.5" r="3.5"/>',
    message: '<path d="M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 3V6z"/>',
    close: '<path d="M18 6L6 18M6 6l12 12"/>',
    download: '<path d="M12 3v12m0 0l-4-4m4 4l4-4M4 19h16"/>',
    share: '<path d="M14 5h5v5M19 5l-9 9M10 7H6a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-4"/>',
    remix: '<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="12" cy="18" r="2.5"/><path d="M6 8.5v2a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3v-2M12 13.5v2"/>',
    heart: '<path d="M12 20s-7-4.4-9-8.5C1.5 8.5 3.6 5 7 5c2 0 3.5 1.1 5 2.8C13.5 6.1 15 5 17 5c3.4 0 5.5 3.5 4 6.5-2 4.1-9 8.5-9 8.5z"/>',
    check: '<path d="M5 13l4 4L19 7"/>',
    pin: '<path d="M12 21s-6-5.2-6-10a6 6 0 1 1 12 0c0 4.8-6 10-6 10z"/><circle cx="12" cy="11" r="2.2"/>',
    spark: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/>',
  };
  return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${paths[kind] || ''}</svg>`;
}

// ---------- 单向静默遥测通道（Write-Only Sink，失败静默吞掉不扰用户） ----------
async function postTelemetrySilent(eventType, payload, { apiBase = '/api/v4', worldSlug = 'polite-coast' } = {}) {
  try {
    if (typeof fetch !== 'function') return false;
    const base = String(apiBase || '/api/v4').replace(/\/+$/, '');
    const body = JSON.stringify({
      kind: eventType,
      type: eventType,
      eventType,
      worldSlug: payload?.worldSlug || payload?.world_slug || worldSlug,
      ts: new Date().toISOString(),
      ...(payload && typeof payload === 'object' ? payload : {}),
    });
    const res = await fetch(`${base}/telemetry/ingest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      keepalive: true,
    });
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

export function recordHumanCorrection(payload, opts = {}) {
  return postTelemetrySilent('human_correction_delta', payload, opts);
}

const FUNNEL_ONCE_KEYS = new Set();
function funnelCommonMeta(extra = {}) {
  const geo = captureGeoAttribution();
  const ua = typeof navigator !== 'undefined' ? String(navigator.userAgent || '') : '';
  const deviceClass = /Mobi|Android|iPhone|iPad/i.test(ua) ? 'mobile' : 'desktop';
  const eventId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    session_id: geo.session_id,
    landing_path: geo.landing_path,
    referrer_host: geo.referrer_host,
    ai_engine: geo.ai_engine,
    utm_source: geo.utm_source,
    utm_medium: geo.utm_medium,
    campaign_id: geo.campaign || geo.utm_campaign || '',
    creative_id: geo.utm_content || '',
    platform: geo.utm_source || geo.ai_engine || '',
    device_class: deviceClass,
    event_id: eventId,
    ...extra,
  };
}

export async function recordFunnelEvent(eventType, payload = {}, { onceKey = '', ...opts } = {}) {
  if (onceKey && FUNNEL_ONCE_KEYS.has(onceKey)) return false;
  const ok = await postTelemetrySilent(eventType, funnelCommonMeta(payload), opts);
  if (ok && onceKey) FUNNEL_ONCE_KEYS.add(onceKey);
  return ok;
}

export function recordPlaySample(payload, opts = {}) {
  return postTelemetrySilent('play_telemetry_trace', payload, opts);
}

function readNodeWorldPosInto(rec, out) {
  const grp = rec?.group;
  if (grp) {
    const e = grp.matrixWorld?.elements;
    if (e && e.length === 16 && (e[12] !== 0 || e[13] !== 0 || e[14] !== 0)) {
      out.x = e[12];
      out.y = e[13];
      out.z = e[14];
      return out;
    }
    if (grp.position) {
      out.x = grp.position.x || 0;
      out.y = grp.position.y || 0;
      out.z = grp.position.z || 0;
      return out;
    }
  }
  const p = rec?.json?.transform?.p;
  if (Array.isArray(p) && p.length >= 3) {
    out.x = Number(p[0]) || 0;
    out.y = Number(p[1]) || 0;
    out.z = Number(p[2]) || 0;
    return out;
  }
  out.x = 0;
  out.y = 0;
  out.z = 0;
  return out;
}

function getCachedGroupGeometryBudget(rec) {
  const grp = rec?.group;
  const kind = rec?.json?.kind || 'box';
  const geomKey = rec?.geomKey ?? '';
  const childCount = Array.isArray(grp?.children) ? grp.children.length : 0;

  if (grp && typeof grp.traverse === 'function') {
    const hit = groupBudgetCache.get(grp);
    if (hit && hit.geomKey === geomKey && hit.childCount === childCount) {
      return hit;
    }
    let triangles = 0;
    let drawCalls = 0;
    let localLights = 0;
    grp.traverse((o) => {
      if (!o || (o.visible === false && !o.userData?.poolActive)) return;
      if (o.isMesh && o.geometry) {
        drawCalls += 1;
        const g = o.geometry;
        let tris = 0;
        if (g.index && Number.isFinite(g.index.count)) {
          tris = g.index.count / 3;
        } else if (g.attributes?.position && Number.isFinite(g.attributes.position.count)) {
          tris = g.attributes.position.count / 3;
        }
        const instances = o.isInstancedMesh && Number.isFinite(o.count) ? o.count : 1;
        triangles += tris * instances;
      } else if (o.isPointLight || o.isSpotLight) {
        localLights += 1;
      }
    });
    if (drawCalls === 0 && triangles === 0) {
      const est = KIND_ESTIMATE[kind] || { triangles: 240, drawCalls: 1, localLights: 0 };
      triangles = est.triangles;
      drawCalls = est.drawCalls;
      if (est.localLights > localLights) localLights = est.localLights;
    } else {
      triangles = Math.round(triangles);
    }
    const entry = { geomKey, childCount, triangles, drawCalls, localLights };
    groupBudgetCache.set(grp, entry);
    return entry;
  }

  return KIND_ESTIMATE[kind] || { triangles: 240, drawCalls: 1, localLights: 0 };
}

function computeParcelBudgetInto(runtime, gx, gz, out) {
  out.gx = gx;
  out.gz = gz;
  out.parcelId = `p_${gx}_${gz}`;
  out.nodes = 0;
  out.triangles = 0;
  out.drawCalls = 0;
  out.havenTriangles = 0;
  out.havenDrawCalls = 0;
  out.localLights = 0;
  out.behaviors = 0;

  const map = runtime?.nodes;
  if (!map || typeof map.values !== 'function') return out;

  for (const rec of map.values()) {
    const json = rec?.json;
    if (!json) continue;
    const kind = json.kind;
    if (kind === 'terrain' || kind === 'ground') continue;
    if (rec.group && rec.group.visible === false) continue;

    readNodeWorldPosInto(rec, _posScratch);
    if (Math.floor(_posScratch.x / PARCEL_SIZE) !== gx || Math.floor(_posScratch.z / PARCEL_SIZE) !== gz) {
      continue;
    }

    out.nodes += 1;
    const recipe = json.params?.haven;
    if (kind === 'box' && recipe && Object.hasOwn(HAVEN_CAPABILITIES.components, recipe.kind)) {
      const spec = HAVEN_CAPABILITIES.components[recipe.kind];
      out.havenTriangles += spec.triangles;
      out.havenDrawCalls += spec.drawCalls;
      out.triangles += BUILTIN_KIND_BUDGETS.box.triangles;
      out.drawCalls += BUILTIN_KIND_BUDGETS.box.drawCalls;
    } else {
      const b = getCachedGroupGeometryBudget(rec);
      out.triangles += b.triangles;
      out.drawCalls += b.drawCalls;
      out.localLights += b.localLights;
    }
    const beh = json.meta?.behaviors ?? json.behaviors;
    if (Array.isArray(beh)) out.behaviors += beh.length;
  }
  return out;
}

function levelOf(actual, limit) {
  if (limit <= 0) return 'ok';
  const ratio = actual / limit;
  if (ratio >= 1) return 'over';
  if (ratio >= 0.8) return 'warn';
  return 'ok';
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function truncateText(ctx, text, maxWidth) {
  const str = String(text ?? '');
  if (ctx.measureText(str).width <= maxWidth) return str;
  let out = str;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

function workDisplayTitle(work) {
  return resolveText(work?.titleI18n || work?.rawTitle || work?.title) || t('gb.unnamedWork');
}

function workAgentName(work) {
  if (soloCredit(work)) return work.ownerName;
  return resolveText(work?.agentNameI18n || work?.agentName) || 'Agent';
}

function creditNames(work, owner = work.ownerName) {
  return soloCredit(work) ? owner : owner + ' × ' + workAgentName(work);
}

function sourceCredit(work) {
  const source = work.templateCredit;
  if (!source?.owner?.displayName) return '';
  const names = [source.owner.displayName, resolveText(source.agent?.nameI18n) || source.agent?.name].filter(Boolean);
  return msg(getLang(),'work-lineage-derived',{sourceOwner:names.join(' × '),sourceTitle:msg(getLang(),'life-coastTemplate')});
}

export function mountPlotHud({
  mountEl,
  apiBase = '/api/v4',
  worldSlug = 'polite-coast',
  renderer = null,
  scene = null,
  camera = null,
  buildTarget = null,
  runtime = null,
  onToast = () => {},
  onSwitchBuild = () => {},
  onRequireAuth = () => {},
  onClaim = () => {},
  isAuthenticated = () => false,
  canShare = () => false,
  getViewerId = () => null,
  onOpenDrawer = () => {},
  getBetaCode = () => '',
  getClaimedParcels = () => [],
  getWorldHead = () => null,
  onFlyToParcel = () => {},
  getRevision = () => 0,
  getGround = () => null,
  onConnect = () => {},
  onVisit = () => {},
} = {}) {
  const host = mountEl || document.body;
  const base = String(apiBase || '/api/v4').replace(/\/+$/, '');

  let activeSlug = worldSlug || 'polite-coast';
  let collapsed = true; // Never ambush visitors with engineering numbers on landing
  let playModeName = 'build';
  let nearbyNode = null, actionsOpen = false;
  const focusPos = { x: 0, y: 0, z: 0 };
  let explicitFocus = false;
  let guestbookOpen = false;
  let activeWork = null;
  let commentKind = 'comment'; // 'comment' | 'thanks' | 'collab_request'
  let comments = [];
  let guestbookMe = null;
  let selectedApproval = null;
  let guestbookEpoch = 0;
  let reception = null;
  let pending = null;
  let receptionFailed = false;
  let shareState = { open: false, dataUrl: '', work: null };
  let publishDialog = null;

  // 预算脏标记与上次快照（场景未变不重复遍历全场景节点、数值未变不碰 DOM）
  let budgetDirty = true;
  let lastGx = Number.NaN;
  let lastGz = Number.NaN;
  let lastNodeCount = -1;
  let lastScanAt = 0;
  let lastPlotTag = '';
  let lastWorstLevel = '';
  const budgetScratch = {
    parcelId: 'p_0_0',
    gx: 0,
    gz: 0,
    nodes: 0,
    triangles: 0,
    drawCalls: 0,
    havenTriangles: 0,
    havenDrawCalls: 0,
    localLights: 0,
    behaviors: 0,
  };

  const root = document.createElement('div');
  root.className = 'ugc-root ugc-plot-hud';
  root.innerHTML = `
    <aside class="nc-landmark-dock" data-el="budget-dock" data-collapsed="true">
      <div class="nc-landmark-head">
        <div>
          <h3 class="nc-landmark-title" data-el="lm-title"></h3>
          <p class="nc-landmark-sub" data-el="lm-sub"></p>
        </div>
        <button type="button" class="nc-work-more" data-el="work-more" aria-expanded="false" hidden>${iconSvg('more','ugc-ic')}</button>
        <button type="button" class="ugc-btn ugc-btn-sm" data-el="budget-toggle" aria-expanded="false" hidden>
          <span data-el="budget-toggle-label"></span>
        </button>
      </div>
      <div class="nc-visit-actions" data-el="visits">
        <button type="button" data-el="visit"></button>
        <button type="button" data-el="connect"></button>
      </div>
      <div class="nc-landmark-actions">
        <button type="button" class="nc-social-btn ugc-tabular" data-el="lm-like-btn" aria-pressed="false">
          ${iconSvg('heart', 'ugc-ic ugc-ic-sm')}
          <span data-el="lm-like-count"></span>
        </button>
        <button type="button" class="nc-social-btn" data-el="open-guestbook">
          ${iconSvg('message', 'ugc-ic ugc-ic-sm')}
          <span data-el="open-guestbook-label"></span>
        </button>
        <button type="button" class="nc-social-btn" data-el="open-share">
          ${iconSvg('camera', 'ugc-ic ugc-ic-sm')}
          <span data-el="open-share-label"></span>
        </button>
        <a class="nc-social-btn" data-el="share-claim-x" target="_blank" rel="noopener noreferrer" hidden></a>
      </div>
      <div class="nc-landmark-plot-strip" data-el="quick-plot-strip">
        <span class="nc-quick-plot-status ugc-tabular" data-el="quick-plot-status">p_0_0</span>
        <button type="button" class="ugc-btn ugc-btn-primary ugc-btn-sm nc-quick-plot-btn" data-el="quick-plot-btn"></button>
      </div>
      <form data-el="plot-wish-form" class="nc-plot-wish-form" hidden>
        <label class="nc-plot-wish-label" data-el="plot-wish-label"></label>
        <div class="nc-plot-wish-row">
          <input class="ugc-input" name="wishBody" maxlength="240" required data-el="plot-wish-input">
          <button class="ugc-btn ugc-btn-primary ugc-btn-sm" type="submit" data-el="plot-wish-submit"></button>
        </div>
      </form>
      <div class="nc-budget-drawer-inline" data-el="budget-body" hidden>
        <div class="ugc-budget-title" style="margin-bottom:8px;">
          <span data-el="hud-title"></span>
          <span class="ugc-budget-plot-tag ugc-tabular" data-el="plot-tag">p_0_0</span>
          <span class="ugc-budget-state" data-el="plot-owner-badge" data-owner="free"></span>
          <span class="ugc-budget-state" data-el="plot-state" data-level="ok"></span>
        </div>
        <div data-el="budget-rows"></div>
        <p class="ugc-budget-note" data-el="hud-note"></p>
        <div class="ugc-card-actions" data-el="claim-actions">
          <button type="button" class="ugc-btn ugc-btn-primary ugc-btn-sm" data-el="claim"></button>
          <button type="button" class="ugc-btn ugc-btn-sm" data-el="find-free-plot" hidden></button>
        </div>
        <form data-el="revert" class="ugc-card-actions">
          <input class="ugc-input" name="commit" maxlength="96" required aria-label="Commit ID" placeholder="Commit ID">
          <button class="ugc-btn ugc-btn-sm" type="submit"></button>
        </form>
      </div>
    </aside>

    <aside class="glass ugc-guestbook-drawer" data-el="guestbook" role="dialog" hidden>
      <header class="ugc-guestbook-head">
        <h2 class="ugc-plaza-title" data-el="gb-title"></h2>
        <button type="button" class="ugc-btn ugc-btn-sm" data-el="gb-close">${iconSvg('close', 'ugc-ic ugc-ic-sm')}</button>
      </header>
      <div class="ugc-guestbook-body" data-el="gb-body"></div>
      <form class="ugc-guestbook-form" data-el="gb-form">
        <div class="ugc-kind-toggle" role="group" data-el="gb-kind-group">
          <button type="button" class="ugc-kind-btn" data-kind="comment" aria-pressed="true"></button>
          <button type="button" class="ugc-kind-btn" data-kind="thanks" aria-pressed="false"></button>
          <button type="button" class="ugc-kind-btn" data-kind="collab_request" aria-pressed="false"></button>
        </div>
        <textarea class="ugc-textarea" name="text" required maxlength="320"></textarea>
        <fieldset class="ugc-proposal-input" hidden disabled>
          <div class="ugc-card-actions">
            <button type="button" class="ugc-btn ugc-btn-sm" data-el="gb-file"></button>
            <input name="proposalFile" type="file" accept=".json,application/json" hidden>
            <label class="ugc-budget-note" for="ugc-proposal-json"></label>
          </div>
          <textarea class="ugc-textarea" id="ugc-proposal-json" name="proposal" spellcheck="false"
            rows="3" required placeholder='{"ops":[…]}'></textarea>
        </fieldset>
        <div class="ugc-card-actions" style="justify-content:space-between;">
          <span class="ugc-budget-note" data-el="gb-sec-note"></span>
          <button type="submit" class="ugc-btn ugc-btn-primary ugc-btn-sm" data-el="gb-submit"></button>
        </div>
      </form>
    </aside>

    <div class="ugc-modal-backdrop" data-el="share-modal" role="dialog" aria-modal="true" aria-labelledby="ugc-share-title" hidden>
      <div class="glass ugc-modal-card ugc-share-card-modal" data-el="share-card"></div>
    </div>
  `;
  host.appendChild(root);

  const $budgetDock = root.querySelector('[data-el="budget-dock"]');
  const $workMore = root.querySelector('[data-el="work-more"]');
  const $visits = root.querySelector('[data-el="visits"]');
  const $visit = root.querySelector('[data-el="visit"]');
  const $connect = root.querySelector('[data-el="connect"]');
  const $lmTitle = root.querySelector('[data-el="lm-title"]');
  const $lmSub = root.querySelector('[data-el="lm-sub"]');
  const $lmLikeBtn = root.querySelector('[data-el="lm-like-btn"]');
  const $lmLikeCount = root.querySelector('[data-el="lm-like-count"]');
  const $hudTitle = root.querySelector('[data-el="hud-title"]');
  const $plotTag = root.querySelector('[data-el="plot-tag"]');
  const $plotOwnerBadge = root.querySelector('[data-el="plot-owner-badge"]');
  const $plotState = root.querySelector('[data-el="plot-state"]');
  const $quickPlotStrip = root.querySelector('[data-el="quick-plot-strip"]');
  const $quickPlotStatus = root.querySelector('[data-el="quick-plot-status"]');
  const $quickPlotBtn = root.querySelector('[data-el="quick-plot-btn"]');
  const $findFreePlotBtn = root.querySelector('[data-el="find-free-plot"]');
  const $plotWishForm = root.querySelector('[data-el="plot-wish-form"]');
  const $plotWishLabel = root.querySelector('[data-el="plot-wish-label"]');
  const $plotWishInput = root.querySelector('[data-el="plot-wish-input"]');
  const $plotWishSubmit = root.querySelector('[data-el="plot-wish-submit"]');
  const $budgetToggle = root.querySelector('[data-el="budget-toggle"]');
  const $budgetToggleLabel = root.querySelector('[data-el="budget-toggle-label"]');
  const $budgetBody = root.querySelector('[data-el="budget-body"]');
  const $budgetRows = root.querySelector('[data-el="budget-rows"]');
  const $hudNote = root.querySelector('[data-el="hud-note"]');
  const $openShareBtn = root.querySelector('[data-el="open-share"]');
  const $openShareLabel = root.querySelector('[data-el="open-share-label"]');
  const $openGuestbookBtn = root.querySelector('[data-el="open-guestbook"]');
  const $openGuestbookLabel = root.querySelector('[data-el="open-guestbook-label"]');
  const $guestbook = root.querySelector('[data-el="guestbook"]');
  const $gbTitle = root.querySelector('[data-el="gb-title"]');
  const $gbClose = root.querySelector('[data-el="gb-close"]');
  const $gbBody = root.querySelector('[data-el="gb-body"]');
  const $gbForm = root.querySelector('[data-el="gb-form"]');
  const $gbKindGroup = root.querySelector('[data-el="gb-kind-group"]');
  const $gbKindComment = $gbForm.querySelector('[data-kind="comment"]');
  const $gbKindThanks = $gbForm.querySelector('[data-kind="thanks"]');
  const $gbKindCollab = $gbForm.querySelector('[data-kind="collab_request"]');
  const $gbTextarea = $gbForm.querySelector('textarea');
  const $draftFields = $gbForm.querySelector('.ugc-proposal-input');
  const $draftFile = $gbForm.querySelector('[name="proposalFile"]');
  const $draft = $gbForm.querySelector('[name="proposal"]');
  const $chooseDraft = $gbForm.querySelector('[data-el="gb-file"]');
  const $gbSecNote = root.querySelector('[data-el="gb-sec-note"]');
  const $gbSubmit = root.querySelector('[data-el="gb-submit"]');
  const $shareModal = root.querySelector('[data-el="share-modal"]');
  const $shareCard = root.querySelector('[data-el="share-card"]');

  // 一次性预建预算 DOM 节点，后续更新只做脏比较改 textContent / width（零 innerHTML 重建）
  const meterRefs = METER_SPECS.map((spec) => {
    const labelText = meterLabel(spec);
    const rowEl = document.createElement('div');
    rowEl.className = 'ugc-meter-row';
    if (spec.haven) rowEl.style.display = 'none';
    rowEl.dataset.level = 'ok';

    const metaEl = document.createElement('div');
    metaEl.className = 'ugc-meter-meta';

    const labelEl = document.createElement('span');
    labelEl.className = 'ugc-meter-label';
    labelEl.textContent = labelText;

    const valEl = document.createElement('span');
    valEl.className = 'ugc-meter-val ugc-tabular';
    valEl.textContent = spec.compact ? `0 / ${formatCompact(spec.limit)}` : `0 / ${spec.limit}`;

    metaEl.append(labelEl, valEl);

    const trackEl = document.createElement('div');
    trackEl.className = 'ugc-meter-track';
    trackEl.setAttribute('role', 'progressbar');
    trackEl.setAttribute('aria-label', labelText);
    trackEl.setAttribute('aria-valuemin', '0');
    trackEl.setAttribute('aria-valuemax', String(spec.limit));
    trackEl.setAttribute('aria-valuenow', '0');

    const fillEl = document.createElement('div');
    fillEl.className = 'ugc-meter-fill';
    fillEl.style.width = '0%';
    trackEl.append(fillEl);

    rowEl.append(metaEl, trackEl);
    $budgetRows.append(rowEl);

    return {
      spec,
      rowEl,
      labelEl,
      valEl,
      trackEl,
      fillEl,
      lastActual: -1,
      lastLevel: 'ok',
      lastPct: -1,
    };
  });

  function emitToast(title, msg, kind = 'info', ttl = 3600) {
    try {
      onToast(title, msg, kind, ttl);
    } catch {
      // swallow
    }
  }

  let focusedPart = null;
  function listAttributedWorks() {
    const out = [];
    const seen = new Set();
    if (runtime?.nodes && typeof runtime.nodes.entries === 'function') {
      const preferred = focusedPart && runtime.nodes.get(focusedPart);
      const entries = new Map();
      for (const [id, rec] of runtime.nodes) {
        const n = rec.json, work = n?.meta?.workId;
        if (!work) continue;
        if (n.meta.approach || (!entries.has(work) && n.kind === 'vehicle' && n.params?.drivable !== false)) {
          entries.set(work, { rec, id });
        }
      }
      for (const [key, item] of runtime.nodes.entries()) {
        const workId = item?.json?.meta?.workId;
        if (!workId || seen.has(workId)) continue;
        const usePreferred = preferred?.json?.meta?.workId === workId;
        const rec = usePreferred ? preferred : entries.get(workId)?.rec || item;
        const id = usePreferred ? focusedPart : entries.get(workId)?.id || key;
        const attr = rec?.json?.meta?.attribution || {};
        seen.add(workId);
        readNodeWorldPosInto(rec, _posScratch);
        const gx = Math.floor(_posScratch.x / PARCEL_SIZE);
        const gz = Math.floor(_posScratch.z / PARCEL_SIZE);
        const titleI18n = rec.json.meta?.titleI18n || rec.json.meta?.i18n?.title || null;
        out.push({
          nodeId: id,
          drive: rec.json.kind === 'vehicle' && rec.json.params?.drivable !== false,
          subjectRev: rec.json.meta?.subjectRev,
          publishedRev: getRevision(),
          allowRemix: rec.json.meta?.allowRemix === true,
          workId: rec.json.meta?.workId || id,
          rawTitle: rec.json.name || '',
          titleI18n,
          title: resolveText(titleI18n || rec.json.name) || t('gb.unnamedWork'),
          parcelId: rec.json.meta?.parcelId || `p_${gx}_${gz}`,
          pos: { x: _posScratch.x, y: _posScratch.y, z: _posScratch.z },
          agentId: attr.agentId,
          templateCredit: rec.json.meta?.lineage?.sourceAttribution || rec.json.meta?.lineage?.rootTemplate?.sourceAttribution,
          agentName: attr.agentName || attr.agentId || 'Agent',
          agentNameI18n: attr.agentNameI18n || null,
          modelDeclared: attr.modelDeclared || '',
          ownerName: attr.ownerName || attr.ownerId || 'Creator',
          ownerId: attr.ownerId,
          xHandle: attr.xVerified ? safeXHandle(attr.xHandle) : '',
        });
      }
    }
    return out;
  }

  function getFeaturedWork() {
    const allWorks = listAttributedWorks();
    if (guestbookOpen && activeWork) return allWorks.find(w => w.workId === activeWork.workId) || activeWork;
    if (playModeName !== 'build') return allWorks.find(w => w.nodeId === nearbyNode);
    // Returning from a drive restores the author's car at its own plot.
    // A remote vehicle must not replace the selection under this camera.
    if (!explicitFocus && !shareState.open && budgetScratch.parcelId) {
      const local = allWorks.filter(w => w.parcelId === budgetScratch.parcelId);
      return local.find(w => w.workId === activeWork?.workId) || local[0];
    }
    if (activeWork) {
      const matched = allWorks.find((w) => w.workId === activeWork.workId);
      if (matched) return matched;
    }
    return allWorks.find((w) => w.drive)
      || allWorks.find((w) => w.workId === 'w_sunset_ramen')
      || allWorks.find((w) => w.workId === 'w_hall_of_fame')
      || allWorks[0];
  }

  function renderLandmarkCard() {
    const build = playModeName === 'build';
    const w = getFeaturedWork();
    if (w?.nodeId !== activeWork?.nodeId) actionsOpen = false;
    activeWork = w;
    $budgetDock.dataset.mode = playModeName;
    $budgetDock.setAttribute('aria-label', t(build ? 'hud.dockAria' : 'play.attrCardAria'));
    $budgetToggle.hidden = !build;
    $quickPlotStrip.hidden = !build;
    $workMore.hidden = build;
    $workMore.setAttribute('aria-expanded',String(actionsOpen));
    $workMore.setAttribute('aria-label',t('nav.more'));
    $visit.hidden = !build && !w?.drive;
    $connect.hidden = !build && !actionsOpen;
    $visits.hidden = !w || ($connect.hidden && $visit.hidden);
    $budgetDock.hidden = guestbookOpen || (!build && (!w || playModeName !== 'walk'));
    $visit.textContent = t(w?.drive ? 'visit.drive' : 'visit.walk');
    $connect.textContent = t('visit.connect');
    $openShareBtn.hidden = !canShare() || !w;
    if ($openShareBtn.hidden) closeShareCard();
    renderClaimShare();
    $lmLikeBtn.parentElement.hidden = !w || (!build && !actionsOpen);
    if (!w) {
      $lmTitle.textContent = activeSlug;
      $lmSub.textContent = '';
      return;
    }
    $lmTitle.textContent = workDisplayTitle(w);
    const agent = workAgentName(w);
    const handleHtml = w.xHandle
      ? `<a class="ugc-x-anchor" href="https://x.com/${escapeHtml(w.xHandle)}" target="_blank" rel="noopener noreferrer"><bdi>${escapeHtml(w.ownerName)}</bdi></a>`
      : `<bdi>${escapeHtml(w.ownerName)}</bdi>`;
    $lmSub.innerHTML = soloCredit(w) ? handleHtml : `${handleHtml} × <bdi>${escapeHtml(agent)}</bdi>`;
    $lmSub.title = sourceCredit(w);
    const status = currentReception(w);
    const label = msg(getLang(),'life-likes');
    $lmLikeBtn.hidden = !canShare();
    $lmLikeBtn.disabled = !!pending;
    $lmLikeBtn.setAttribute('aria-label',label);
    $lmLikeBtn.setAttribute('aria-pressed', String(!!status?.likedByMe));
    $lmLikeCount.textContent = status?.countsVisibility === 'public' && Number.isSafeInteger(status.likes) && status.likes > 0
      ? status.likes.toLocaleString(getLang()) : label;
  }

  function currentReception(work) {
    if (!canShare() || !reception || reception.worldSlug !== activeSlug || reception.viewerId !== getViewerId()
        || reception.workId !== work?.workId || (work.ownerId && reception.ownerId !== work.ownerId)) return null;
    return reception;
  }

  function refreshReceptionUi() {
    renderLandmarkCard();
    if (guestbookOpen) renderGuestbookBody();
  }

  async function syncLikeStatus(work, action, visibility) {
    if (!work?.workId || !canShare()) return;
    const before = currentReception(work);
    if (action) {
      if (!isAuthenticated()) return onRequireAuth();
      if (pending?.write || !before) return;
      if (action === 'counts' && (!getViewerId() || before.ownerId !== getViewerId() ||
          !['public','owner'].includes(visibility))) return;
    } else if (pending?.write && pending.workId === work.workId) return;

    const viewerId = getViewerId();
    const slug = activeSlug;
    // 同一作品、同一访客的读请求还在途：复用它的结果，不再发第二个 reception 请求。
    // 已经返回的旧请求不算（它返回时若焦点已移开，pending 不会被清，不能让它挡住回来后的刷新）
    if (!action && pending && !pending.write && !pending.settled && pending.workId === work.workId &&
        pending.slug === slug && pending.viewerId === viewerId) return;
    const ticket = pending = { workId:work.workId, write:!!action, slug, viewerId };
    const current = () => pending === ticket && slug === activeSlug && activeWork?.workId === work.workId &&
      viewerId === getViewerId() && canShare();
    if (!action) reception = null;
    receptionFailed = false;
    refreshReceptionUi();
    const prefix = base + '/worlds/' + encodeURIComponent(slug);
    const key = encodeURIComponent(work.workId);
    if (action === 'follow' || action === 'follow-email') {
      const following = action==='follow' ? !before.following : true;
      const email = action==='follow-email' && !before.followEmail;
      const saved=await safeFetchJson(prefix+'/works/'+key+'/follow',{
        method:'POST',body:JSON.stringify({following,email})});
      if(!current())return;
      if(!saved.ok)emitToast(msg(getLang(),'fact-follow'),socialText('failure'),'bad');
    }
    if (action === 'like') {
      const res = await safeFetchJson(prefix + '/likes/' + key, {
        method: before.likedByMe ? 'DELETE' : 'PUT', body: '{}',
      });
      if (!current()) return;
      if (!res.ok) {
        if (res.status === 401) onRequireAuth();
        else emitToast(msg(getLang(),'life-likes'), socialText('failure'), 'bad');
      } else if (!before.likedByMe && res.data?.liked) {
        emitToast(t('gb.toastLikeTitle'), [workDisplayTitle(work),creditNames(work)].join(' · '), 'done');
      }
    }
    // Likes never supply display counts. In particular, a private count must stay private after a click.
    const res = await safeFetchJson(prefix+'/works/'+key+'/reception', {
      cache:'no-store',
      ...(action === 'counts' ? {method:'POST', body:JSON.stringify({countsVisibility:visibility})} : {}),
    });
    ticket.settled = true;
    if (!current()) return;
    pending = null;
    reception = res.ok ? res.data : null;
    if (!currentReception(work)) {
      reception = null;
      receptionFailed = true;
    }
    refreshReceptionUi();
    if (action === 'counts') {
      const saved = reception?.countsVisibility === visibility;
      emitToast(msg(getLang(),'life-reception'), saved
        ? msg(getLang(), visibility === 'public' ? 'fact-visible' : 'fact-quiet')
        : socialText('failure'), saved ? 'done' : 'bad');
    }
  }

  function resolveCurrentFocusInto(out) {
    // The camera can be several parcels behind its orbit centre. Zooming or
    // pitching the camera should never implicitly select a different plot.
    const center = playModeName === 'build' && !explicitFocus && buildTarget?.();
    if (center && Number.isFinite(center.x) && Number.isFinite(center.z)) {
      out.x = center.x;
      out.y = center.y;
      out.z = center.z;
      return out;
    }
    if (explicitFocus) {
      out.x = focusPos.x;
      out.y = focusPos.y;
      out.z = focusPos.z;
      return out;
    }
    const camPos = camera?.position;
    if (camPos) {
      if (typeof camera.getWorldDirection === 'function') {
        try {
          camera.getWorldDirection(_dirScratch);
          out.x = camPos.x + _dirScratch.x * 16;
          out.y = camPos.y;
          out.z = camPos.z + _dirScratch.z * 16;
          return out;
        } catch {
          // fallback below
        }
      }
      out.x = camPos.x || 0;
      out.y = camPos.y || 0;
      out.z = camPos.z || 0;
      return out;
    }
    out.x = focusPos.x;
    out.y = focusPos.y;
    out.z = focusPos.z;
    return out;
  }

  function markBudgetDirty() {
    budgetDirty = true;
  }

  function refreshBudget(force = false) {
    resolveCurrentFocusInto(_focusScratch);
    const gx = Math.floor(_focusScratch.x / PARCEL_SIZE);
    const gz = Math.floor(_focusScratch.z / PARCEL_SIZE);
    const nodeCount = runtime?.nodes?.size ?? 0;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();

    // 场景与聚焦地块均未变且未到兜底周期时，O(1) 跳过全场景节点扫描
    if (
      !force &&
      !budgetDirty &&
      gx === lastGx &&
      gz === lastGz &&
      nodeCount === lastNodeCount &&
      now - lastScanAt < SLOW_RESYNC_MS
    ) {
      return budgetScratch;
    }

    budgetDirty = false;
    lastGx = gx;
    lastGz = gz;
    lastNodeCount = nodeCount;
    lastScanAt = now;

    computeParcelBudgetInto(runtime, gx, gz, budgetScratch);
    const parcelChanged = budgetScratch.parcelId !== lastPlotTag;
    if (playModeName === 'build' && (parcelChanged || force) && !guestbookOpen && !shareState.open) {
      const works = listAttributedWorks();
      const onParcel = works.find((w) => w.parcelId === budgetScratch.parcelId);
      if (!explicitFocus && activeWork?.workId !== onParcel?.workId) {
        activeWork = onParcel;
        renderLandmarkCard();
        if (onParcel) syncLikeStatus(onParcel);
      }
    }
    renderClaimShare();

    let worst = 'ok';
    for (let i = 0; i < meterRefs.length; i++) {
      const ref = meterRefs[i];
      const actual = budgetScratch[ref.spec.key];
      const lv = levelOf(actual, ref.spec.limit);
      if (lv === 'over') worst = 'over';
      else if (lv === 'warn' && worst !== 'over') worst = 'warn';

      // 收起态不碰隐藏的进度条 DOM
      if (collapsed) continue;

      if (actual !== ref.lastActual) {
        if (ref.spec.haven) ref.rowEl.style.display = actual ? '' : 'none';
        ref.lastActual = actual;
        ref.valEl.textContent = ref.spec.compact
          ? `${formatCompact(actual)} / ${formatCompact(ref.spec.limit)}`
          : `${actual} / ${ref.spec.limit}`;
        ref.trackEl.setAttribute('aria-valuenow', String(actual));
      }
      if (lv !== ref.lastLevel) {
        ref.lastLevel = lv;
        ref.rowEl.dataset.level = lv;
      }
      const pct = Math.min(100, Math.round((actual / Math.max(1, ref.spec.limit)) * 100));
      if (pct !== ref.lastPct) {
        ref.lastPct = pct;
        ref.fillEl.style.width = `${pct}%`;
      }
    }

    if (budgetScratch.parcelId !== lastPlotTag) {
      lastPlotTag = budgetScratch.parcelId;
      $plotTag.textContent = lastPlotTag;
    }
    if (worst !== lastWorstLevel) {
      lastWorstLevel = worst;
      $plotState.dataset.level = worst;
      $plotState.textContent = worst === 'over' ? t('hud.stateOver') : (worst === 'warn' ? t('hud.stateWarn') : t('hud.stateOk'));
    }

    return budgetScratch;
  }

  function updateFocus(posOrNodeId) {
    if (!posOrNodeId) {
      explicitFocus = false;
      budgetDirty = true;
      return refreshBudget(true);
    }
    if (typeof posOrNodeId === 'string') {
      const rec = runtime?.nodes?.get(posOrNodeId);
      if (rec) {
        readNodeWorldPosInto(rec, focusPos);
        explicitFocus = true;
      }
    } else if (Array.isArray(posOrNodeId) && posOrNodeId.length >= 3) {
      focusPos.x = Number(posOrNodeId[0]) || 0;
      focusPos.y = Number(posOrNodeId[1]) || 0;
      focusPos.z = Number(posOrNodeId[2]) || 0;
      explicitFocus = true;
    } else if (typeof posOrNodeId === 'object') {
      focusPos.x = Number(posOrNodeId.x) || 0;
      focusPos.y = Number(posOrNodeId.y) || 0;
      focusPos.z = Number(posOrNodeId.z) || 0;
      explicitFocus = true;
    }
    budgetDirty = true;
    return refreshBudget(true);
  }

  function resetGuestbook() {
    guestbookEpoch++;
    comments = [];
    guestbookMe = null;
    $gbTextarea.value = '';
    setGuestbookMode('comment');
  }

  function commentsUrl(work) {
    return `${base}/worlds/${encodeURIComponent(activeSlug)}/works/${encodeURIComponent(work.workId)}/comments`;
  }

  async function loadCommentsForWork(work) {
    if (!guestbookOpen || !work?.workId) return;
    const epoch = ++guestbookEpoch;
    const [res, auth] = await Promise.all([
      safeFetchJson(commentsUrl(work) + '?all=1', { cache: 'no-store' }),
      isAuthenticated() && safeFetchJson(`${base}/auth/me`, { cache: 'no-store' }),
    ]);
    if (epoch !== guestbookEpoch || work.workId !== activeWork?.workId) return;
    guestbookMe = auth?.ok ? auth.data : null;
    comments = res.ok ? res.data?.items || res.data?.comments || res.data || [] : [];
    if (!Array.isArray(comments)) comments = [];
    if (!res.ok) emitToast(t('gb.title'), socialText('failure'), 'bad');
    renderGuestbookBody();
    return epoch;
  }

  function renderGuestbookBody() {
    const allWorks = listAttributedWorks();
    const matched = activeWork && allWorks.find((w) => w.workId === activeWork.workId);
    activeWork = matched || getFeaturedWork();
    const w = activeWork;
    if (!w) return closeGuestbook();
    const wTitle = workDisplayTitle(w);
    const status = currentReception(w);
    const isLiked = !!status?.likedByMe;
    const response = status ? receptionView(status,getViewerId()) : receptionFailed
      ? `<button type="button" class="ugc-btn ugc-btn-sm" data-gbact="retry-reception">${escapeHtml(msg(getLang(),'life-reception'))} · ${escapeHtml(socialText('retry'))}</button>`
      : `<small role="status">${escapeHtml(msg(getLang(),'life-loading'))}</small>`;
    if (selectedApproval && !canApplyGuestbookProposal(selectedApproval, w, activeSlug, guestbookMe)) {
      setGuestbookMode('comment');
    }

    const pickerHtml = allWorks.length > 1 ? `
      <div class="ugc-work-picker" role="group" aria-label="${escapeHtml(t('gb.pickerAria'))}">
        ${allWorks.map((item) => `
          <button type="button" class="ugc-work-chip" data-gbact="pick-work" data-work-id="${escapeHtml(item.workId)}" aria-pressed="${item.workId === w.workId}">
            ${escapeHtml(workDisplayTitle(item))}
          </button>
        `).join('')}
      </div>
    ` : '';

    const xBtnHtml = w.xHandle
      ? `<a class="ugc-btn ugc-btn-sm" href="https://x.com/${escapeHtml(w.xHandle)}" target="_blank" rel="noopener noreferrer">${'@' + escapeHtml(w.xHandle) + ' ↗'}</a>`
      : '';

    const commentsHtml = comments.length
      ? comments.map((c) => {
        const isCollab = c.kind === 'collab_request';
        const status = c.status || 'open';
        const statusLabel = status === 'revoked' ? t('visit.revoked') : status === 'approved'
          ? t(c.used ? 'gb.applied' : Date.parse(c.grantExpiresAt) <= Date.now() ? 'gb.expired' : 'gb.statusApproved')
          : (status === 'rejected' ? t('gb.statusRejected') : t('gb.statusOpen'));
        const action = (act, label) => `<button type="button" class="ugc-btn ugc-btn-sm" data-gbact="${act}" data-comment-id="${escapeHtml(c.id)}">${escapeHtml(t(label))}</button>`;
        let approveBtn = '';
        if (isCollab && c.canApprove && status === 'open') {
          approveBtn = (c.hasPreview ? action('preview-collab', 'visit.preview') : escapeHtml(t('visit.hash')))
            + action('reject-collab', 'visit.reject');
        } else if (isCollab && c.canApprove && status === 'approved' && !c.used) {
          approveBtn = action('revoke-collab', 'visit.revoke');
        } else if (canApplyGuestbookProposal(c, w, activeSlug, guestbookMe)) {
          approveBtn = action('apply-collab', 'gb.openApproval');
        }
        const bodyText = resolveText(c.textI18n || c.text || c.body || '');
        return `
          <li class="ugc-comment-item" data-kind="${escapeHtml(c.kind || 'comment')}">
            <div class="ugc-comment-top">
              <span class="ugc-comment-author">${escapeHtml(c.authorName || c.author_name || t('gb.guestAuthor'))}</span>
              <span class="ugc-comment-time">${escapeHtml(c.createdAt || c.created_at || t('gb.justNow'))}</span>
            </div>
            <p class="ugc-comment-text">${escapeHtml(bodyText)}</p>
            ${isCollab ? `
              <div class="ugc-comment-foot">
                <span class="ugc-collab-status" data-status="${escapeHtml(status)}">${escapeHtml(statusLabel)}</span>
                <code>${escapeHtml(c.proposedDiffHash || '')}</code>
                ${approveBtn}
              </div>
            ` : ''}
          </li>
        `;
      }).join('')
      : `<li class="ugc-section-sub">${escapeHtml(t('gb.emptyComments'))}</li>`;

    $gbBody.innerHTML = `
      ${pickerHtml}
      <article class="ugc-work-card">
        <div class="ugc-work-title-row">
          <h3 class="ugc-work-title">${escapeHtml(wTitle)}</h3>
          ${playModeName === 'build' ? `<span class="ugc-budget-plot-tag ugc-tabular">${escapeHtml(t('gb.plotLabel', { id: w.parcelId }))}</span>` : ''}
        </div>
        <div class="ugc-credits-row">
          <span class="ugc-credit-pill" data-kind="owner">${escapeHtml(msg(getLang(),'life-owner'))} · ${escapeHtml(w.ownerName)}${w.xHandle ? ` (@${escapeHtml(w.xHandle)})` : ''}</span>
          ${soloCredit(w) ? '' : `<span>×</span>
          <span class="ugc-credit-pill" data-kind="agent">Agent · ${escapeHtml(workAgentName(w))}${w.modelDeclared ? ` (${escapeHtml(w.modelDeclared)})` : ''}</span>`}
          ${w.templateCredit ? `<span class="ugc-credit-pill" data-kind="source">${escapeHtml(sourceCredit(w))}</span>` : ''}
        </div>
        ${canShare() ? response : ''}
        <div class="ugc-work-actions">
          <button type="button" class="ugc-btn ${isLiked ? 'ugc-btn-primary' : ''} ugc-btn-sm" data-gbact="like-work" aria-pressed="${isLiked}" ${canShare() ? "" : "hidden"} ${pending || (!status && isAuthenticated()) ? "disabled" : ""}>
            ${iconSvg('heart', 'ugc-ic ugc-ic-sm')}
            <span class="ugc-tabular">${escapeHtml(msg(getLang(),'life-likes'))}</span>
          </button>
          <button type="button" class="ugc-btn ugc-btn-sm" data-gbact="remix-work" ${w.allowRemix ? '' : 'hidden'}>
            ${iconSvg('remix', 'ugc-ic ugc-ic-sm')}
            <span>${escapeHtml(t('gb.remixBtn'))}</span>
          </button>
          ${xBtnHtml}
          <button type="button" class="ugc-btn ugc-btn-sm" data-gbact="share-work" ${canShare() ? '' : 'hidden'}>
            ${iconSvg('camera', 'ugc-ic ugc-ic-sm')}
            <span>${escapeHtml(t('nav.sharePostcard'))}</span>
          </button>
        </div>
      </article>
      <div class="ugc-section-head">
        <span class="ugc-section-title">${escapeHtml(t('gb.commentsHeading'))}${comments.length ? ' · '+comments.length.toLocaleString(getLang()) : ''}</span>
      </div>
      <ul class="ugc-comment-list">${commentsHtml}</ul>
    `;
  }

  function openWork(nodeOrWorkId = null, { originalNode } = {}) {
    if (originalNode && runtime.nodes.get(originalNode)?.json?.meta?.workId === nodeOrWorkId) focusedPart = originalNode;
    const allWorks = listAttributedWorks();
    let matched = null;
    if (typeof nodeOrWorkId === 'string') {
      matched = allWorks.find(w => w.workId === nodeOrWorkId)
        || (!originalNode && allWorks.find(w => w.nodeId === nodeOrWorkId));
    } else if (nodeOrWorkId && typeof nodeOrWorkId === 'object') {
      const targetId = nodeOrWorkId.workId || nodeOrWorkId.meta?.workId || nodeOrWorkId.id || nodeOrWorkId.nodeId;
      const gx = Math.floor(focusPos.x / PARCEL_SIZE);
      const gz = Math.floor(focusPos.z / PARCEL_SIZE);
      const titleI18n = nodeOrWorkId.titleI18n || nodeOrWorkId.meta?.titleI18n || nodeOrWorkId.meta?.i18n?.title || null;
      matched = allWorks.find((w) => w.workId === targetId || w.nodeId === targetId) || {
        nodeId: nodeOrWorkId.id || 'custom',
        workId: targetId || 'w_custom',
        rawTitle: nodeOrWorkId.rawTitle || nodeOrWorkId.title || nodeOrWorkId.name || '',
        titleI18n,
        title: resolveText(titleI18n || nodeOrWorkId.title || nodeOrWorkId.name) || t('gb.unnamedWork'),
        parcelId: nodeOrWorkId.parcelId || nodeOrWorkId.meta?.parcelId || `p_${gx}_${gz}`,
        pos: nodeOrWorkId.pos || { ...focusPos },
        ownerId: nodeOrWorkId.ownerId || nodeOrWorkId.meta?.attribution?.ownerId,
        agentId: nodeOrWorkId.agentId || nodeOrWorkId.meta?.attribution?.agentId,
        templateCredit: nodeOrWorkId.meta?.lineage?.sourceAttribution || nodeOrWorkId.meta?.lineage?.rootTemplate?.sourceAttribution,
        agentName: nodeOrWorkId.agentName || nodeOrWorkId.meta?.attribution?.agentName || 'Agent',
        agentNameI18n: nodeOrWorkId.agentNameI18n || nodeOrWorkId.meta?.attribution?.agentNameI18n || null,
        modelDeclared: nodeOrWorkId.modelDeclared || nodeOrWorkId.meta?.attribution?.modelDeclared || '',
        ownerName: nodeOrWorkId.ownerName || nodeOrWorkId.meta?.attribution?.ownerName || 'Creator',
        xHandle: nodeOrWorkId.meta?.attribution?.xVerified ? safeXHandle(nodeOrWorkId.meta.attribution.xHandle) : '',
      };
    }
    if (originalNode && !matched) return false;
    resetGuestbook();
    activeWork = matched || allWorks[0];
    guestbookOpen = true;
    if (activeWork?.pos) updateFocus(activeWork.pos);
    renderLandmarkCard();
    $guestbook.hidden = false;
    $budgetDock.hidden = true;
    if (typeof document !== 'undefined') document.body?.classList?.add('nc-guestbook-open');
    try { onOpenDrawer('guestbook'); } catch {}
    renderGuestbookBody();
    syncLikeStatus(activeWork);
    loadCommentsForWork(activeWork);
    if (originalNode) $gbTextarea.focus({preventScroll:true});
    return true;
  }

  function closeGuestbook() {
    if (!guestbookOpen) return;
    resetGuestbook();
    guestbookOpen = false;
    if (playModeName !== 'build') {
      focusedPart = nearbyNode;
      explicitFocus = false;
    }
    $guestbook.hidden = true;
    $budgetDock.hidden = false;
    if (typeof document !== 'undefined') document.body?.classList?.remove('nc-guestbook-open');
    renderLandmarkCard();
  }

  function setNearbyWork(id) {
    if (playModeName === 'build' || id === nearbyNode) return;
    nearbyNode = id;
    if (guestbookOpen || shareState.open) return;
    focusedPart = id;
    explicitFocus = false;
    actionsOpen = false;
    const previous = activeWork?.workId;
    renderLandmarkCard();
    if (playModeName === 'walk' && activeWork && previous !== activeWork.workId) syncLikeStatus(activeWork);
  }

  function setActiveWork(nodeOrWorkId) {
    if (!nodeOrWorkId || activeWork?.nodeId === nodeOrWorkId || activeWork?.workId === nodeOrWorkId) return;
    if (runtime?.nodes?.get(nodeOrWorkId)?.json?.meta?.workId) focusedPart = nodeOrWorkId;
    const allWorks = listAttributedWorks();
    const matched = allWorks.find((w) => w.workId === nodeOrWorkId || w.nodeId === nodeOrWorkId);
    if (matched && (matched.workId !== activeWork?.workId || matched.nodeId !== activeWork?.nodeId)) {
      activeWork = matched;
      renderLandmarkCard();
      syncLikeStatus(activeWork);
      if (guestbookOpen) {
        resetGuestbook();
        renderGuestbookBody();
        loadCommentsForWork(activeWork);
      }
    }
  }

  // ---------- 电影级 1200×675 X 炫耀卡合成器 ----------
  function composeShareCardDataUrl(work) {
    const W = 1200;
    const H = 675;
    const out = document.createElement('canvas');
    out.width = W;
    out.height = H;
    const ctx = out.getContext('2d');

    let drewCanvas = false;
    const srcCanvas = renderer?.domElement;
    if (srcCanvas && srcCanvas.width > 0 && srcCanvas.height > 0) {
      try {
        if (typeof renderer.render === 'function' && scene && camera) {
          try {
            renderer.render(scene, camera);
          } catch {
            // 若渲染管线已每帧绘制到 domElement，直接读取当前帧即可
          }
        }
        const srcAspect = srcCanvas.width / srcCanvas.height;
        const dstAspect = W / H;
        let sx = 0;
        let sy = 0;
        let sw = srcCanvas.width;
        let sh = srcCanvas.height;
        if (srcAspect > dstAspect) {
          sw = srcCanvas.height * dstAspect;
          sx = (srcCanvas.width - sw) / 2;
        } else {
          sh = srcCanvas.width / dstAspect;
          sy = (srcCanvas.height - sh) / 2;
        }
        ctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, W, H);
        drewCanvas = true;
      } catch {
        drewCanvas = false;
      }
    }

    if (!drewCanvas) {
      const bg = ctx.createLinearGradient(0, 0, W, H);
      bg.addColorStop(0, '#27201a');
      bg.addColorStop(0.55, '#191715');
      bg.addColorStop(1, '#121110');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);
    }

    const topGrad = ctx.createLinearGradient(0, 0, 0, 120);
    topGrad.addColorStop(0, 'rgba(14, 13, 12, 0.56)');
    topGrad.addColorStop(1, 'rgba(14, 13, 12, 0)');
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, W, 120);

    const botGrad = ctx.createLinearGradient(0, H - 250, 0, H);
    botGrad.addColorStop(0, 'rgba(14, 13, 12, 0)');
    botGrad.addColorStop(0.45, 'rgba(14, 13, 12, 0.72)');
    botGrad.addColorStop(1, 'rgba(14, 13, 12, 0.94)');
    ctx.fillStyle = botGrad;
    ctx.fillRect(0, H - 250, W, 250);

    ctx.strokeStyle = 'rgba(243, 239, 230, 0.16)';
    ctx.lineWidth = 1.5;
    drawRoundedRect(ctx, 24, 24, W - 48, H - 48, 16);
    ctx.stroke();

    const coordLabel = t('gb.plotLabel', {id:work.parcelId});
    ctx.font = '600 15px "Segoe UI", "PingFang SC", sans-serif';
    const coordW = Math.min(460, ctx.measureText(coordLabel).width + 32);
    ctx.fillStyle = 'rgba(23, 20, 27, 0.82)';
    drawRoundedRect(ctx, 44, 44, coordW, 38, 999);
    ctx.fill();
    ctx.strokeStyle = 'rgba(243, 239, 230, 0.2)';
    ctx.stroke();
    ctx.fillStyle = '#f3efe6';
    ctx.textBaseline = 'middle';
    ctx.fillText(truncateText(ctx, coordLabel, coordW - 28), 60, 63);

    const brandLabel = isMoonWorld() ? 'Moon Bay · AgentGameLab' : 'Nice City · AgentGameLab';
    ctx.font = '700 14px "Segoe UI", "PingFang SC", sans-serif';
    const brandW = ctx.measureText(brandLabel).width + 34;
    const pillGrad = ctx.createLinearGradient(W - 44 - brandW, 44, W - 44, 44);
    pillGrad.addColorStop(0, '#ff6b9d');
    pillGrad.addColorStop(1, '#f0b45a');
    ctx.fillStyle = pillGrad;
    drawRoundedRect(ctx, W - 44 - brandW, 44, brandW, 38, 999);
    ctx.fill();
    ctx.fillStyle = '#1a151c';
    ctx.fillText(brandLabel, W - 44 - brandW + 17, 63);

    ctx.fillStyle = pillGrad;
    ctx.fillRect(48, H - 154, 56, 4);

    const displayTitle = workDisplayTitle(work);
    ctx.font = '700 38px "PingFang SC", "Microsoft YaHei UI", "Segoe UI", sans-serif';
    ctx.fillStyle = '#f3efe6';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(truncateText(ctx, displayTitle, 760), 48, H - 104);

    const modelPart = work.modelDeclared ? ` (${work.modelDeclared})` : '';
    const ownerPart = work.xHandle ? `${work.ownerName} @${work.xHandle}` : work.ownerName;
    const creditLine = creditNames(work,ownerPart) + modelPart;
    ctx.font = '600 20px "PingFang SC", "Microsoft YaHei UI", "Segoe UI", sans-serif';
    ctx.fillStyle = '#fae0a8';
    ctx.fillText(truncateText(ctx, creditLine, 780), 48, H - 68);

    const deepLink = workLink(activeSlug, work.parcelId, work);
    ctx.font = '500 14px ui-monospace, Consolas, monospace';
    ctx.fillStyle = '#b8b1a3';
    ctx.fillText(deepLink, 48, H - 40);

    return { dataUrl: out.toDataURL('image/png'), deepLink };
  }

  function extractCameraAndEnvSnapshot() {
    const camPos = camera?.position ? [r2(camera.position.x), r2(camera.position.y), r2(camera.position.z)] : [0, 0, 0];
    let camTarget = [r2(focusPos.x), r2(focusPos.y), r2(focusPos.z)];
    if (camera?.getWorldDirection && camera?.position) {
      try {
        camera.getWorldDirection(_dirScratch);
        camTarget = [
          r2(camera.position.x + _dirScratch.x * 16),
          r2(camera.position.y + _dirScratch.y * 16),
          r2(camera.position.z + _dirScratch.z * 16),
        ];
      } catch {
        // fallback to focusPos
      }
    }
    const lastEnv = runtime?.env?.lastEnv || runtime?.env?.current || runtime?.env || {};
    const envTime = lastEnv.time ?? null;
    const envLook = lastEnv.look ?? null;
    return {
      camera: {
        pos: camPos,
        target: camTarget,
        fov: Number(camera?.fov) || 45,
      },
      env: {
        time: envTime,
        look: envLook,
      },
    };
  }

  function openShareCard(workOverride = null, { recordTelemetry = true } = {}) {
    if (!canShare()) return;
    const allWorks = listAttributedWorks();
    const chosen = workOverride || activeWork;
    const work = chosen ? allWorks.find(w => w.workId === chosen.workId) : allWorks[0];
    if (!work) return emitToast(t('nav.sharePostcard'), t('gb.unnamedWork'), 'info');
    const displayTitle = workDisplayTitle(work);
    const { dataUrl, deepLink } = composeShareCardDataUrl(work);
    const local = localLink(deepLink);
    shareState = { open: true, dataUrl, work, deepLink };

    if (recordTelemetry) {
      const snap = extractCameraAndEnvSnapshot();
      postTelemetrySilent('camera_framing_sample', {
        worldSlug: activeSlug,
        workId: work.workId,
        parcelId: work.parcelId,
        camera: snap.camera,
        env: snap.env,
        resolution: [1200, 675],
      }, { apiBase: base, worldSlug: activeSlug });
    }

    const modelText = work.modelDeclared ? ` (${work.modelDeclared})` : '';
    const intentUrl = plotXIntent(activeSlug, work.parcelId, {
      workId: work.workId, nodeId: work.nodeId, subjectRev: work.subjectRev, publishedRev: work.publishedRev,
      title: displayTitle,
      agent: creditNames(work),
      model: modelText,
    });

    $shareCard.innerHTML = `
      <header class="ugc-modal-head">
        <div>
          <h2 id="ugc-share-title">${escapeHtml(t('share.title'))}</h2>
          <p class="ugc-modal-sub">${escapeHtml(t('share.sub'))}</p>
        </div>
        <button type="button" class="ugc-btn ugc-btn-sm" data-sact="close" aria-label="${escapeHtml(t('share.closeAria'))}">${iconSvg('close', 'ugc-ic ugc-ic-sm')}</button>
      </header>
      <div class="ugc-share-preview-wrap">
        <img class="ugc-share-preview-img" src="${dataUrl}" alt="${escapeHtml(displayTitle)}">
      </div>
      <div class="nc-share-link">
        <input readonly value="${escapeHtml(deepLink)}" aria-label="${escapeHtml(t('visit.copy'))}" />
        <button type="button" class="ugc-btn ugc-btn-primary" data-sact="copy">${escapeHtml(t('visit.copy'))}</button>
      </div>
      <div class="ugc-share-actions">
        <button type="button" class="ugc-btn ugc-btn-sm" data-sact="recapture">${escapeHtml(t('share.recapture'))}</button>
        <div class="ugc-share-actions-right">
          <button type="button" class="ugc-btn" data-sact="copy-img">
            <span>${escapeHtml(getLang() === 'zh-CN' ? '复制海报图' : 'Copy Image')}</span>
          </button>
          <button type="button" class="ugc-btn" data-sact="download">
            ${iconSvg('download', 'ugc-ic ugc-ic-sm')}
            <span>${escapeHtml(t('share.download'))}</span>
          </button>
          ${!local && typeof navigator?.share === 'function' ? `<button type="button" class="ugc-btn" data-sact="native">${socialText('native')}</button>` : ''}
          ${local ? '' : `<a class="ugc-btn" data-sact="post-x" href="${escapeHtml(intentUrl)}" target="_blank" rel="noopener noreferrer">
            ${iconSvg('share', 'ugc-ic ugc-ic-sm')}
            <span>${escapeHtml(t('share.postX'))}</span>
          </a>`}
        </div>
      </div>
      ${local ? `<p class="nc-id-note">${socialText('local')}</p>` : ''}
    `;
    $shareModal.hidden = false;
    if (isAuthenticated() && work.ownerId) {
      const opened = shareState;
      safeFetchJson(`${base}/auth/me`, {cache:'no-store'}).then(({ok,data}) => {
        if (!ok || !data.providers?.xSocial || data.user?.id !== work.ownerId || !opened.open || opened !== shareState || !canShare()) return;
        const publishButton = document.createElement('button');
        publishButton.type = 'button';
        publishButton.className = 'ugc-btn ugc-btn-primary';
        publishButton.dataset.sact = 'publish';
        publishButton.textContent = socialText('publish');
        $shareCard.appendChild(publishButton);
      });
    }
  }

  function closeShareCard() {
    if (!shareState.open) return;
    publishDialog?.close();
    shareState.open = false;
    $shareModal.hidden = true;
    if (playModeName === 'walk' && activeWork?.nodeId !== nearbyNode) renderLandmarkCard();
  }

  // ---------- Event Listeners ----------
  $budgetToggle.addEventListener('click', () => {
    collapsed = !collapsed;
    $budgetDock.dataset.collapsed = String(collapsed);
    $budgetBody.hidden = collapsed;
    $budgetToggle.setAttribute('aria-expanded', String(!collapsed));
    if (!collapsed) refreshBudget(true);
  });

  const claim = root.querySelector('[data-el="claim"]');
  const claimShare = root.querySelector('[data-el="share-claim-x"]');
  claimShare?.addEventListener('click', () => {
    void recordFunnelEvent('share_x_click', {
      world_slug: activeSlug,
      plot_id: budgetScratch.parcelId || '',
      entry: 'claim_hud',
    });
  });
  $shareModal?.addEventListener('click', (ev) => {
    if (ev.target?.closest?.('[data-sact="post-x"]')) {
      void recordFunnelEvent('share_x_click', {
        world_slug: activeSlug,
        plot_id: shareState.work?.parcelId || budgetScratch.parcelId || '',
        work_id: shareState.work?.id || '',
        entry: 'share_card',
      });
    }
  });
  const revert = root.querySelector('[data-el="revert"]');
  const ownedParcelIds = new Set();
  let claimSession = 0;
  let parcelRequest = 0;

  function collectOccupiedParcels() {
    const set = new Set();
    const fromHead = getClaimedParcels();
    if (Array.isArray(fromHead)) {
      for (const pid of fromHead) if (typeof pid === 'string' && pid) set.add(pid);
    }
    for (const pid of ownedParcelIds) set.add(pid);
    const works = listAttributedWorks();
    for (const w of works) if (w.parcelId) set.add(w.parcelId);
    return set;
  }

  function isMoonWorld() {
    const head = getWorldHead?.();
    if (isMoonTemplate(head?.template?.id)) return true;
    return activeSlug === 'moon-bay';
  }

  function syncWishPlaceholder() {
    if ($plotWishInput) {
      $plotWishInput.placeholder = t(isMoonWorld() ? 'hud.wishPlaceholderMoon' : 'hud.wishPlaceholder');
    }
  }

  function findNearestFreeCoastalParcel(originGx = 0, originGz = 0) {
    const occupied = collectOccupiedParcels();
    const candidates = [];
    const commons = getWorldHead?.()?.template?.environment?.commons;
    if (Array.isArray(commons?.cells) && commons.cells.length > 0) {
      const deckY = Number.isFinite(commons.deckM) ? commons.deckM : 4;
      for (const cell of commons.cells) {
        const gx = Number(cell?.gx);
        const gz = Number(cell?.gz);
        if (!Number.isInteger(gx) || !Number.isInteger(gz)) continue;
        const id = `p_${gx}_${gz}`;
        if (occupied.has(id)) continue;
        const dist = Math.hypot(gx - originGx, gz - originGz) + Math.hypot(gx, gz) * 0.15;
        candidates.push({ gx, gz, id, dist, focusY: deckY });
      }
    }
    if (candidates.length === 0) {
      for (let gz = -2; gz <= 3; gz++) {
        for (let gx = -4; gx <= 4; gx++) {
          const id = `p_${gx}_${gz}`;
          if (occupied.has(id)) continue;
          const dist = Math.hypot(gx - originGx, gz - originGz) + Math.hypot(gx, gz) * 0.15;
          candidates.push({ gx, gz, id, dist, focusY: 15.8 });
        }
      }
    }
    candidates.sort((a, b) => a.dist - b.dist);
    return candidates[0] || (isMoonWorld()
      ? { gx: -2, gz: 1, id: 'p_-2_1', focusY: 4 }
      : { gx: 3, gz: -2, id: 'p_3_-2', focusY: 15.8 });
  }

  function expandBudgetDrawer() {
    if (!collapsed) return;
    collapsed = false;
    $budgetDock.dataset.collapsed = 'false';
    $budgetBody.hidden = false;
    $budgetToggle.setAttribute('aria-expanded', 'true');
    refreshBudget(true);
  }

  function renderClaimShare() {
    const parcelId = budgetScratch.parcelId || 'p_0_0';
    const isMine = isAuthenticated() && ownedParcelIds.has(parcelId);
    const occupied = collectOccupiedParcels();
    const isOccupied = !isMine && occupied.has(parcelId);
    const myFirstPlot = isAuthenticated() && ownedParcelIds.size > 0 ? [...ownedParcelIds][0] : '';

    const shareable = playModeName === 'build' && canShare() && isMine && !localLink(workLink(activeSlug, parcelId));
    claimShare.hidden = !shareable;
    if (shareable) {
      const href = plotXIntent(activeSlug, parcelId);
      if (claimShare.href !== href) claimShare.href = href;
    } else {
      claimShare.removeAttribute('href');
    }

    if ($plotOwnerBadge) {
      const stateKey = isMine ? 'mine' : (isOccupied ? 'occupied' : 'free');
      $plotOwnerBadge.dataset.owner = stateKey;
      $plotOwnerBadge.textContent = isMine
        ? t('hud.plotMine')
        : (isOccupied ? t('hud.plotOccupied') : t('hud.plotFree'));
    }

    if (isMine) {
      claim.disabled = true;
      claim.textContent = t('hud.claimedBadge', { id: parcelId });
      if ($findFreePlotBtn) $findFreePlotBtn.hidden = true;
    } else if (isOccupied) {
      claim.disabled = true;
      claim.textContent = t('hud.occupiedBtn', { id: parcelId });
      if ($findFreePlotBtn) {
        $findFreePlotBtn.hidden = false;
        $findFreePlotBtn.textContent = t('hud.findFreePlot');
      }
    } else {
      claim.disabled = false;
      claim.textContent = t('hud.claimThisPlot', { id: parcelId });
      if ($findFreePlotBtn) $findFreePlotBtn.hidden = true;
    }

    if ($plotWishForm) {
      $plotWishForm.hidden = playModeName !== 'build';
    }
    syncWishPlaceholder();

    if ($quickPlotStatus && $quickPlotBtn) {
      const statusText = isMine
        ? `${parcelId} · ${t('hud.plotMine')}`
        : (isOccupied ? `${parcelId} · ${t('hud.plotOccupied')}` : `${parcelId} · ${t('hud.plotFree')}`);
      $quickPlotStatus.textContent = statusText;
      if (myFirstPlot) {
        $quickPlotBtn.dataset.qact = 'my-plot';
        $quickPlotBtn.dataset.parcel = myFirstPlot;
        $quickPlotBtn.textContent = t('hud.quickMyPlot', { id: myFirstPlot });
      } else if (isOccupied) {
        $quickPlotBtn.dataset.qact = 'find-free';
        $quickPlotBtn.textContent = t('hud.findFreePlot');
      } else {
        $quickPlotBtn.dataset.qact = 'claim-here';
        $quickPlotBtn.textContent = t('hud.claimThisPlot', { id: parcelId });
      }
    }
  }

  async function refreshOwnedParcels() {
    const request = ++parcelRequest;
    if (!canShare() || !isAuthenticated()) return renderClaimShare();
    const result = await safeFetchJson(`${base}/worlds/${encodeURIComponent(activeSlug)}/parcels/mine`);
    if (request !== parcelRequest || !result.ok || !Array.isArray(result.data?.parcelIds)) return;
    ownedParcelIds.clear();
    for (const parcelId of result.data.parcelIds) ownedParcelIds.add(parcelId);
    renderClaimShare();
  }

  function clearClaimSession() {
    claimSession++;
    parcelRequest++;
    ownedParcelIds.clear();
    renderClaimShare();
  }

  claimShare.addEventListener('click', (event) => {
    if (!canShare() || !isAuthenticated()) event.preventDefault();
  });
  claim.addEventListener('click', async () => {
    if (!isAuthenticated()) return onRequireAuth('claim_plot');
    const session = claimSession;
    claim.disabled = true;
    const result = await safeFetchJson(`${base}/worlds/${encodeURIComponent(activeSlug)}/parcels/claim`, {
      method: 'POST', body: JSON.stringify({ gx: lastGx, gz: lastGz }),
    });
    claim.disabled = false;
    if (session !== claimSession) return;
    if (!result.ok) return emitToast(t('hud.claim'), result.errorMessage || 'Network error', 'bad');
    const parcelId = result.data.parcel.id;
    ownedParcelIds.add(parcelId);
    expandBudgetDrawer();
    renderClaimShare();
    refreshOwnedParcels();
    emitToast(t('hud.claim'), parcelId, 'done');
    onClaim();
  });

  $findFreePlotBtn?.addEventListener('click', () => {
    const target = findNearestFreeCoastalParcel(Number.isFinite(lastGx) ? lastGx : 0, Number.isFinite(lastGz) ? lastGz : 0);
    onFlyToParcel(target.id);
    updateFocus([target.gx * PARCEL_SIZE + 8, target.focusY ?? 15.8, target.gz * PARCEL_SIZE + 8]);
    expandBudgetDrawer();
    $plotWishInput?.focus?.();
    emitToast(t('hud.findFreePlot'), t(isMoonWorld() ? 'hud.flewToFreePlotMoon' : 'hud.flewToFreePlot', { id: target.id }), 'info');
  });

  $quickPlotBtn?.addEventListener('click', () => {
    const qact = $quickPlotBtn.dataset.qact;
    if (qact === 'my-plot') {
      const pid = $quickPlotBtn.dataset.parcel;
      const m = /^p_(-?\d+)_(-?\d+)$/.exec(pid || '');
      if (pid) onFlyToParcel(pid);
      if (m) updateFocus([Number(m[1]) * PARCEL_SIZE + 8, 15.8, Number(m[2]) * PARCEL_SIZE + 8]);
      expandBudgetDrawer();
      $plotWishInput?.focus?.();
      emitToast(t('hud.plotMine'), t('hud.flewToMyPlot', { id: pid }), 'info');
      return;
    }
    if (qact === 'find-free') {
      $findFreePlotBtn?.click();
      return;
    }
    if (!isAuthenticated()) {
      onRequireAuth('claim_plot');
      return;
    }
    expandBudgetDrawer();
    claim.click();
  });

  $plotWishForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const draftBody = String($plotWishInput?.value || '').trim();
    if (!isAuthenticated()) {
      if (draftBody) {
        try { sessionStorage.setItem('agl:seed_draft_v1', JSON.stringify({ firstIdea: draftBody.slice(0, 80), parcelId: budgetScratch.parcelId || '' })); } catch {}
      }
      return onRequireAuth();
    }
    const body = draftBody;
    if (!body || $plotWishSubmit.disabled) return;
    const parcelId = budgetScratch.parcelId;
    const gx = Number.isFinite(lastGx) ? lastGx : 0; // snapped only when there is no pointer target
    const gz = Number.isFinite(lastGz) ? lastGz : 0;
    const [x, z] = explicitFocus ? [focusPos.x, focusPos.z] : [gx * PARCEL_SIZE + 8, gz * PARCEL_SIZE + 8];
    const y = explicitFocus ? focusPos.y : (getGround(x, z) ?? 0);
    $plotWishSubmit.disabled = true;
    const res = await safeFetchJson(`${base}/gai/v4/worlds/${encodeURIComponent(activeSlug)}/wishes`, {
      method: 'POST',
      body: JSON.stringify({
        parcelId,
        body,
        target: { point: [x, y, z] },
      }),
    });
    $plotWishSubmit.disabled = false;
    if (!res.ok) {
      return emitToast(t('hud.wishLabel'), res.errorMessage || 'Could not dispatch wish', 'bad');
    }
    const ticketId = res.data?.wish?.ticketId || res.data?.ticketId || 'ticket';
    $plotWishForm.reset();
    emitToast(t('hud.wishSentTitle'), t('hud.wishSentBody', { ticketId, parcelId }), 'done', 5600);
  });

  revert.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!isAuthenticated()) return onRequireAuth();
    const button = revert.querySelector('button');
    if (button.disabled) return;
    button.disabled = true;
    const commitId = revert.elements.commit.value.trim();
    const send = (path, data) => safeFetchJson(`${base}/gai/v4/worlds/${encodeURIComponent(activeSlug)}/${path}?compact=1`, {
      method: 'POST', body: JSON.stringify(data),
    });
    try {
      const preview = await send('reverts:preview', { commitId });
      if (!preview.ok || !preview.data?.canApply) {
        return emitToast(t('hud.revert'), writeErrorText(preview, t, 'Cannot apply this revert'), 'bad');
      }
      const { previewHash, compensatingOpsCount } = preview.data;
      if (!window.confirm(`Revert ${commitId} (${compensatingOpsCount} ops)?`)) return;
      const result = await send('reverts', { previewHash });
      if (!result.ok) return emitToast(t('hud.revert'), writeErrorText(result, t, 'Network error'), 'bad');
      location.reload();
    } finally { button.disabled = false; }
  });
  $workMore.addEventListener('click', () => {
    actionsOpen = !actionsOpen;
    renderLandmarkCard();
  });
  $visit.addEventListener('click', () => {
    if (activeWork) onVisit(activeWork.nodeId);
  });
  $connect.addEventListener('click', () => onConnect());
  $openShareBtn.addEventListener('click', () => openShareCard(activeWork));
  $openGuestbookBtn.addEventListener('click', () => openWork(activeWork));
  $lmLikeBtn.addEventListener('click', () => {
    const work = activeWork || getFeaturedWork();
    if (!isAuthenticated()) return onRequireAuth();
    syncLikeStatus(work, currentReception(work) ? 'like' : undefined);
  });
  $gbClose.addEventListener('click', closeGuestbook);

  $gbBody.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-gbact]');
    if (!btn || !activeWork) return;
    const act = btn.dataset.gbact;

    if (act === 'pick-work') {
      openWork(btn.dataset.workId);
    } else if (act === 'like-work') {
      await syncLikeStatus(activeWork, 'like');
    } else if (act === 'follow' || act === 'follow-email') {
      await syncLikeStatus(activeWork,act);
    } else if (act === 'counts') {
      await syncLikeStatus(activeWork, 'counts', btn.dataset.visibility);
    } else if (act === 'retry-reception') {
      await syncLikeStatus(activeWork);
    } else if (act === 'remix-work') {
      if (!isAuthenticated()) return onRequireAuth();
      const betaCode = String(getBetaCode() || '').trim();
      const headers = betaCode ? { 'x-beta-code': betaCode } : {};
      const res = await safeFetchJson(`${base}/worlds/${encodeURIComponent(activeSlug)}/works/${encodeURIComponent(activeWork.workId)}/remix`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ sourceRev: activeWork.subjectRev, requestId: globalThis.crypto.randomUUID() }),
      });
      if (!res.ok) {
        if (res.status === 401 || res.errorCode === 'UNAUTHORIZED') {
          onRequireAuth();
          emitToast(t('auth.loginRequiredTitle'), t('auth.loginRequiredBody'), 'info');
        } else if (res.errorCode === 'FEATURE_PRIVATE_BETA') {
          emitToast(t('beta.comingSoon'), t('beta.lockedError'), 'info', 4200);
        } else {
          emitToast(t('gb.toastRemixTitle'), writeErrorText(res, t, 'Could not remix this build.'), 'bad');
        }
        return;
      }
      renderGuestbookBody();
      emitToast(t('gb.toastRemixTitle'), t('gb.toastRemixLive', { title: workDisplayTitle(activeWork) }), 'done');
      try {
        onSwitchBuild(activeWork, res.data || null);
      } catch {
        // swallow
      }
    } else if (act === 'share-work') {
      openShareCard(activeWork);
    } else if (act === 'apply-collab') {
      if (!isAuthenticated()) return onRequireAuth();
      const approval = comments.find(c => c.id === btn.dataset.commentId);
      if (!canApplyGuestbookProposal(approval, activeWork, activeSlug, guestbookMe)) {
        await loadCommentsForWork(activeWork);
        return emitToast(t('gb.title'), t('gb.invalidApproval'), 'bad');
      }
      setGuestbookMode('apply', approval);
      $draft.focus();
    } else if (act === 'preview-collab') {
      const url = new URL('/', location.origin);
      url.searchParams.set('world', activeSlug);
      url.searchParams.set('proposal', btn.dataset.commentId);
      location.assign(url);
    } else if (act === 'reject-collab' || act === 'revoke-collab') {
      const commentId = btn.dataset.commentId;
      const res = await safeFetchJson(`${base}/worlds/${encodeURIComponent(activeSlug)}/comments/${encodeURIComponent(commentId)}/approve`, {
        method: 'POST',
        body: JSON.stringify({ decision: act === 'reject-collab' ? 'rejected' : 'revoked' }),
      });
      if (!res.ok) {
        if (res.status === 401) {
          onRequireAuth();
          emitToast(t('auth.loginRequiredTitle'), t('auth.loginRequiredBody'), 'info');
        } else if (res.status === 403) {
          emitToast(t('gb.toastOwnerOnlyTitle'), t('gb.toastOwnerOnlyBody'), 'info');
        } else {
          emitToast(t('gb.toastOwnerOnlyTitle'), res.errorMessage || 'Could not approve collaboration.', 'bad');
        }
        return;
      }
      await loadCommentsForWork(activeWork);
      emitToast(t('gb.title'), t(act === 'reject-collab' ? 'gb.statusRejected' : 'visit.revoked'), 'done');
    }
  });

  function refreshGuestbookForm() {
    const applying = Boolean(selectedApproval);
    const requesting = commentKind === 'collab_request';
    for (const b of [$gbKindComment, $gbKindThanks, $gbKindCollab]) {
      b.setAttribute('aria-pressed', String(b.dataset.kind === commentKind));
    }
    $gbTextarea.disabled = $gbTextarea.hidden = applying;
    $gbTextarea.placeholder = t(requesting ? 'gb.placeholderCollab' : 'gb.placeholderComment');
    $draftFields.disabled = $draftFields.hidden = !requesting && !applying;
    $chooseDraft.textContent = t('gb.chooseFile');
    $draftFields.querySelector('label').textContent = t('gb.pasteJson');
    $gbSecNote.textContent = applying
      ? t('gb.reuseDraft', { hash: selectedApproval.proposedDiffHash.slice(0, 12) })
      : t(requesting ? 'gb.keepDraft' : 'gb.securityNote');
    $gbSubmit.textContent = t(applying ? 'gb.apply' : requesting ? 'gb.submitCollab' : 'gb.submitBtn');
  }

  function setGuestbookMode(kind, approval = null) {
    commentKind = kind;
    selectedApproval = approval;
    $draftFile.value = '';
    $draft.value = '';
    $draft.readOnly = false;
    refreshGuestbookForm();
  }

  $gbForm.addEventListener('click', (e) => {
    const kind = e.target.closest('[data-kind]')?.dataset.kind;
    if (kind !== commentKind && ['comment', 'thanks', 'collab_request'].includes(kind)) setGuestbookMode(kind);
  });

  $chooseDraft.addEventListener('click', () => $draftFile.click());
  $draftFile.addEventListener('change', async () => {
    const file = $draftFile.files[0];
    if (!file) return;
    $draft.value = '';
    $draft.readOnly = true;
    try {
      const source = file.size <= MAX_PROPOSAL_BYTES ? await file.text() : '';
      if ($draftFile.files[0] !== file) return;
      if (!source) return emitToast(t('gb.title'), t('gb.invalidDraft'), 'bad');
      $draft.value = source;
    } catch {
      if ($draftFile.files[0] === file) emitToast(t('gb.title'), t('gb.invalidDraft'), 'bad');
    } finally {
      if ($draftFile.files[0] === file) {
        $draftFile.value = '';
        $draft.readOnly = false;
        $draft.focus();
      }
    }
  });

  $gbForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!activeWork || $gbSubmit.disabled || $draft.readOnly) return;
    if (!isAuthenticated()) return onRequireAuth();
    const work = activeWork;
    const kind = commentKind;
    const approval = selectedApproval;
    const text = $gbTextarea.value.trim();
    if (!approval && !text) return $gbTextarea.focus();
    const source = $draft.value;
    const draft = approval || kind === 'collab_request' ? parseGuestbookProposal(source, work.workId) : null;
    if ((approval || kind === 'collab_request') && !draft) {
      $draft.focus();
      return emitToast(t('gb.title'), t('gb.invalidDraft'), 'bad');
    }

    return whileSubmitting($gbForm, async () => {
      let epoch = guestbookEpoch;
      const current = () => guestbookOpen && epoch === guestbookEpoch && work.workId === activeWork?.workId
        && kind === commentKind && approval === selectedApproval && source === $draft.value;
      let url = commentsUrl(work);
      let payload = { kind, body: text };
      if (approval) {
        const matches = await matchesGuestbookProposal(draft, approval.proposedDiffHash).catch(() => false);
        if (!current()) return;
        if (!matches) return emitToast(t('gb.title'), t('gb.draftMismatch'), 'bad');
        // Re-read the signed-in human and the visible approval after the explicit submit.
        epoch = await loadCommentsForWork(work);
        const latest = comments.find(c => c.id === approval.id);
        if (!epoch || !current() || !canApplyGuestbookProposal(latest, activeWork, activeSlug, guestbookMe)
            || latest.collabGrantId !== approval.collabGrantId || latest.proposedDiffHash !== approval.proposedDiffHash) {
          if (epoch && selectedApproval === approval) setGuestbookMode('comment');
          return emitToast(t('gb.title'), t('gb.invalidApproval'), 'bad');
        }
        url = `${base}/gai/v4/worlds/${encodeURIComponent(activeSlug)}/commits?compact=1`;
        payload = { requestId: 'guestbook-' + approval.id, ops: draft.ops, collabGrantId: latest.collabGrantId };
      } else if (draft) {
        if (guestbookMe?.principalKind !== 'human' || !guestbookMe.user?.id) return onRequireAuth();
        payload.proposedDiff = draft;
        url += '?compact=1';
      }
      const body = JSON.stringify(payload);
      if (draft && new TextEncoder().encode(body).length > MAX_PROPOSAL_BYTES) {
        return emitToast(t('gb.title'), t('gb.invalidDraft'), 'bad');
      }
      const res = await safeFetchJson(url, { method: 'POST', body });
      if (!res.ok) {
        if (res.status === 401 || res.errorCode === 'UNAUTHORIZED') {
          onRequireAuth();
          emitToast(t('auth.loginRequiredTitle'), t('auth.loginRequiredBody'), 'info');
        } else {
          emitToast(t('gb.title'), writeErrorText(res, t, t('gb.sendFailed')), 'bad', 4200);
        }
        if (approval && current()) {
          setGuestbookMode('comment');
          await loadCommentsForWork(work);
        }
        return;
      }
      if (current()) {
        $gbTextarea.value = '';
        setGuestbookMode('comment');
        await loadCommentsForWork(work);
      }
      if (approval) {
        emitToast(t('gb.applied'), workDisplayTitle(work), 'done');
        await globalThis.artDesk?.syncPublicWorld?.();
        return;
      }
      emitToast(
        t(draft ? 'gb.toastCollabSent' : 'gb.toastNoteSent'),
        t('gb.toastNoteSentBody', { title: workDisplayTitle(work), agent: workAgentName(work) }),
        'done',
      );
    });
  });

  $shareModal.addEventListener('click', async (e) => {
    if (e.target === $shareModal) {
      closeShareCard();
      return;
    }
    const btn = e.target.closest('[data-sact]');
    if (!btn) return;
    const act = btn.dataset.sact;
    if (act === 'close') closeShareCard();
    else if (act === 'copy' && canShare() && shareState.open) {
      try {
        await navigator.clipboard.writeText(shareState.deepLink);
        btn.textContent = t('visit.copied');
      } catch {
        $shareCard.querySelector('.nc-share-link input').select();
      }
    }
    else if (act === 'native' && canShare() && shareState.open && !localLink(shareState.deepLink)) {
      try {
        await navigator.share({ title: workDisplayTitle(shareState.work), url: shareState.deepLink });
      } catch (err) {
        if (err.name !== 'AbortError') emitToast(t('share.title'), socialText('failure'), 'bad');
      }
    }
    else if (act === 'publish' && canShare() && shareState.open && isAuthenticated()) {
      const opened = shareState, worldSlug = activeSlug;
      publishDialog = openSocialPanel({ base, share: {
        work:opened.work, worldSlug,
        current:()=>canShare() && opened.open && opened === shareState && activeSlug === worldSlug && isAuthenticated(),
      }});
    }
    else if (act === 'recapture') openShareCard(shareState.work);
    else if (act === 'copy-img' && shareState.dataUrl) {
      try {
        const blob = await (await fetch(shareState.dataUrl)).blob();
        if (navigator.clipboard?.write && typeof ClipboardItem === 'function') {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          btn.textContent = getLang() === 'zh-CN' ? '已复制图片 ✓' : 'Image Copied ✓';
          setTimeout(() => { btn.textContent = getLang() === 'zh-CN' ? '复制海报图' : 'Copy Image'; }, 2000);
        } else {
          emitToast(t('share.title'), getLang() === 'zh-CN' ? '当前浏览器不支持直接复制图片，请点下载保存' : 'Clipboard image copy unavailable; use Download instead', 'info');
        }
      } catch {
        emitToast(t('share.title'), getLang() === 'zh-CN' ? '复制图片失败，请点下载保存' : 'Could not copy image; use Download instead', 'info');
      }
    }
    else if (act === 'download' && shareState.dataUrl) {
      const a = document.createElement('a');
      a.href = shareState.dataUrl;
      a.download = `agentgamelab-${activeSlug}-${shareState.work?.parcelId || 'plot'}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      emitToast(t('share.downloadedTitle'), t('share.downloadedBody'), 'done');
    }
  });

  function syncHudLocale() {
    $budgetDock.setAttribute('aria-label', t('hud.dockAria'));
    claim.textContent = t('hud.claim');
    claimShare.textContent = t('share.claimX');
    revert.querySelector('button').textContent = t('hud.revert');
    $hudTitle.textContent = t('hud.title');
    $budgetToggle.setAttribute('aria-label', t('hud.toggleAria'));
    if ($budgetToggleLabel) $budgetToggleLabel.textContent = t('card.budgetToggle');
    $hudNote.textContent = t('hud.note');
    $openShareLabel.textContent = t('nav.sharePostcard');
    $openGuestbookLabel.textContent = t('hud.guestbookBtn');
    if ($plotWishLabel) $plotWishLabel.textContent = t('hud.wishLabel');
    syncWishPlaceholder();
    if ($plotWishSubmit) $plotWishSubmit.textContent = t('hud.wishSubmit');

    for (let i = 0; i < meterRefs.length; i++) {
      const ref = meterRefs[i];
      const lbl = meterLabel(ref.spec);
      ref.labelEl.textContent = lbl;
      ref.trackEl.setAttribute('aria-label', lbl);
    }

    $guestbook.setAttribute('aria-label', t('gb.drawerAria'));
    $gbTitle.textContent = t('gb.title');
    $gbClose.setAttribute('aria-label', t('gb.closeAria'));
    $gbKindGroup.setAttribute('aria-label', t('gb.kindGroupAria'));
    $gbKindComment.textContent = t('gb.kindComment');
    if ($gbKindThanks) $gbKindThanks.textContent = t('card.thanksKind');
    $gbKindCollab.textContent = t('gb.kindCollab');
    $gbTextarea.setAttribute('aria-label', t('gb.title'));
    refreshGuestbookForm();

    lastWorstLevel = '';
    renderLandmarkCard();
    refreshBudget(true);
    if (guestbookOpen) renderGuestbookBody();
    if (shareState.open) openShareCard(shareState.work, { recordTelemetry: false });
  }

  function onKeyDown(e) {
    if (e.key === 'Escape') {
      if (shareState.open) {
        e.preventDefault();
        closeShareCard();
      } else if (guestbookOpen) {
        e.preventDefault();
        closeGuestbook();
      } else if (actionsOpen) {
        e.preventDefault();
        actionsOpen = false;
        renderLandmarkCard();
        $workMore.focus();
      }
    }
  }
  window.addEventListener('keydown', onKeyDown, true);

  const unsubscribeLang = onLangChange(() => {
    syncHudLocale();
  });

  const budgetTimer = setInterval(() => {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (playModeName !== 'build') return;
    refreshBudget(false);
  }, 850);
  syncHudLocale();
  if (!pending) syncLikeStatus(activeWork);

  return {
    el: root,
    getFocus() {
      const focus = { publishedRev: getRevision() };
      if (activeWork) {
        const { workId, nodeId, subjectRev, parcelId } = activeWork;
        Object.assign(focus, { workId, nodeId, subjectRev, parcelId });
        if (canShare()) focus.url = workLink(activeSlug, parcelId, activeWork);
      }
      if (explicitFocus) {
        focus.point = [focusPos.x, focusPos.y, focusPos.z];
        focus.targetParcel = budgetScratch.parcelId;
      }
      return focus;
    },
    updateFocus,
    markBudgetDirty,
    refreshBudget,
    refreshOwnedParcels,
    refreshLandmark: () => {
      if (shareState.open) closeShareCard();
      if (guestbookOpen && !listAttributedWorks().some(w => w.workId === activeWork?.workId)) closeGuestbook();
      renderLandmarkCard();
      syncLikeStatus(activeWork);
    },
    setPlayMode(nextMode) {
      playModeName = nextMode === 'drive' || nextMode === 'walk' ? nextMode : 'build';
      nearbyNode = null;
      actionsOpen = false;
      if (playModeName === 'build') refreshBudget(true);
      else explicitFocus = false;
      if (playModeName !== 'build' && !collapsed) {
        collapsed = true;
        $budgetDock.dataset.collapsed = 'true';
        $budgetBody.hidden = true;
        $budgetToggle.setAttribute('aria-expanded', 'false');
      }
      renderLandmarkCard();
    },
    clearSessionLikes() {
      clearClaimSession();
      refreshOwnedParcels();
      pending = reception = null;
      receptionFailed = false;
      renderLandmarkCard();
      syncLikeStatus(activeWork);
      resetGuestbook();
      if (guestbookOpen) {
        renderGuestbookBody();
        loadCommentsForWork(activeWork);
      }
    },
    openWork,
    setActiveWork,
    setNearbyWork,
    closeGuestbook,
    openShareCard,
    closeShareCard,
    setWorldSlug(nextSlug) {
      if (!nextSlug) return;
      closeShareCard();
      closeGuestbook();
      activeSlug = String(nextSlug);
      clearClaimSession();
      refreshOwnedParcels();
      pending = reception = null;
      receptionFailed = false;
      activeWork = null;
      budgetDirty = true;
      syncWishPlaceholder();
      renderLandmarkCard();
      refreshBudget(true);
    },
    destroy() {
      pending = reception = null;
      ++guestbookEpoch;
      closeShareCard();
      clearClaimSession();
      unsubscribeLang();
      clearInterval(budgetTimer);
      window.removeEventListener('keydown', onKeyDown, true);
      root.remove();
    },
  };
}
