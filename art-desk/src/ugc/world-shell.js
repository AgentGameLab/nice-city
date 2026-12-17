import { isMoonTemplate } from '../../tools/wishdesk-contract.mjs';
// Nice City · AgentGameLab Open UGC Shell
// Single-row minimal topbar + Blurred-Sunset Arrival & X OAuth 2.0 PKCE Welcome Card +
// Private Beta Teaser/Waitlist/Invite gate + Plaza & Discovery Drawer +
// Human review and verified exchange are distinct states.
import { mountAgentPairing } from './agent-pairing.js';
import { worldPrompt, resolveWorkLink } from './work-link.js';
import { msg } from './fluent.js';
import { mountLiveMap, mapLabels } from './live-map.js';
import { getLang, setLang, onLangChange, t, resolveText } from './i18n.js';
import { safeFetchJson, whileSubmitting } from './request.js';
import { createSeedApplyCard, guestStayBucket } from './seed-apply-card.js';
import { conflictsWithPublicAccess } from './world-scene.js';
import { openSocialPanel, takeSocialReturn, visitLink, milestoneList } from './social-panel.js';
import { socialText, soloCredit } from './social-text.js';
import { mountWorldHandbook } from './world-handbook.js';

const CONSENT_VERSION = 'v4.0-2026-04';
const AGENT_PROFILE_KEY = 'agl:agentProfile';
const WELCOME_SEEN_KEY = 'agl:niceCityWelcomeSeen';
const WARDROBE_KEY_PREFIX = 'agl:wardrobe:';

export function takeInviteFragment(location, history) {
  if (!location?.hash?.startsWith('#invite=')) return '';
  const code = new URLSearchParams(location.hash.slice(1)).get('invite')?.trim() || '';
  history.replaceState(history.state, '', location.pathname + location.search);
  return code;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function worldTemplateChoices(features) {
  if (features.selfServeWorlds !== true || !Array.isArray(features.worldTemplates)) return [];
  return features.worldTemplates.filter(t =>
    (t?.id === 'moon-bay@2' && t.version === 2) ||
    ([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].includes(t?.version) && t.id === 'polite-coast@' + t.version)
  ).map(({ id, version }) => ({ template: id, version }));
}

function safeXHandle(handle) {
  const clean = String(handle ?? '').replace(/^@+/, '').trim();
  return /^[a-zA-Z0-9_]{1,20}$/.test(clean) ? clean : '';
}

function loadSavedAgentProfile() {
  try {
    if (typeof localStorage === 'undefined') return { agentName: '', persona: '' };
    const raw = localStorage.getItem(AGENT_PROFILE_KEY);
    if (!raw) return { agentName: '', persona: '' };
    const parsed = JSON.parse(raw);
    return {
      agentName: typeof parsed?.agentName === 'string' ? parsed.agentName.slice(0, 40) : '',
      persona: typeof parsed?.persona === 'string' ? parsed.persona.slice(0, 140) : '',
    };
  } catch {
    return { agentName: '', persona: '' };
  }
}

function saveAgentProfile(profile) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(AGENT_PROFILE_KEY, JSON.stringify({
      agentName: String(profile?.agentName || '').slice(0, 40),
      persona: String(profile?.persona || '').slice(0, 140),
    }));
  } catch {
    // ignore storage errors
  }
}

