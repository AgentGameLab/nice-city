// Shared locale selection without loading the game or its message catalogues.
export const SUPPORTED_LANGS = Object.freeze(['en', 'zh-CN', 'ja']);
export const DEFAULT_LANG = 'en';

const STORAGE_KEY = 'agl:lang';

export function normalizeLang(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase().replace(/_/g, '-');
  if (!s) return null;
  if (s === 'zh' || s.startsWith('zh-')) return 'zh-CN';
  if (s === 'ja' || s === 'jp' || s.startsWith('ja-')) return 'ja';
  if (s === 'en' || s.startsWith('en-')) return 'en';
  return null;
}

function detectInitialLang() {
  // 1. URL ?lang=
  try {
    if (typeof location !== 'undefined' && typeof location.search === 'string') {
      const params = new URLSearchParams(location.search);
      const fromUrl = normalizeLang(params.get('lang'));
      if (fromUrl) return fromUrl;
    }
  } catch {
    // ignore URL parse issues
  }

  // 2. localStorage.getItem('agl:lang')
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = normalizeLang(localStorage.getItem(STORAGE_KEY));
      if (saved) return saved;
    }
  } catch {
    // ignore storage access issues
  }

  // 3. navigator.language / navigator.languages
  try {
    if (typeof navigator !== 'undefined') {
      const candidates = [];
      if (typeof navigator.language === 'string') candidates.push(navigator.language);
      if (Array.isArray(navigator.languages)) candidates.push(...navigator.languages);
      for (const cand of candidates) {
        const mapped = normalizeLang(cand);
        if (mapped) return mapped;
      }
    }
  } catch {
    // ignore navigator issues
  }

  return DEFAULT_LANG;
}

let currentLang = detectInitialLang();
const listeners = new Set();

function syncDocumentLang(lang) {
  try {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.lang = lang;
    }
  } catch {
    // ignore
  }
}

syncDocumentLang(currentLang);

export function getLang() {
  return currentLang;
}

export function setLang(nextRaw) {
  const normalized = normalizeLang(nextRaw) || DEFAULT_LANG;
  const prev = currentLang;
  currentLang = normalized;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, normalized);
    }
  } catch {
    // ignore storage errors
  }
  syncDocumentLang(normalized);
  if (prev !== normalized) {
    for (const fn of listeners) {
      try {
        fn(normalized, prev);
      } catch {
        // isolate subscriber errors
      }
    }
    try {
      if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('agl:langchange', { detail: { lang: normalized, prev } }));
      }
    } catch {
      // ignore
    }
  }
  return currentLang;
}

export function onLangChange(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}
