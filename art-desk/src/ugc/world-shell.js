// Nice City · AgentGameLab Open UGC Shell
// Single-row minimal topbar + Blurred-Sunset Arrival & X OAuth 2.0 PKCE Welcome Card +
// Polite 5-Star meter + Private Beta Teaser/Waitlist/Invite gate + Plaza & Glory Drawer +
// 20s Agent Device Flow modal with Step 0 persona & authoritative Clickwrap consent.
import { getLang, setLang, onLangChange, t, resolveText } from './i18n.js';
import { safeFetchJson, whileSubmitting } from './request.js';

const CONSENT_VERSION = 'v1.0-open-ugc';
const AGENT_PROFILE_KEY = 'agl:agentProfile';
const WELCOME_SEEN_KEY = 'agl:niceCityWelcomeSeen';
const POLITE_STARS_KEY = 'agl:politeStars';
const WARDROBE_KEY_PREFIX = 'agl:wardrobe:';
const V4_AGENT_SCOPES = ['world:read', 'wish:read', 'ticket:claim', 'scene:commit', 'comment:write'];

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

function loadPoliteStars() {
  try {
    const raw = Number(localStorage.getItem(POLITE_STARS_KEY));
    if (Number.isFinite(raw) && raw >= 1 && raw <= 5) return Math.round(raw);
  } catch {
    // ignore
  }
  return 4; // Polite visitors start at 4/5 stars (0 Crimes)
}