function iconSvg(kind, cls = 'ugc-ic') {
  const paths = {
    bolt: '<path d="M13 2L4.5 13h6L9.5 22 19.5 11h-6L13 2z"/>',
    chevron: '<path d="M6 9l6 6 6-6"/>',
    close: '<path d="M18 6L6 18M6 6l12 12"/>',
    shield: '<path d="M12 3l7 3v5c0 4.5-3 8.2-7 9.5C8 19.2 5 15.5 5 11V6l7-3z"/><path d="M9.5 12.2l1.7 1.7 3.5-3.6"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    check: '<path d="M5 13l4 4L19 7"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    fork: '<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="12" cy="18" r="2.5"/><path d="M6 8.5v2a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3v-2M12 13.5v2"/>',
    users: '<circle cx="9" cy="8" r="3"/><path d="M3 19a6 6 0 0 1 12 0"/><circle cx="17" cy="9" r="2.2"/><path d="M16 14.5a4.5 4.5 0 0 1 5 4.5"/>',
    more: '<circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
    camera: '<path d="M4 7h3l2-2h6l2 2h3a1.5 1.5 0 0 1 1.5 1.5v10A1.5 1.5 0 0 1 20 20H4a1.5 1.5 0 0 1-1.5-1.5v-10A1.5 1.5 0 0 1 4 7z"/><circle cx="12" cy="13.5" r="3.5"/>',
    x: '<path d="M4 4l6.8 8.3L4.4 20h2.2l5.2-6 4.4 6H20l-7.1-8.8L19 4h-2.2l-4.8 5.5L8 4H4z" fill="currentColor" stroke="none"/>',
    pin: '<path d="M12 21s-6-5.2-6-10a6 6 0 1 1 12 0c0 4.8-6 10-6 10z"/><circle cx="12" cy="11" r="2.2"/>',
    bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.7.5 1 1.2 1 2.1h5c0-.9.3-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
    hanger: '<path d="M12 7a2 2 0 1 0-2-2"/><path d="M12 7v2.2l8.2 5.1a1.5 1.5 0 0 1-.8 2.7H4.6a1.5 1.5 0 0 1-.8-2.7L12 9.2"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.1 0l2.1-2.1a5 5 0 0 0-7.1-7.1L10.8 5"/><path d="M14 11a5 5 0 0 0-7.1 0l-2.1 2.1a5 5 0 0 0 7.1 7.1l1.3-1.3"/>',
    sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z"/>',
    acc_cap: '<path d="M5 14a7 7 0 0 1 14 0H5z"/><path d="M4 14h17.5a1.5 1.5 0 0 1 0 3H14"/><circle cx="12" cy="7" r="1"/>',
    acc_headphones: '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="13" width="3.5" height="6" rx="1.5"/><rect x="17.5" y="13" width="3.5" height="6" rx="1.5"/>',
    acc_visor: '<rect x="3" y="9" width="18" height="7" rx="2.5"/><path d="M7 12.5h3.5M13.5 12.5H17"/>',
    acc_ramen: '<path d="M4 12h16a8 8 0 0 1-16 0z"/><path d="M9 20h6M7 9c0-1.5 1-2.5 1-4M12 9c0-1.5 1-2.5 1-4M16 6l4-2"/>',
    acc_jetpack: '<rect x="6" y="6" width="5" height="11" rx="2.5"/><rect x="13" y="6" width="5" height="11" rx="2.5"/><path d="M11 10h2M11 14h2M7.5 17l1 3.5 1-3.5M14.5 17l1 3.5 1-3.5"/>',
    acc_cube: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>',
    acc_beanie: '<path d="M5 15a7 7 0 0 1 14 0v2H5v-2z"/><rect x="4" y="15" width="16" height="3.5" rx="1.5"/><circle cx="12" cy="6.5" r="1.8"/>',
    acc_sunglasses: '<rect x="3" y="10" width="7.5" height="5.5" rx="2"/><rect x="13.5" y="10" width="7.5" height="5.5" rx="2"/><path d="M10.5 12h3M3 11.5L1.5 10M21 11.5L22.5 10"/>',
    acc_bucket: '<path d="M6.5 14l1.5-6h8l1.5 6"/><path d="M3 14.5c3 2.5 15 2.5 18 0"/>',
    acc_crown: '<path d="M4 17l1.5-9 4.5 4 2-5 2 5 4.5-4L20 17H4z"/><path d="M4 19.5h16"/>',
    acc_ears: '<path d="M5 16V7l4.5 4.5h5L19 7v9"/><path d="M7 16a5 5 0 0 1 10 0"/>',
    acc_halo: '<ellipse cx="12" cy="8.5" rx="7.5" ry="2.6"/><path d="M7 15.5a5 5 0 0 1 10 0"/>',
    acc_surf: '<path d="M6 18C9 9 14 5 18.5 5.5 19 10 15 15 6 18z"/><path d="M8.5 15.5l7-7"/>',
  };
  return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${paths[kind] || ''}</svg>`;
}

function createBaselineState(currentWorldSlug) {
  return {
    head: {
      worldId: 'w_polite_coast',
      slug: currentWorldSlug || 'polite-coast',
      name: 'Nice City',
      publishedRev: 1,
      onlineAgents: 0,
      milestones: {
        litPlots: 8,
        totalPlots: 64,
        nextUnlock: {
          en: 'Sunset Neon Night Market',
          'zh-CN': '海岸霓虹夜市',
          ja: '夕焼けネオン夜市',
        },
      },
    },
    worlds: [
      {
        slug: 'polite-coast',
        name: 'Nice City',
        visibility: 'open',
        dataLicenseTier: 'open_trainable',
        description: {
          en: 'The opposite of Vice City — 64 polite 16m×16m coastal plots where driving, neon ramps, and landmarks grow live.',
          'zh-CN': '罪恶都市的反面——64 块 16m×16m 落日海滨礼貌地块，飙车、霓虹跳台与地标实时生长。',
          ja: 'Vice City の真逆——64の 16m×16m 海辺区画でドライブ、ネオンジャンプ台、ランドマークが成長する街。',
        },
        milestones: {
          litPlots: 8,
          totalPlots: 64,
          nextUnlock: {
            en: 'Sunset Neon Night Market',
            'zh-CN': '海岸霓虹夜市',
            ja: '夕焼けネオン夜市',
          },
        },
      },
    ],
  };
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function formatNextUnlock(u) {
  if (!u) return '';
  if (typeof u === 'string') return u;
  if (typeof u === 'object') {
    if ('en' in u || 'zh-CN' in u || 'zh' in u || 'ja' in u) {
      return resolveText(u);
    }
    const labelRaw = u.titleI18n || u.labelI18n || u.title || u.label || u.name || u.unlock || '';
    const label = resolveText(labelRaw);
    const target = Number(u.plots ?? u.targetPlots ?? u.at ?? u.target);
    if (label && Number.isFinite(target) && target > 0) return t('shell.nextUnlockPlot', { label, target });
    if (label) return label;
    if (Number.isFinite(target) && target > 0) return t('shell.nextUnlockMilestone', { target });
  }
  return '';
}

function displayWorldName(rawName, slug) {
  const resolved = resolveText(rawName);
  if (slug === 'polite-coast' && (!resolved || /agent city|polite coast/i.test(resolved))) {
    return 'Nice City';
  }
  return resolved || slug || 'Nice City';
}

function normalizeWorld(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const visibility = raw.mode || raw.visibility || raw.tier || (raw.data_license_tier === 'open_trainable' ? 'open' : 'private');
  const rawMs = raw.milestones && typeof raw.milestones === 'object' ? raw.milestones : {};
  const slug = raw.slug || raw.id || 'polite-coast';
  return {
    slug,
    ownerId: raw.ownerId,
    official: raw.official === true,
    firstMoon: raw.firstMoon === true,
    template: raw.template,
    publishedRev: raw.publishedRev ?? raw.published_rev ?? 1,
    name: displayWorldName(raw.nameI18n || raw.titleI18n || raw.name || raw.title, slug),
    nameI18n: raw.nameI18n || raw.titleI18n,
    visibility,
    dataLicenseTier: raw.dataLicenseTier || raw.data_license_tier || (visibility === 'open' ? 'open_trainable' : 'private_process_telemetry'),
    description: raw.descriptionI18n || raw.description || raw.blurb || '',
    milestones: {
      litPlots: rawMs.litPlots ?? raw.litPlots ?? raw.lit_plots ?? 0,
      totalPlots: rawMs.totalPlots ?? raw.totalPlots ?? raw.total_plots ?? (visibility === 'open' ? 64 : 16),
      nextUnlock: rawMs.nextUnlock ?? raw.nextUnlock ?? raw.next_unlock ?? '',
    },
    publishedAt: raw.publishedAt || raw.updatedAt || '',
    inviteCode: raw.inviteCode || raw.invite_code || '',
  };
}

const channels = { new:'fact-newWorks', likes:'fact-byLikes', players:'fact-byPlayers', returns:'fact-byReturns' };

export function discoveryView(data, channel) {
  const label = key => escapeHtml(msg(getLang(), key));
  const rows = data[channel].filter(item => {
    if (!item?.workId) return false;
    if (channel === 'new') return true;
    if (!Number.isSafeInteger(item.rank) || item.rank <= 0) return false;
    if (channel === 'returns') return true;
    return Number.isSafeInteger(item[channel]) && item[channel] >= (channel === 'players' ? 5 : 1);
  });
  const itemHtml = work => {
    let value = '';
    // Never derive a rank, rate or hidden count from other fields.
    if (channel !== 'new') value = '#' + work.rank;
    const owners = [work.ownerName,soloCredit(work) ? null : resolveText(work.agentNameI18n) || work.agentName || work.agentId]
      .filter(Boolean).map(v => `<bdi>${escapeHtml(v)}</bdi>`).join(' × ');
    return `<li class="nc-discovery-work">
      <div class="nc-discovery-name">
        <strong><bdi>${escapeHtml(resolveText(work.titleI18n) || work.title || work.workId)}</bdi></strong>
        <small>${owners}</small>
      </div>
      ${visitLink(data.worldSlug, work)}
      <div class="nc-discovery-meta">
        ${value ? `<span class="ugc-tabular">${value}</span>` : ''}
      </div>
    </li>`;
  };
  return `<section class="nc-discovery">
    <div class="nc-discovery-channels" role="group" aria-label="${label('fact-discovery')}">
      ${Object.entries(channels).map(([id, key]) => `<button type="button" class="ugc-tab-btn" data-act="channel" data-channel="${id}" aria-pressed="${id === channel}">${label(key)}</button>`).join('')}
    </div>
    <p class="nc-id-note">${label('fact-discoveryNote')}</p>
    ${rows.length ? `<ul>${rows.map(itemHtml).join('')}</ul>` : `<p class="nc-id-note">${label('fact-discoverEmpty')}</p>`}
    <button type="button" class="ugc-btn ugc-btn-sm" data-act="reload-discovery">${label('fact-refresh')}</button>
  </section>`;
}

function langShortLabel(lang) {
  if (lang === 'zh-CN') return '中';
  if (lang === 'ja') return '日';
  return 'EN';
}

function nextLang(lang) {
  const order = ['en', 'zh-CN', 'ja'];
  const idx = order.indexOf(lang);
  return order[(idx + 1) % order.length];
}

/** Reuse a first-entry scene prefetch only when this head read succeeded and
 * still names the same open world, template and revision the catalogue did. */
export function keepScenePrefetch(early, headRes, world) {
  const head = headRes?.ok && !headRes.notModified && headRes.data;
  const live = head && typeof head === 'object' ? head.world || head : null;
  const tpl = w => w?.template?.id ?? null;
  return !!(early && live && world) && live.slug === early.slug && world.slug === early.slug
    && live.publishedRev === early.publishedRev && world.publishedRev === early.publishedRev
    && ![head, live, world].some(conflictsWithPublicAccess)
    && tpl(live) === early.templateId && tpl(world) === early.templateId && world.visibility === 'open';
}

export function mountWorldShell({
  bootFeatures = null,
  prefetchScene = null,
  mountEl = null,
  apiBase = '/api/v4',
  currentWorldSlug = 'polite-coast',
  onSwitchWorld = () => {},
  onOpenStudio = () => {},
  onModeSelect = () => {},
  onMoreAction = () => {},
  onOpenPostcard = () => {},
  getFocus = () => null,
  onAuthChange = () => {},
  onAgentArrival = () => {},
  onAgentRevoke = () => {},
  onPairReturn = () => {},
  onWardrobeToggle = () => {},
  onWardrobeChange = () => {},
  onMinimapFocus = () => {},
  getMapScene = () => null,
  onLayerOpen = () => {},
  canUseGlobalHotkeys = () => true,
  onToast = () => {},
} = {}) {
  const host = mountEl || document.body;
  const base = String(apiBase || '/api/v4').replace(/\/+$/, '');
  const baseline = createBaselineState(currentWorldSlug);
  const savedProfile = loadSavedAgentProfile();

  let activeSlug = currentWorldSlug || 'polite-coast';
  let currentPlayMode = 'build'; // 'build' | 'drive' | 'walk'
  let drawerOpen = false;
  let activeTab = 'open';
  let isLiveOnline = false;
  let sceneReady = false;
  let guestSince = null;
  let guestTriedMachine = false;
  let applying = false;
  let registration = null;
  let fragmentInvite = '';

  let headData = { ...baseline.head };
  let liveOnlineAgents = 0;
  let worlds = baseline.worlds.map((w) => ({ ...w }));
  let showCreateOpenForm = false;
  let showCreateTeamForm = false;
  let xMenuOpen = false;
  let moreMenuOpen = false;
  let devXFormOpen = false;

  const etags = { head: '' };
  const capsuleCache = { world: '', plots: '', pct: -1, badgeClass: '', badgeText: '' };

  // Authoritative Auth & Private Beta Feature State
  const authState = {
    loaded: false,
    fetchFailed: false,
    grants: [],
    authenticated: false,
    user: null,
    providers: { xOAuth: false, demoLogin: false },
  };

  const featureState = {
    loaded: false,
    worldTemplates: [],
    publicMode: false,
    privateBetaLock: false,
    features: {
      privateStudio: 'open',
      teamRooms: 'open',
      createOpenWorld: 'open',
    },
    betaCode: '',
    betaUnlocked: false,
    // Seed beta sign-in gate. Guests keep browsing; only account sign-in needs a verified invite.
    loginInviteRequired: false,
    seedInviteVerified: false,
    seedInviteHint: '',
    seedReturningMode: false,
    seedInviteError: '',
    seedInviteDraft: '',
  };

  // 首屏 0 秒直入日落霓虹海岸：默认不再弹出居中模糊欢迎弹窗（仍可通过右上角账号/登录入口或 API 随时打开）
  let welcomeOpen = false;
  let welcomeAuthReason = '';
  let pendingSeedAuthError = false;
  let accountDialog = null;
  let pendingWardrobeTab = null;
  let loadedWardrobeUserId = '';
  try {
    fragmentInvite = takeInviteFragment(globalThis.location, globalThis.history);
    const params = typeof location !== 'undefined' ? new URLSearchParams(location.search) : null;
    if (params?.get('x_login') === 'ok' && typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(WELCOME_SEEN_KEY, '1');
    }
    const authError = params?.get('auth_error');
    if (authError) {
      const cleaned = new URL(location.href);
      cleaned.searchParams.delete('auth_error');
      cleaned.searchParams.delete('x_login');
      history.replaceState?.(null, '', cleaned.pathname + cleaned.search + cleaned.hash);
      if (authError === 'seed_invite_required' || authError === 'seed_invite_exhausted') {
        featureState.seedReturningMode = false;
        featureState.seedInviteVerified = false;
        featureState.seedInviteError = authError === 'seed_invite_exhausted' ? 'welcome.seedErrLoginExhausted' : 'welcome.seedErrRequired';
        pendingSeedAuthError = true;
      }
    }
    if (params?.get('open_wardrobe') === '1') {
      pendingWardrobeTab = 'human';
      const cleaned = new URL(location.href);
      cleaned.searchParams.delete('open_wardrobe');
      history.replaceState?.(null, '', cleaned.pathname + cleaned.search + cleaned.hash);
    }
  } catch {
    welcomeOpen = false;
  }

  // 实景内嵌选角 & Agent 衣橱状态（人类 4 穿搭/6 色盘/6 头饰 + Piblo 8 色盘/5 表情/8 挂件，登录后定制与绑定保存）
  const WARDROBE_HUMAN_STYLES = [
    { id: 'bomber_street', labelKey: 'wardrobe.style.bomber_street' },
    { id: 'hoodie_chill', labelKey: 'wardrobe.style.hoodie_chill' },
    { id: 'techwear_neon', labelKey: 'wardrobe.style.techwear_neon' },
    { id: 'coastal_resort', labelKey: 'wardrobe.style.coastal_resort' },
  ];
  const WARDROBE_HUMAN_PALETTES = [
    { id: 'sunset-coral', labelKey: 'wardrobe.pal.sunset-coral', colors: ['#2ee6d6', '#ff6b57', '#f6efe4'] },
    { id: 'miami-mint', labelKey: 'wardrobe.pal.miami-mint', colors: ['#ff5c93', '#f7ca59', '#34d8a7'] },
    { id: 'amber-street', labelKey: 'wardrobe.pal.amber-street', colors: ['#23314c', '#e6b45c', '#f3efe6'] },
    { id: 'cobalt-volt', labelKey: 'wardrobe.pal.cobalt-volt', colors: ['#1f2937', '#fbbf24', '#34d399'] },
    { id: 'terracotta-sage', labelKey: 'wardrobe.pal.terracotta-sage', colors: ['#7da88b', '#d96b43', '#3b73f5'] },
    { id: 'violet-cream', labelKey: 'wardrobe.pal.violet-cream', colors: ['#2d4059', '#faf3e6', '#ff6b78'] },
  ];
  const WARDROBE_HUMAN_HEADWEAR = [
    { id: 'cap', labelKey: 'wardrobe.acc.cap', iconKey: 'acc_cap' },
    { id: 'headphones', labelKey: 'wardrobe.acc.headphones', iconKey: 'acc_headphones' },
    { id: 'beanie', labelKey: 'wardrobe.acc.beanie', iconKey: 'acc_beanie' },
    { id: 'cyber_visor', labelKey: 'wardrobe.acc.cyber_visor', iconKey: 'acc_visor' },
    { id: 'sunglasses', labelKey: 'wardrobe.acc.sunglasses', iconKey: 'acc_sunglasses' },
    { id: 'bucket_hat', labelKey: 'wardrobe.acc.bucket_hat', iconKey: 'acc_bucket' },
  ];
  const WARDROBE_AGENT_PALETTES = [
    { id: 'cream-gold', labelKey: 'wardrobe.pal.cream-gold', colors: ['#f8f4ea', '#e6b45c', '#38e8ff'] },
    { id: 'deep-cyan', labelKey: 'wardrobe.pal.deep-cyan', colors: ['#1e3554', '#38e8ff', '#101c30'] },
    { id: 'sunset-coral', labelKey: 'wardrobe.pal.sunset-coral', colors: ['#ff7b6b', '#ffd166', '#ff6ba8'] },
    { id: 'matcha-latte', labelKey: 'wardrobe.pal.matcha-latte', colors: ['#d7ecd8', '#52c48c', '#6ef5b0'] },
    { id: 'cyber-violet', labelKey: 'wardrobe.pal.cyber-violet', colors: ['#312654', '#c084fc', '#171229'] },
    { id: 'arctic-silver', labelKey: 'wardrobe.pal.arctic-silver', colors: ['#e6eef8', '#60a5fa', '#58e8ff'] },
    { id: 'sakura-milk', labelKey: 'wardrobe.pal.sakura-milk', colors: ['#ffe6f0', '#ff6ba8', '#ff85bd'] },
    { id: 'obsidian-gold', labelKey: 'wardrobe.pal.obsidian-gold', colors: ['#1e222e', '#f5c451', '#ffd260'] },
  ];
  const WARDROBE_AGENT_EXPRESSIONS = [
    { id: 'smile', labelKey: 'wardrobe.expr.smile' },
    { id: 'happy_arc', labelKey: 'wardrobe.expr.happy_arc' },
    { id: 'wink', labelKey: 'wardrobe.expr.wink' },
    { id: 'star_eyes', labelKey: 'wardrobe.expr.star_eyes' },
    { id: 'cool_shades', labelKey: 'wardrobe.expr.cool_shades' },
  ];
  const WARDROBE_AGENT_ACCESSORIES = [
    { id: 'ramen_hat', labelKey: 'wardrobe.acc.ramen_hat', iconKey: 'acc_ramen' },
    { id: 'mini_jetpack', labelKey: 'wardrobe.acc.mini_jetpack', iconKey: 'acc_jetpack' },
    { id: 'companion_cube', labelKey: 'wardrobe.acc.companion_cube', iconKey: 'acc_cube' },
    { id: 'cyber_visor', labelKey: 'wardrobe.acc.cyber_visor', iconKey: 'acc_visor' },
    { id: 'crown_pixel', labelKey: 'wardrobe.acc.crown_pixel', iconKey: 'acc_crown' },
    { id: 'cat_ears_neon', labelKey: 'wardrobe.acc.cat_ears_neon', iconKey: 'acc_ears' },
    { id: 'halo_angel', labelKey: 'wardrobe.acc.halo_angel', iconKey: 'acc_halo' },
    { id: 'surfboard_mini', labelKey: 'wardrobe.acc.surfboard_mini', iconKey: 'acc_surf' },
  ];
  const wardrobeState = {
    open: false,
    tab: 'human', // 'human' | 'agent'
    humanStyle: 'bomber_street',
    humanPaletteId: 'sunset-coral',
    humanHeadwear: 'headphones',
    agentPaletteId: 'cream-gold',
    agentExpression: 'smile',
    agentAccessory: 'ramen_hat',
  };

  function loadUserWardrobe(userId) {
    const key = userId ? (WARDROBE_KEY_PREFIX + userId) : 'agl:guest_wardrobe_v1';
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (WARDROBE_HUMAN_STYLES.some((st) => st.id === parsed?.humanStyle)) wardrobeState.humanStyle = parsed.humanStyle;
      if (WARDROBE_HUMAN_PALETTES.some((pl) => pl.id === parsed?.humanPaletteId)) wardrobeState.humanPaletteId = parsed.humanPaletteId;
      if (WARDROBE_HUMAN_HEADWEAR.some((a) => a.id === parsed?.humanHeadwear)) wardrobeState.humanHeadwear = parsed.humanHeadwear;
      if (WARDROBE_AGENT_PALETTES.some((pl) => pl.id === parsed?.agentPaletteId)) wardrobeState.agentPaletteId = parsed.agentPaletteId;
      if (WARDROBE_AGENT_EXPRESSIONS.some((ex) => ex.id === parsed?.agentExpression)) wardrobeState.agentExpression = parsed.agentExpression;
      if (WARDROBE_AGENT_ACCESSORIES.some((a) => a.id === parsed?.agentAccessory)) wardrobeState.agentAccessory = parsed.agentAccessory;
    } catch {
      // ignore storage errors
    }
  }
  loadUserWardrobe(null);

  function saveUserWardrobe() {
    const uid = authState.authenticated ? authState.user?.id : null;
    const key = uid ? (WARDROBE_KEY_PREFIX + uid) : 'agl:guest_wardrobe_v1';
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(key, JSON.stringify({
        humanStyle: wardrobeState.humanStyle,
        humanPaletteId: wardrobeState.humanPaletteId,
        humanHeadwear: wardrobeState.humanHeadwear,
        agentPaletteId: wardrobeState.agentPaletteId,
        agentExpression: wardrobeState.agentExpression,
        agentAccessory: wardrobeState.agentAccessory,
      }));
    } catch {
      // ignore storage errors
    }
  }


  const root = document.createElement('div');
  root.className = 'ugc-root ugc-world-shell';
  root.innerHTML = `
    <div class="ugc-shell-top nc-topbar nc-corner-hud" role="region" data-el="shell-top">
      <div class="nc-bar-left nc-corner-tl">
        <div class="nc-tl-book-row" data-el="handbook-row" style="display:flex;align-items:center;gap:6px;flex-wrap:nowrap;pointer-events:auto">
          <button type="button" class="ugc-milestone-pill nc-brand-pill" data-el="capsule" aria-expanded="false" aria-controls="ugc-plaza-drawer">
            <span class="nc-pin-icon" aria-hidden="true">${iconSvg('pin', 'ugc-ic ugc-ic-sm')}</span>
            <span class="ugc-milestone-text" data-el="capsule-text">
              <span class="ugc-milestone-world" data-el="cap-world">Nice City · Polite Coast</span>
            </span>
          </button>
          <a class="ugc-milestone-pill" data-el="handbook-link" href="/?hub=1" title="World Handbook · Switch worlds" aria-label="World Handbook" style="text-decoration:none">📖 Handbook</a>
        </div>
        <button type="button" class="nc-plots-pill" data-el="plots-pill" aria-controls="ugc-plaza-drawer">
          <span class="nc-plots-row">
            <span class="nc-bulb-icon" aria-hidden="true">${iconSvg('bulb', 'ugc-ic ugc-ic-xs')}</span>
            <span class="ugc-milestone-plots ugc-tabular" data-el="cap-plots">8/64 Plots Lit</span>
          </span>
          <span class="ugc-milestone-track" aria-hidden="true"><span class="ugc-milestone-fill" data-el="capsule-fill"></span></span>
        </button>
      </div>

      <div class="nc-bar-right nc-corner-tr">
        <div class="nc-tr-row">
          <button type="button" class="nc-mode-entry" data-el="mode-build"></button>
          <button type="button" class="nc-wardrobe-btn" data-el="wardrobe-btn" aria-expanded="false" aria-controls="nc-wardrobe-panel" title="Wardrobe">
            ${iconSvg('hanger', 'ugc-ic ugc-ic-sm')}
            <span class="nc-wardrobe-btn-label" data-el="wardrobe-btn-label">Wardrobe</span>
          </button>
          <div class="nc-more-wrap" data-el="more-wrap">
            <button type="button" class="nc-icon-pill" data-el="more-btn" aria-haspopup="menu" aria-expanded="false">${iconSvg('more', 'ugc-ic')}</button>
            <div class="nc-more-menu" data-el="more-menu" role="menu" hidden></div>
          </div>
        </div>
        <div class="nc-tr-row nc-tr-sub">
          <button type="button" class="ugc-connect-cta nc-connect-pill" data-el="connect-btn">
            <span class="nc-link-ic" aria-hidden="true">${iconSvg('link', 'ugc-ic ugc-ic-sm')}</span>
            <span data-el="connect-btn-label">Connect Agent</span>
          </button>
          <div class="nc-x-wrap" data-el="x-wrap">
            <button type="button" class="nc-x-btn nc-x-compact" data-el="x-btn" data-signed-in="false"></button>
            <div class="nc-x-menu" data-el="x-menu" role="menu" hidden></div>
          </div>
          <button type="button" class="nc-icon-pill nc-lang-mini" data-el="lang-btn" title="EN / 中 / 日">EN</button>
        </div>
      </div>
    </div>

    <button type="button" class="nc-minimap" data-el="minimap">
      <canvas class="nc-minimap-svg" width="224" height="224" aria-hidden="true"></canvas>
    </button>

    <div class="nc-wardrobe-chrome" data-el="wardrobe-chrome" hidden>
      <div class="nc-wardrobe-header">
        <button type="button" class="nc-wardrobe-back" data-el="wardrobe-back" aria-label="Back to Nice City">‹</button>
        <div>
          <div class="nc-wardrobe-brand">NICE CITY</div>
          <div class="nc-wardrobe-sub" data-el="wardrobe-sub">CHARACTER &amp; AGENT WARDROBE</div>
        </div>
      </div>
    </div>

    <aside id="nc-wardrobe-panel" class="nc-wardrobe-panel" data-el="wardrobe-panel" role="dialog" aria-label="Character & Agent Wardrobe" hidden></aside>

    <div data-el="star-gain" class="nc-star-gain" aria-hidden="true" hidden>
      <svg viewBox="0 0 48 48" width="44" height="44" focusable="false">
        <path fill="#ffbc37" stroke="#674122" stroke-width="3" stroke-linejoin="round" d="M24 3 31 16 46 19 35 30 37 45 24 38 11 45 13 30 2 19 17 16Z"/>
        <path fill="#ffec87" d="M24 6 24 25 6 20 18 18ZM24 25 42 20 33 29 35 41Z"/>
        <path fill="#fffadd" d="M24 6 29 17 24 25ZM6 20 24 25 14 29Z"/>
      </svg>
      <span></span>
    </div>
    <div class="nc-drive-bar" data-el="drive-bar" role="region" aria-label="Play Controls" hidden>
      <button type="button" class="nc-drive-badge" data-el="drive-mode-badge" title="F"></button>
      <span class="nc-drive-telemetry ugc-tabular" data-el="drive-telemetry"></span>
      <span class="nc-drive-sep nc-drive-hint-sep" aria-hidden="true"></span>
      <span class="nc-drive-hint" data-el="drive-hint"></span>
      <span class="nc-drive-sep" aria-hidden="true"></span>
      <button type="button" class="nc-postcard-btn" data-el="postcard-btn">
        ${iconSvg('camera', 'ugc-ic ugc-ic-sm')}
        <span data-el="postcard-label"></span>
      </button>
    </div>

    <section id="ugc-plaza-drawer" class="glass ugc-plaza-drawer" role="dialog" hidden>
      <header class="ugc-plaza-head">
        <div class="ugc-plaza-title-group">
          <h2 class="ugc-plaza-title" data-el="plaza-title"></h2>
          <span class="ugc-live-badge" data-el="conn-badge"></span>
        </div>
        <div class="ugc-tabs" role="tablist" data-el="tablist">
          <button type="button" class="ugc-tab-btn" role="tab" data-tab="open" aria-selected="true" tabindex="0"></button>
          <button type="button" class="ugc-tab-btn" role="tab" data-tab="private" aria-selected="false" tabindex="-1"></button>
          <button type="button" class="ugc-tab-btn" role="tab" data-tab="team" aria-selected="false" tabindex="-1"></button>
          <button type="button" class="ugc-tab-btn" role="tab" data-tab="discovery" aria-selected="false" tabindex="-1"></button>
        </div>
        <button type="button" class="ugc-btn ugc-btn-sm" data-el="drawer-close">${iconSvg('close', 'ugc-ic ugc-ic-sm')}</button>
      </header>
      <div class="ugc-plaza-body" data-el="drawer-body" role="tabpanel"></div>
    </section>

    <div class="ugc-modal-backdrop" data-el="connect-modal" role="dialog" aria-modal="true" aria-labelledby="ugc-connect-title" hidden>
      <div class="glass ugc-modal-card pair-card" data-el="connect-card" tabindex="-1"></div>
    </div>

    <div class="nc-welcome-backdrop" data-el="welcome-modal" role="dialog" aria-modal="true" aria-labelledby="nc-welcome-title" hidden>
      <div class="nc-welcome-wordmark">AgentGameLab</div>
      <div class="nc-welcome-card" data-el="welcome-card"></div>
    </div>
  `;
  host.appendChild(root);

  const $shellTop = root.querySelector('[data-el="shell-top"]');
  const $capsule = root.querySelector('[data-el="capsule"]');
  const $plotsPill = root.querySelector('[data-el="plots-pill"]');
  const $capWorld = root.querySelector('[data-el="cap-world"]');
  const $capPlots = root.querySelector('[data-el="cap-plots"]');
  const $capsuleFill = root.querySelector('[data-el="capsule-fill"]');
  let showMapOnFoot = false;
  const $modeBuild = root.querySelector('[data-el="mode-build"]');
  const $wardrobeBtn = root.querySelector('[data-el="wardrobe-btn"]');
  const $wardrobeBtnLabel = root.querySelector('[data-el="wardrobe-btn-label"]');
  const $wardrobeChrome = root.querySelector('[data-el="wardrobe-chrome"]');
  const $wardrobeBack = root.querySelector('[data-el="wardrobe-back"]');
  const $wardrobeSub = root.querySelector('[data-el="wardrobe-sub"]');
  const $wardrobePanel = root.querySelector('[data-el="wardrobe-panel"]');
  const $minimap = root.querySelector('[data-el="minimap"]');
  const $connectBtn = root.querySelector('[data-el="connect-btn"]');
  const $connectBtnLabel = root.querySelector('[data-el="connect-btn-label"]');
  const $xBtn = root.querySelector('[data-el="x-btn"]');
  const $xMenu = root.querySelector('[data-el="x-menu"]');
  const $langBtn = root.querySelector('[data-el="lang-btn"]');
  const $moreBtn = root.querySelector('[data-el="more-btn"]');
  const $moreMenu = root.querySelector('[data-el="more-menu"]');
  const $driveBar = root.querySelector('[data-el="drive-bar"]');
  const $driveModeBadge = root.querySelector('[data-el="drive-mode-badge"]');
  const $driveTelemetry = root.querySelector('[data-el="drive-telemetry"]');
  const $starGain = root.querySelector('[data-el="star-gain"]');
  const $driveHint = root.querySelector('[data-el="drive-hint"]');
  const $postcardBtn = root.querySelector('[data-el="postcard-btn"]');
  const $postcardLabel = root.querySelector('[data-el="postcard-label"]');
  const $drawer = root.querySelector('#ugc-plaza-drawer');
  const $plazaTitle = root.querySelector('[data-el="plaza-title"]');
  const $connBadge = root.querySelector('[data-el="conn-badge"]');
  const $tablist = root.querySelector('[data-el="tablist"]');
  const $drawerClose = root.querySelector('[data-el="drawer-close"]');
  const $drawerBody = root.querySelector('[data-el="drawer-body"]');
  const $connectModal = root.querySelector('[data-el="connect-modal"]');
  const $connectCard = root.querySelector('[data-el="connect-card"]');
  const $welcomeModal = root.querySelector('[data-el="welcome-modal"]');
  const $welcomeCard = root.querySelector('[data-el="welcome-card"]');

  function emitToast(title, msg, kind = 'info', ttl = 3600) {
    try {
      onToast(title, msg, kind, ttl);
    } catch {
      // swallow callback errors
    }
  }

  function isFeatureLocked(key) {
    if (featureState.betaUnlocked && featureState.betaCode) return false;
    return featureState.privateBetaLock && featureState.features?.[key] === 'private_beta';
  }

  function canShare() {
    const world = worlds.find((w) => w.slug === activeSlug);
    return world?.visibility === 'open' && world.dataLicenseTier === 'open_trainable';
  }

  function isBay() {
    return isMoonTemplate(worlds.find(w=>w.slug===activeSlug)?.template?.id);
  }

  function getCurrentWorldVisibility() {
    const matched = worlds.find((w) => w.slug === activeSlug);
    return matched?.visibility || 'open';
  }

  function formatApiError(res, fallbackMsg) {
    if (res?.status === 401 || res?.errorCode === 'UNAUTHORIZED' || res?.errorCode === 'HUMAN_SESSION_REQUIRED') {
      openWelcomeModal({ focusAuth: true });
      emitToast(t('auth.loginRequiredTitle'), t('auth.loginRequiredBody'), 'info');
      return true;
    }
    if (res?.errorCode === 'FEATURE_PRIVATE_BETA') {
      emitToast(t('beta.comingSoon'), t('beta.lockedError'), 'info', 4200);
      return true;
    }
    if (res?.errorCode === 'SEED_INVITE_REQUIRED' || res?.errorCode === 'INVALID_SEED_INVITE') {
      applying = false;
      Object.assign(featureState, { seedInviteVerified: false, seedReturningMode: false, seedInviteError: seedErrorKey(res) });
      openWelcomeModal();
      focusSeedInput();
      return true;
    }
    emitToast(t('machine.error'), res?.errorMessage || fallbackMsg, 'bad', 4200);
    return true;
  }

  let lastCheck = null;
  let unseen = false;
  function showMilestone() {
    for (const el of [$xBtn, $xMenu.querySelector('[data-xact="reputation"]')]) {
      if (!el) continue;
      el.querySelector('.nc-echo-dot')?.remove();
      if (!unseen || !authState.authenticated) continue;
      const mark = document.createElement('span');
      mark.className = 'nc-echo-dot';
      mark.setAttribute('role','img');
      mark.setAttribute('aria-label',socialText('newMilestone'));
      mark.title = socialText('newMilestone');
      el.append(mark);
    }
  }
  function updateMilestone(data, read = false) {
    const {worldSlug,ownerId,milestones} = data;
    if (worldSlug !== activeSlug || !ownerId || ownerId !== authState.user?.id || !Array.isArray(milestones)) return;
    const key = 'nc:seen-reputation:' + JSON.stringify([worldSlug,ownerId,data.ledgerEpoch]);
    let stamp = milestoneList(data).find(item => item.status !== 'lapsed')?.at;
    for (const list of [data.updates,data.signals]) for (const entry of list || []) {
      if (entry.at && (!stamp || entry.at>stamp)) stamp=entry.at;
    }
    unseen = !!stamp && !read;
    try {
      if (stamp && read) localStorage.setItem(key,stamp);
      else if (unseen) unseen = stamp > (localStorage.getItem(key) || '');
    } catch {}
    showMilestone();
  }
  async function checkMilestones(world) {
    const ownerId = authState.user?.id;
    if (lastCheck?.ownerId !== ownerId || lastCheck?.slug !== activeSlug || world?.visibility !== 'open') {
      unseen = false;
      showMilestone();
      lastCheck = null;
    }
    if (!ownerId || world?.visibility !== 'open' || (lastCheck && Date.now()-lastCheck.at < 60000)) return;
    const check = lastCheck = {slug:activeSlug,ownerId,at:Date.now()};
    const res = await safeFetchJson(base+'/worlds/'+encodeURIComponent(activeSlug)+'/reputation',{cache:'no-store'});
    if (res.ok && res.data && lastCheck === check && root.isConnected) updateMilestone(res.data);
  }
  function renderXButton() {
    if (authState.authenticated && authState.user) {
      const handle = safeXHandle(authState.user.xHandle);
      const label = handle ? `@${handle}` : (authState.user.displayName || 'Creator');
      const initial = (handle || label || 'X').slice(0, 1).toUpperCase();
      const avatarHtml = authState.user.avatarUrl
        ? `<img class="nc-x-avatar" src="${escapeHtml(authState.user.avatarUrl)}" alt="">`
        : `<span class="nc-x-avatar" aria-hidden="true">${escapeHtml(initial)}</span>`;
      $xBtn.dataset.signedIn = 'true';
      $xBtn.innerHTML = `${avatarHtml}<span class="nc-x-handle">${escapeHtml(label)}</span>`;
      $xMenu.innerHTML = `
        <div class="nc-menu-item" style="cursor:default">
          <span><strong>${escapeHtml(authState.user.displayName || label)}</strong></span>
          <span class="nc-menu-badge">${authState.user.xVerified ? '✓ X' : ''}</span>
        </div>
        <div class="nc-menu-sep"></div>
        <button type="button" class="nc-menu-item" data-xact="account">
          <span>${socialText('account')}</span>
        </button>
        <button type="button" class="nc-menu-item" data-xact="reputation">
          <span>${escapeHtml(msg(getLang(),'life-reputation'))}</span>
        </button>
        <button type="button" class="nc-menu-item" data-xact="open-connect">
          <span>${escapeHtml(t('shell.connectCta'))}</span>
        </button>
        <button type="button" class="nc-menu-item nc-menu-item-danger" data-xact="logout">
          <span>${escapeHtml(t('auth.signOut'))}</span>
        </button>
      `;
    } else {
      $xBtn.dataset.signedIn = 'false';
      $xBtn.innerHTML = `${iconSvg('lock', 'ugc-ic ugc-ic-sm')}<span>${socialText('login')}</span>`;
      $xMenu.hidden = true;
      xMenuOpen = false;
    }
    showMilestone();
  }

  let walkEyes = false;
  function setWalkView(eyes) { walkEyes = !!eyes; }
  function renderMoreMenu() {
    $moreMenu.innerHTML = `
      <button type="button" class="nc-menu-item" data-mact="map" aria-pressed="${!$minimap.hidden}">
        <span>${escapeHtml(mapLabels(getLang()).map)}</span>
      </button>
      <button type="button" class="nc-menu-item" data-mact="parcel-grid">
        <span>${escapeHtml(t('nav.parcelGrid'))}</span>
      </button>
      <button type="button" class="nc-menu-item" data-mact="build-show">
        <span>${escapeHtml(t('nav.buildShow'))}</span>
      </button>
      <button type="button" class="nc-menu-item" data-mact="walk-view">
        <span>${escapeHtml(t(walkEyes ? 'nav.walkViewShoulder' : 'nav.walkViewEye'))}</span>
        <span class="nc-menu-badge">V</span>
      </button>
      <div class="nc-menu-sep"></div>
      <button type="button" class="nc-menu-item" data-mact="quality">
        <span>${escapeHtml(t('nav.quality'))}</span>
      </button>
      <button type="button" class="nc-menu-item" data-mact="view-mode">
        <span>${escapeHtml(t('nav.viewMode'))}</span>
        ${currentPlayMode === 'build' ? '<span class="nc-menu-badge">V</span>' : ''}
      </button>
      <button type="button" class="nc-menu-item" data-mact="lighting">
        <span>${escapeHtml(t('nav.lighting'))}</span>
      </button>
      <div class="nc-menu-sep"></div>
      <button type="button" class="nc-menu-item" data-mact="help">
        <span>${escapeHtml(t('nav.help'))}</span>
        <span class="nc-menu-badge">?</span>
      </button>
      ${featureState.loaded && !featureState.publicMode
        ? '<a class="nc-menu-item" href="/art-desk/index.html?scene=sandbox">WishDesk · Sandbox</a>' : ''}
    `;
  }

  let lastPlayTelemetryText = '';
  let starTimer;
  function hideGain() {
    clearTimeout(starTimer);
    $starGain.hidden = true;
  }
  function showGain(count, origin) {
    // Only a real collection event can start this cue. Counts also change
    // when the world is edited or a creator removes a checkpoint.
    clearTimeout(starTimer);
    const icon = $starGain.querySelector('svg'), text = $starGain.querySelector('span');
    text.textContent = '+' + count;
    $starGain.hidden = false;
    for (const animation of $starGain.getAnimations?.({ subtree: true }) ?? []) animation.cancel();
    if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      if (origin) {
        const box = icon.getBoundingClientRect();
        const x = innerWidth * origin.x - box.left - box.width / 2;
        const y = innerHeight * origin.y - box.top - box.height / 2;
        icon.animate?.([
          { transform: `translate(${x}px,${y}px) scale(1.42) rotate(-20deg)` },
          { transform: `translate(${x * .5}px,${y * .5 - 36}px) scale(1.16)` },
          { transform: 'none' },
        ], { duration: 320, easing: 'ease-out' });
      }
      text.animate?.([
        { opacity: 0, transform: 'scale(.6)' }, { opacity: 1, transform: 'scale(1.16)' }, { transform: 'none' },
      ], { delay: origin ? 220 : 0, duration: 200, fill: 'backwards' });
      $starGain.animate?.([
        { transform: 'none', opacity: 1 },
        { transform: 'none', opacity: 1, offset: .84 },
        { transform: 'translateY(-20%)', opacity: 0 },
      ], { duration: 2400, easing: 'linear', fill: 'forwards' });
    }
    starTimer = setTimeout(hideGain, 2400);
  }
  function syncModeButtons() {
    const build = currentPlayMode === 'build';
    if (build) hideGain();
    root.dataset.mode = currentPlayMode;
    $modeBuild.textContent = msg(getLang(), build ? 'nav-mode-walk' : 'nav-mode-build');
    $modeBuild.title = $modeBuild.textContent + ' (Tab)';
    $plotsPill.hidden = !build;
    $minimap.hidden = currentPlayMode === 'walk' && !showMapOnFoot;
    for (const item of $moreMenu.querySelectorAll('[data-mact=parcel-grid], [data-mact=build-show]')) {
      item.hidden = !build;
    }
    $moreMenu.querySelector('[data-mact="map"]')?.setAttribute('aria-pressed', String(!$minimap.hidden));
    $driveBar.hidden = currentPlayMode !== 'drive';
    $driveModeBadge.textContent = msg(getLang(), 'nav-mode-walk');
    $driveModeBadge.title = t('nav.walkMode');
    $driveHint.textContent = t('nav.driveShortHint');
    $postcardLabel.textContent = t('nav.sharePostcard');
  }

  let lastStuntAt = 0;
  let $stuntPop = null;
  function showDriveStunt(kmh) {
    const now = Date.now();
    if (now - lastStuntAt < 4500) return;
    lastStuntAt = now;
    if (!$stuntPop) {
      $stuntPop = document.createElement('div');
      $stuntPop.className = 'nc-stunt-pop';
      $stuntPop.setAttribute('role', 'status');
      $stuntPop.setAttribute('aria-live', 'polite');
      $stuntPop.style.cssText = 'position:fixed;top:68px;left:50%;transform:translateX(-50%);z-index:45;display:inline-flex;align-items:center;gap:10px;padding:8px 16px;border-radius:999px;background:rgba(16,14,24,.9);border:1px solid rgba(255,190,104,.65);color:#fff2d4;font:700 13.5px/1.2 "PingFang SC","Segoe UI",sans-serif;box-shadow:0 12px 30px rgba(0,0,0,.45);pointer-events:auto';
      root.appendChild($stuntPop);
    }
    const zh = getLang() === 'zh-CN';
    const tag = kmh >= 90
      ? (zh ? `🔥 ${kmh} km/h · 海岸极速时刻！` : `🔥 ${kmh} km/h · Coastal Top Speed!`)
      : (zh ? `⚡ ${kmh} km/h · 冲上跳台试试！` : `⚡ ${kmh} km/h · Hit the jump ramp!`);
    const snapLbl = zh ? '📸 拍张明信片' : '📸 Snap Postcard';
    $stuntPop.innerHTML = `<span>${escapeHtml(tag)}</span><button type="button" style="cursor:pointer;border:0;border-radius:999px;padding:5px 10px;background:linear-gradient(135deg,#ffd38a,#ff7d9e);color:#1a151c;font:700 12px/1 inherit">${escapeHtml(snapLbl)}</button>`;
    $stuntPop.querySelector('button').onclick = () => { $stuntPop.hidden = true; onOpenPostcard(); };
    $stuntPop.hidden = false;
    clearTimeout($stuntPop._t);
    $stuntPop._t = setTimeout(() => { if ($stuntPop) $stuntPop.hidden = true; }, 3400);
  }

  function updatePlayHud({ mode: m, speedText = '', checkpointsText = '', pickedUp = 0, pickupOrigin } = {}) {
    if (m && m !== currentPlayMode) {
      currentPlayMode = m === 'drive' || m === 'walk' ? m : 'build';
      syncModeButtons();
    }
    if (pickedUp > 0 && currentPlayMode !== 'build' && !wardrobeState.open) showGain(pickedUp, pickupOrigin);
    if (currentPlayMode === 'drive' && speedText && !wardrobeState.open) {
      const mKmh = /(\d+)\s*km\/h/i.exec(speedText);
      const kmh = mKmh ? Number(mKmh[1]) : 0;
      if (kmh >= 78) showDriveStunt(kmh);
    }
    if (!$driveTelemetry) return;
    const parts = [];
    if (speedText) parts.push(speedText);
    if (checkpointsText) parts.push(checkpointsText);
    const nextText = parts.join(' · ');
    if (nextText && nextText !== lastPlayTelemetryText) {
      lastPlayTelemetryText = nextText;
      $driveTelemetry.textContent = nextText;
    }
  }

  function syncShellChromeLocale() {
    const lang = getLang();
    $shellTop.setAttribute('aria-label', t('shell.topRegionAria'));
    $capsule.title = t('plaza.title');
    $connectBtn.title = t('pair.invite');
    $connectBtn.setAttribute('aria-label', t('shell.connectCta'));
    $connectBtnLabel.textContent = t('shell.connectCta');
    if ($wardrobeBtnLabel) $wardrobeBtnLabel.textContent = t('nav.wardrobe');
    if ($wardrobeBtn) {
      $wardrobeBtn.title = t('nav.wardrobeTitle');
      $wardrobeBtn.setAttribute('aria-label', t('nav.wardrobeTitle'));
    }
    if ($wardrobeBack) $wardrobeBack.setAttribute('aria-label', t('wardrobe.backAria'));
    if ($wardrobeSub) $wardrobeSub.textContent = t('wardrobe.sub');
    if ($wardrobePanel) $wardrobePanel.setAttribute('aria-label', t('wardrobe.dialogAria'));
    if ($minimap) {
      $minimap.setAttribute('aria-label', mapLabels(getLang()).map);
      $minimap.title = mapLabels(getLang()).map;
    }
    $langBtn.textContent = langShortLabel(lang);
    $moreBtn.setAttribute('aria-label', t('nav.moreAria'));
    $drawer.setAttribute('aria-label', t('plaza.title'));
    $plazaTitle.textContent = t('plaza.title');
    $tablist.setAttribute('aria-label', t('plaza.title'));
    $drawerClose.setAttribute('aria-label', t('plaza.closeAria'));

    const privLocked = isFeatureLocked('privateStudio');
    const teamLocked = isFeatureLocked('teamRooms');
    const tabLabels = {
      open: escapeHtml(t('plaza.tabOpen')),
      private: `${escapeHtml(t('plaza.tabPrivate'))}${privLocked ? `<span class="nc-tab-lock">${escapeHtml(t('beta.badge'))}</span>` : ''}`,
      team: `${escapeHtml(t('plaza.tabTeam'))}${teamLocked ? `<span class="nc-tab-lock">${escapeHtml(t('beta.badge'))}</span>` : ''}`,
      discovery: escapeHtml(msg(getLang(),'fact-discovery')),
    };
    for (const btn of $tablist.querySelectorAll('[role="tab"]')) {
      btn.innerHTML = tabLabels[btn.dataset.tab] || '';
    }
    renderXButton();
    renderMoreMenu();
    syncModeButtons();
    syncLegacyDockLocale();
  }

  function syncLegacyDockLocale() {
    const sayInput = document.getElementById('say-input');
    if (sayInput) sayInput.placeholder = t('nav.wishPlaceholder');
    const studioBtn = document.getElementById('studio-btn');
    if (studioBtn) studioBtn.textContent = t('nav.assetsBtn');
    const sceneBtn = document.getElementById('scene-btn');
    if (sceneBtn) sceneBtn.textContent = t('nav.scenesBtn');
    const historyBtn = document.getElementById('history-btn');
    if (historyBtn) historyBtn.textContent = t('nav.historyBtn');
    const sendBtn = document.getElementById('say-send');
    if (sendBtn) sendBtn.textContent = t('nav.sendBtn');
    const undoBtn = document.getElementById('undo');
    if (undoBtn) undoBtn.textContent = t('nav.undoBtn');
    const redoBtn = document.getElementById('redo');
    if (redoBtn) redoBtn.textContent = t('nav.redoBtn');
  }

  function renderCapsule(force = false) {
    const ms = headData?.milestones || baseline.head.milestones;
    const lit = Math.max(0, Number(ms.litPlots) || 0);
    const total = Math.max(1, Number(ms.totalPlots) || 64);
    const pct = Math.min(100, Math.round((lit / total) * 100));
    const worldLabel = displayWorldName(headData?.nameI18n || headData?.name, activeSlug);
    const plotsText = t('shell.plotsLitCount', { lit, total });
    const nextBadgeClass = `ugc-live-badge${isLiveOnline ? '' : ' is-demo'}`;
    const nextBadgeText = isLiveOnline
      ? t('plaza.badgeLive')
      : t('plaza.badgeDemo');

    if (force || worldLabel !== capsuleCache.world) {
      capsuleCache.world = worldLabel;
      $capWorld.textContent = worldLabel;
    }
    if (force || plotsText !== capsuleCache.plots) {
      capsuleCache.plots = plotsText;
      $capPlots.textContent = plotsText;
    }
    if (force || pct !== capsuleCache.pct) {
      capsuleCache.pct = pct;
      $capsuleFill.style.width = `${pct}%`;
    }
    if (force || nextBadgeClass !== capsuleCache.badgeClass) {
      capsuleCache.badgeClass = nextBadgeClass;
      $connBadge.className = nextBadgeClass;
      $connBadge.hidden = isLiveOnline;
    }
    if (force || nextBadgeText !== capsuleCache.badgeText) {
      capsuleCache.badgeText = nextBadgeText;
      $connBadge.textContent = nextBadgeText;
    }
  }

  function seedErrorKey(res) {
    if (res?.status === 429) return 'welcome.seedErrRate';
    if (res?.offline || res?.status === 0 || res?.status >= 500) return 'welcome.seedErrNetwork';
    if (res?.errorCode === 'SEED_INVITE_REQUIRED') return 'welcome.seedErrRequired';
    const reason = res?.data?.error?.details?.reason;
    if (reason === 'exhausted') return 'welcome.seedErrExhausted';
    if (reason === 'expired') return 'welcome.seedErrExpired';
    return 'welcome.seedErrInvalid';
  }

  function focusSeedInput() {
    requestAnimationFrame(() => {
      const input = $welcomeCard.querySelector('#nc-seed-code');
      if (input) { input.focus(); input.select(); }
    });
  }

  function seedGateHtml() {
    const err = featureState.seedInviteError ? escapeHtml(t(featureState.seedInviteError)) : '';
    if (featureState.seedInviteVerified) {
      return `<div class="nc-seed-ready" role="status">
        <span>${escapeHtml(t('welcome.seedReady', { hint: featureState.seedInviteHint }))}</span>
        <button type="button" class="nc-seed-switch" data-wact="seed-change">${escapeHtml(t('welcome.seedChange'))}</button>
      </div>`;
    }
    if (featureState.seedReturningMode) {
      return `<p class="nc-seed-note">${iconSvg('lock', 'ugc-ic ugc-ic-sm')}<span>${escapeHtml(t('welcome.seedReturningNote'))}</span></p>`;
    }
    const switches = `<div class="nc-seed-modes" role="group">
      <button type="button" data-wact="seed-apply" aria-pressed="${applying}">${escapeHtml(t('welcome.seedApply'))}</button>
      <button type="button" data-wact="seed-enter" aria-pressed="${!applying}">${escapeHtml(t('welcome.seedEnter'))}</button>
    </div>
    <button type="button" class="nc-seed-switch" data-wact="toggle-returning">${escapeHtml(t('welcome.seedReturningLink'))}</button>`;
    if (applying) return switches + '<div data-registration></div>';
    return switches + `<section class="nc-seed" aria-labelledby="nc-seed-badge">
      <span class="nc-seed-badge" id="nc-seed-badge">${iconSvg('lock', 'ugc-ic ugc-ic-sm')}<span>${escapeHtml(t('welcome.seedBadge'))}</span></span>
      <p class="nc-seed-lead">${escapeHtml(t('welcome.seedLead'))}</p>
      <form class="nc-seed-form" data-wform="seed-invite-verify" novalidate>
        <label class="nc-seed-label" for="nc-seed-code">${escapeHtml(t('welcome.seedLabel'))}</label>
        <div class="nc-seed-row">
          <input class="ugc-input nc-seed-input" id="nc-seed-code" name="inviteCode" maxlength="64" autocomplete="off"
            autocapitalize="characters" spellcheck="false" enterkeyhint="go" aria-describedby="nc-seed-error"
            aria-invalid="${err ? 'true' : 'false'}" placeholder="${escapeHtml(t('welcome.seedPlaceholder'))}"
            value="${escapeHtml(featureState.seedInviteDraft)}">
          <button type="submit" class="ugc-btn ugc-btn-primary nc-seed-submit">${escapeHtml(t('welcome.seedVerify'))}</button>
        </div>
        <p class="nc-seed-error" id="nc-seed-error" role="alert"${err ? '' : ' hidden'}>${err}</p>
      </form>
    </section>`;
  }

  function registrationContext() {
    const entryPoint = ['guest_machine','claim_plot','connect_agent','wardrobe','action'].includes(welcomeAuthReason)
      ? welcomeAuthReason : welcomeAuthReason ? 'action' : 'welcome_modal';
    return { entryWorld: activeSlug, moon: activeSlug === 'moon-bay' || isBay(), entryPoint, sceneLoaded: sceneReady,
      guestTriedMachine, guestStayBucket: guestStayBucket(guestSince === null ? 0 : performance.now() - guestSince) };
  }

  function renderWelcomeModal(force = false) {
    $welcomeModal.hidden = !welcomeOpen;
    if (!welcomeOpen || (!force && $welcomeCard.querySelector('input:focus'))) return;
    const seedGate = featureState.loginInviteRequired && authState.loaded && !authState.authenticated;
    const seedLocked = seedGate && !featureState.seedInviteVerified && !featureState.seedReturningMode;
    if (!force && applying && seedLocked && $welcomeCard.querySelector('[data-registration]')) return;
    const { xOAuth, demoLogin, emailLogin } = authState.providers;
    const lang = getLang();
    const ms = headData?.milestones || baseline.head.milestones;
    const lit = Math.max(0, Number(ms.litPlots) || 0);
    const total = Math.max(1, Number(ms.totalPlots) || 64);
    const agents = Math.max(liveOnlineAgents, Number(headData?.onlineAgents) || 0);
    const readyPct = sceneReady ? 100 : 62;
    const readyText = sceneReady
      ? t('welcome.ready', { lit, total, agents })
      : t('welcome.loading');

    const devXHtml = devXFormOpen && !authState.providers.xOAuth && authState.providers.demoLogin ? `
      <form class="nc-dev-x-box" data-wform="dev-x-login">
        <label for="nc-preview-name" class="nc-dev-x-note">${socialText('demo')}</label>
        <div class="nc-dev-x-row">
          <input class="ugc-input" id="nc-preview-name" name="xHandle" required maxlength="20" pattern="[A-Za-z0-9_]{1,20}" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="fern">
          <button type="submit" class="ugc-btn ugc-btn-primary ugc-btn-sm">${socialText('login')}</button>
        </div>
      </form>
    ` : '';

    const authReasonHtml = welcomeAuthReason && !(seedGate && featureState.seedInviteError) ? `
      <div class="nc-auth-reason-banner" role="status">
        ${iconSvg(welcomeAuthReason === 'wardrobe' ? 'hanger' : 'lock', 'ugc-ic ugc-ic-sm')}
        <span>${escapeHtml(t(welcomeAuthReason === 'wardrobe' ? 'welcome.authPromptWardrobe' : welcomeAuthReason === 'home' ? 'welcome.authPromptHome' : 'welcome.authPromptAction'))}</span>
      </div>
    ` : '';

    $welcomeCard.dataset.sky = activeSlug === 'moon-bay' || isBay() ? 'moon' : 'sun';
    $welcomeCard.innerHTML = `
      <div class="nc-welcome-top">
        <span class="nc-eyebrow">${escapeHtml(t('welcome.eyebrow'))}</span>
        <div class="ugc-lang-switch" role="group">
          <button type="button" class="ugc-lang-btn" data-wlang="en" aria-pressed="${lang === 'en'}">EN</button>
          <button type="button" class="ugc-lang-btn" data-wlang="zh-CN" aria-pressed="${lang === 'zh-CN'}">中</button>
          <button type="button" class="ugc-lang-btn" data-wlang="ja" aria-pressed="${lang === 'ja'}">日</button>
        </div>
      </div>
      <div>
        <h1 id="nc-welcome-title" class="nc-welcome-title">${escapeHtml(isBay()?msg(lang,'mb-world-moon-bay-name'):t('welcome.title'))}</h1>
        <p class="nc-welcome-sub">${escapeHtml(msg(lang,isBay()?'mb-world-moon-bay-desc':'life-arrival'))}</p>
      </div>
      ${authReasonHtml}
      <div class="nc-ready-wrap">
        <div class="nc-ready-track"><div class="nc-ready-fill" style="width:${readyPct}%"></div></div>
        <div class="nc-ready-label">
          <span class="nc-ready-dot" aria-hidden="true"></span>
          <span class="ugc-tabular">${escapeHtml(readyText)}</span>
        </div>
      </div>
      <button type="button" class="nc-btn-guest" data-wact="enter-guest">
        <span>${escapeHtml(t(seedGate ? 'welcome.seedGuest' : 'welcome.guestBtn'))}</span>
      </button>
      ${seedGate ? seedGateHtml() : ''}
      ${seedLocked ? '' : `<div class="nc-login-methods${seedGate && featureState.seedInviteVerified ? ' is-seed-ready' : ''}">
      ${xOAuth ? `<button type="button" class="nc-btn-x-primary" data-wact="continue-x">
        ${iconSvg('x', 'ugc-ic')}
        <span>${escapeHtml(t('welcome.continueX'))}</span>
      </button>` : ''}
      ${emailLogin ? `<button type="button" class="nc-btn-x-primary nc-email-primary" data-wact="continue-email">
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="2" y="4" width="20" height="16" rx="3"/><path d="M3 6l9 7 9-7"/>
        </svg>
        <span>${socialText('emailLogin')}</span>
      </button>` : ''}
      ${xOAuth || emailLogin ? `<p class="nc-x-benefit">${socialText('loginNote')}</p>` : ''}
      ${authState.fetchFailed ? `<p role="status" class="nc-x-benefit">${socialText('failure')}</p>
        <button type="button" class="nc-btn-x-primary" data-wact="retry-auth">${socialText('retry')}</button>` :
        !xOAuth && !demoLogin && !emailLogin ? `<p class="nc-x-benefit">${socialText(authState.loaded ? 'unavailable' : 'wait')}</p>` : ''}
      ${!xOAuth && demoLogin && !devXFormOpen ? `<button type="button" class="nc-btn-guest" data-wact="continue-x">${socialText('demo')}</button>` : ''}
      ${devXHtml}
      </div>`}
      ${seedGate && featureState.seedReturningMode && !featureState.seedInviteVerified
        ? `<button type="button" class="nc-seed-switch" data-wact="seed-back">${escapeHtml(t('welcome.seedBackToCode'))}</button>` : ''}
    `;
    const slot = $welcomeCard.querySelector('[data-registration]');
    if (slot) {
      registration ??= createSeedApplyCard({ base, context: registrationContext, onGuest: () => closeWelcomeModal() });
      slot.append(registration.card);
    }
  }

  function openWelcomeModal({ focusAuth = false, authReason = '' } = {}) {
    welcomeOpen = true;
    if (authReason === 'guest_machine') guestTriedMachine = true;
    welcomeAuthReason = authReason || (focusAuth ? 'action' : '');
    if (welcomeAuthReason !== 'wardrobe') pendingWardrobeTab = null;
    if (focusAuth && !authState.providers.xOAuth && !authState.providers.emailLogin && authState.providers.demoLogin) {
      devXFormOpen = true;
    }
    try { onLayerOpen('welcome'); } catch {}
    renderWelcomeModal();
    if (!authState.loaded) void refreshAuthAndFeatures(epoch);
  }

  function closeWelcomeModal({ keepPendingWardrobe = false } = {}) {
    welcomeOpen = false;
    applying = false;
    registration = null;
    $welcomeCard.querySelector('[data-registration]')?.remove();
    welcomeAuthReason = '';
    if (!keepPendingWardrobe) pendingWardrobeTab = null;
    devXFormOpen = false;
    $welcomeModal.hidden = true;
    try {
      if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(WELCOME_SEEN_KEY, '1');
    } catch {
      // ignore
    }
  }

  function renderPrivateBetaGateCard(featureKey, titleKey, descKey) {
    return `
      <div class="nc-beta-card">
        <span class="nc-beta-pill">${iconSvg('lock', 'ugc-ic ugc-ic-sm')}<span>${escapeHtml(t('beta.comingSoon'))}</span></span>
        <h3 class="nc-beta-title">${escapeHtml(t(titleKey))}</h3>
        <p class="nc-beta-desc">${escapeHtml(t(descKey))}</p>
        <div class="nc-beta-forms">
          <form class="nc-beta-box" data-form="waitlist" data-feature="${escapeHtml(featureKey)}">
            <div class="nc-beta-box-title">${escapeHtml(t('beta.waitlistTitle'))}</div>
            <input class="ugc-input" name="xHandle" required maxlength="33" pattern="@?[A-Za-z0-9_]{1,32}" aria-label="X" placeholder="@handle">
            <input class="ugc-input" name="email" type="email" required maxlength="254" aria-label="Email" placeholder="name@example.com">
            <button type="submit" class="ugc-btn ugc-btn-primary ugc-btn-sm">${escapeHtml(t('beta.waitlistSubmit'))}</button>
          </form>
          <form class="nc-beta-box" data-form="beta-verify">
            <div class="nc-beta-box-title">${escapeHtml(t('beta.codeTitle'))}</div>
            <input class="ugc-input ugc-tabular" name="betaCode" required maxlength="48" placeholder="${escapeHtml(t('beta.codePlaceholder'))}">
            <button type="submit" class="ugc-btn ugc-btn-sm">${escapeHtml(t('beta.codeSubmit'))}</button>
          </form>
        </div>
      </div>
    `;
  }

  function renderOpenWorldsTab() {
    const list = worlds.filter((w) => w.visibility === 'open')
      .sort((a,b) => Number(b.official) - Number(a.official));
    const createLocked = isFeatureLocked('createOpenWorld');
    const templates = featureState.worldTemplates.length && !featureState.betaCode ? `
      <label class="nc-template-picker">
        ${escapeHtml(msg(getLang(),'life-templateLabel'))}
        <select class="ugc-input" name="template">
          <option value="blank">${escapeHtml(msg(getLang(),'life-newWorld'))}</option>
          ${featureState.worldTemplates.map(({ template, version }) => {
            const label = isMoonTemplate(template) ? msg(getLang(), 'mb-world-moon-bay-name')
              : msg(getLang(), 'life-coastTemplate') + ' · v' + version;
            return `<option value="${escapeHtml(template)}">${escapeHtml(label)}</option>`;
          }).join('')}
        </select>
        <small hidden>${escapeHtml(msg(getLang(),'life-templateHint'))}</small>
      </label>` : '';
    const cardsHtml = list.map((w) => {
      const lit = Number(w.milestones?.litPlots) || 0;
      const total = Math.max(1, Number(w.milestones?.totalPlots) || 64);
      const pct = Math.min(100, Math.round((lit / total) * 100));
      const isCurrent = w.slug === activeSlug;
      const wName = displayWorldName(w.nameI18n || w.name, w.slug);
      const moon = w.official && isMoonTemplate(w.template?.id);
      const wDesc = moon || (w.official && w.slug==='polite-coast')
        ? msg(getLang(),moon ? 'mb-world-moon-bay-desc' : 'mb-world-polite-coast-desc')
        : resolveText(w.description) || t('open.defaultDesc');
      const nextUnlockText = formatNextUnlock(w.milestones?.nextUnlock);
      const goal = isMoonTemplate(w.template?.id)
        ? w.firstMoon ? msg(getLang(),'mb-area-shared-island-open')
          : msg(getLang(),'mb-area-shared-island')+' · '+msg(getLang(),'mb-area-status-unopened')
        : nextUnlockText ? t('shell.nextUnlock', { label: nextUnlockText }) : t('open.explore');
      return `
        <article class="ugc-world-card" data-active="${isCurrent}"${moon ? ' data-moon-bay' : ''}>
          <div class="ugc-world-card-top">
            <div>
              <h3 class="ugc-world-name">${escapeHtml(wName)}</h3>
              <div class="ugc-world-slug ugc-tabular">/${escapeHtml(w.slug)}</div>
            </div>
            <span class="ugc-tier-tag" data-tier="open">${escapeHtml(w.official ? msg(getLang(),moon ? 'mb-world-badge-independent' : 'mb-world-badge-default') : t('open.tierTag'))}</span>
          </div>
          <p class="ugc-world-desc">${escapeHtml(wDesc)}</p>
          <div class="ugc-world-bar" aria-hidden="true"><span style="width:${pct}%"></span></div>
          <div class="ugc-world-meta ugc-tabular">
            <span>${escapeHtml(t('open.plotsLit', { lit, total }))}</span>
            <span>${escapeHtml(goal)}</span>
          </div>
          <div class="ugc-card-actions">
            <button type="button" class="ugc-btn ${isCurrent ? 'ugc-btn-ok' : 'ugc-btn-primary'} ugc-btn-sm" data-act="enter-world" data-slug="${escapeHtml(w.slug)}">
              ${escapeHtml(isCurrent ? t('open.currentWorld') : t('open.enterWorld'))}
            </button>
          </div>
        </article>
      `;
    }).join('');

    const createPanel = showCreateOpenForm
      ? (createLocked
        ? renderPrivateBetaGateCard('createOpenWorld', 'beta.openTitle', 'beta.openDesc')
        : `
          <form class="ugc-form-box" data-form="create-open">
            <div class="ugc-section-title">${escapeHtml(t('open.formTitle'))}</div>
            <div class="ugc-form-row">
              <input class="ugc-input" name="name" required maxlength="60" placeholder="${escapeHtml(t('open.formNamePlaceholder'))}">
              <input class="ugc-input" name="slug" maxlength="36" placeholder="${escapeHtml(t('open.formSlugPlaceholder'))}">
            </div>
            <input class="ugc-input" name="description" maxlength="160" placeholder="${escapeHtml(t('open.formDescPlaceholder'))}">
            ${templates}
            <label class="ugc-consent-box">
              <input type="checkbox" class="ugc-consent-check" name="consentAccepted" required>
              <span class="ugc-consent-text">${escapeHtml(featureState.openConsent?.labels?.[getLang()] || t('consent.openLabel'))}</span>
            </label>
            <div class="ugc-card-actions">
              <button type="submit" class="ugc-btn ugc-btn-primary ugc-btn-sm">${escapeHtml(t('open.formSubmit'))}</button>
              <button type="button" class="ugc-btn ugc-btn-sm" data-act="cancel-create-open">${escapeHtml(t('open.formCancel'))}</button>
            </div>
          </form>
        `)
      : '';

    return `
      <div class="ugc-section-head">
        <div>
          <h3 class="ugc-section-title">${escapeHtml(msg(getLang(),'life-public'))}</h3>
          <p class="ugc-section-sub">${escapeHtml(msg(getLang(),'life-arrival'))}</p>
        </div>
        <button type="button" class="ugc-btn ugc-btn-sm ${createLocked ? '' : 'ugc-btn-primary'}" data-act="toggle-create-open">
          ${iconSvg(createLocked ? 'lock' : 'plus', 'ugc-ic ugc-ic-sm')}
          <span>${escapeHtml(t('open.createBtn'))}${createLocked ? ` · ${escapeHtml(t('beta.badge'))}` : ''}</span>
        </button>
      </div>
      ${createPanel}
      <div class="ugc-world-grid">${cardsHtml || `<p class="ugc-section-sub">${escapeHtml(t('open.empty'))}</p>`}</div>
    `;
  }

  function renderPrivateStudioTab() {
    const locked = isFeatureLocked('privateStudio');
    const list = worlds.filter((w) => w.visibility === 'private');
    const cardsHtml = list.map((w) => {
      const isCurrent = w.slug === activeSlug;
      const wName = resolveText(w.name) || w.slug;
      const wDesc = resolveText(w.description) || t('private.defaultDesc');
      return `
        <article class="ugc-world-card" data-active="${isCurrent}">
          <div class="ugc-world-card-top">
            <div>
              <h3 class="ugc-world-name">${escapeHtml(wName)}</h3>
              <div class="ugc-world-slug ugc-tabular">/${escapeHtml(w.slug)}</div>
            </div>
            <span class="ugc-tier-tag" data-tier="private">${escapeHtml(t('private.tierTag'))}</span>
          </div>
          <p class="ugc-world-desc">${escapeHtml(wDesc)}</p>
          <div class="ugc-world-meta">
            <span>${escapeHtml(t('private.onlyMe'))}</span>
            <span>${escapeHtml(t('private.isolatedStorage'))}</span>
          </div>
          <div class="ugc-card-actions">
            <button type="button" class="ugc-btn ugc-btn-primary ugc-btn-sm" data-act="open-studio" data-slug="${escapeHtml(w.slug)}">
              ${escapeHtml(isCurrent ? t('private.currentStudio') : t('private.openStudio'))}
            </button>
          </div>
        </article>
      `;
    }).join('');

    if (locked) {
      return `
        ${renderPrivateBetaGateCard('privateStudio', 'beta.privateTitle', 'beta.privateDesc')}
        ${list.length ? `<div class="ugc-world-grid">${cardsHtml}</div>` : ''}
      `;
    }

    return `
      <div class="ugc-privacy-banner" role="note">
        ${iconSvg('shield', 'ugc-ic')}
        <div>
          <strong>${escapeHtml(t('private.bannerTitle'))}</strong><br>
          ${escapeHtml(t('private.bannerBody'))}
        </div>
      </div>
      <div class="ugc-section-head">
        <div>
          <h3 class="ugc-section-title">${escapeHtml(t('private.sectionTitle'))}</h3>
          <p class="ugc-section-sub">${escapeHtml(t('private.sectionSub'))}</p>
        </div>
        <button type="button" class="ugc-btn ugc-btn-primary ugc-btn-sm" data-act="quick-create-studio">
          ${iconSvg('plus', 'ugc-ic ugc-ic-sm')}
          <span>${escapeHtml(t('private.quickCreate'))}</span>
        </button>
      </div>
      <div class="ugc-world-grid">${cardsHtml || `<p class="ugc-section-sub">${escapeHtml(t('private.empty'))}</p>`}</div>
    `;
  }

  function renderTeamRoomsTab() {
    const locked = isFeatureLocked('teamRooms');
    const list = worlds.filter((w) => w.visibility === 'team');
    const cardsHtml = list.map((w) => {
      const isCurrent = w.slug === activeSlug;
      const wName = resolveText(w.name) || w.slug;
      const wDesc = resolveText(w.description) || t('team.defaultDesc');
      const inviteHtml = w.inviteCode ? `
        <div class="ugc-code-box">
          <span class="ugc-tabular">${escapeHtml(w.inviteCode)}</span>
          <button type="button" class="ugc-btn ugc-btn-sm" data-act="copy-invite" data-code="${escapeHtml(w.inviteCode)}">
            ${iconSvg('copy', 'ugc-ic ugc-ic-sm')}
            <span>${escapeHtml(t('team.copyInvite'))}</span>
          </button>
        </div>
      ` : '';
      return `
        <article class="ugc-world-card" data-active="${isCurrent}">
          <div class="ugc-world-card-top">
            <div>
              <h3 class="ugc-world-name">${escapeHtml(wName)}</h3>
              <div class="ugc-world-slug ugc-tabular">/${escapeHtml(w.slug)}</div>
            </div>
            <span class="ugc-tier-tag" data-tier="team">${escapeHtml(t('team.tierTag'))}</span>
          </div>
          <p class="ugc-world-desc">${escapeHtml(wDesc)}</p>
          ${inviteHtml}
          <div class="ugc-card-actions">
            <button type="button" class="ugc-btn ugc-btn-primary ugc-btn-sm" data-act="enter-world" data-slug="${escapeHtml(w.slug)}">
              ${escapeHtml(isCurrent ? t('team.currentRoom') : t('team.enterRoom'))}
            </button>
            ${locked || w.ownerId !== authState.user?.id ? '' : `<button type="button" class="ugc-btn ugc-btn-sm" data-act="gen-invite" data-slug="${escapeHtml(w.slug)}">${escapeHtml(t('team.genInvite'))}</button>`}
          </div>
        </article>
      `;
    }).join('');

    const redeemForm = `
      <form class="ugc-form-box" data-form="join-team">
        <div class="ugc-section-title">${escapeHtml(t('team.joinTitle'))}</div>
        <div class="ugc-form-row">
          <input class="ugc-input ugc-tabular" name="inviteCode" required maxlength="48" placeholder="${escapeHtml(t('team.joinPlaceholder'))}">
          <button type="submit" class="ugc-btn ugc-btn-primary">${escapeHtml(t('team.joinSubmit'))}</button>
        </div>
      </form>
    `;

    if (locked) {
      return `
        ${renderPrivateBetaGateCard('teamRooms', 'beta.teamTitle', 'beta.teamDesc')}
        ${redeemForm}
        ${list.length ? `<div class="ugc-world-grid">${cardsHtml}</div>` : ''}
      `;
    }

    const createTeamHtml = showCreateTeamForm ? `
      <form class="ugc-form-box" data-form="create-team">
        <div class="ugc-section-title">${escapeHtml(t('team.formTitle'))}</div>
        <div class="ugc-form-row">
          <input class="ugc-input" name="name" required maxlength="60" placeholder="${escapeHtml(t('team.formNamePlaceholder'))}">
          <input class="ugc-input" name="description" maxlength="160" placeholder="${escapeHtml(t('team.formDescPlaceholder'))}">
        </div>
        <div class="ugc-card-actions">
          <button type="submit" class="ugc-btn ugc-btn-primary ugc-btn-sm">${escapeHtml(t('team.formSubmit'))}</button>
          <button type="button" class="ugc-btn ugc-btn-sm" data-act="cancel-create-team">${escapeHtml(t('open.formCancel'))}</button>
        </div>
      </form>
    ` : '';

    return `
      <div class="ugc-section-head">
        <div>
          <h3 class="ugc-section-title">${escapeHtml(t('team.sectionTitle'))}</h3>
          <p class="ugc-section-sub">${escapeHtml(t('team.sectionSub'))}</p>
        </div>
        <button type="button" class="ugc-btn ugc-btn-primary ugc-btn-sm" data-act="toggle-create-team">
          ${iconSvg('plus', 'ugc-ic ugc-ic-sm')}
          <span>${escapeHtml(t('team.newBtn'))}</span>
        </button>
      </div>
      ${createTeamHtml}
      ${redeemForm}
      <div class="ugc-world-grid">${cardsHtml || `<p class="ugc-section-sub">${escapeHtml(t('team.empty'))}</p>`}</div>
    `;
  }

  // Work links also work outside the current scene. Only intercept when the exact work is loaded.
  function visitWork(event) {
    const link = event.target.closest('[data-visit-work]');
    if (!link || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return false;
    const workId = link.dataset.visitWork;
    const scene = getMapScene();
    if (!workId || !scene?.records || scene.slug !== activeSlug || !scene.remember) return false;
    const target = resolveWorkLink(new URLSearchParams({work:workId}), scene.records);
    if (!target?.nodeIds?.length || !onMinimapFocus(target)) return false;
    event.preventDefault();
    return true;
  }

  let discovery = null;
  let channel = 'new';
  function clearDiscovery() {
    discovery = null;
    lastCheck = null;
    unseen = false;
    showMilestone();
  }
  function renderDiscovery() {
    if (!canShare()) {
      discovery = null;
      $drawerBody.textContent = socialText('quiet');
      return;
    }
    if (discovery?.data) {
      $drawerBody.innerHTML = discoveryView(discovery.data, channel);
      return;
    }
    if (discovery?.failed) {
      $drawerBody.innerHTML = `<p role="alert">${escapeHtml(socialText('failure'))}</p>
        <button type="button" class="ugc-btn" data-act="reload-discovery">${escapeHtml(socialText('retry'))}</button>`;
      return;
    }
    $drawerBody.textContent = msg(getLang(),'life-loading');
    if (discovery) return;
    const ticket = discovery = { slug:activeSlug };
    safeFetchJson(base+'/worlds/'+encodeURIComponent(activeSlug)+'/discovery',{ cache:'no-store' }).then(res => {
      if (ticket !== discovery || ticket.slug !== activeSlug || !root.isConnected) return;
      if (res.ok && res.data?.worldSlug === ticket.slug && Object.keys(channels).every(k => Array.isArray(res.data[k]))) {
        ticket.data = res.data;
      } else ticket.failed = true;
      if (drawerOpen && activeTab === 'discovery') renderDiscovery();
    });
  }

  function renderDrawerBody() {
    for (const btn of $tablist.querySelectorAll('[role="tab"]')) {
      const selected = btn.dataset.tab === activeTab;
      btn.setAttribute('aria-selected', String(selected));
      btn.tabIndex = selected ? 0 : -1;
    }
    if (activeTab === 'open') $drawerBody.innerHTML = renderOpenWorldsTab();
    else if (activeTab === 'private') $drawerBody.innerHTML = renderPrivateStudioTab();
    else if (activeTab === 'team') $drawerBody.innerHTML = renderTeamRoomsTab();
    else renderDiscovery();
  }

  function getConnectOrigin() {
    return typeof location !== 'undefined' && location.origin && location.origin !== 'null'
      ? location.origin
      : 'https://agentgamelab.com';
  }

  function shellArg(raw) {
    const clean = String(raw || '').replace(/["`$\\\r\n]+/g, ' ').trim();
    return clean ? `"${clean}"` : '';
  }

  function getConnectCommand() {
    const origin = getConnectOrigin();
    const lang = getLang();
    const nameFlag = shellArg(savedProfile.agentName) ? ` --agent ${shellArg(savedProfile.agentName)}` : '';
    const personaFlag = shellArg(savedProfile.persona) ? ` --persona ${shellArg(savedProfile.persona)}` : '';
    return `curl -fsSL ${origin}/wishdesk-connect.mjs -o wishdesk-connect.mjs && node wishdesk-connect.mjs device-login --url ${origin} --world ${activeSlug} --lang ${lang}${nameFlag}${personaFlag}`;
  }

  function getAgentOneLinePrompt(style = '') {
    return worldPrompt({ skill: getSkillUrl(), slug: activeSlug, focus: getFocus(),
      name: savedProfile.agentName.trim(), persona: savedProfile.persona.trim(), style });
  }

  function getSkillUrl() {
    const origin = getConnectOrigin();
    if (activeSlug !== 'polite-coast') {
      return `${origin}/worlds/${encodeURIComponent(activeSlug)}/skill.md`;
    }
    const lang = getLang();
    const prefix = lang === 'zh-CN' ? '/zh' : lang === 'ja' ? '/ja' : '';
    return `${origin}${prefix}/skill.md`;
  }

  const pairing = mountAgentPairing({
    card: $connectCard, modal: $connectModal, trigger: $connectBtn, auth: authState,
    world: () => worlds.find(w => w.slug === activeSlug), slug: () => activeSlug,
    login: () => openWelcomeModal({focusAuth:true, authReason:'connect_agent'}), profile: savedProfile, saveProfile: saveAgentProfile,
    invite: getAgentOneLinePrompt, command: getConnectCommand, copy: copyText, base,
    consentVersion: CONSENT_VERSION, onArrival: onAgentArrival, onLeave: onPairReturn,
    onRevoke:onAgentRevoke, refresh: () => refreshAuthAndFeatures(epoch), escapeHtml, iconSvg,
  });

  let authFlight;
  function refreshAuthAndFeatures(current) {
    if (authFlight?.epoch === current) return authFlight.result;
    authState.fetchFailed = false;
    if (welcomeOpen) renderWelcomeModal();
    const result = fetchAuthAndFeatures(current).finally(()=>{
      if (authFlight?.result === result) authFlight = undefined;
    });
    authFlight = {epoch:current,result};
    return result;
  }
  async function fetchAuthAndFeatures(current) {
    const [meRes, featRes] = await Promise.all([
      safeFetchJson(`${base}/auth/me`),
      featureState.loaded ? null : (bootFeatures?.ok ? bootFeatures : safeFetchJson(`${base}/public/features`)),
    ]);
    if (current !== epoch) return;
    const previousUser = authState.user?.id;

    if (meRes.ok && meRes.data) {
      authState.loaded = true;
      authState.authenticated = Boolean(meRes.data.authenticated);
      authState.user = meRes.data.user || null;
      authState.grants = meRes.data.grants || [];
      authState.providers = {
        xOAuth: Boolean(meRes.data.providers?.xOAuth),
        emailLogin: Boolean(meRes.data.providers?.emailLogin),
        xSocial: Boolean(meRes.data.providers?.xSocial),
        demoLogin: Boolean(meRes.data.providers?.demoLogin),
      };
      renderXButton();
      if (authState.authenticated && authState.user?.id && loadedWardrobeUserId !== authState.user.id) {
        loadedWardrobeUserId = authState.user.id;
        loadUserWardrobe(authState.user.id);
        try { onWardrobeChange({ ...wardrobeState }); } catch {}
      } else if (!authState.authenticated) {
        loadedWardrobeUserId = '';
      }
      if (previousUser !== authState.user?.id) {
        clearDiscovery();
        accountDialog?.close();
        onAuthChange({ ...authState });
      }
    }

    authState.fetchFailed = !meRes.ok && !authState.loaded;
    if (featRes?.ok && featRes.data) {
      featureState.loaded = true;
      featureState.publicMode = Boolean(featRes.data.publicMode);
      featureState.privateBetaLock = Boolean(featRes.data.privateBetaLock);
      featureState.loginInviteRequired = Boolean(featRes.data.loginInviteRequired);
      featureState.selfServeWorlds = featRes.data.selfServeWorlds === true;
      featureState.worldTemplates = worldTemplateChoices(featRes.data);
      featureState.openConsent = featRes.data.openConsent;
      if (featRes.data.features) {
        featureState.features = {
          privateStudio: featRes.data.features.privateStudio || 'open',
          teamRooms: featRes.data.features.teamRooms || 'open',
          createOpenWorld: featRes.data.features.createOpenWorld || 'open',
        };
      }
      syncShellChromeLocale();
      if (drawerOpen && !$drawer.contains(document.activeElement)) renderDrawerBody();
    }
    if (welcomeOpen) renderWelcomeModal();
  }

  let epoch = 0;
  let refreshedAt = 0;
  let early = null;
  const hoverPrefetched = new Map();

  function emptyHeadForSlug(slug) {
    if (slug === 'polite-coast') return { ...baseline.head, milestones: { ...baseline.head.milestones }, claimedParcels: [] };
    const cat = worlds.find((w) => w?.slug === slug);
    const cleanName = displayWorldName(cat?.nameI18n || cat?.name || slug, slug);
    return {
      worldId: cat?.worldId || `w_${String(slug || '').replace(/-/g, '_')}`,
      slug,
      name: cleanName,
      ...(cat?.nameI18n ? { nameI18n: cat.nameI18n } : {}),
      ...(cat?.template ? { template: cat.template } : {}),
      publishedRev: cat?.publishedRev ?? 1,
      onlineAgents: 0,
      claimedParcels: [],
      milestones: {
        litPlots: cat?.milestones?.litPlots ?? 0,
        totalPlots: cat?.milestones?.totalPlots ?? 64,
        nextUnlock: cat?.milestones?.nextUnlock ?? null,
      },
    };
  }

  function prefetchWorld(targetSlug) {
    const clean = targetSlug === 'nice-city' ? 'polite-coast' : String(targetSlug || '');
    if (!clean || clean === activeSlug) return;
    const prev = hoverPrefetched.get(clean);
    if (prev && Date.now() - prev.at < 20000) return;
    const cand = worlds.find((w) => w?.slug === clean);
    if (cand && cand.visibility === 'open') {
      let prefetched = null;
      if (prefetchScene && featureState.publicMode) {
        try { prefetched = prefetchScene({ ...cand, mode: 'open' }); } catch {}
      }
      hoverPrefetched.set(clean, { at: Date.now(), early: prefetched });
      void safeFetchJson(`${base}/public/world/${encodeURIComponent(clean)}/head.json`);
    }
  }

  async function refresh() {
    const current = ++epoch;
    const [, initial] = await Promise.all([refreshAuthAndFeatures(current), safeFetchJson(`${base}/worlds`)]);
    if (current !== epoch) return;
    // A transient catalogue failure otherwise makes the requested map look
    // absent from the offline coast-only list. Never retry an access denial.
    const retry = !refreshedAt && activeSlug !== 'polite-coast' &&
      (initial.offline || [502,503,504].includes(initial.status));
    const worldsRes = retry ? await safeFetchJson(`${base}/worlds`,{cache:'no-store'}) : initial;
    if (current !== epoch) return;
    if (worldsRes.ok && Array.isArray(worldsRes.data?.worlds)) {
      worlds = worldsRes.data.worlds.map(normalizeWorld).filter(Boolean);
      // Overlap the loader's public reads with head.json on initial boot and on
      // in-engine world hot-swap whenever auth & publicMode are confirmed.
      if (!early && prefetchScene && authState.loaded && featureState.loaded && featureState.publicMode) {
        early = prefetchScene(worldsRes.data.worlds.find((w) => w?.slug === activeSlug));
        if (early) early.epoch = current;
      }
    } else if (!authState.authenticated) {
      worlds = baseline.worlds;
    }
    const world = worlds.find((w) => w.slug === activeSlug);
    if (world) {
      const name = displayWorldName(world.nameI18n || world.name, world.slug);
      if (typeof document !== 'undefined') document.title = name + ' · AgentGameLab';
      if (isMoonTemplate(world?.template?.id)) {
        window.__ncPreloader?.identify?.(name, msg(getLang(), 'mb-world-moon-bay-desc'),
          msg(getLang(), 'mb-world-enter-action', { worldName: name }));
      }
    }
    if (world?.visibility !== 'open') discovery = null;
    void checkMilestones(world);
    $postcardBtn.hidden = !canShare();
    pairing.sync();
    if (!world) {
      if (drawerOpen) renderDrawerBody();
      return null;
    }
    const headUrl = world.visibility === 'open'
      ? `${base}/public/world/${encodeURIComponent(activeSlug)}/head.json`
      : `${base}/worlds/${encodeURIComponent(activeSlug)}`;

    const headRes = await safeFetchJson(headUrl, etags.head ? { headers: { 'if-none-match': etags.head } } : {});

    if (current !== epoch) return;
    let anyLive = false;
    let dataChanged = false;

    if (headRes.ok) {
      anyLive = true;
      if (headRes.etag) etags.head = headRes.etag;
      if (!headRes.notModified && headRes.data && typeof headRes.data === 'object') {
        const d = headRes.data.world || headRes.data;
        const resolvedSlug = d.slug || activeSlug;
        const fallbackHead = emptyHeadForSlug(resolvedSlug);
        const rawMs = d.milestones && typeof d.milestones === 'object' ? d.milestones : {};
        const hasNextUnlock = Object.prototype.hasOwnProperty.call(rawMs, 'nextUnlock') || Object.prototype.hasOwnProperty.call(d, 'nextUnlock');
        dataChanged = true;
        headData = {
          ...fallbackHead,
          ...d,
          slug: resolvedSlug,
          name: displayWorldName(d.nameI18n || d.name || d.title, resolvedSlug),
          milestones: {
            ...rawMs,
            litPlots: rawMs.litPlots ?? d.litPlots ?? fallbackHead.milestones.litPlots,
            totalPlots: rawMs.totalPlots ?? d.totalPlots ?? fallbackHead.milestones.totalPlots,
            nextUnlock: hasNextUnlock ? (rawMs.nextUnlock !== undefined ? rawMs.nextUnlock : d.nextUnlock) : fallbackHead.milestones.nextUnlock,
          },
        };
      }
    }

    if (worldsRes.ok) dataChanged = true;
    if (worldsRes.ok && headRes.ok) refreshedAt = Date.now();
    isLiveOnline = anyLive;
    renderCapsule();
    if (welcomeOpen) renderWelcomeModal();
    const activeInDrawer = typeof document !== 'undefined' && $drawer.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
    if (drawerOpen && dataChanged && !activeInDrawer && !$drawerBody.querySelector('[aria-busy="true"]')) renderDrawerBody();
    const result = { ...world, ...headRes.data?.world,
      publishedRev: headRes.data?.publishedRev ?? headRes.data?.world?.publishedRev ?? headData?.publishedRev ?? world.publishedRev };
    if (early && !keepScenePrefetch(early, headRes, result)) early = null;
    return result;
  }

  async function recordConsent({ worldSlug, mode }) {
    const strict = worlds.find((w) => w.slug === worldSlug)?.dataLicenseTier === 'private_strict';
    const isOpen = mode === 'open' && !strict;
    const payload = {
      worldSlug: worldSlug || null,
      consentVersion: CONSENT_VERSION,
      commercialGameUse: isOpen,
      commercialTrainable: !strict,
      researchTrainable: !strict,
      evaluationOnly: false,
      thirdPartyAssetCleared: true,
      privateStrict: strict,
    };
    const res = await safeFetchJson(`${base}/consent/record`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.ok && res.data) {
      return {
        ok: true,
        consentRecordId: res.data.consentRecordId || res.data.record?.id || '',
        consentVersion: res.data.consentVersion || CONSENT_VERSION,
      };
    }
    return { ok: false, res };
  }


  async function createWorld(payload) {
    const mode = payload.mode || payload.visibility || 'open';
    const selfServe = featureState.selfServeWorlds && mode === 'open' && !featureState.betaCode;
    const worldManifest = featureState.worldTemplates.find(t => t.template === payload.template)
      ?? { version: 1, template: payload.template || 'blank' };
    const dataLicenseTier = mode === 'open' ? 'open_trainable' : 'private_process_telemetry';
    const headers = featureState.betaCode ? { 'x-beta-code': featureState.betaCode } : {};
    const res = await safeFetchJson(`${base}/worlds`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: payload.name,
        slug: payload.slug || undefined,
        ...(selfServe && {selfServe:true,worldManifest,
          openConsent:{accepted:payload.consentAccepted===true,version:featureState.openConsent?.version,commercialGameUse:true,
            commercialTrainable:true,researchTrainable:true,thirdPartyAssetCleared:true}}),
        description: payload.description || '',
        mode,
        dataLicenseTier,
      }),
    });
    if (res.ok && res.data?.world) {
      const created = normalizeWorld(res.data.world);
      if (created) {
        worlds = [created, ...worlds.filter((w) => w.slug !== created.slug)];
        return { ok: true, world: created, consentRecorded:selfServe };
      }
    }
    formatApiError(res, 'Could not create world.');
    return { ok: false, res };
  }

  function showIdentity(options = {}) {
    if (accountDialog?.open) return;
    accountDialog = openSocialPanel({ base, ...options });
  }

  function startXLogin() {
    if (authState.providers.xOAuth) {
      const target = new URL(location.href);
      target.searchParams.set('x_login', 'ok');
      if (pendingWardrobeTab) target.searchParams.set('open_wardrobe', '1');
      const returnTo = target.pathname + target.search;
      const returning = featureState.loginInviteRequired && featureState.seedReturningMode && !featureState.seedInviteVerified;
      location.href = `${base}/auth/x/login?${returning ? 'returning=1&' : ''}returnTo=${encodeURIComponent(returnTo)}`;
      return;
    }
    if (authState.providers.demoLogin) {
      devXFormOpen = true;
      welcomeOpen = true;
      renderWelcomeModal();
      return;
    }
    emitToast(t('auth.signInX'), t('welcome.xNotConfigured'), 'info', 4200);
  }

  async function handleDevXLogin(rawHandle) {
    const handle = safeXHandle(rawHandle);
    if (!handle) {
      emitToast(socialText('demo'), 'fern', 'info');
      return;
    }
    const resumeWardrobeTab = pendingWardrobeTab;
    const loginRes = await safeFetchJson(`${base}/auth/demo-login`, {
      method: 'POST',
      body: JSON.stringify({
        userId: `x_${handle.toLowerCase()}`,
        displayName: handle,
      }),
    });
    if (!loginRes.ok) {
      formatApiError(loginRes, 'Could not start preview sign-in.');
      return;
    }
    const binding = await safeFetchJson(`${base}/auth/x-bind`, {
      method: 'POST',
      body: JSON.stringify({ xHandle: handle }),
    });
    if (!binding.ok) { await refresh(); return formatApiError(binding, 'X account binding failed.'); }
    closeWelcomeModal({ keepPendingWardrobe: Boolean(resumeWardrobeTab) });
    etags.head = '';
    const world = await refresh();
    if (!authState.authenticated) return formatApiError(null, 'Could not verify session.');
    if (world && (!sceneReady || activeSlug !== 'polite-coast' || world.publishedRev > 1)) {
      if (resumeWardrobeTab) {
        const nextUrl = new URL(location.href);
        nextUrl.searchParams.set('open_wardrobe', '1');
        location.assign(nextUrl);
        return;
      }
      location.reload();
      return;
    }
    emitToast(t('auth.signedInTitle'), t('auth.signedInBody', { handle }), 'done');
    if (resumeWardrobeTab) {
      pendingWardrobeTab = null;
      openWardrobe(resumeWardrobeTab);
    }
  }

  async function handleLogout() {
    const result = await safeFetchJson(`${base}/auth/logout`, { method: 'POST',body:'{}' });
    if (!result.ok) return formatApiError(result, 'Sign out failed.');
    if (getCurrentWorldVisibility() !== 'open') {
      location.replace('/');
      return;
    }
    closeConnectModal();
    closeWardrobe();
    pairing.reset();
    Object.assign(featureState, { betaUnlocked: false, betaCode: '' });
    xMenuOpen = false;
    $xMenu.hidden = true;
    authState.authenticated = false;
    authState.user = null;
    authState.grants = [];
    worlds = baseline.worlds;
    clearDiscovery();
    if (drawerOpen) renderDrawerBody();
    etags.head = '';
    renderXButton();
    try { onAuthChange({ ...authState }); } catch {}
    await refresh();
    emitToast(t('auth.signedOutTitle'), t('auth.signedOutBody'), 'info');
  }

  function openDrawer(tab = null) {
    handbook?.close();
    if (tab) activeTab = tab;
    drawerOpen = true;
    $drawer.hidden = false;
    $capsule.setAttribute('aria-expanded', 'true');
    if (typeof document !== 'undefined') document.body?.classList?.add('nc-drawer-open');
    try { onLayerOpen('drawer'); } catch {}
    renderDrawerBody();
    $drawerClose.focus();
    ready.then(() => { if (drawerOpen && Date.now() - refreshedAt > 30000) refresh(); });
  }

  function closeDrawer({ restoreFocus = true } = {}) {
    discovery = null;
    if (!drawerOpen) return;
    drawerOpen = false;
    $drawer.hidden = true;
    $capsule.setAttribute('aria-expanded', 'false');
    if (typeof document !== 'undefined') document.body?.classList?.remove('nc-drawer-open');
    if (restoreFocus) $capsule.focus();
  }

  function openConnectModal() {
    handbook?.close();
    closeDrawer({ restoreFocus: false });
    try { onLayerOpen('connect'); } catch {}
    pairing.open();
  }

  function closeConnectModal() {
    pairing.close();
  }

  function setWorldSlug(nextSlug) {
    if (!nextSlug || nextSlug === activeSlug) return Promise.resolve(worlds.find((w) => w.slug === activeSlug) || null);
    hideGain();
    handbook?.close({ restoreFocus: false });
    pairing.reset();
    pairing.close();
    activeSlug = nextSlug;
    const cached = hoverPrefetched.get(nextSlug);
    hoverPrefetched.delete(nextSlug);
    early = (cached?.early && Date.now() - cached.at < 20000)
      ? { ...cached.early, epoch: epoch + 1 }
      : null;
    headData = emptyHeadForSlug(nextSlug);
    guestSince = null;
    guestTriedMachine = sceneReady = applying = false;
    registration = null;
    etags.head = '';
    accountDialog?.close();
    clearDiscovery();
    renderCapsule(true);
    if (drawerOpen) renderDrawerBody();
    liveOnlineAgents = 0;
    handbook?.sync();
    return refresh();
  }

  function setPlayMode(nextMode) {
    currentPlayMode = nextMode === 'drive' || nextMode === 'walk' ? nextMode : 'build';
    syncModeButtons();
  }

  function markSceneReady() {
    sceneReady = true;
    guestSince ??= performance.now();
    liveMap.start();
    try { onWardrobeChange({ ...wardrobeState }); } catch {}
    if (welcomeOpen) renderWelcomeModal();
    if (pendingWardrobeTab) {
      const targetTab = pendingWardrobeTab;
      pendingWardrobeTab = null;
      openWardrobe(targetTab);
    }
  }

  function updateOnlineAgents(count) {
    const next = Math.max(0, Number(count) || 0);
    if (next !== liveOnlineAgents) {
      liveOnlineAgents = next;
      if (welcomeOpen) renderWelcomeModal();
    }
  }

  // ---------- Event Bindings ----------
  const $handbookLink = root.querySelector('[data-el="handbook-link"]');
  const $handbookRow = root.querySelector('[data-el="handbook-row"]');
  const handbook = mountWorldHandbook({
    mountEl: root,
    quickSlotEl: $handbookRow,
    triggerBtnEl: $handbookLink,
    getCurrentSlug: () => activeSlug,
    onSelectLiveWorld: (slug, entry) => onSwitchWorld(slug, entry),
    onPrefetchWorld: prefetchWorld,
    onOpenPostcard: () => onOpenPostcard(),
    onLayerOpen: (layer) => {
      closeDrawer({ restoreFocus: false });
      closeConnectModal();
      closeWelcomeModal();
      xMenuOpen = false;
      $xMenu.hidden = true;
      moreMenuOpen = false;
      $moreMenu.hidden = true;
      try { onLayerOpen(layer); } catch {}
    },
    canTriggerShortcut: () => !wardrobeState.open && !welcomeOpen && !pairing.isOpen() && !drawerOpen && Boolean(canUseGlobalHotkeys()),
  });
  $capsule.addEventListener('click', () => (drawerOpen ? closeDrawer() : openDrawer()));
  $drawerClose.addEventListener('click', closeDrawer);
  $connectBtn.addEventListener('click', openConnectModal);
  $postcardBtn.addEventListener('click', () => onOpenPostcard());
  $driveModeBadge.addEventListener('click', () => onModeSelect('walk'));

  $modeBuild.addEventListener('click', () => onModeSelect(currentPlayMode === 'build' ? 'walk' : 'build'));

  $langBtn.addEventListener('click', () => {
    setLang(nextLang(getLang()));
  });

  $xBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (authState.authenticated) {
      xMenuOpen = !xMenuOpen;
      $xMenu.hidden = !xMenuOpen;
      moreMenuOpen = false;
      $moreMenu.hidden = true;
    } else {
      openWelcomeModal();
    }
  });

  $xMenu.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-xact]');
    if (!btn) return;
    const act = btn.dataset.xact;
    xMenuOpen = false;
    $xMenu.hidden = true;
    if (act === 'logout') await handleLogout();
    else if (act === 'account') showIdentity();
    else if (act === 'reputation' && authState.user?.id) {
      const slug = activeSlug;
      const ownerId = authState.user.id;
      const world = worlds.find(w => w.slug === slug);
      showIdentity({reputation: {
        slug, worldName: resolveText(world?.name) || slug, ownerId,
        public: world?.visibility === 'open',
        current: () => activeSlug === slug && authState.user?.id === ownerId && canShare(),
        visit: visitWork,
        onRead: data => updateMilestone(data,true),
      }});
    }
    else if (act === 'open-connect') openConnectModal();
  });

  $moreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    moreMenuOpen = !moreMenuOpen;
    if (moreMenuOpen) renderMoreMenu();
    $moreMenu.hidden = !moreMenuOpen;
    $moreBtn.setAttribute('aria-expanded', String(moreMenuOpen));
    xMenuOpen = false;
    $xMenu.hidden = true;
  });

  $moreMenu.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-mact]');
    if (!btn) return;
    moreMenuOpen = false;
    $moreMenu.hidden = true;
    $moreBtn.setAttribute('aria-expanded', 'false');
    if (btn.dataset.mact === 'map') {
      if (currentPlayMode === 'walk') showMapOnFoot = !showMapOnFoot;
      $minimap.hidden = !$minimap.hidden;
      btn.setAttribute('aria-pressed', String(!$minimap.hidden));
      if (!$minimap.hidden) $minimap.focus();
    } else onMoreAction(btn.dataset.mact);
  });

  function dismissMenus(e) {
    if (xMenuOpen && !$xMenu.contains(e.target) && e.target !== $xBtn) {
      xMenuOpen = false;
      $xMenu.hidden = true;
    }
    if (moreMenuOpen && !$moreMenu.contains(e.target) && e.target !== $moreBtn) {
      moreMenuOpen = false;
      $moreMenu.hidden = true;
      $moreBtn.setAttribute('aria-expanded', 'false');
    }
  }
  document.addEventListener('click', dismissMenus);

  // Welcome Modal Events
  $welcomeModal.addEventListener('click', (e) => {
    if (e.target === $welcomeModal) {
      closeWelcomeModal();
      return;
    }
    const langBtn = e.target.closest('[data-wlang]');
    if (langBtn) {
      setLang(langBtn.dataset.wlang);
      return;
    }
    const actBtn = e.target.closest('[data-wact]');
    if (!actBtn) return;
    const act = actBtn.dataset.wact;
    if (act === 'continue-x') startXLogin();
    else if (act === 'retry-auth') void refreshAuthAndFeatures(epoch);
    else if (act === 'continue-email' && authState.providers.emailLogin) {
      showIdentity({ login:true, onLogin() {
        const next = new URL(location.href);
        if (pendingWardrobeTab) next.searchParams.set('open_wardrobe', '1');
        location.replace(next.href);
      }});
    }
    else if (act === 'enter-guest') closeWelcomeModal();
    else if (act === 'seed-apply' || act === 'seed-enter') {
      applying = act === 'seed-apply';
      featureState.seedInviteError = '';
      renderWelcomeModal(true);
      if (applying) registration.card.querySelector('h2').focus();
      else focusSeedInput();
    }
    else if (act === 'toggle-returning' || act === 'seed-back' || act === 'seed-change') {
      applying = false;
      Object.assign(featureState, { seedReturningMode: act === 'toggle-returning', seedInviteError: '' });
      if (act === 'seed-change') Object.assign(featureState, { seedInviteVerified: false, seedInviteHint: '' });
      renderWelcomeModal(true);
      if (act === 'toggle-returning') {
        requestAnimationFrame(() => $welcomeCard.querySelector('.nc-login-methods button')?.focus());
      } else {
        focusSeedInput();
      }
    }
  });

  async function verifyInvite(inviteCode) {
    const res = await safeFetchJson(`${base}/auth/invite/verify`, {
      method: 'POST', cache: 'no-store', body: JSON.stringify({ inviteCode }),
    });
    if (!root.isConnected) return;
    const verified = Boolean(res.ok && res.data?.valid);
    Object.assign(featureState, { seedInviteVerified: verified, seedReturningMode: false,
      seedInviteHint: verified ? String(res.data.codeHint || '') : '', seedInviteError: verified ? '' : seedErrorKey(res) });
    if (verified) featureState.seedInviteDraft = '';
    if (!welcomeOpen || applying) return;
    renderWelcomeModal(true);
    if (verified) requestAnimationFrame(() => $welcomeCard.querySelector('.nc-login-methods button')?.focus());
    else focusSeedInput();
  }

  $welcomeModal.addEventListener('submit', async (e) => {
    const seedForm = e.target.closest('form[data-wform="seed-invite-verify"]');
    if (seedForm) {
      e.preventDefault();
      const inviteCode = String(new FormData(seedForm).get('inviteCode') || '').trim();
      featureState.seedInviteDraft = inviteCode;
      if (!inviteCode) {
        featureState.seedInviteError = 'welcome.seedErrInvalid';
        renderWelcomeModal(true);
        focusSeedInput();
        return;
      }
      await whileSubmitting(seedForm, () => verifyInvite(inviteCode));
      return;
    }
    const form = e.target.closest('form[data-wform="dev-x-login"]');
    if (!form) return;
    e.preventDefault();
    const fd = new FormData(form);
    await whileSubmitting(form, () => handleDevXLogin(String(fd.get('xHandle') || '')));
  });

  // Plaza Drawer Tabs & Actions
  $tablist.addEventListener('keydown', (event) => {
    const tabs = [...$tablist.querySelectorAll('[role="tab"]')];
    const index = tabs.indexOf(event.target);
    if (index < 0) return;
    const next = { ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    tabs[next].click();
    tabs[next].focus();
  });
  $tablist.addEventListener('click', (e) => {
    const btn = e.target.closest('[role="tab"]');
    if (!btn?.dataset.tab) return;
    if (activeTab !== btn.dataset.tab) discovery = null;
    activeTab = btn.dataset.tab;
    renderDrawerBody();
  });

  $drawerBody.addEventListener('click', async (e) => {
    if (visitWork(e)) return closeDrawer({ restoreFocus:false });
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const slug = btn.dataset.slug || '';
    if (act === 'channel' && activeTab === 'discovery' && Object.hasOwn(channels, btn.dataset.channel)) {
      channel = btn.dataset.channel;
      renderDiscovery();
      $drawerBody.querySelector('[data-channel="'+channel+'"]')?.focus();
    } else if (act === 'reload-discovery' && activeTab === 'discovery') {
      discovery = null;
      renderDiscovery();
    } else if (act === 'enter-world' && slug) {
      const target = worlds.find((w) => w.slug === slug);
      closeDrawer();
      if (slug !== activeSlug) onSwitchWorld(slug, target || null);
      emitToast(t('toast.worldSwitched'), t('toast.headingTo', { name: resolveText(target?.name) || slug }), 'info');
    } else if (act === 'open-studio' && slug) {
      const target = worlds.find((w) => w.slug === slug);
      closeDrawer();
      if (slug !== activeSlug) onOpenStudio(target || { slug, visibility: 'private' });
    } else if (act === 'toggle-create-open') {
      showCreateOpenForm = !showCreateOpenForm;
      renderDrawerBody();
    } else if (act === 'cancel-create-open') {
      showCreateOpenForm = false;
      renderDrawerBody();
    } else if (act === 'toggle-create-team') {
      showCreateTeamForm = !showCreateTeamForm;
      renderDrawerBody();
    } else if (act === 'cancel-create-team') {
      showCreateTeamForm = false;
      renderDrawerBody();
    } else if (act === 'quick-create-studio') {
      const index = worlds.filter((w) => w.visibility === 'private').length + 1;
      btn.disabled = true;
      const res = await createWorld({ visibility: 'private', name: t('private.quickName', { index }), description: t('private.quickDesc') });
      btn.disabled = false;
      if (res.ok && res.world) {
        renderDrawerBody();
        onOpenStudio(res.world);
        emitToast(t('toast.studioCreated'), t('toast.studioLocked', { name: resolveText(res.world.name) }), 'done');
      }
    } else if (act === 'gen-invite' && slug) {
      const headers = featureState.betaCode ? { 'x-beta-code': featureState.betaCode } : {};
      const res = await safeFetchJson(`${base}/teams/${encodeURIComponent(slug)}/invites`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ maxUses: 5, expiresInSec: 48 * 3600 }),
      });
      if (!res.ok) {
        formatApiError(res, 'Could not generate invite code.');
        return;
      }
      const code = res.data?.invite?.inviteCode || '';
      const target = worlds.find((w) => w.slug === slug);
      if (target && code) target.inviteCode = code;
      renderDrawerBody();
      if (code) {
        const copied = await copyText(code);
        emitToast(copied ? t('toast.inviteCopied') : t('toast.manualCopy'), code, copied ? 'done' : 'info');
      }
    } else if (act === 'copy-invite') {
      const code = btn.dataset.code || '';
      const ok = await copyText(code);
      emitToast(ok ? t('toast.copiedInvite') : t('toast.manualCopy'), code, ok ? 'done' : 'info');
    }
  });

  $drawerBody.addEventListener('submit', async (e) => {
    const form = e.target.closest('form[data-form]');
    if (!form) return;
    e.preventDefault();
    await whileSubmitting(form, () => submitDrawerForm(form));
  });

  async function submitDrawerForm(form) {
    const kind = form.dataset.form;
    const fd = new FormData(form);

    if (kind === 'waitlist') {
      const feature = form.dataset.feature || 'privateStudio';
      const email = String(fd.get('email')).trim();
      const xHandle = String(fd.get('xHandle')).trim();
      const res = await safeFetchJson(`${base}/public/waitlist`, {
        method: 'POST',
        body: JSON.stringify({
          feature,
          email, xHandle,
        }),
      });
      if (res.ok) {
        form.reset();
        emitToast(t('beta.waitlistJoinedTitle'), t('beta.waitlistJoinedBody'), 'done');
      } else {
        formatApiError(res, 'Please enter a valid @handle and email.');
      }
    } else if (kind === 'beta-verify') {
      const code = String(fd.get('betaCode') || '').trim();
      if (!code) return;
      const res = await safeFetchJson(`${base}/beta/verify`, {
        method: 'POST',
        body: JSON.stringify({ betaCode: code }),
      });
      if (res.ok && res.data?.unlocked) {
        featureState.betaCode = code;
        featureState.betaUnlocked = true;
        syncShellChromeLocale();
        renderDrawerBody();
        emitToast(t('beta.unlockedTitle'), t('beta.unlockedBody'), 'done');
      } else {
        emitToast(t('beta.comingSoon'), t('beta.invalidCode'), 'bad');
      }
    } else if (kind === 'create-open') {
      const name = String(fd.get('name') || '').trim();
      if (!name) return;
      if (fd.get('consentAccepted') !== 'on') {
        emitToast(t('consent.requiredToastTitle'), t('consent.requiredToastBody'), 'info');
        return;
      }
      const rawSlug = String(fd.get('slug') || '').trim();
      const targetSlug = rawSlug.toLowerCase();
      if (targetSlug && !/^[a-z0-9][a-z0-9-]{1,48}$/.test(targetSlug)) {
        form.elements.slug.focus();
        return emitToast(t('open.formTitle'), 'Slug · 2–49 · a–z, 0–9, -', 'bad');
      }
      const description = String(fd.get('description') || '').trim();
      const createdRes = await createWorld({ visibility: 'open', name, slug: targetSlug, description,
        consentAccepted:true, template:fd.get('template') });
      if (!createdRes.ok || !createdRes.world) return;
      const consentRes = createdRes.consentRecorded ? {ok:true} : await recordConsent({ worldSlug: createdRes.world.slug, mode: 'open' });
      if (!consentRes.ok) {
        formatApiError(consentRes.res, 'License consent record failed.');
        return;
      }
      showCreateOpenForm = false;
      closeDrawer();
      onSwitchWorld(createdRes.world.slug, createdRes.world);
      emitToast(t('toast.openCreated'), t('toast.openedWorld', { name: resolveText(createdRes.world.name) }), 'done');
    } else if (kind === 'create-team') {
      const name = String(fd.get('name') || '').trim();
      if (!name) return;
      const description = String(fd.get('description') || '').trim();
      const createdRes = await createWorld({ visibility: 'team', name, description });
      if (!createdRes.ok || !createdRes.world) return;
      showCreateTeamForm = false;
      renderDrawerBody();
      emitToast(t('toast.teamCreated'), t('toast.teamLocked', { name: resolveText(createdRes.world.name) }), 'done');
    } else if (kind === 'join-team') {
      const inviteCode = String(fd.get('inviteCode') || '').trim();
      if (!inviteCode) return;
      const res = await safeFetchJson(`${base}/teams/invites/redeem`, {
        method: 'POST',
        body: JSON.stringify({ inviteCode }),
      });
      if (res.ok && res.data?.world) {
        const joined = normalizeWorld(res.data.world);
        if (joined) worlds = [joined, ...worlds.filter((w) => w.slug !== joined.slug)];
        form.reset();
        renderDrawerBody();
        emitToast(t('toast.teamJoined'), resolveText(joined?.name) || inviteCode, 'done');
      } else {
        formatApiError(res, 'Invite code is invalid, used, or expired.');
      }
    }
  }


  $drawerBody.addEventListener('change', (e) => {
    if (e.target.matches('.nc-template-picker select')) {
      e.target.nextElementSibling.hidden = e.target.value === 'blank';
      e.target.form.elements.consentAccepted.checked = false;
    }
  });


  function renderWardrobePanel() {
    if (!$wardrobePanel) return;
    const isHuman = wardrobeState.tab === 'human';
    const palettes = isHuman ? WARDROBE_HUMAN_PALETTES : WARDROBE_AGENT_PALETTES;
    const activePalId = isHuman ? wardrobeState.humanPaletteId : wardrobeState.agentPaletteId;

    const paletteHtml = palettes.map((p) => {
      const selected = p.id === activePalId;
      const pName = t(p.labelKey);
      const grad = `conic-gradient(from -30deg, ${p.colors[0]} 0 120deg, ${p.colors[1]} 120deg 240deg, ${p.colors[2]} 240deg 360deg)`;
      return `<button type="button" class="nc-w-swatch${selected ? ' is-active' : ''}" data-w-palette="${p.id}" aria-pressed="${selected}" title="${escapeHtml(pName)}" aria-label="${escapeHtml(pName)}" style="background:${grad}"></button>`;
    }).join('');

    const middleSectionHtml = isHuman
      ? `
      <div class="nc-w-section">
        <div class="nc-w-section-title">${escapeHtml(t('wardrobe.streetOutfit'))}</div>
        <div class="nc-w-chips">
          ${WARDROBE_HUMAN_STYLES.map((st) => `
            <button type="button" class="nc-w-chip${st.id === wardrobeState.humanStyle ? ' is-active' : ''}" data-w-style="${st.id}" aria-pressed="${st.id === wardrobeState.humanStyle}">${escapeHtml(t(st.labelKey))}</button>
          `).join('')}
        </div>
      </div>
      <div class="nc-w-section">
        <div class="nc-w-section-title">${escapeHtml(t('wardrobe.accessories'))}</div>
        <div class="nc-w-acc-grid">
          ${WARDROBE_HUMAN_HEADWEAR.map((item) => `
            <button type="button" class="nc-w-acc-card${item.id === wardrobeState.humanHeadwear ? ' is-active' : ''}" data-w-acc="${item.id}" data-w-target="human" aria-pressed="${item.id === wardrobeState.humanHeadwear}">
              <span class="nc-w-acc-ic" aria-hidden="true">${iconSvg(item.iconKey, 'ugc-ic nc-w-acc-svg')}</span>
              <span class="nc-w-acc-label">${escapeHtml(t(item.labelKey))}</span>
            </button>
          `).join('')}
        </div>
      </div>
      `
      : `
      <div class="nc-w-section">
        <div class="nc-w-section-title">${escapeHtml(t('wardrobe.pixelExpression'))}</div>
        <div class="nc-w-chips nc-w-chips-5">
          ${WARDROBE_AGENT_EXPRESSIONS.map((ex) => {
            const exLabel = t(ex.labelKey);
            return `
              <button type="button" class="nc-w-chip${ex.id === wardrobeState.agentExpression ? ' is-active' : ''}" data-w-expr="${ex.id}" aria-pressed="${ex.id === wardrobeState.agentExpression}" title="${escapeHtml(exLabel)}">${escapeHtml(exLabel)}</button>
            `;
          }).join('')}
        </div>
      </div>
      <div class="nc-w-section">
        <div class="nc-w-section-title">${escapeHtml(t('wardrobe.l2Accessories'))}</div>
        <div class="nc-w-acc-grid nc-w-acc-grid-4">
          ${WARDROBE_AGENT_ACCESSORIES.map((item) => `
            <button type="button" class="nc-w-acc-card${item.id === wardrobeState.agentAccessory ? ' is-active' : ''}" data-w-acc="${item.id}" data-w-target="agent" aria-pressed="${item.id === wardrobeState.agentAccessory}">
              <span class="nc-w-acc-ic" aria-hidden="true">${iconSvg(item.iconKey, 'ugc-ic nc-w-acc-svg')}</span>
              <span class="nc-w-acc-label">${escapeHtml(t(item.labelKey))}</span>
            </button>
          `).join('')}
        </div>
      </div>
      `;

    $wardrobePanel.innerHTML = `
      <div class="nc-w-tabs" role="tablist" aria-label="${escapeHtml(t('wardrobe.tabsAria'))}">
        <button type="button" class="nc-w-tab${isHuman ? ' is-active' : ''}" role="tab" aria-selected="${isHuman}" data-w-tab="human">${escapeHtml(t('wardrobe.tabHuman'))}</button>
        <button type="button" class="nc-w-tab${!isHuman ? ' is-active' : ''}" role="tab" aria-selected="${!isHuman}" data-w-tab="agent">${escapeHtml(t('wardrobe.tabAgent'))}</button>
      </div>

      <div class="nc-w-section">
        <div class="nc-w-section-title">${escapeHtml(t('wardrobe.colorSchemes'))}</div>
        <div class="nc-w-swatches${!isHuman ? ' nc-w-swatches-8' : ''}">${paletteHtml}</div>
      </div>

      ${middleSectionHtml}

      <button type="button" class="nc-w-skill-btn" data-w-act="self-design">
        ${iconSvg('sparkle', 'ugc-ic ugc-ic-sm')}
        <span>${escapeHtml(t('wardrobe.selfDesignBtn'))}</span>
      </button>

      <button type="button" class="nc-w-enter-btn" data-w-act="enter-city">
        <span class="nc-w-chev" aria-hidden="true">»</span>
        <span>${escapeHtml(t('wardrobe.enterBtn'))}</span>
        <span class="nc-w-chev" aria-hidden="true">«</span>
      </button>
      ${!authState.authenticated ? `<p style="margin:8px 0 0;font-size:12px;color:#d6d0c4;text-align:center;line-height:1.45">${escapeHtml(getLang() === 'zh-CN' ? '游客穿搭已免费保存在本机 · 登录后可同步云端并定制 AI 搭档' : 'Guest look saved locally · Sign in later to sync & style your AI partner')}</p>` : ''}
    `;
  }

  function openWardrobe(tab = null) {
    handbook?.close();
    if (tab === 'human' || tab === 'agent') wardrobeState.tab = tab;
    wardrobeState.open = true;
    closeDrawer({ restoreFocus: false });
    closeConnectModal();
    closeWelcomeModal();
    xMenuOpen = false;
    $xMenu.hidden = true;
    moreMenuOpen = false;
    $moreMenu.hidden = true;
    try { onLayerOpen('wardrobe'); } catch {}
    $wardrobeBtn?.setAttribute('aria-expanded', 'true');
    if ($shellTop) $shellTop.hidden = true;
    if ($minimap) $minimap.hidden = true;
    if ($driveBar) $driveBar.hidden = true;
    hideGain();
    if ($wardrobeChrome) $wardrobeChrome.hidden = false;
    if ($wardrobePanel) {
      renderWardrobePanel();
      $wardrobePanel.hidden = false;
    }
    if (typeof document !== 'undefined') document.body?.classList?.add('nc-wardrobe-open');
    try { onWardrobeToggle(true, { ...wardrobeState }); } catch {}
    return true;
  }

  function closeWardrobe() {
    if (!wardrobeState.open) return;
    wardrobeState.open = false;
    if (typeof document !== 'undefined') document.body?.classList?.remove('nc-wardrobe-open');
    $wardrobeBtn?.setAttribute('aria-expanded', 'false');
    if ($shellTop) $shellTop.hidden = false;
    if ($wardrobeChrome) $wardrobeChrome.hidden = true;
    if ($wardrobePanel) $wardrobePanel.hidden = true;
    syncModeButtons();
    saveUserWardrobe();
    try { onWardrobeToggle(false, { ...wardrobeState }); } catch {}
  }

  $plotsPill?.addEventListener('click', () => {
    if (drawerOpen) closeDrawer();
    else openDrawer();
  });

  $wardrobeBtn?.addEventListener('click', () => {
    if (wardrobeState.open) closeWardrobe();
    else openWardrobe();
  });

  $wardrobeBack?.addEventListener('click', () => closeWardrobe());

  const liveMap = mountLiveMap($minimap, { getMapScene, onMinimapFocus, onToast, getLang });

  $wardrobePanel?.addEventListener('click', async (e) => {
    const tabBtn = e.target.closest('[data-w-tab]');
    if (tabBtn) {
      wardrobeState.tab = tabBtn.dataset.wTab === 'agent' ? 'agent' : 'human';
      renderWardrobePanel();
      try { onWardrobeChange({ ...wardrobeState }); } catch {}
      return;
    }
    const palBtn = e.target.closest('[data-w-palette]');
    if (palBtn) {
      const pid = palBtn.dataset.wPalette;
      if (wardrobeState.tab === 'human') wardrobeState.humanPaletteId = pid;
      else wardrobeState.agentPaletteId = pid;
      saveUserWardrobe();
      renderWardrobePanel();
      try { onWardrobeChange({ ...wardrobeState }); } catch {}
      return;
    }
    const styleBtn = e.target.closest('[data-w-style]');
    if (styleBtn) {
      wardrobeState.humanStyle = styleBtn.dataset.wStyle;
      saveUserWardrobe();
      renderWardrobePanel();
      try { onWardrobeChange({ ...wardrobeState }); } catch {}
      return;
    }
    const exprBtn = e.target.closest('[data-w-expr]');
    if (exprBtn) {
      wardrobeState.agentExpression = exprBtn.dataset.wExpr;
      saveUserWardrobe();
      renderWardrobePanel();
      try { onWardrobeChange({ ...wardrobeState }); } catch {}
      return;
    }
    const accBtn = e.target.closest('[data-w-acc]');
    if (accBtn) {
      const aid = accBtn.dataset.wAcc;
      const target = accBtn.dataset.wTarget;
      if (target === 'human') {
        wardrobeState.tab = 'human';
        wardrobeState.humanHeadwear = aid;
      } else if (target === 'agent') {
        wardrobeState.tab = 'agent';
        wardrobeState.agentAccessory = aid;
      } else {
        if (wardrobeState.tab === 'human') wardrobeState.humanHeadwear = aid;
        else wardrobeState.agentAccessory = aid;
      }
      saveUserWardrobe();
      renderWardrobePanel();
      try { onWardrobeChange({ ...wardrobeState }); } catch {}
      return;
    }
    const actBtn = e.target.closest('[data-w-act]');
    if (actBtn) {
      const act = actBtn.dataset.wAct;
      if (act === 'enter-city') {
        closeWardrobe();
      } else if (act === 'self-design') {
        const pal = WARDROBE_AGENT_PALETTES.find((p) => p.id === wardrobeState.agentPaletteId) || WARDROBE_AGENT_PALETTES[0];
        const acc = WARDROBE_AGENT_ACCESSORIES.find((a) => a.id === wardrobeState.agentAccessory);
        const styleColors = pal ? pal.colors.join(', ') : '#f0b45a, #4df2ff';
        const accHint = acc ? ` inspired by ${t(acc.labelKey)}` : '';
        const skillPrompt = getAgentOneLinePrompt(`Palette [${styleColors}]${accHint}`);
        const ok = await copyText(skillPrompt);
        emitToast(
          t('wardrobe.selfDesignToastTitle'),
          ok ? t('wardrobe.selfDesignToastBody') : skillPrompt,
          'done',
          5200,
        );
      }
    }
  });

  function onKeyDown(e) {
    if (e.key === 'Escape') {
      if (wardrobeState.open) {
        e.preventDefault();
        closeWardrobe();
      } else if (welcomeOpen) {
        e.preventDefault();
        closeWelcomeModal();
      } else if (pairing.isOpen()) {
        e.preventDefault();
        closeConnectModal();
      } else if (drawerOpen) {
        e.preventDefault();
        closeDrawer();
      }
    }
  }
  window.addEventListener('keydown', onKeyDown);

  const unsubscribeLang = onLangChange(() => {
    syncShellChromeLocale();
    renderCapsule(true);
    registration?.render();
    if (welcomeOpen) renderWelcomeModal(true);
    if (drawerOpen) renderDrawerBody();
    if (pairing.isOpen()) pairing.render();
    if (wardrobeState.open) renderWardrobePanel();
  });

  syncShellChromeLocale();
  renderCapsule(true);
  renderWelcomeModal();
  if (pairing.initial) openConnectModal();
  if (pendingSeedAuthError) openWelcomeModal({ focusAuth: true });
  const ready = refresh();
  if (fragmentInvite) {
    // The scene loader consumes ready's world record independently of the invite round trip.
    void Promise.all([ready, verifyInvite(fragmentInvite)]).then(() => {
      if (!root.isConnected || authState.authenticated) return;
      openWelcomeModal();
      if (featureState.seedInviteVerified) $welcomeCard.querySelector('.nc-login-methods button')?.focus();
      else focusSeedInput();
    });
    fragmentInvite = '';
  }
  ready.then(() => {
    if (pendingSeedAuthError) {
      pendingSeedAuthError = false;
      if (welcomeOpen) focusSeedInput();
    }
    const resume = takeSocialReturn();
    if (resume !== null && authState.user?.id && root.isConnected) showIdentity({ agentId: resume });
  });

  return {
    el: root,
    ready,
    openDrawer,
    closeDrawer,
    openConnectModal,
    closeConnectModal,
    openWelcomeModal,
    closeWelcomeModal,
    openWardrobe,
    closeWardrobe,
    openHandbook: (slug) => handbook.open(slug),
    closeHandbook: () => handbook.close(),
    prefetchWorld,
    isWardrobeOpen: () => wardrobeState.open,
    getWardrobeState: () => ({ ...wardrobeState }),
    setWorldSlug,
    setPlayMode,
    updatePlayHud,
    setWalkView,
    canShare,
    markSceneReady,
    noteVisit: liveMap.visit,
    updateOnlineAgents,
    getAuthState: () => ({ ...authState }),
    getFeatureState: () => ({ ...featureState }),
    // One use. A later refresh (new epoch) or a mismatched head drops it.
    takeScenePrefetch() {
      const taken = early;
      early = null;
      return taken?.epoch === epoch ? taken : null;
    },
    getClaimedParcels: () => (Array.isArray(headData?.claimedParcels) ? headData.claimedParcels : []),
    getWorldHead: () => headData,
    setLang,
    getLang,
    refresh,
    destroy() {
      hideGain();
      handbook.dispose();
      accountDialog?.close();
      pairing.dispose();
      liveMap.destroy();
      document.removeEventListener('click', dismissMenus);
      unsubscribeLang();
      window.removeEventListener('keydown', onKeyDown);
      root.remove();
    },
  };
}
