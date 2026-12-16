const STORAGE_KEY = 'agl:geo_attribution_v1';
const SAFE_HOSTS = new Set(['agentgamelab.com', 'www.agentgamelab.com', 'localhost', '127.0.0.1']);

const AI_HOST_RULES = [
  ['chatgpt', /(^|\.)(chatgpt\.com|chat\.openai\.com)$/i],
  ['perplexity', /(^|\.)perplexity\.ai$/i],
  ['claude', /(^|\.)claude\.ai$/i],
  ['gemini', /(^|\.)(gemini\.google\.com|bard\.google\.com)$/i],
  ['deepseek', /(^|\.)deepseek\.com$/i],
  ['doubao', /(^|\.)doubao\.com$/i],
  ['kimi', /(^|\.)(kimi\.moonshot\.cn|kimi\.ai)$/i],
  ['yuanbao', /(^|\.)yuanbao\.tencent\.com$/i],
  ['grok', /(^|\.)grok\.com$/i],
  ['copilot', /(^|\.)copilot\.microsoft\.com$/i],
  ['zhihu_zhida', /(^|\.)zhida\.zhihu\.com$/i],
];

const AI_SOURCE_ALIASES = {
  chatgpt: 'chatgpt',
  openai: 'chatgpt',
  perplexity: 'perplexity',
  claude: 'claude',
  gemini: 'gemini',
  deepseek: 'deepseek',
  doubao: 'doubao',
  kimi: 'kimi',
  yuanbao: 'yuanbao',
  grok: 'grok',
  copilot: 'copilot',
  zhihu_zhida: 'zhihu_zhida',
};

function cleanToken(value, max = 64) {
  return String(value || '').trim().replace(/[^A-Za-z0-9_.:/-]/g, '').slice(0, max);
}

export function extractReferrerHost(referrer, currentHost = '') {
  if (!referrer) return '';
  try {
    const host = new URL(String(referrer)).hostname.toLowerCase();
    if (!host || host === String(currentHost || '').toLowerCase() || SAFE_HOSTS.has(host)) return '';
    return host.slice(0, 96);
  } catch {
    return '';
  }
}

export function detectAiEngine(referrerHost = '', utmSource = '') {
  const host = String(referrerHost || '').toLowerCase();
  for (const [engine, pattern] of AI_HOST_RULES) {
    if (pattern.test(host)) return engine;
  }
  const src = String(utmSource || '').trim().toLowerCase();
  return AI_SOURCE_ALIASES[src] || '';
}

function makeSessionId() {
  return `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function safeSessionStorage(explicit) {
  if (explicit !== undefined) return explicit;
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

export function captureGeoAttribution(opts = {}) {
  const storage = safeSessionStorage(opts.storage);
  if (storage) {
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        if (saved && typeof saved === 'object' && saved.session_id) {
          return {
            session_id: cleanToken(saved.session_id, 48),
            landing_path: cleanToken(saved.landing_path, 96) || '/',
            referrer_host: cleanToken(saved.referrer_host, 96),
            ai_engine: cleanToken(saved.ai_engine, 32),
            utm_source: cleanToken(saved.utm_source, 48),
            utm_medium: cleanToken(saved.utm_medium, 48),
            utm_campaign: cleanToken(saved.utm_campaign, 48),
            utm_content: cleanToken(saved.utm_content, 48),
            campaign: cleanToken(saved.campaign, 48),
            first_seen_at: typeof saved.first_seen_at === 'string' ? saved.first_seen_at : '',
          };
        }
      }
    } catch {}
  }

  const search = opts.search !== undefined ? opts.search : (typeof location !== 'undefined' ? location.search : '');
  const pathname = opts.pathname !== undefined ? opts.pathname : (typeof location !== 'undefined' ? location.pathname : '/');
  const hostname = opts.hostname !== undefined ? opts.hostname : (typeof location !== 'undefined' ? location.hostname : '');
  const referrer = opts.referrer !== undefined ? opts.referrer : (typeof document !== 'undefined' ? document.referrer : '');

  const qs = new URLSearchParams(search || '');
  const utmSource = cleanToken(qs.get('utm_source') || '', 48);
  const utmMedium = cleanToken(qs.get('utm_medium') || '', 48);
  const utmCampaign = cleanToken(qs.get('utm_campaign') || '', 48);
  const utmContent = cleanToken(qs.get('utm_content') || qs.get('creative') || '', 48);
  const campaign = cleanToken(qs.get('campaign') || utmCampaign || '', 48);
  const referrerHost = extractReferrerHost(referrer, hostname);
  const aiEngine = detectAiEngine(referrerHost, utmSource);
  const landingPath = cleanToken(pathname || '/', 96) || '/';

  const snapshot = {
    session_id: makeSessionId(),
    landing_path: landingPath,
    referrer_host: referrerHost,
    ai_engine: aiEngine,
    utm_source: utmSource,
    utm_medium: utmMedium,
    utm_campaign: utmCampaign,
    utm_content: utmContent,
    campaign,
    first_seen_at: new Date().toISOString(),
  };

  if (storage) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    } catch {}
  }
  return snapshot;
}