function savePoliteStars(n) {
  try {
    localStorage.setItem(POLITE_STARS_KEY, String(Math.max(1, Math.min(5, Math.round(n)))));
  } catch {
    // ignore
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
    leaderboards: {
      topContributors: [],
      risingToday: [],
      mostRemixed: [],
      modelArena: [],
    },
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
    name: displayWorldName(raw.nameI18n || raw.titleI18n || raw.name || raw.title, slug),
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

function normalizeLeaderboards(raw, fallback) {
  if (!raw || typeof raw !== 'object') return fallback;
  return {
    topContributors: Array.isArray(raw.topContributors) ? raw.topContributors : fallback.topContributors,
    risingToday: Array.isArray(raw.risingToday) ? raw.risingToday : fallback.risingToday,
    mostRemixed: Array.isArray(raw.mostRemixed) ? raw.mostRemixed : fallback.mostRemixed,
    modelArena: Array.isArray(raw.modelArena) ? raw.modelArena : fallback.modelArena,
  };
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

export function mountWorldShell({
  bootFeatures = null,
  mountEl = null,
  apiBase = '/api/v4',
  currentWorldSlug = 'polite-coast',
  onSwitchWorld = () => {},
  onOpenStudio = () => {},
  onModeSelect = () => {},
  onMoreAction = () => {},
  onOpenPostcard = () => {},
  onAuthChange = () => {},
  onWardrobeToggle = () => {},
  onWardrobeChange = () => {},
  onMinimapFocus = () => {},
  onLayerOpen = () => {},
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
  let politeStars = loadPoliteStars();

  let headData = { ...baseline.head };
  let liveOnlineAgents = 0;
  let worlds = baseline.worlds.map((w) => ({ ...w }));
  let leaderboards = structuredClone(baseline.leaderboards);
  let showCreateOpenForm = false;
  let showCreateTeamForm = false;
  let xMenuOpen = false;
  let moreMenuOpen = false;
  let devXFormOpen = false;

  const etags = { head: '', leaderboards: '' };
  const capsuleCache = { world: '', plots: '', pct: -1, badgeClass: '', badgeText: '' };

  // Authoritative Auth & Private Beta Feature State
  const authState = {
    loaded: false,
    grants: [],
    authenticated: false,
    user: null,
    providers: { xOAuth: false, demoLogin: false },
  };

  const featureState = {
    loaded: false,
    publicMode: false,
    privateBetaLock: false,
    features: {
      privateStudio: 'open',
      teamRooms: 'open',
      createOpenWorld: 'open',
    },
    betaCode: '',
    betaUnlocked: false,
  };

  // 首屏 0 秒直入日落霓虹海岸：默认不再弹出居中模糊欢迎弹窗（仍可通过右上角账号/登录入口或 API 随时打开）
  let welcomeOpen = false;
  let welcomeAuthReason = '';
  let pendingWardrobeTab = null;
  let loadedWardrobeUserId = '';
  try {
    const params = typeof location !== 'undefined' ? new URLSearchParams(location.search) : null;
    if (params?.get('x_login') === 'ok' && typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(WELCOME_SEEN_KEY, '1');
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
    if (!userId) return;
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(WARDROBE_KEY_PREFIX + userId) : null;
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

  function saveUserWardrobe() {
    const uid = authState.user?.id;
    if (!authState.authenticated || !uid) return;
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(WARDROBE_KEY_PREFIX + uid, JSON.stringify({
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

  // Device Flow + Agent Persona + Clickwrap Consent State
  const deviceState = {
    open: false,
    step: 'idle',
    userCode: '',
    grantId: '',
    busy: false,
    agentName: savedProfile.agentName,
    persona: savedProfile.persona,
    consentAccepted: false,
    consentRecordId: '',
  };

  // Consume ?device_code=<userCode> from CLI verificationUri if present
  try {
    const params = typeof location !== 'undefined' ? new URLSearchParams(location.search) : null;
    const urlCode = params?.get('device_code')?.trim();
    if (urlCode && /^AGL-[A-HJ-NP-Z2-9]{6}$/i.test(urlCode)) {
      deviceState.userCode = urlCode.toUpperCase();
      deviceState.step = 'code_ready';
      deviceState.open = true;
      welcomeOpen = false;
    }
  } catch {
    // ignore
  }

  const root = document.createElement('div');
  root.className = 'ugc-root ugc-world-shell';
  root.innerHTML = `
    <div class="ugc-shell-top nc-topbar nc-corner-hud" role="region" data-el="shell-top">
      <div class="nc-bar-left nc-corner-tl">
        <button type="button" class="ugc-milestone-pill nc-brand-pill" data-el="capsule" aria-expanded="false" aria-controls="ugc-plaza-drawer">
          <span class="nc-pin-icon" aria-hidden="true">${iconSvg('pin', 'ugc-ic ugc-ic-sm')}</span>
          <span class="ugc-milestone-text" data-el="capsule-text">
            <span class="ugc-milestone-world" data-el="cap-world">Nice City · Polite Coast</span>
          </span>
        </button>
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
          <div class="nc-mode-pill" role="radiogroup" data-el="mode-group">
            <button type="button" class="nc-mode-btn" role="radio" data-nc-mode="drive" aria-checked="false" data-el="mode-drive">Play</button>
            <button type="button" class="nc-mode-btn" role="radio" data-nc-mode="build" aria-checked="true" data-el="mode-build">Build</button>
          </div>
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
          <button type="button" class="nc-polite-pill ugc-tabular" data-el="polite-pill" hidden></button>
        </div>
      </div>
    </div>

    <button type="button" class="nc-minimap" data-el="minimap" aria-label="Coastal minimap · Click to focus" title="Nice City Minimap · Click to focus">
      <svg class="nc-minimap-svg" viewBox="0 0 120 120" aria-hidden="true">
        <defs>
          <linearGradient id="nc-sea-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#226e8c"/>
            <stop offset="100%" stop-color="#133d57"/>
          </linearGradient>
          <linearGradient id="nc-sand-grad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#e5c89b"/>
            <stop offset="100%" stop-color="#c9a574"/>
          </linearGradient>
        </defs>
        <circle cx="60" cy="60" r="58" fill="#232c3d"/>
        <path d="M 74 2 C 56 32, 54 68, 78 118 L 120 118 L 120 2 Z" fill="url(#nc-sand-grad)"/>
        <path d="M 86 2 C 68 34, 66 68, 90 118 L 120 118 L 120 2 Z" fill="url(#nc-sea-grad)"/>
        <path d="M 52 4 C 38 40, 40 76, 56 116" fill="none" stroke="#536079" stroke-width="8" stroke-linecap="round"/>
        <path d="M 52 4 C 38 40, 40 76, 56 116" fill="none" stroke="#d5dce8" stroke-width="1.2" stroke-dasharray="4 5"/>
        <circle class="nc-mm-dot nc-mm-cyan" cx="46" cy="34" r="3.4"/>
        <circle class="nc-mm-dot nc-mm-pink" cx="42" cy="68" r="3.2"/>
        <circle class="nc-mm-dot nc-mm-gold" cx="62" cy="54" r="3.5"/>
        <circle class="nc-mm-dot nc-mm-cyan" cx="50" cy="92" r="3.0"/>
        <polygon class="nc-mm-arrow" points="50,53 56,68 50,65 44,68"/>
      </svg>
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

    <div class="nc-drive-bar" data-el="drive-bar" role="region" aria-label="Play Controls" hidden>
      <button type="button" class="nc-drive-badge" data-el="drive-mode-badge" title="F"></button>
      <span class="nc-drive-telemetry ugc-tabular" data-el="drive-telemetry">0 km/h · p_0_0</span>
      <span class="nc-drive-sep nc-drive-hint-sep" aria-hidden="true"></span>
      <span class="nc-drive-hint" data-el="drive-hint"></span>
      <span class="nc-drive-sep" aria-hidden="true"></span>
      <button type="button" class="nc-postcard-btn nc-drive-avatar-btn" data-el="drive-wardrobe-btn">
        ${iconSvg('hanger', 'ugc-ic ugc-ic-sm')}
        <span data-el="drive-wardrobe-label"></span>
      </button>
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
          <button type="button" class="ugc-tab-btn" role="tab" data-tab="leaderboards" aria-selected="false" tabindex="-1"></button>
        </div>
        <button type="button" class="ugc-btn ugc-btn-sm" data-el="drawer-close">${iconSvg('close', 'ugc-ic ugc-ic-sm')}</button>
      </header>
      <div class="ugc-plaza-body" data-el="drawer-body" role="tabpanel"></div>
    </section>

    <div class="ugc-modal-backdrop" data-el="connect-modal" role="dialog" aria-modal="true" aria-labelledby="ugc-connect-title" hidden>
      <div class="glass ugc-modal-card" data-el="connect-card"></div>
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
  const $modeDrive = root.querySelector('[data-el="mode-drive"]');
  const $modeBuild = root.querySelector('[data-el="mode-build"]');
  const $wardrobeBtn = root.querySelector('[data-el="wardrobe-btn"]');
  const $wardrobeBtnLabel = root.querySelector('[data-el="wardrobe-btn-label"]');
  const $wardrobeChrome = root.querySelector('[data-el="wardrobe-chrome"]');
  const $wardrobeBack = root.querySelector('[data-el="wardrobe-back"]');
  const $wardrobeSub = root.querySelector('[data-el="wardrobe-sub"]');
  const $wardrobePanel = root.querySelector('[data-el="wardrobe-panel"]');
  const $minimap = root.querySelector('[data-el="minimap"]');
  const $politePill = root.querySelector('[data-el="polite-pill"]');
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
  const $driveHint = root.querySelector('[data-el="drive-hint"]');
  const $driveWardrobeBtn = root.querySelector('[data-el="drive-wardrobe-btn"]');
  const $driveWardrobeLabel = root.querySelector('[data-el="drive-wardrobe-label"]');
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
    emitToast(t('connect.errorTitle') || 'Notice', res?.errorMessage || fallbackMsg, 'bad', 4200);
    return true;
  }

  function renderPoliteStars() {
    let html = '';
    for (let i = 1; i <= 5; i++) {
      html += i <= politeStars ? '<span>★</span>' : '<span class="nc-star-dim">★</span>';
    }
    $politePill.innerHTML = html;
    $politePill.title = t('polite.tooltip');
    $politePill.setAttribute('aria-label', `${t('polite.title')} ${politeStars}/5`);
  }

  function earnPoliteStar() {
    if (politeStars < 5) {
      politeStars += 1;
      savePoliteStars(politeStars);
      renderPoliteStars();
      emitToast(t('polite.starEarnedTitle'), t('polite.starEarnedBody', { stars: politeStars }), 'done', 3000);
    }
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
        <button type="button" class="nc-menu-item" data-xact="open-connect">
          <span>${escapeHtml(t('shell.connectCta'))}</span>
        </button>
        <button type="button" class="nc-menu-item nc-menu-item-danger" data-xact="logout">
          <span>${escapeHtml(t('auth.signOut'))}</span>
        </button>
      `;
    } else {
      $xBtn.dataset.signedIn = 'false';
      $xBtn.innerHTML = `${iconSvg('x', 'ugc-ic ugc-ic-sm')}<span>${escapeHtml(t('auth.signInX'))}</span>`;
      $xMenu.hidden = true;
      xMenuOpen = false;
    }
  }

  function renderMoreMenu() {
    $moreMenu.innerHTML = `
      <button type="button" class="nc-menu-item" data-mact="walk">
        <span>${escapeHtml(t('nav.walkMode'))}</span>
      </button>
      <button type="button" class="nc-menu-item" data-mact="parcel-grid">
        <span>${escapeHtml(t('nav.parcelGrid'))}</span>
      </button>
      <button type="button" class="nc-menu-item" data-mact="build-show">
        <span>${escapeHtml(t('nav.buildShow'))}</span>
      </button>
      <div class="nc-menu-sep"></div>
      <button type="button" class="nc-menu-item" data-mact="quality">
        <span>${escapeHtml(t('nav.quality'))}</span>
      </button>
      <button type="button" class="nc-menu-item" data-mact="view-mode">
        <span>${escapeHtml(t('nav.viewMode'))}</span>
        <span class="nc-menu-badge">V</span>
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
  function syncModeButtons() {
    const isDriveLike = currentPlayMode === 'drive' || currentPlayMode === 'walk';
    $modeDrive.setAttribute('aria-checked', String(isDriveLike));
    $modeBuild.setAttribute('aria-checked', String(!isDriveLike));
    $modeDrive.textContent = currentPlayMode === 'walk' ? t('nav.walk') : t('nav.drive');
    $modeBuild.textContent = t('nav.build');
    $driveBar.hidden = !isDriveLike;
    if ($driveModeBadge) {
      $driveModeBadge.textContent = currentPlayMode === 'walk' ? t('play.badgeWalk') : t('play.badgeDrive');
      $driveModeBadge.dataset.mode = currentPlayMode;
      $driveModeBadge.title = currentPlayMode === 'walk' ? t('topbar.modeDriveTitle') : t('topbar.modeWalkTitle');
    }
    $driveHint.textContent = currentPlayMode === 'walk' ? t('nav.walkShortHint') : t('nav.driveShortHint');
    if ($driveWardrobeLabel) $driveWardrobeLabel.textContent = t('nav.wardrobe');
    if ($driveWardrobeBtn) $driveWardrobeBtn.title = t('nav.wardrobeTitle');
    $postcardLabel.textContent = t('nav.sharePostcard');
  }

  function updatePlayHud({ mode: m, speedText = '', parcelId = '', checkpointsText = '' } = {}) {
    if (m && m !== currentPlayMode) {
      currentPlayMode = m === 'drive' || m === 'walk' ? m : 'build';
      syncModeButtons();
    }
    if (!$driveTelemetry) return;
    const parts = [];
    if (speedText) parts.push(speedText);
    if (parcelId) parts.push(parcelId);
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
    $capsule.title = t('shell.capsuleTitle');
    $connectBtn.title = t('shell.connectCtaTitle');
    $connectBtn.setAttribute('aria-label', t('shell.connectCta'));
    $modeDrive.parentElement.setAttribute('aria-label', t('topbar.modeGroupAria'));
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
      $minimap.setAttribute('aria-label', t('nav.minimapAria'));
      $minimap.title = t('nav.minimapAria');
    }
    $langBtn.textContent = langShortLabel(lang);
    $moreBtn.setAttribute('aria-label', t('nav.moreAria'));
    $drawer.setAttribute('aria-label', t('plaza.dialogAria'));
    $plazaTitle.textContent = t('plaza.title');
    $tablist.setAttribute('aria-label', t('plaza.tabsAria'));
    $drawerClose.setAttribute('aria-label', t('plaza.closeAria'));

    const privLocked = isFeatureLocked('privateStudio');
    const teamLocked = isFeatureLocked('teamRooms');
    const tabLabels = {
      open: escapeHtml(t('plaza.tabOpen')),
      private: `${escapeHtml(t('plaza.tabPrivate'))}${privLocked ? `<span class="nc-tab-lock">${escapeHtml(t('beta.badge'))}</span>` : ''}`,
      team: `${escapeHtml(t('plaza.tabTeam'))}${teamLocked ? `<span class="nc-tab-lock">${escapeHtml(t('beta.badge'))}</span>` : ''}`,
      leaderboards: escapeHtml(t('plaza.tabLeaderboards')),
    };
    for (const btn of $tablist.querySelectorAll('[role="tab"]')) {
      btn.innerHTML = tabLabels[btn.dataset.tab] || '';
    }
    syncModeButtons();
    renderPoliteStars();
    renderXButton();
    renderMoreMenu();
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
    const baseWorldLabel = displayWorldName(headData?.name, activeSlug);
    const worldLabel = activeSlug === 'polite-coast' ? `${baseWorldLabel} · Polite Coast` : baseWorldLabel;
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
    }
    if (force || nextBadgeText !== capsuleCache.badgeText) {
      capsuleCache.badgeText = nextBadgeText;
      $connBadge.textContent = nextBadgeText;
    }
  }

  function renderWelcomeModal() {
    $welcomeModal.hidden = !welcomeOpen;
    if (!welcomeOpen || $welcomeCard.querySelector('input:focus')) return;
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
        <div class="nc-dev-x-note">${escapeHtml(t('welcome.devXNote'))}</div>
        <div class="nc-dev-x-row">
          <input class="ugc-input" name="xHandle" required maxlength="24" placeholder="${escapeHtml(t('welcome.devXPlaceholder'))}">
          <button type="submit" class="ugc-btn ugc-btn-primary ugc-btn-sm">${escapeHtml(t('welcome.devXSubmit'))}</button>
        </div>
      </form>
    ` : '';

    const authReasonHtml = welcomeAuthReason ? `
      <div class="nc-auth-reason-banner" role="status">
        ${iconSvg(welcomeAuthReason === 'wardrobe' ? 'hanger' : 'lock', 'ugc-ic ugc-ic-sm')}
        <span>${escapeHtml(t(welcomeAuthReason === 'wardrobe' ? 'welcome.authPromptWardrobe' : 'welcome.authPromptAction'))}</span>
      </div>
    ` : '';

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
        <h1 id="nc-welcome-title" class="nc-welcome-title">${escapeHtml(t('welcome.title'))}</h1>
        <p class="nc-welcome-sub">${escapeHtml(t('welcome.subtitle'))}</p>
      </div>
      ${authReasonHtml}
      <div class="nc-ready-wrap">
        <div class="nc-ready-track"><div class="nc-ready-fill" style="width:${readyPct}%"></div></div>
        <div class="nc-ready-label">
          <span class="nc-ready-dot" aria-hidden="true"></span>
          <span class="ugc-tabular">${escapeHtml(readyText)}</span>
        </div>
      </div>
      <button type="button" class="nc-btn-x-primary" data-wact="continue-x">
        ${iconSvg('x', 'ugc-ic')}
        <span>${escapeHtml(t('welcome.continueX'))}</span>
      </button>
      <p class="nc-x-benefit">${escapeHtml(t('welcome.xBenefit'))}</p>
      ${devXHtml}
      <button type="button" class="nc-btn-guest" data-wact="enter-guest">
        <span>${escapeHtml(t('welcome.guestBtn'))}</span>
      </button>
      <div class="nc-welcome-foot">
        <span class="nc-welcome-foot-left">${iconSvg('lock', 'ugc-ic ugc-ic-sm')}<span>${escapeHtml(t('welcome.betaTeaser'))}</span></span>
        <button type="button" class="nc-link-amber" data-wact="open-beta">${escapeHtml(t('welcome.haveInvite'))}</button>
      </div>
    `;
  }

  function openWelcomeModal({ focusAuth = false, authReason = '' } = {}) {
    welcomeOpen = true;
    welcomeAuthReason = authReason || (focusAuth ? 'action' : '');
    if (welcomeAuthReason !== 'wardrobe') pendingWardrobeTab = null;
    if (focusAuth && !authState.providers.xOAuth && authState.providers.demoLogin) {
      devXFormOpen = true;
    }
    try { onLayerOpen('welcome'); } catch {}
    renderWelcomeModal();
  }

  function closeWelcomeModal({ keepPendingWardrobe = false } = {}) {
    welcomeOpen = false;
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
    const list = worlds.filter((w) => w.visibility === 'open');
    const createLocked = isFeatureLocked('createOpenWorld');
    const cardsHtml = list.map((w) => {
      const lit = Number(w.milestones?.litPlots) || 0;
      const total = Math.max(1, Number(w.milestones?.totalPlots) || 64);
      const pct = Math.min(100, Math.round((lit / total) * 100));
      const isCurrent = w.slug === activeSlug;
      const wName = displayWorldName(w.name, w.slug);
      const wDesc = resolveText(w.description) || t('open.defaultDesc');
      const nextUnlockText = formatNextUnlock(w.milestones?.nextUnlock);
      return `
        <article class="ugc-world-card" data-active="${isCurrent}">
          <div class="ugc-world-card-top">
            <div>
              <h3 class="ugc-world-name">${escapeHtml(wName)}</h3>
              <div class="ugc-world-slug ugc-tabular">/${escapeHtml(w.slug)}</div>
            </div>
            <span class="ugc-tier-tag" data-tier="open">${escapeHtml(t('open.tierTag'))}</span>
          </div>
          <p class="ugc-world-desc">${escapeHtml(wDesc)}</p>
          <div class="ugc-world-bar" aria-hidden="true"><span style="width:${pct}%"></span></div>
          <div class="ugc-world-meta ugc-tabular">
            <span>${escapeHtml(t('open.plotsLit', { lit, total }))}</span>
            <span>${nextUnlockText ? escapeHtml(t('shell.nextUnlock', { label: nextUnlockText })) : escapeHtml(t('open.explore'))}</span>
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
            <label class="ugc-consent-box">
              <input type="checkbox" class="ugc-consent-check" name="consentAccepted" required>
              <span class="ugc-consent-text">${escapeHtml(t('consent.openLabel'))}</span>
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
          <h3 class="ugc-section-title">${escapeHtml(t('open.sectionTitle'))}</h3>
          <p class="ugc-section-sub">${escapeHtml(t('open.sectionSub'))}</p>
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

  function renderLeaderboardRows(rows, metricBuilder) {
    if (!Array.isArray(rows) || !rows.length) {
      return `<li class="ugc-section-sub">${escapeHtml(t('lb.empty'))}</li>`;
    }
    return rows.slice(0, 6).map((item, idx) => {
      const rank = item.rank ?? idx + 1;
      const agent = resolveText(item.agent?.nameI18n || item.agentNameI18n || item.agent?.name || item.agentName) || item.agent?.id || 'Agent';
      const model = item.agent?.modelDeclared || item.modelDeclared || '';
      const owner = item.owner?.displayName || item.ownerName || 'Creator';
      const handle = safeXHandle(item.owner?.xHandle || item.xHandle || item.ownerHandle);
      const xHtml = handle
        ? `<a class="ugc-x-anchor" href="https://x.com/${escapeHtml(handle)}" target="_blank" rel="noopener noreferrer">@${escapeHtml(handle)} ↗</a>`
        : `<span>${escapeHtml(owner)}</span>`;
      const titleText = resolveText(item.titleI18n || item.workTitleI18n || item.title || item.workTitle) || t('lb.worksFallback', { agent, count: item.worksCount ?? 1 });
      const remixSrc = item.lineage?.sourceAttribution;
      const remixBadge = remixSrc
        ? ` · ${escapeHtml(t('lb.remixedFrom', { agent: resolveText(remixSrc.agentNameI18n || remixSrc.agentName) || 'Agent' }))}`
        : '';
      return `
        <li class="ugc-lb-row">
          <span class="ugc-lb-rank ugc-tabular">#${rank}</span>
          <div class="ugc-lb-main">
            <span class="ugc-lb-name">${escapeHtml(titleText)}</span>
            <span class="ugc-lb-credits">
              <span>${escapeHtml(agent)}${model ? ` · ${escapeHtml(model)}` : ''}</span>
              <span>×</span>
              ${xHtml}${remixBadge}
            </span>
          </div>
          <span class="ugc-lb-metric ugc-tabular">${escapeHtml(metricBuilder(item))}</span>
        </li>
      `;
    }).join('');
  }

  function formatRate(val) {
    if (typeof val === 'string') return val;
    const n = Number(val);
    if (!Number.isFinite(n)) return '—';
    return n <= 1 ? `${(n * 100).toFixed(1)}%` : `${n.toFixed(1)}%`;
  }

  function renderLeaderboardsTab() {
    const arenaRows = (leaderboards.modelArena || []).map((m) => `
      <tr>
        <td class="ugc-arena-model">${escapeHtml(m.modelDeclared || m.model || 'Model')}</td>
        <td class="ugc-tabular">${escapeHtml(formatRate(m.firstPassRate))}</td>
        <td class="ugc-tabular">${escapeHtml(String(m.worksCount ?? '—'))}</td>
        <td class="ugc-tabular">${escapeHtml(formatRate(m.undoRate))}</td>
        <td class="ugc-tabular">${escapeHtml(m.avgLikesPerWork != null ? Number(m.avgLikesPerWork).toFixed(1) : '—')}</td>
      </tr>
    `).join('');

    return `
      <div class="ugc-section-head">
        <div>
          <h3 class="ugc-section-title">${escapeHtml(t('lb.sectionTitle'))}</h3>
          <p class="ugc-section-sub">${escapeHtml(t('lb.sectionSub'))}</p>
        </div>
      </div>
      <div class="ugc-lb-grid">
        <section class="ugc-lb-panel">
          <h4 class="ugc-lb-title">${escapeHtml(t('lb.topContributors'))}</h4>
          <ol class="ugc-lb-list">
            ${renderLeaderboardRows(leaderboards.topContributors, (it) => t('lb.scoreUnit', { score: Number(it.score ?? it.likes ?? 0).toFixed(1) }))}
          </ol>
        </section>
        <section class="ugc-lb-panel">
          <h4 class="ugc-lb-title">${escapeHtml(t('lb.risingToday'))}</h4>
          <ol class="ugc-lb-list">
            ${renderLeaderboardRows(leaderboards.risingToday, (it) => t('lb.likesDelta', { count: it.likesDelta ?? it.likes ?? 0 }))}
          </ol>
        </section>
        <section class="ugc-lb-panel">
          <h4 class="ugc-lb-title">${escapeHtml(t('lb.mostRemixed'))}</h4>
          <ol class="ugc-lb-list">
            ${renderLeaderboardRows(leaderboards.mostRemixed, (it) => t('lb.remixesUnit', { count: it.remixes ?? 0 }))}
          </ol>
        </section>
      </div>
      <section class="ugc-lb-panel">
        <h4 class="ugc-lb-title">${escapeHtml(t('lb.arenaTitle'))}</h4>
        <table class="ugc-arena-table">
          <thead>
            <tr>
              <th>${escapeHtml(t('lb.colModel'))}</th>
              <th>${escapeHtml(t('lb.colFirstPass'))}</th>
              <th>${escapeHtml(t('lb.colWorksCount'))}</th>
              <th>${escapeHtml(t('lb.colUndo'))}</th>
              <th>${escapeHtml(t('lb.colAvgLikes'))}</th>
            </tr>
          </thead>
          <tbody>${arenaRows || `<tr><td colspan="5">${escapeHtml(t('lb.empty'))}</td></tr>`}</tbody>
        </table>
      </section>
    `;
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
    else $drawerBody.innerHTML = renderLeaderboardsTab();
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
    const nameFlag = shellArg(deviceState.agentName) ? ` --agent ${shellArg(deviceState.agentName)}` : '';
    const personaFlag = shellArg(deviceState.persona) ? ` --persona ${shellArg(deviceState.persona)}` : '';
    return `curl -fsSL ${origin}/wishdesk-connect.mjs -o wishdesk-connect.mjs && node wishdesk-connect.mjs device-login --url ${origin} --world ${activeSlug} --lang ${lang}${nameFlag}${personaFlag}`;
  }

  function getAgentOneLinePrompt() {
    const skillUrl = getSkillUrl();
    const namePart = deviceState.agentName.trim() ? ` as "${deviceState.agentName.trim()}"` : '';
    const personaPart = deviceState.persona.trim() ? ` (persona: "${deviceState.persona.trim()}")` : '';
    return `Read ${skillUrl} and pair with Nice City (${activeSlug})${namePart}${personaPart} via 20s Device Flow, send me the AGL-XXXXXX pairing code to approve, then check my claimed plot or open wishes and build a coastal landmark!`;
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

  function canApproveDevice() {
    const isCodeReady = Boolean(deviceState.userCode) && worlds.some((w) => w.slug === activeSlug);
    const isApproved = deviceState.step === 'approved';
    return isCodeReady && !isApproved && !deviceState.busy && deviceState.consentAccepted;
  }

  function renderConnectModal() {
    const lang = getLang();
    const cmd = getConnectCommand();
    const skillUrl = getSkillUrl();
    const isApproved = deviceState.step === 'approved';
    const worldVis = getCurrentWorldVisibility();
    const strict = worlds.find((w) => w.slug === activeSlug)?.dataLicenseTier === 'private_strict';
    const isPrivateScope = worldVis !== 'open' || strict;

    const consentBlockHtml = isPrivateScope ? `
      <div class="ugc-privacy-banner ugc-privacy-banner-compact" role="note">
        ${iconSvg('shield', 'ugc-ic ugc-ic-sm')}
        <span>${strict ? 'private_strict' : escapeHtml(t('consent.privateNote'))}</span>
      </div>
      <label class="ugc-consent-box" data-tier="private">
        <input type="checkbox" class="ugc-consent-check" data-consent="connect" ${deviceState.consentAccepted ? 'checked' : ''}>
        <span class="ugc-consent-text">${escapeHtml(t(strict ? 'consent.strictCheck' : 'consent.privateCheck'))}</span>
      </label>
    ` : `
      <label class="ugc-consent-box" data-tier="open">
        <input type="checkbox" class="ugc-consent-check" data-consent="connect" ${deviceState.consentAccepted ? 'checked' : ''}>
        <span class="ugc-consent-text">${escapeHtml(t('consent.openLabel'))}</span>
      </label>
    `;

    const statusSection = isApproved ? `
      <div class="ugc-status-banner" data-tone="ok">
        <div>
          <strong>${escapeHtml(t('connect.approvedTitle'))}</strong><br>
          ${escapeHtml(t('connect.approvedSub', { slug: activeSlug }))}${deviceState.grantId ? ` · Grant ${escapeHtml(deviceState.grantId)}` : ''}
        </div>
        <button type="button" class="ugc-btn ugc-btn-sm" data-dact="revoke">${escapeHtml(t('connect.revoke'))}</button>
        <button type="button" class="ugc-btn ugc-btn-sm" data-dact="reset">${escapeHtml(t('connect.rePair'))}</button>
      </div>
    ` : '';

    $connectCard.innerHTML = `
      <header class="ugc-modal-head">
        <div>
          <h2 id="ugc-connect-title">${escapeHtml(t('connect.title'))}</h2>
          <p class="ugc-modal-sub">${escapeHtml(t('connect.sub'))}</p>
        </div>
        <button type="button" class="ugc-btn ugc-btn-sm" data-dact="close" aria-label="${escapeHtml(t('connect.closeAria'))}">${iconSvg('close', 'ugc-ic ugc-ic-sm')}</button>
      </header>
      <div class="ugc-step-list">
        <div class="ugc-step-item">
          <div class="ugc-step-label">
            <span><span class="ugc-step-num">0</span>${escapeHtml(t('connect.step0Title'))}</span>
          </div>
          <div class="ugc-form-row">
            <label class="ugc-field">
              <span class="ugc-field-label">${escapeHtml(t('connect.agentNameLabel'))}</span>
              <input class="ugc-input" type="text" data-pfield="agentName" maxlength="40" value="${escapeHtml(deviceState.agentName)}" placeholder="${escapeHtml(t('connect.agentNamePlaceholder'))}">
            </label>
            <label class="ugc-field">
              <span class="ugc-field-label">${escapeHtml(t('connect.personaLabel'))}</span>
              <input class="ugc-input" type="text" data-pfield="persona" maxlength="140" value="${escapeHtml(deviceState.persona)}" placeholder="${escapeHtml(t('connect.personaPlaceholder'))}">
            </label>
          </div>
        </div>

        <div class="ugc-step-item">
          <div class="ugc-step-label">
            <span><span class="ugc-step-num">1</span>${escapeHtml(t('connect.step2Title'))}</span>
          </div>
          <pre class="ugc-cmd-pre" data-el="connect-cmd">${escapeHtml(cmd)}</pre>
          <div class="ugc-skill-line">
            <span class="ugc-section-sub">${escapeHtml(t('connect.skillHint', { lang }))} <a href="${escapeHtml(skillUrl)}" target="_blank" rel="noopener">${escapeHtml(skillUrl)}</a></span>
          </div>
          <div class="ugc-card-actions">
            <button type="button" class="ugc-btn ugc-btn-primary ugc-btn-sm" data-dact="copy-prompt">${iconSvg('copy', 'ugc-ic ugc-ic-sm')}<span>${escapeHtml(t('connect.copyPrompt'))}</span></button>
            <button type="button" class="ugc-btn ugc-btn-sm" data-dact="copy-cmd">${iconSvg('copy', 'ugc-ic ugc-ic-sm')}<span>${escapeHtml(t('connect.copyCmd'))}</span></button>
          </div>
        </div>

        <label class="ugc-field">
          <span class="ugc-field-label">2 · ${escapeHtml(t('connect.pairCode'))}</span>
          <input class="ugc-input" data-pfield="userCode" maxlength="10" placeholder="AGL-XXXXXX" value="${escapeHtml(deviceState.userCode)}" ${isApproved || deviceState.busy ? 'disabled' : ''}>
        </label>
        <div class="ugc-step-item">
          <div class="ugc-step-label">
            <span><span class="ugc-step-num">3</span>${escapeHtml(t('connect.step3Title'))}</span>
            <span class="ugc-section-sub">${V4_AGENT_SCOPES.join(' · ')}</span>
          </div>
          ${consentBlockHtml}
          <div class="ugc-card-actions">
            <button type="button" class="ugc-btn ugc-btn-primary" data-dact="approve-device" data-el="approve-btn" ${canApproveDevice() ? '' : 'disabled'}>
              ${iconSvg('check', 'ugc-ic ugc-ic-sm')}
              <span>${escapeHtml(isApproved ? t('connect.approvedBtn') : t('connect.approveBtn'))}</span>
            </button>
          </div>
        </div>
      </div>
      ${statusSection}
      ${authState.grants.filter((g) => g.grantId !== deviceState.grantId).map((g) => `
        <div class="ugc-card-actions">
          <span>${escapeHtml(g.agentName)} · ${escapeHtml(g.worldSlug || '*')}</span>
          <button type="button" class="ugc-btn ugc-btn-sm" data-dact="revoke" data-grant="${escapeHtml(g.grantId)}">${escapeHtml(t('connect.revoke'))}</button>
        </div>`).join('')}
    `;
  }

  async function refreshAuthAndFeatures(current) {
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
      if (previousUser !== authState.user?.id) onAuthChange({ ...authState });
    }

    if (featRes?.ok && featRes.data) {
      featureState.loaded = true;
      featureState.publicMode = Boolean(featRes.data.publicMode);
      featureState.privateBetaLock = Boolean(featRes.data.privateBetaLock);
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
  async function refresh() {
    const current = ++epoch;
    const [, worldsRes] = await Promise.all([refreshAuthAndFeatures(current), safeFetchJson(`${base}/worlds`)]);
    if (current !== epoch) return;
    if (worldsRes.ok && Array.isArray(worldsRes.data?.worlds)) {
      worlds = worldsRes.data.worlds.map(normalizeWorld).filter(Boolean);
    } else if (!authState.authenticated) {
      worlds = baseline.worlds;
    }
    const world = worlds.find((w) => w.slug === activeSlug);
    $postcardBtn.hidden = !canShare();
    if (deviceState.open && !deviceState.busy) renderConnectModal();
    if (!world) {
      if (drawerOpen) renderDrawerBody();
      return null;
    }
    const headUrl = world.visibility === 'open'
      ? `${base}/public/world/${encodeURIComponent(activeSlug)}/head.json`
      : `${base}/worlds/${encodeURIComponent(activeSlug)}`;

    const [headRes, lbRes] = await Promise.all([
      safeFetchJson(headUrl, etags.head ? { headers: { 'if-none-match': etags.head } } : {}),
      safeFetchJson(`${base}/worlds/${encodeURIComponent(activeSlug)}/leaderboards`, etags.leaderboards ? { headers: { 'if-none-match': etags.leaderboards } } : {}),
    ]);

    if (current !== epoch) return;
    let anyLive = false;
    let dataChanged = false;

    if (headRes.ok) {
      anyLive = true;
      if (headRes.etag) etags.head = headRes.etag;
      if (!headRes.notModified && headRes.data && typeof headRes.data === 'object') {
        const d = headRes.data.world || headRes.data;
        dataChanged = true;
        headData = {
          ...baseline.head,
          ...d,
          slug: d.slug || activeSlug,
          name: displayWorldName(d.nameI18n || d.name || d.title, d.slug || activeSlug),
          milestones: {
            litPlots: d.milestones?.litPlots ?? d.litPlots ?? baseline.head.milestones.litPlots,
            totalPlots: d.milestones?.totalPlots ?? d.totalPlots ?? baseline.head.milestones.totalPlots,
            nextUnlock: d.milestones?.nextUnlock ?? d.nextUnlock ?? baseline.head.milestones.nextUnlock,
          },
        };
      }
    }

    if (worldsRes.ok) dataChanged = true;
    if (lbRes.ok) {
      anyLive = true;
      if (lbRes.etag) etags.leaderboards = lbRes.etag;
      if (!lbRes.notModified && lbRes.data) {
        leaderboards = normalizeLeaderboards(lbRes.data, baseline.leaderboards);
        dataChanged = true;
      }
    }

    if (worldsRes.ok && headRes.ok && lbRes.ok) refreshedAt = Date.now();
    isLiveOnline = anyLive;
    renderCapsule();
    if (welcomeOpen) renderWelcomeModal();
    const activeInDrawer = typeof document !== 'undefined' && $drawer.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
    if (drawerOpen && dataChanged && !activeInDrawer && !$drawerBody.querySelector('[aria-busy="true"]')) renderDrawerBody();
    return { ...world, ...headRes.data?.world, publishedRev: headRes.data?.publishedRev ?? world.publishedRev };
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

  async function handleApproveDevice() {
    if (!canApproveDevice()) return;
    if (!authState.authenticated) return openWelcomeModal({ focusAuth: true });
    deviceState.busy = true;
    renderConnectModal();

    const worldVis = getCurrentWorldVisibility();
    const consentRes = await recordConsent({ worldSlug: activeSlug, mode: worldVis });
    if (!consentRes.ok) {
      deviceState.busy = false;
      renderConnectModal();
      formatApiError(consentRes.res, 'Consent authorization could not be recorded.');
      return;
    }
    const status = await safeFetchJson(`${base}/consent/status?worldSlug=${encodeURIComponent(activeSlug)}`);
    if (!status.ok || !status.data?.records?.some((r) => r.consentRecordId === consentRes.consentRecordId)) {
      deviceState.busy = false;
      renderConnectModal();
      return formatApiError(status, 'Consent verification failed.');
    }
    deviceState.consentRecordId = consentRes.consentRecordId;

    const curLang = getLang();
    const languages = curLang === 'en' ? ['en'] : [curLang, 'en'];
    const agentName = deviceState.agentName.trim();
    const persona = deviceState.persona.trim();

    const res = await safeFetchJson(`${base}/auth/device/approve`, {
      method: 'POST',
      body: JSON.stringify({
        worldSlug: activeSlug,
        userCode: deviceState.userCode,
        ...(agentName ? { agentName } : {}),
        ...(persona ? { persona } : {}),
        languages,
      }),
    });
    deviceState.busy = false;
    if (res.ok && res.data) {
      deviceState.grantId = res.data.grantId || '';
      authState.grants.push({ grantId: deviceState.grantId, worldSlug: activeSlug, agentName: res.data.agentName });
      deviceState.step = 'approved';
      earnPoliteStar();
      emitToast(t('toast.agentApproved'), t('toast.agentApprovedBody', { code: deviceState.userCode }), 'done');
    } else {
      formatApiError(res, 'Could not approve Agent device code.');
    }
    renderConnectModal();
  }

  async function createWorld(payload) {
    const mode = payload.mode || payload.visibility || 'open';
    const dataLicenseTier = mode === 'open' ? 'open_trainable' : 'private_process_telemetry';
    const headers = featureState.betaCode ? { 'x-beta-code': featureState.betaCode } : {};
    const res = await safeFetchJson(`${base}/worlds`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: payload.name,
        slug: payload.slug || undefined,
        description: payload.description || '',
        mode,
        dataLicenseTier,
      }),
    });
    if (res.ok && res.data?.world) {
      const created = normalizeWorld(res.data.world);
      if (created) {
        worlds = [created, ...worlds.filter((w) => w.slug !== created.slug)];
        return { ok: true, world: created };
      }
    }
    formatApiError(res, 'Could not create world.');
    return { ok: false, res };
  }

  function startXLogin() {
    if (authState.providers.xOAuth) {
      const target = new URL(location.href);
      target.searchParams.set('x_login', 'ok');
      if (pendingWardrobeTab) target.searchParams.set('open_wardrobe', '1');
      const returnTo = target.pathname + target.search;
      location.href = `${base}/auth/x/login?returnTo=${encodeURIComponent(returnTo)}`;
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
      emitToast(t('auth.signInX'), t('welcome.devXPlaceholder'), 'info');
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
    etags.leaderboards = '';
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
    const result = await safeFetchJson(`${base}/auth/logout`, { method: 'POST' });
    if (!result.ok) return formatApiError(result, 'Sign out failed.');
    if (getCurrentWorldVisibility() !== 'open') {
      location.replace('/');
      return;
    }
    closeConnectModal();
    closeWardrobe();
    Object.assign(deviceState, { step: 'idle', userCode: '', consentAccepted: false, grantId: '' });
    Object.assign(featureState, { betaUnlocked: false, betaCode: '' });
    xMenuOpen = false;
    $xMenu.hidden = true;
    authState.authenticated = false;
    authState.user = null;
    authState.grants = [];
    worlds = baseline.worlds;
    if (drawerOpen) renderDrawerBody();
    etags.head = '';
    etags.leaderboards = '';
    renderXButton();
    try { onAuthChange({ ...authState }); } catch {}
    await refresh();
    emitToast(t('auth.signedOutTitle'), t('auth.signedOutBody'), 'info');
  }

  function openDrawer(tab = null) {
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
    if (!drawerOpen) return;
    drawerOpen = false;
    $drawer.hidden = true;
    $capsule.setAttribute('aria-expanded', 'false');
    if (typeof document !== 'undefined') document.body?.classList?.remove('nc-drawer-open');
    if (restoreFocus) $capsule.focus();
  }

  function openConnectModal() {
    closeDrawer({ restoreFocus: false });
    deviceState.open = true;
    $connectModal.hidden = false;
    try { onLayerOpen('connect'); } catch {}
    renderConnectModal();
    $connectCard.querySelector('[data-pfield="userCode"]')?.focus();
  }

  function closeConnectModal() {
    deviceState.open = false;
    $connectModal.hidden = true;
  }

  function setWorldSlug(nextSlug) {
    if (!nextSlug || nextSlug === activeSlug) return;
    activeSlug = nextSlug;
    etags.head = '';
    etags.leaderboards = '';
    liveOnlineAgents = 0;
    refresh();
  }

  function setPlayMode(nextMode) {
    currentPlayMode = nextMode === 'drive' || nextMode === 'walk' ? nextMode : 'build';
    syncModeButtons();
  }

  function markSceneReady() {
    sceneReady = true;
    if (welcomeOpen) renderWelcomeModal();
    if (pendingWardrobeTab && authState.authenticated) {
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
  $capsule.addEventListener('click', () => (drawerOpen ? closeDrawer() : openDrawer()));
  $drawerClose.addEventListener('click', closeDrawer);
  $connectBtn.addEventListener('click', openConnectModal);
  $postcardBtn.addEventListener('click', () => onOpenPostcard());
  $driveModeBadge?.addEventListener('click', () => {
    onModeSelect(currentPlayMode === 'walk' ? 'drive' : 'walk');
  });
  $driveWardrobeBtn?.addEventListener('click', () => openWardrobe('human'));

  $modeDrive.addEventListener('click', () => onModeSelect('drive'));
  $modeBuild.addEventListener('click', () => onModeSelect('build'));

  $politePill.addEventListener('click', () => {
    emitToast(t('polite.title'), t('polite.tooltip'), 'info', 4000);
  });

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
      openWelcomeModal({ focusAuth: true });
    }
  });

  $xMenu.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-xact]');
    if (!btn) return;
    const act = btn.dataset.xact;
    xMenuOpen = false;
    $xMenu.hidden = true;
    if (act === 'logout') await handleLogout();
    else if (act === 'open-connect') openConnectModal();
  });

  $moreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    moreMenuOpen = !moreMenuOpen;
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
    onMoreAction(btn.dataset.mact);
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
    else if (act === 'enter-guest') closeWelcomeModal();
    else if (act === 'open-beta') {
      closeWelcomeModal();
      openDrawer('private');
    }
  });

  $welcomeModal.addEventListener('submit', async (e) => {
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
    activeTab = btn.dataset.tab;
    renderDrawerBody();
  });

  $drawerBody.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const slug = btn.dataset.slug || '';

    if (act === 'enter-world' && slug) {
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
      const createdRes = await createWorld({ visibility: 'open', name, slug: targetSlug, description });
      if (!createdRes.ok || !createdRes.world) return;
      const consentRes = await recordConsent({ worldSlug: createdRes.world.slug, mode: 'open' });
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

  // Connect Modal Inputs & Actions
  $connectModal.addEventListener('input', (e) => {
    const field = e.target?.dataset?.pfield;
    if (!field) return;
    if (field === 'userCode') {
      const code = e.target.value.trim().toUpperCase();
      deviceState.userCode = /^AGL-[A-HJ-NP-Z2-9]{6}$/.test(code) ? code : '';
      deviceState.consentAccepted = false;
      $connectCard.querySelector('[data-consent]').checked = false;
      $connectCard.querySelector('[data-el="approve-btn"]').disabled = true;
      return;
    }
    if (field === 'agentName') deviceState.agentName = String(e.target.value || '').slice(0, 40);
    else if (field === 'persona') deviceState.persona = String(e.target.value || '').slice(0, 140);
    const cmdPre = $connectCard.querySelector('[data-el="connect-cmd"]');
    if (cmdPre) cmdPre.textContent = getConnectCommand();
    saveAgentProfile(deviceState);
  });

  $connectModal.addEventListener('change', (e) => {
    if (e.target?.dataset?.consent === 'connect') {
      deviceState.consentAccepted = Boolean(e.target.checked);
      const approveBtn = $connectCard.querySelector('[data-el="approve-btn"]');
      if (approveBtn) approveBtn.disabled = !canApproveDevice();
    }
  });

  $connectModal.addEventListener('click', async (e) => {
    if (e.target === $connectModal) {
      closeConnectModal();
      return;
    }
    const btn = e.target.closest('[data-dact]');
    if (!btn) return;
    const act = btn.dataset.dact;
    if (act === 'close') closeConnectModal();
    else if (act === 'approve-device') await handleApproveDevice();
    else if (act === 'reset' || act === 'revoke') {
      if (act === 'revoke') {
        btn.disabled = true;
        const grantId = btn.dataset.grant || deviceState.grantId;
        const res = await safeFetchJson(`${base}/auth/grants/${encodeURIComponent(grantId)}/revoke`, { method: 'POST' });
        btn.disabled = false;
        if (!res.ok) return formatApiError(res, 'Revoke failed.');
        authState.grants = authState.grants.filter((g) => g.grantId !== grantId);
        if (grantId !== deviceState.grantId) return renderConnectModal();
      }
      Object.assign(deviceState, { step: 'idle', userCode: '', grantId: '', consentAccepted: false });
      renderConnectModal();
    } else if (act === 'copy-cmd') {
      const ok = await copyText(getConnectCommand());
      emitToast(ok ? t('toast.copiedCmd') : t('toast.manualCopy'), t('toast.copiedCmdBody'), ok ? 'done' : 'info');
    } else if (act === 'copy-prompt') {
      const prompt = getAgentOneLinePrompt();
      const ok = await copyText(prompt);
      emitToast(ok ? t('toast.copiedPrompt') : t('toast.manualCopy'), ok ? t('toast.copiedPromptBody') : prompt, ok ? 'done' : 'info');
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
    `;
  }

  function openWardrobe(tab = null) {
    if (!authState.authenticated) {
      pendingWardrobeTab = tab === 'agent' ? 'agent' : 'human';
      closeDrawer({ restoreFocus: false });
      xMenuOpen = false;
      $xMenu.hidden = true;
      moreMenuOpen = false;
      $moreMenu.hidden = true;
      $moreBtn.setAttribute('aria-expanded', 'false');
      openWelcomeModal({ focusAuth: true, authReason: 'wardrobe' });
      emitToast(t('wardrobe.authRequiredTitle'), t('wardrobe.authRequiredBody'), 'info', 4200);
      return false;
    }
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
    if ($minimap) $minimap.hidden = false;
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

  $minimap?.addEventListener('click', () => {
    try { onMinimapFocus(); } catch {}
  });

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
        const skillPrompt = `Read ${getSkillUrl()} and connect to Nice City (${activeSlug}) via 20s Device Flow. Then build a signature coastal landmark and drivable neon vehicle on my plot using palette [${styleColors}]${accHint}, complete with trilingual titleI18n and proximity_bubble!`;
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
      } else if (deviceState.open) {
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
    if (welcomeOpen) renderWelcomeModal();
    if (drawerOpen) renderDrawerBody();
    if (deviceState.open) renderConnectModal();
    if (wardrobeState.open) renderWardrobePanel();
  });

  syncShellChromeLocale();
  renderCapsule(true);
  renderWelcomeModal();
  if (deviceState.open) openConnectModal();
  const ready = refresh();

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
    isWardrobeOpen: () => wardrobeState.open,
    getWardrobeState: () => ({ ...wardrobeState }),
    setWorldSlug,
    setPlayMode,
    updatePlayHud,
    canShare,
    markSceneReady,
    updateOnlineAgents,
    earnPoliteStar,
    getAuthState: () => ({ ...authState }),
    getFeatureState: () => ({ ...featureState }),
    getClaimedParcels: () => (Array.isArray(headData?.claimedParcels) ? headData.claimedParcels : []),
    setLang,
    getLang,
    refresh,
    destroy() {
      document.removeEventListener('click', dismissMenus);
      unsubscribeLang();
      window.removeEventListener('keydown', onKeyDown);
      root.remove();
    },
  };
}
