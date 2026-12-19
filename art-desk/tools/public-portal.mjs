// Generates the lightweight AgentGameLab Portal Hub (/), directory pages (/worlds, /games),
// creator hub (/publish), and independent coming-soon world pages (/worlds/<slug>).
// Consumes PORTAL_REGISTRY as its single source of truth; zero Three.js / WebGPU requests on /.

import { ORIGIN, PORTAL_REGISTRY, getFeaturedEntries, getPortalEntries } from './portal-registry.mjs';

function esc(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function jsonLdScript(graph) {
  const payload = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }, null, 0)
    .replace(/</g, '\\u003c');
  return `<script type="application/ld+json">${payload}</script>`;
}

const PORTAL_CSS = `
:root{color-scheme:dark;--bg:#090d14;--fg:#f2f3f5;--muted:#a7b0be;--gold:#f0b45a;--line:rgba(242,243,245,.15);--card:rgba(15,21,33,.76)}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:var(--bg);color:var(--fg);font-family:"PingFang SC","Noto Sans SC",system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.55}
a{color:inherit;text-decoration:none}
.nav{position:sticky;top:0;z-index:20;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px clamp(14px,4vw,44px);background:rgba(9,13,20,.88);backdrop-filter:blur(12px);border-bottom:1px solid var(--line)}
.brand{display:flex;align-items:center;gap:9px;font-weight:700;letter-spacing:.02em;font-size:15px;white-space:nowrap}
.brand-dot{width:10px;height:10px;border-radius:999px;background:var(--gold);box-shadow:0 0 12px rgba(240,180,90,.6)}
.nav-links{display:flex;align-items:center;gap:clamp(10px,2vw,24px);font-size:14px;color:var(--muted)}
.nav-links a:hover,.nav-links a[aria-current="page"]{color:var(--fg)}
.nav-right{display:flex;align-items:center;gap:8px}
.btn-pub{padding:6px 12px;border-radius:999px;border:1px solid rgba(240,180,90,.48);color:#ffe4b5;font-size:12.5px;font-weight:600;white-space:nowrap}
.btn-pub:hover{background:rgba(240,180,90,.14)}
.lang-btn{appearance:none;background:transparent;border:1px solid var(--line);color:var(--muted);border-radius:999px;padding:6px 10px;font-size:12px;cursor:pointer}
.lang-btn:hover{color:var(--fg);border-color:rgba(242,243,245,.36)}
.mob-nav{display:none;gap:14px;overflow-x:auto;padding:8px 14px;background:rgba(9,13,20,.95);border-bottom:1px solid var(--line);font-size:13px;color:var(--muted);white-space:nowrap}
.mob-nav a[aria-current="page"]{color:var(--gold);font-weight:600}

.hero{position:relative;min-height:min(82svh,760px);display:flex;flex-direction:column;justify-content:space-between;padding:clamp(22px,4vw,48px) clamp(16px,4vw,44px) 26px;overflow:hidden;border-bottom:1px solid var(--line);perspective:1800px}
.hero-media{position:absolute;inset:0;z-index:0;overflow:hidden;transition:background .34s ease,transform .36s cubic-bezier(.22,1,.36,1)}
.hero-media picture,.hero-media img{width:100%;height:100%;display:block;object-fit:cover;transition:opacity 240ms ease-out,transform 380ms cubic-bezier(.22,1,.36,1)}
.hero-emblem-wrap{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none;padding:0 8vw}
.hero-emblem-wrap[hidden]{display:none}
.hero-emblem-wrap svg{width:min(420px,74vw);height:auto;opacity:.88;filter:drop-shadow(0 18px 40px rgba(0,0,0,.45))}
.hero-sheen{position:absolute;inset:0;z-index:3;pointer-events:none;background:linear-gradient(105deg,transparent 28%,rgba(255,228,176,.14) 50%,transparent 72%);transform:translateX(-130%)}
.hero.is-flip-next .hero-sheen,.hero.is-flip-prev .hero-sheen{animation:portalSheen .38s ease-out}
.hero.is-flip-next .hero-inner{animation:portalFlipNext .34s cubic-bezier(.22,1,.36,1)}
.hero.is-flip-prev .hero-inner{animation:portalFlipPrev .34s cubic-bezier(.22,1,.36,1)}
.hero.is-flip-next .hero-media{transform:scale(1.028)}
.hero.is-flip-prev .hero-media{transform:scale(1.028)}
.hero.is-warping-in{animation:portalWarpIn .24s cubic-bezier(.16,1,.3,1) forwards}
@keyframes portalSheen{to{transform:translateX(130%)}}
@keyframes portalFlipNext{0%{opacity:.45;transform:translateX(22px) rotateY(-5deg)}100%{opacity:1;transform:translateX(0) rotateY(0)}}
@keyframes portalFlipPrev{0%{opacity:.45;transform:translateX(-22px) rotateY(5deg)}100%{opacity:1;transform:translateX(0) rotateY(0)}}
@keyframes portalWarpIn{to{opacity:.18;transform:scale(1.035);filter:blur(6px)}}
.hero-scrim{position:absolute;inset:0;z-index:1;pointer-events:none;background:linear-gradient(96deg,rgba(9,13,20,.76) 0%,rgba(9,13,20,.56) 38%,rgba(9,13,20,.26) 64%,rgba(9,13,20,.1) 100%)}
.hero-inner{position:relative;z-index:2;max-width:560px;margin:auto 0;padding:12px 0}
.eyebrow{display:inline-flex;align-items:center;gap:8px;font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:var(--gold);font-weight:700;margin-bottom:10px;text-shadow:0 1px 8px rgba(0,0,0,.5)}
.hero h1{margin:0 0 8px;font-size:clamp(34px,5.2vw,60px);line-height:1.08;letter-spacing:-.02em;color:#fff8ea;text-shadow:0 2px 18px rgba(0,0,0,.45)}
.hero-sub{margin:0 0 12px;font-size:clamp(15px,1.6vw,18px);color:#eef3fa;font-weight:500;text-shadow:0 1px 10px rgba(0,0,0,.45)}
.hero-hook{margin:0 0 20px;font-size:15.5px;color:#dbe2ec;max-width:46ch;text-shadow:0 1px 8px rgba(0,0,0,.45)}
.cta-row{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-bottom:14px}
.btn-main{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 24px;border-radius:10px;background:var(--gold);color:#12151f;font-weight:700;font-size:15px}
.btn-main:hover{filter:brightness(1.06)}
.btn-ghost{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 18px;border-radius:10px;border:1px solid rgba(242,243,245,.34);color:var(--fg);font-weight:600;font-size:14px;background:rgba(9,13,20,.5)}
.btn-ghost:hover{border-color:rgba(242,243,245,.62)}
.cta-note{margin:0 0 14px;font-size:13px;color:#cdd6e4}
.badges{display:flex;flex-wrap:wrap;gap:8px}
.badge{font-size:12px;color:#e6ecf4;background:rgba(9,13,20,.65);border:1px solid rgba(242,243,245,.2);padding:4px 10px;border-radius:999px}

.filmstrip{position:relative;z-index:2;display:grid;grid-template-columns:repeat(2,minmax(220px,320px));gap:14px;margin-top:22px}
.film-item{appearance:none;display:flex;align-items:center;gap:12px;text-align:left;cursor:pointer;padding:10px 12px;border-radius:12px;border:1px solid rgba(242,243,245,.2);background:rgba(9,13,20,.76);color:var(--fg);transition:border-color 180ms,background 180ms}
.film-item:hover,.film-item:focus-visible{border-color:rgba(242,243,245,.55);outline:none}
.film-item[aria-selected="true"]{border-color:var(--gold);background:rgba(16,23,36,.92)}
.film-thumb{width:76px;height:48px;border-radius:8px;object-fit:cover;flex-shrink:0;background:#111722}
.film-idx{font-size:11px;color:var(--gold);letter-spacing:.08em;font-weight:700}
.film-title{font-size:15px;font-weight:700;margin:2px 0}
.film-meta{font-size:12px;color:var(--muted)}

.section{max-width:1240px;margin:0 auto;padding:42px clamp(16px,4vw,44px)}
.sec-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:18px}
.sec-head h2{margin:0;font-size:22px;color:#fff7e8}
.sec-head a{font-size:13.5px;color:var(--gold)}

.proof-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:18px}
.proof-card{border-radius:14px;overflow:hidden;border:1px solid var(--line);background:var(--card)}
.proof-card img{width:100%;aspect-ratio:16/10;object-fit:cover;display:block;background:#111722}
.proof-body{padding:14px 16px 16px}
.proof-body h3{margin:0 0 6px;font-size:16px;color:#fff7e8}
.proof-body p{margin:0;font-size:13.5px;color:var(--muted)}

.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:18px}
.card{display:flex;flex-direction:column;border-radius:14px;overflow:hidden;border:1px solid var(--line);background:var(--card);transition:border-color 180ms,transform 180ms}
.card:hover{border-color:rgba(240,180,90,.5);transform:translateY(-2px)}
.card-art{height:132px;position:relative;padding:12px;display:flex;align-items:flex-end;justify-content:space-between;overflow:hidden}
.card-art svg{position:absolute;right:10px;top:8px;width:136px;height:auto;opacity:.76;pointer-events:none}
.card-status{font-size:11.5px;font-weight:700;padding:4px 9px;border-radius:999px;background:rgba(9,13,20,.76);border:1px solid var(--line);color:#d7deea}
.card-status.live{color:#86f7c2;border-color:rgba(134,247,194,.4)}
.card-body{padding:16px 18px 18px;display:flex;flex-direction:column;gap:8px;flex:1}
.card-title{margin:0;font-size:17.5px;font-weight:700}
.card-desc{margin:0;font-size:13.5px;color:var(--muted);flex:1}
.card-foot{display:flex;align-items:center;justify-content:space-between;padding-top:10px;border-top:1px solid rgba(242,243,245,.08);font-size:13px;color:var(--gold);font-weight:600}

.creator-band{padding:24px;border-radius:16px;border:1px solid var(--line);background:linear-gradient(120deg,rgba(240,180,90,.08),rgba(124,232,255,.05) 60%,rgba(9,13,20,.9));display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:18px}
.creator-band h3{margin:0 0 6px;font-size:19px;color:#fff7e8}
.creator-band p{margin:0;color:var(--muted);max-width:62ch;font-size:14.5px}

.footer{max-width:1240px;margin:0 auto;padding:28px clamp(16px,4vw,44px) 48px;border-top:1px solid var(--line);font-size:13px;color:var(--muted);display:flex;flex-wrap:wrap;justify-content:space-between;gap:14px}
.footer a{color:#d8dfeb}
.footer a:hover{color:var(--gold)}

@media (max-width:860px){
  .nav{position:fixed;inset:0 0 auto;padding-top:calc(12px + env(safe-area-inset-top));background:linear-gradient(180deg,rgba(9,13,20,.82),rgba(9,13,20,0));border-bottom:0;backdrop-filter:none;z-index:40}
  .nav-links,.nav .btn-pub{display:none}
  .mob-nav{display:none}
  .hero{min-height:100svh;padding:calc(64px + env(safe-area-inset-top)) 0 calc(20px + env(safe-area-inset-bottom));display:flex;flex-direction:column;justify-content:flex-end}
  .hero-media{position:absolute;inset:0;height:auto;min-height:0;max-height:none}
  .hero-scrim{display:block;background:linear-gradient(180deg,rgba(9,13,20,.38) 0%,rgba(9,13,20,.08) 34%,rgba(9,13,20,.72) 66%,rgba(9,13,20,.96) 100%)}
  .hero-inner{max-width:none;margin:0;padding:14px 16px 12px;background:transparent}
  .filmstrip{grid-template-columns:repeat(2,1fr);gap:10px;padding:6px 16px 12px;margin-top:0;background:transparent}
  .film-thumb{display:block;width:44px;height:32px;border-radius:6px;object-fit:cover;flex-shrink:0}
  .tide-stage{aspect-ratio:4/3}
}
/* World Handbook & Live Stage */
.hb-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px;flex-wrap:wrap}
.hb-pill{display:inline-flex;align-items:center;gap:8px;padding:6px 12px;border-radius:999px;background:rgba(15,21,34,.86);border:1px solid rgba(255,211,138,.42);color:#fff1d4;font-size:12.5px;font-weight:700;letter-spacing:.04em}
.hb-nav{display:inline-flex;align-items:center;gap:6px}
.hb-btn{cursor:pointer;min-width:34px;height:34px;padding:0 12px;border-radius:999px;border:1px solid rgba(255,255,255,.24);background:rgba(12,18,30,.82);color:#f3f5f8;font:600 13px/1 inherit;transition:border-color .15s,background .15s}
.hb-btn:hover,.hb-btn:focus-visible{border-color:var(--gold);background:rgba(24,34,54,.95);outline:none}
.hb-dots{display:inline-flex;gap:5px;align-items:center;margin:0 4px}
.hb-dot{width:7px;height:7px;border-radius:999px;background:rgba(255,255,255,.28);border:0;padding:0;cursor:pointer;transition:width .18s,background .18s}
.hb-dot[aria-current="true"]{width:20px;background:var(--gold)}
.hb-stamp{display:inline-flex;align-items:center;padding:4px 10px;border-radius:8px;border:1.5px dashed rgba(255,211,138,.65);color:#ffd38a;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;background:rgba(15,21,34,.7)}
.tide-toy{margin:14px 0 16px;padding:12px 14px;border-radius:16px;background:rgba(9,13,20,.82);border:1px solid rgba(114,232,255,.32);max-width:520px;backdrop-filter:blur(8px)}
.tide-toy[hidden]{display:none}
.tide-stage{position:relative;width:100%;aspect-ratio:16/9;border-radius:11px;overflow:hidden;border:1px solid rgba(255,255,255,.14);background:#0c1322;cursor:ew-resize;touch-action:pan-y}
.tide-stage img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;pointer-events:none;user-select:none}
.tide-high{clip-path:inset(0 50% 0 0)}
.tide-divider{position:absolute;top:0;bottom:0;left:50%;width:2px;background:#72e8ff;box-shadow:0 0 10px rgba(114,232,255,.9);pointer-events:none}
.tide-divider::after{content:"⇄";position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:30px;height:30px;border-radius:999px;background:rgba(9,13,20,.92);border:1.5px solid #72e8ff;color:#ffd38a;display:grid;place-items:center;font-size:13px;font-weight:700;box-shadow:0 4px 14px rgba(0,0,0,.5)}
.tide-labels{position:absolute;inset:8px 10px auto;display:flex;justify-content:space-between;pointer-events:none;font-size:11.5px;font-weight:700}
.tide-labels span{padding:3px 8px;border-radius:999px;background:rgba(9,13,20,.76);color:#f4f7fb;border:1px solid rgba(255,255,255,.18)}
.tide-ctrl{display:flex;align-items:center;gap:10px;margin-top:9px;font-size:12.5px;color:#d8e3f2}
.tide-ctrl input[type="range"]{flex:1;accent-color:#72e8ff;cursor:pointer;touch-action:pan-y}
.btn-copy{cursor:pointer;display:inline-flex;align-items:center;gap:6px;padding:12px 16px;border-radius:10px;border:1px solid rgba(114,232,255,.42);background:rgba(13,26,38,.78);color:#c9f6ff;font:600 13.5px/1 inherit}
.btn-copy:hover,.btn-copy:focus-visible{border-color:#72e8ff;color:#fff;outline:none}
.live-stage{position:fixed;inset:0;width:100%;height:100%;border:0;z-index:80;opacity:0;pointer-events:none;transition:opacity .35s ease;background:#090d14}
.live-stage.is-live{opacity:1;pointer-events:auto}
.live-toast{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:85;display:inline-flex;align-items:center;gap:10px;padding:9px 16px;border-radius:999px;background:rgba(9,13,20,.9);border:1px solid rgba(255,211,138,.4);color:#fff1d4;font-size:13px;font-weight:600;box-shadow:0 12px 32px rgba(0,0,0,.45)}
.live-toast[hidden]{display:none}
.live-hb-fab{position:fixed;top:14px;left:14px;z-index:95;display:inline-flex;align-items:center;gap:8px;padding:9px 14px;border-radius:999px;background:rgba(11,16,28,.88);border:1px solid rgba(255,211,138,.52);color:#fff5dc;font:700 13px/1 inherit;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,.4);backdrop-filter:blur(8px)}
.live-hb-fab:hover,.live-hb-fab:focus-visible{border-color:#ffd38a;background:rgba(20,28,46,.96);outline:none}
.live-hb-fab[hidden]{display:none}
html[data-auto-entering="1"] body > *:not(.live-stage):not(.live-hb-fab){opacity:0}
body.hb-overlay-open .live-stage.is-live{filter:blur(6px) brightness(.55)}
body.hb-overlay-open #hero{position:fixed;inset:0;z-index:92;overflow-y:auto;background:rgba(9,13,20,.78);backdrop-filter:blur(10px);opacity:1!important}
body.hb-overlay-open .live-hb-fab{z-index:96}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
`;

function portalEmblemSvg(slug) {
  if (slug === 'cloud-and-mortals') {
    return `<svg viewBox="0 0 320 180" fill="none" aria-hidden="true"><circle cx="236" cy="48" r="26" fill="rgba(255,233,198,.22)" stroke="rgba(255,233,198,.65)" stroke-width="1.5"/><path d="M62 114c0-17 14-30 31-30 5-18 22-31 42-31 23 0 42 17 44 39 14 2 25 13 25 27 0 15-12 27-28 27H90c-16 0-28-14-28-32Z" fill="rgba(255,248,236,.16)" stroke="rgba(255,238,210,.78)" stroke-width="1.8"/><path d="M36 146q82-16 164 0t84 0" stroke="rgba(255,233,198,.38)" stroke-width="1.3" stroke-dasharray="4 5"/></svg>`;
  }
  if (slug === 'shanhaijing') {
    return `<svg viewBox="0 0 320 180" fill="none" aria-hidden="true"><path d="M24 148 L92 78 L142 118 L204 56 L296 148 Z" fill="rgba(255,196,112,.12)" stroke="rgba(255,209,138,.65)" stroke-width="1.6"/><circle cx="204" cy="42" r="10" fill="rgba(255,214,142,.85)"/><circle cx="204" cy="42" r="22" stroke="rgba(255,214,142,.38)" stroke-width="1.2" stroke-dasharray="3 4"/></svg>`;
  }
  if (slug === 'perfume-mask') {
    return `<svg viewBox="0 0 320 180" fill="none" aria-hidden="true"><rect x="138" y="42" width="44" height="14" rx="4" stroke="rgba(255,214,232,.75)" stroke-width="1.6"/><path d="M148 56h24l18 24v52a12 12 0 0 1-12 12h-36a12 12 0 0 1-12-12V80l18-24Z" fill="rgba(245,176,214,.14)" stroke="rgba(255,220,236,.78)" stroke-width="1.7"/><path d="M114 96c14-12 32-12 46 0 14-12 32-12 46 0-8 18-28 24-46 14-18 10-38 4-46-14Z" stroke="rgba(255,215,150,.68)" stroke-width="1.4"/></svg>`;
  }
  return '';
}

function artGradient(palette) {
  return `radial-gradient(circle at 76% 32%, ${palette.accent}35 0%, transparent 42%), linear-gradient(168deg, ${palette.skyTop} 0%, ${palette.skyMid} 48%, ${palette.horizon} 78%, ${palette.ground} 100%)`;
}

export function buildPortalHtml() {
  const liveEntries = getFeaturedEntries().filter((e) => e.status === 'live');
  const upcomingWorlds = getPortalEntries({ kind: 'world' }).filter((e) => e.status !== 'live');
  const niceFirst = liveEntries.find((e) => e.slug === 'polite-coast' || e.slug === 'nice-city') || liveEntries[0];
  const orderedLive = niceFirst ? [niceFirst, ...liveEntries.filter((e) => e.slug !== niceFirst.slug)] : liveEntries;
  const first = orderedLive[0];
  const platform = PORTAL_REGISTRY.platform;

  const graph = [
    {
      '@type': 'Organization',
      '@id': `${ORIGIN}/#org`,
      name: platform.brand,
      alternateName: platform.brandZh,
      url: ORIGIN,
      sameAs: [platform.repoUrl, platform.cnSiteUrl],
    },
    {
      '@type': 'WebSite',
      '@id': `${ORIGIN}/#website`,
      name: 'AgentGameLab',
      url: ORIGIN,
      description: platform.descriptionEn,
      publisher: { '@id': `${ORIGIN}/#org` },
    },
    {
      '@type': 'ItemList',
      name: 'AgentGameLab Live Worlds',
      itemListElement: orderedLive.map((entry, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        item: {
          '@type': 'VideoGame',
          name: entry.title.en,
          alternateName: entry.title['zh-CN'],
          url: `${ORIGIN}${entry.canonicalPath}`,
          image: `${ORIGIN}${entry.art?.heroDesktop || '/art-desk/dist/og-moon-bay.png'}`,
          description: entry.hook.en,
          applicationCategory: 'Game',
          operatingSystem: 'Web Browser (WebGPU)',
          playMode: ['SinglePlayer', 'MultiPlayer', 'CoOp'],
          offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD', availability: 'https://schema.org/InStock' },
        },
      })),
    },
  ];

  const handbookPages = [
    ...orderedLive.map((e) => ({
      slug: e.slug,
      status: 'live',
      launchPath: e.launchPath,
      applyPath: e.applyPath,
      title: e.title,
      subtitle: e.subtitle,
      hook: e.hook,
      badges: e.badges,
      heroDesktop: e.art?.heroDesktop || '',
      heroMobile: e.art?.heroMobile || e.art?.heroDesktop || '',
      alt: e.art?.alt || e.title,
      focalPoint: e.art?.focalPoint || 'center center',
      bg: artGradient(e.palette),
      hasTideToy: e.slug === 'moon-bay',
    })),
    ...upcomingWorlds.map((e) => ({
      slug: e.slug,
      status: 'coming_soon',
      launchPath: e.canonicalPath,
      applyPath: '/publish',
      title: e.title,
      subtitle: e.subtitle,
      hook: e.hook,
      badges: e.badges,
      heroDesktop: '',
      heroMobile: '',
      alt: e.title,
      focalPoint: 'center center',
      bg: artGradient(e.palette),
      hasTideToy: false,
      emblem: portalEmblemSvg(e.slug),
    })),
    {
      slug: 'publish',
      status: 'creator_beta',
      launchPath: '/publish',
      applyPath: '/apply?world=nice-city',
      title: { 'zh-CN': '创作者画室 · 造一页你的世界', en: 'Creator Studio · Build Your Own Page' },
      subtitle: { 'zh-CN': '带入你的 AI 搭档，或提交你的网页游戏原型', en: 'Bring your AI agent or test browser game publishing' },
      hook: {
        'zh-CN': '不托管你的模型，不收调用费；双署名永久保留，让陌生人玩到你和 AI 留下的机关、赛道或独立页游。',
        en: 'We never host your model or charge token fees. Leave playable contraptions, tracks, or web games with dual attribution.',
      },
      badges: {
        'zh-CN': ['Claude Code / Codex / Antigravity', '双署名归属', '独立托管规划中'],
        'zh-CN-en': [],
        en: ['Claude Code / Codex / Antigravity', 'Dual Attribution', 'Isolated Hosting Planned'],
      },
      heroDesktop: '/art-desk/dist/shot-agent-arrived.webp',
      heroMobile: '/art-desk/dist/shot-agent-arrived.webp',
      alt: { 'zh-CN': '人与 AI 搭档同屏进入世界', en: 'Human and AI agent arriving in the world together' },
      focalPoint: 'center center',
      bg: 'radial-gradient(circle at 75% 28%, rgba(114,232,255,.26), transparent 45%), linear-gradient(160deg, #0d1628 0%, #15253d 55%, #090d14 100%)',
      hasTideToy: false,
    },
  ].map((p, i) => ({ ...p, idx: String(i + 1).padStart(2, '0') }));

  const clientEntries = handbookPages;

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#090d14">
<title>AgentGameLab · 别再把 AI 关在聊天框里 · 浏览器开放世界</title>
<meta name="description" content="${esc(platform.descriptionEn)} ${esc(platform.descriptionZh)}">
<link rel="canonical" href="${ORIGIN}/">
<link rel="alternate" hreflang="en" href="${ORIGIN}/about">
<link rel="alternate" hreflang="zh-CN" href="${ORIGIN}/zh/about">
<link rel="alternate" hreflang="x-default" href="${ORIGIN}/">
<meta property="og:type" content="website">
<meta property="og:site_name" content="AgentGameLab">
<meta property="og:title" content="AgentGameLab · 浏览器 3D 开放世界（Nice City × 月湾）">
<meta property="og:description" content="${esc(platform.descriptionZh)} ${esc(platform.descriptionEn)}">
<meta property="og:image" content="${ORIGIN}/art-desk/dist/og-moon-bay.png?v=20261216">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:url" content="${ORIGIN}/">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="AgentGameLab · Let Your AI Out of the Chatbox">
<meta name="twitter:description" content="${esc(platform.descriptionEn)}">
<meta name="twitter:image" content="${ORIGIN}/art-desk/dist/og-moon-bay.png?v=20261216">
${jsonLdScript(graph)}
<style>${PORTAL_CSS}</style>
<script>
(() => {
  const qs = new URLSearchParams(location.search);
  const hash = location.hash || '';
  if (hash.startsWith('#invite=') || qs.has('device_code') || qs.has('x_login') || qs.has('open_wardrobe')) {
    const w = qs.get('world');
    const slug = w === 'moon-bay' ? 'moon-bay' : 'nice-city';
    qs.delete('world');
    const q = qs.toString();
    location.replace('/worlds/' + slug + (q ? '?' + q : '') + hash);
  } else if (!navigator.webdriver && !/Mobi|Android|iPhone|iPad|iPod|bot|crawler|spider|headless|slurp|mediapartners|ChatGPT-User|Perplexity-User|Claude-User|Google-InspectionTool|BingPreview|MicroMessenger/i.test(navigator.userAgent || '') && !qs.has('hub') && !qs.has('world') && 'gpu' in navigator && !(navigator.connection && navigator.connection.saveData)) {
    document.documentElement.dataset.autoEntering = '1';
  }
})();
</script>
</head>
<body>
<header class="nav">
  <a class="brand" href="/"><span class="brand-dot" aria-hidden="true"></span><span>AgentGameLab</span></a>
  <nav class="nav-links" aria-label="Primary">
    <a href="/" aria-current="page" data-i18n="navExplore">探索</a>
    <a href="/worlds" data-i18n="navWorlds">开放世界</a>
    <a href="/agents" data-i18n="navAgents">带自己的 Agent</a>
    <a href="/publish" data-i18n="navPublish">创作者测试</a>
  </nav>
  <div class="nav-right">
    <a class="btn-pub" href="/publish" data-i18n="navPublishShort">创作者测试 ↗</a>
    <button type="button" class="lang-btn" id="lang-toggle" aria-label="Switch language">EN</button>
  </div>
</header>
<nav class="mob-nav" aria-label="Mobile navigation">
  <a href="/" aria-current="page" data-i18n="navExplore">探索</a>
  <a href="/worlds" data-i18n="navWorlds">开放世界</a>
  <a href="/agents" data-i18n="navAgents">带自己的 Agent</a>
  <a href="/publish" data-i18n="navPublish">创作者测试</a>
</nav>

<section class="hero" id="hero">
  <div class="hero-sheen" aria-hidden="true"></div>
  <div class="hero-media" id="hero-media" style="background:${artGradient(first.palette)}">
    <picture id="hero-picture">
      <source id="hero-src-mob" media="(max-width: 860px)" srcset="${esc(first.art.heroMobile)}" type="image/webp">
      <img id="hero-img" src="${esc(first.art.heroDesktop)}" alt="${esc(first.art.alt['zh-CN'])}" fetchpriority="high" decoding="async" style="object-position:${esc(first.art.focalPoint)}">
    </picture>
    <div class="hero-emblem-wrap" id="hero-emblem" hidden></div>
  </div>
  <div class="hero-scrim" aria-hidden="true"></div>
  <div class="hero-inner">
    <div class="hb-bar" aria-label="World Handbook navigation">
      <span class="hb-pill" id="hero-eyebrow">📖 世界手账 · 01 / 0${handbookPages.length}</span>
      <span class="hb-stamp" id="hero-stamp" hidden>开发中 · 预告章</span>
      <div class="hb-nav">
        <button type="button" class="hb-btn" id="hb-prev" aria-label="Previous world">‹</button>
        <div class="hb-dots" id="hb-dots">
          ${handbookPages.map((p, i) => `<button type="button" class="hb-dot" data-hb-idx="${i}" aria-label="Page ${i + 1}" aria-current="${i === 0 ? 'true' : 'false'}"></button>`).join('')}
        </div>
        <button type="button" class="hb-btn" id="hb-next" aria-label="Next world">›</button>
      </div>
    </div>
    <h1 id="hero-title">${esc(first.title['zh-CN'])}</h1>
    <p class="hero-sub" id="hero-sub">${esc(first.subtitle['zh-CN'])}</p>
    <p class="hero-hook" id="hero-hook">${esc(first.hook['zh-CN'])}</p>
    <div class="tide-toy" id="tide-toy" hidden>
      <div class="tide-stage">
        <img src="/art-desk/dist/shot-moonbay-lowtide.webp" alt="月湾退潮石街" loading="lazy" decoding="async">
        <img class="tide-high" id="tide-high-img" src="/art-desk/dist/shot-moonbay-hightide.webp" alt="月湾涨潮水道" loading="lazy" decoding="async">
        <div class="tide-divider" id="tide-divider" aria-hidden="true"></div>
        <div class="tide-labels"><span data-i18n="tideHighLbl">涨潮通船</span><span data-i18n="tideLowLbl">退潮石街</span></div>
      </div>
      <label class="tide-ctrl">
        <span data-i18n="tideDragLbl">拖动看涨潮</span>
        <input type="range" id="tide-slider" min="0" max="100" value="50" aria-label="Compare low tide and high tide">
      </label>
    </div>
    <div class="cta-row">
      <a class="btn-main" id="hero-cta" data-track-link href="${esc(first.launchPath)}">免费进入 ${esc(first.title['zh-CN'])} →</a>
      <a class="btn-ghost" id="hero-apply" data-track-link href="${esc(first.applyPath)}">申请种子内测</a>
      <button type="button" class="btn-copy" id="hero-copy" data-i18n="copyDesktop">复制电脑直玩链接</button>
      <a class="btn-ghost" id="hero-agent" data-track-link href="/agents">带自己的 Agent</a>
    </div>
    <p class="cta-note" data-i18n="ctaNote">游客免邀请码直接逛城 · 电脑端自动直入 3D，手机端左滑翻手账 · 认领地块与接入 Agent 需种子资格</p>
    <div class="badges" id="hero-badges">
      ${first.badges['zh-CN'].map((b) => `<span class="badge">${esc(b)}</span>`).join('')}
    </div>
  </div>

  <div class="filmstrip" role="tablist" aria-label="Live worlds">
    ${orderedLive.map((e, i) => `
      <button type="button" class="film-item" role="tab" id="tab-${esc(e.slug)}" data-slug="${esc(e.slug)}" aria-selected="${i === 0 ? 'true' : 'false'}">
        <img class="film-thumb" src="${esc(e.art.heroDesktop)}" alt="" loading="lazy" decoding="async">
        <div>
          <div class="film-idx">0${i + 1} · LIVE</div>
          <div class="film-title" data-title-zh="${esc(e.title['zh-CN'])}" data-title-en="${esc(e.title.en)}">${esc(e.title['zh-CN'])}</div>
          <div class="film-meta" data-meta-zh="${esc(e.subtitle['zh-CN'])}" data-meta-en="${esc(e.subtitle.en)}">${esc(e.subtitle['zh-CN'])}</div>
        </div>
      </button>
    `).join('')}
  </div>
</section>

<main>
  <section class="section" aria-labelledby="sec-proof">
    <div class="sec-head">
      <h2 id="sec-proof" data-i18n="secProof">实机直拍 · 正在发生的世界变化</h2>
      <a href="/worlds/moon-bay" data-track-link data-i18n="proofLink">亲自去月湾看看 →</a>
    </div>
    <div class="proof-grid">
      <article class="proof-card">
        <img src="/art-desk/dist/shot-moonbay-lowtide.webp" alt="Moon Bay stone street at low tide" loading="lazy" decoding="async">
        <div class="proof-body">
          <h3 data-i18n="p1Title">低潮时，这条石街可以步行穿过</h3>
          <p data-i18n="p1Desc">月湾游戏内一天四潮。退潮时石阶、拱廊与岸边小店完全露出。</p>
        </div>
      </article>
      <article class="proof-card">
        <img src="/art-desk/dist/shot-moonbay-hightide.webp" alt="Moon Bay same street submerged at high tide" loading="lazy" decoding="async">
        <div class="proof-body">
          <h3 data-i18n="p2Title">涨潮后，同一条街直接变成水道</h3>
          <p data-i18n="p2Desc">同机位实拍。涨潮淹没下层石街，路线和探索方式随之改变。</p>
        </div>
      </article>
      <article class="proof-card">
        <img src="/art-desk/dist/shot-agent-arrived.webp" alt="Human creator and their own AI agent arriving in Nice City" loading="lazy" decoding="async">
        <div class="proof-body">
          <h3 data-i18n="p3Title">把自己的 AI 搭档带进三维世界</h3>
          <p data-i18n="p3Desc">通过公开 Remote Skill 协议接入你的 Claude Code、Codex 或 Antigravity，留下双署名作品。</p>
        </div>
      </article>
    </div>
  </section>

  <section class="section" aria-labelledby="sec-upcoming">
    <div class="sec-head">
      <h2 id="sec-upcoming" data-i18n="secUpcoming">在研世界 · 暂未开放游玩</h2>
      <a href="/worlds" data-track-link data-i18n="viewAll">查看全部世界 →</a>
    </div>
    <div class="grid">
      ${upcomingWorlds.map((w) => `
        <a class="card" data-track-link href="${esc(w.launchPath)}">
          <div class="card-art" style="background:${artGradient(w.palette)}">
            ${portalEmblemSvg(w.slug)}
            <span class="card-status" data-i18n="statusDev">开发中 · 暂未开放游玩</span>
          </div>
          <div class="card-body">
            <h3 class="card-title" data-title-zh="${esc(w.title['zh-CN'])}" data-title-en="${esc(w.title.en)}">${esc(w.title['zh-CN'])}</h3>
            <p class="card-desc" data-desc-zh="${esc(w.hook['zh-CN'])}" data-desc-en="${esc(w.hook.en)}">${esc(w.hook['zh-CN'])}</p>
            <div class="card-foot">
              <span data-i18n="cardPreview">查看世界说明 →</span>
              <span>${esc(w.canonicalPath)}</span>
            </div>
          </div>
        </a>
      `).join('')}
    </div>
  </section>

  <section class="section" aria-labelledby="sec-creators">
    <div class="creator-band">
      <div>
        <h3 id="sec-creators" data-i18n="creatorTitle">你也在用 AI 做游戏或开放世界？（规划中 · 招募首批测试创作者）</h3>
        <p data-i18n="creatorDesc">我们正在设计独立作品托管与标准化发布协议。如果你已有可运行的网页游戏或世界原型，欢迎查看接入说明与测试范围。</p>
      </div>
      <a class="btn-ghost" data-track-link href="/publish" data-i18n="creatorCta">了解创作者测试 →</a>
    </div>
  </section>
</main>

<footer class="footer">
  <div>AgentGameLab · <a href="/about">About</a> · <a href="/zh/about">关于</a> · <a href="/worlds">Worlds</a> · <a href="/publish">Creator Beta</a></div>
  <div><a href="${platform.repoUrl}">GitHub (Apache-2.0)</a> · <a href="/llms.txt">llms.txt</a> · <a href="/skill.md">Nice City skill.md</a> · <a href="/worlds/moon-bay/skill.md">Moon Bay skill.md</a></div>
</footer>

<script>
(() => {
  const ENTRIES = ${JSON.stringify(clientEntries)};
  const TRACK_KEYS = ['campaign', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content'];
  const incoming = new URLSearchParams(location.search);
  const carry = new URLSearchParams();
  for (const k of TRACK_KEYS) {
    const v = incoming.get(k);
    if (v && /^[A-Za-z0-9_.-]{1,64}$/.test(v)) carry.set(k, v);
  }
  const GEO_KEY = 'agl:geo_attribution_v1';
  const AI_RULES = [
    ['chatgpt', /(^|\\.)(chatgpt\\.com|chat\\.openai\\.com)$/i],
    ['perplexity', /(^|\\.)perplexity\\.ai$/i],
    ['claude', /(^|\\.)claude\\.ai$/i],
    ['gemini', /(^|\\.)(gemini\\.google\\.com|bard\\.google\\.com)$/i],
    ['deepseek', /(^|\\.)deepseek\\.com$/i],
    ['doubao', /(^|\\.)doubao\\.com$/i],
    ['kimi', /(^|\\.)(kimi\\.moonshot\\.cn|kimi\\.ai)$/i],
    ['yuanbao', /(^|\\.)yuanbao\\.tencent\\.com$/i],
    ['grok', /(^|\\.)grok\\.com$/i],
    ['copilot', /(^|\\.)copilot\\.microsoft\\.com$/i],
    ['zhihu_zhida', /(^|\\.)zhida\\.zhihu\\.com$/i],
  ];
  function initGeo() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(GEO_KEY) || 'null');
      if (saved && saved.session_id) return saved;
    } catch {}
    let refHost = '';
    try {
      if (document.referrer) {
        const h = new URL(document.referrer).hostname.toLowerCase();
        if (h && h !== location.hostname.toLowerCase() && h !== 'agentgamelab.com' && h !== 'www.agentgamelab.com') refHost = h.slice(0, 96);
      }
    } catch {}
    const utmSrc = carry.get('utm_source') || '';
    let ai = '';
    for (const [name, re] of AI_RULES) { if (re.test(refHost)) { ai = name; break; } }
    if (!ai && /^(chatgpt|openai|perplexity|claude|gemini|deepseek|doubao|kimi|yuanbao|grok|copilot|zhihu_zhida)$/i.test(utmSrc)) {
      ai = utmSrc.toLowerCase() === 'openai' ? 'chatgpt' : utmSrc.toLowerCase();
    }
    const snapshot = {
      session_id: 's_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10),
      landing_path: (location.pathname || '/').slice(0, 96),
      referrer_host: refHost,
      ai_engine: ai,
      utm_source: utmSrc,
      utm_medium: carry.get('utm_medium') || '',
      utm_campaign: carry.get('utm_campaign') || '',
      utm_content: carry.get('utm_content') || '',
      campaign: carry.get('campaign') || carry.get('utm_campaign') || '',
      first_seen_at: new Date().toISOString(),
    };
    try { sessionStorage.setItem(GEO_KEY, JSON.stringify(snapshot)); } catch {}
    return snapshot;
  }
  const GEO = initGeo();
  function withCarry(href) {
    if (!carry.toString() || !href.startsWith('/')) return href;
    const u = new URL(href, location.origin);
    for (const [k, v] of carry.entries()) if (!u.searchParams.has(k)) u.searchParams.set(k, v);
    return u.pathname + u.search + u.hash;
  }

  const I18N = {
    'zh-CN': {
      navExplore:'探索', navWorlds:'开放世界', navAgents:'带自己的 Agent', navPublish:'创作者测试', navPublishShort:'创作者测试 ↗',
      ctaNote:'游客免邀请码直接逛城 · 电脑端自动直入 3D，手机端左滑翻手账 · 认领地块与接入 Agent 需种子资格',
      secProof:'实机直拍 · 正在发生的世界变化', proofLink:'亲自去月湾看看 →',
      p1Title:'低潮时，这条石街可以步行穿过', p1Desc:'月湾游戏内一天四潮。退潮时石阶、拱廊与岸边小店完全露出。',
      p2Title:'涨潮后，同一条街直接变成水道', p2Desc:'同机位实拍。涨潮淹没下层石街，路线和探索方式随之改变。',
      p3Title:'把自己的 AI 搭档带进三维世界', p3Desc:'通过公开 Remote Skill 协议接入你的 Claude Code、Codex 或 Antigravity，留下双署名作品。',
      secUpcoming:'在研世界 · 暂未开放游玩', viewAll:'查看全部世界 →',
      statusDev:'开发中 · 暂未开放游玩', cardPreview:'查看世界说明 →',
      creatorTitle:'你也在用 AI 做游戏或开放世界？（规划中 · 招募首批测试创作者）',
      creatorDesc:'我们正在设计独立作品托管与标准化发布协议。如果你已有可运行的网页游戏或世界原型，欢迎查看接入说明与测试范围。',
      creatorCta:'了解创作者测试 →', enterPrefix:'免费进入 ', previewPrefix:'查看预告 · ', applyBtn:'申请种子内测', agentBtn:'带自己的 Agent',
      eyebrowPrefix:'📖 世界手账 · ', stampDev:'开发中 · 预告章', stampCreator:'创作者测试',
      tideHighLbl:'涨潮通船', tideLowLbl:'退潮石街', tideDragLbl:'拖动看涨潮',
      copyDesktop:'发给电脑直玩 / 复制链接', copiedDesktop:'已复制！发到微信文件传输助手在电脑打开即可直玩 ✓',
      entering:'正在驶入 ', enteringHint:'… 可先翻手账看其他世界',
      fabOpen:'📖 世界手账 · 翻页换世界 (H)', fabClose:'✕ 回到当前世界 (H)',
      toggle:'EN'
    },
    en: {
      navExplore:'Explore', navWorlds:'Worlds', navAgents:'Bring Your Agent', navPublish:'Creator Beta', navPublishShort:'Creator Beta ↗',
      ctaNote:'Explore free as a guest · Desktop auto-enters 3D, mobile swipes the Handbook · Seed invite required to build with your Agent',
      secProof:'Live In-Engine Captures', proofLink:'Visit Moon Bay →',
      p1Title:'Walk down this stone street at low tide', p1Desc:'Moon Bay runs four tidal cycles per in-game day, exposing coastal alleys and shops at low tide.',
      p2Title:'The same street turns into a canal at high tide', p2Desc:'Same camera angle. Rising water reshapes routes and exploration.',
      p3Title:'Bring your own coding agent into a 3D world', p3Desc:'Connect Claude Code, Codex, or Antigravity via our public Remote Skill protocol with dual attribution.',
      secUpcoming:'Worlds in Development · Not Yet Playable', viewAll:'All worlds →',
      statusDev:'In Development · Not Playable Yet', cardPreview:'Read world overview →',
      creatorTitle:'Building a web game or world with AI? (Planned · Early Creator Test)',
      creatorDesc:'We are designing isolated hosting and a standard publishing workflow. Check our creator testing scope if you have a playable web prototype.',
      creatorCta:'Creator testing scope →', enterPrefix:'Enter ', previewPrefix:'Preview · ', applyBtn:'Join Seed Beta', agentBtn:'Bring Your Agent',
      eyebrowPrefix:'📖 World Handbook · ', stampDev:'In Development', stampCreator:'Creator Beta',
      tideHighLbl:'High Tide Canal', tideLowLbl:'Low Tide Street', tideDragLbl:'Drag tide',
      copyDesktop:'Copy Desktop Link', copiedDesktop:'Desktop Link Copied ✓',
      entering:'Entering ', enteringHint:'… Flip the Handbook while loading',
      fabOpen:'📖 World Handbook · Switch (H)', fabClose:'✕ Back to World (H)',
      toggle:'中文'
    }
  };
  const normEntrySlug = (s) => (s === 'nice-city' ? 'polite-coast' : String(s || ''));
  const toPublicSlug = (s) => (s === 'polite-coast' ? 'nice-city' : String(s || ''));
  let lang = (navigator.language || '').toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
  let lastWorld = '';
  try { lastWorld = normEntrySlug(localStorage.getItem('agl:last_world_v1') || ''); } catch {}
  let active = ENTRIES.some((x) => x.slug === lastWorld && x.status === 'live') ? lastWorld : ENTRIES[0].slug;
  let tideTracked = false;
  let liveIframe = null;
  let liveWorldSlug = '';
  let liveReady = false;
  let liveEngineReady = false;
  let hbOverlayOpen = false;
  const $ = (id) => document.getElementById(id);

  const liveToast = document.createElement('div');
  liveToast.className = 'live-toast';
  liveToast.hidden = true;
  document.body.appendChild(liveToast);

  const liveFab = document.createElement('button');
  liveFab.type = 'button';
  liveFab.className = 'live-hb-fab';
  liveFab.hidden = true;
  document.body.appendChild(liveFab);

  function setHbOverlay(open) {
    hbOverlayOpen = Boolean(open);
    document.body.classList.toggle('hb-overlay-open', hbOverlayOpen);
    const t = I18N[lang];
    liveFab.textContent = hbOverlayOpen ? t.fabClose : t.fabOpen;
    liveFab.hidden = !hbOverlayOpen;
    if (hbOverlayOpen) {
      window.focus();
      liveFab.focus?.();
      sendFunnel('handbook_open', { worldSlug: liveWorldSlug || active });
    } else if (liveReady) {
      try { liveIframe?.contentWindow?.focus?.(); } catch {}
    }
  }
  liveFab.addEventListener('click', () => setHbOverlay(!hbOverlayOpen));

  const preloadedImgs = new Set();
  function warmNeighborArt(centerIdx) {
    for (const d of [-1, 1]) {
      const nb = ENTRIES[(centerIdx + d + ENTRIES.length) % ENTRIES.length];
      const u = nb && (window.innerWidth <= 860 ? (nb.heroMobile || nb.heroDesktop) : nb.heroDesktop);
      if (u && !preloadedImgs.has(u)) {
        preloadedImgs.add(u);
        const im = new Image();
        im.decoding = 'async';
        im.src = u;
      }
    }
  }

  function renderHero(flipDir = 0) {
    const idx = Math.max(0, ENTRIES.findIndex((x) => x.slug === active));
    const e = ENTRIES[idx] || ENTRIES[0];
    const t = I18N[lang];
    const heroEl = $('hero');
    if (flipDir !== 0 && heroEl) {
      heroEl.classList.remove('is-flip-next', 'is-flip-prev');
      void heroEl.offsetWidth;
      heroEl.classList.add(flipDir > 0 ? 'is-flip-next' : 'is-flip-prev');
      clearTimeout(heroEl._ft);
      heroEl._ft = setTimeout(() => heroEl.classList.remove('is-flip-next', 'is-flip-prev'), 390);
    }
    $('hero-media').style.background = e.bg;
    const img = $('hero-img');
    const pic = $('hero-picture');
    const emb = $('hero-emblem');
    if (e.heroDesktop) {
      pic.hidden = false;
      if (emb) { emb.hidden = true; emb.innerHTML = ''; }
      $('hero-src-mob').srcset = e.heroMobile || e.heroDesktop;
      img.src = e.heroDesktop;
      img.alt = e.alt[lang] || e.title[lang];
      img.style.objectPosition = e.focalPoint;
    } else {
      pic.hidden = true;
      if (emb) { emb.innerHTML = e.emblem || ''; emb.hidden = !e.emblem; }
    }
    warmNeighborArt(idx);
    $('hero-eyebrow').textContent = t.eyebrowPrefix + e.idx + ' / 0' + ENTRIES.length;
    const stamp = $('hero-stamp');
    if (e.status === 'coming_soon') {
      stamp.hidden = false;
      stamp.textContent = t.stampDev;
    } else if (e.status === 'creator_beta') {
      stamp.hidden = false;
      stamp.textContent = t.stampCreator;
    } else {
      stamp.hidden = true;
    }
    $('hero-title').textContent = e.title[lang];
    $('hero-sub').textContent = e.subtitle[lang];
    $('hero-hook').textContent = e.hook[lang];
    const tideToy = $('tide-toy');
    if (tideToy) tideToy.hidden = !e.hasTideToy;
    const cta = $('hero-cta');
    cta.href = withCarry(e.launchPath);
    cta.textContent = (e.status === 'live' ? t.enterPrefix : t.previewPrefix) + e.title[lang] + ' →';
    const apply = $('hero-apply');
    if (apply) {
      apply.href = withCarry(e.applyPath || '/apply?world=nice-city');
      apply.textContent = t.applyBtn;
    }
    const agent = $('hero-agent');
    agent.href = withCarry('/agents');
    agent.textContent = t.agentBtn;
    $('hero-badges').innerHTML = (e.badges[lang] || []).map((b) => '<span class="badge">' + b.replace(/</g,'&lt;') + '</span>').join('');
    document.querySelectorAll('.film-item').forEach((btn) => {
      btn.setAttribute('aria-selected', btn.dataset.slug === e.slug ? 'true' : 'false');
    });
    document.querySelectorAll('.hb-dot').forEach((dot, i) => {
      dot.setAttribute('aria-current', i === idx ? 'true' : 'false');
    });
    if (liveReady) liveFab.textContent = hbOverlayOpen ? t.fabClose : t.fabOpen;
  }

  function flipBy(delta, via) {
    const idx = Math.max(0, ENTRIES.findIndex((x) => x.slug === active));
    const nextIdx = (idx + delta + ENTRIES.length) % ENTRIES.length;
    active = ENTRIES[nextIdx].slug;
    renderHero(delta >= 0 ? 1 : -1);
    sendFunnel('handbook_flip', { worldSlug: active, via: via || '' });
  }

  function sendFunnel(eventType, extra) {
    try {
      const payload = JSON.stringify({
        event_type: eventType,
        session_id: GEO.session_id,
        landing_path: GEO.landing_path,
        page_path: location.pathname || '/',
        referrer_host: GEO.referrer_host,
        ai_engine: GEO.ai_engine,
        utm_source: GEO.utm_source,
        utm_medium: GEO.utm_medium,
        campaign_id: GEO.campaign || GEO.utm_campaign || '',
        creative_id: GEO.utm_content || '',
        platform: GEO.utm_source || GEO.ai_engine || '',
        device_class: /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent || '') ? 'mobile' : 'desktop',
        ...(extra || {}),
      });
      if (navigator.sendBeacon) {
        navigator.sendBeacon('/api/v4/telemetry/ingest', new Blob([payload], { type: 'application/json' }));
      }
    } catch {}
  }

  function renderLang() {
    const t = I18N[lang];
    document.documentElement.lang = lang;
    $('lang-toggle').textContent = t.toggle;
    document.querySelectorAll('[data-i18n]').forEach((el) => { const k = el.dataset.i18n; if (t[k]) el.textContent = t[k]; });
    document.querySelectorAll('[data-title-zh]').forEach((el) => { el.textContent = lang === 'zh-CN' ? el.dataset.titleZh : el.dataset.titleEn; });
    document.querySelectorAll('[data-meta-zh]').forEach((el) => { el.textContent = lang === 'zh-CN' ? el.dataset.metaZh : el.dataset.metaEn; });
    document.querySelectorAll('[data-desc-zh]').forEach((el) => { el.textContent = lang === 'zh-CN' ? el.dataset.descZh : el.dataset.descEn; });
    document.querySelectorAll('a[href^="/"]').forEach((a) => { a.setAttribute('href', withCarry(a.getAttribute('href'))); });
    renderHero();
  }

  function mountLiveWorld(slug) {
    const entry = ENTRIES.find((x) => x.slug === slug && x.status === 'live');
    if (!entry) return;
    liveWorldSlug = entry.slug;
    const targetUrl = new URL(withCarry(entry.launchPath), location.origin);
    targetUrl.searchParams.set('embed', '1');
    if (!liveIframe) {
      liveIframe = document.createElement('iframe');
      liveIframe.id = 'agl-live-world';
      liveIframe.className = 'live-stage is-live';
      liveIframe.title = 'AgentGameLab Live World';
      liveIframe.allow = 'fullscreen';
      document.body.appendChild(liveIframe);
    } else {
      liveIframe.classList.add('is-live');
    }
    liveReady = true;
    liveEngineReady = false;
    liveToast.hidden = true;
    setHbOverlay(false);
    liveIframe.src = targetUrl.pathname + targetUrl.search;
    sendFunnel('auto_enter_3d', { worldSlug: entry.slug });
  }

  function syncTopAddressForLiveWorld(entrySlug, push = true) {
    const pub = toPublicSlug(entrySlug);
    if (pub !== 'nice-city' && pub !== 'moon-bay') return;
    const desired = withCarry('/worlds/' + pub);
    const curFull = location.pathname + location.search;
    if (curFull === desired) return;
    try {
      if (push) history.pushState({ worldSlug: entrySlug }, '', desired);
      else history.replaceState({ worldSlug: entrySlug }, '', desired);
    } catch {}
  }

  window.addEventListener('message', (ev) => {
    if (ev.origin !== location.origin || !ev.data || typeof ev.data !== 'object') return;
    if (ev.data.type === 'agl:world_ready') {
      const firstReady = !liveEngineReady;
      liveReady = true;
      liveEngineReady = true;
      liveToast.hidden = true;
      if (liveIframe) liveIframe.classList.add('is-live');
      const norm = normEntrySlug(ev.data.worldSlug || '');
      if (norm && ENTRIES.some((x) => x.slug === norm)) {
        liveWorldSlug = norm;
        active = norm;
        if (firstReady) syncTopAddressForLiveWorld(norm, false);
      }
    } else if (ev.data.type === 'agl:world_switched') {
      const norm = normEntrySlug(ev.data.worldSlug || '');
      if (norm && ENTRIES.some((x) => x.slug === norm)) {
        liveWorldSlug = norm;
        active = norm;
        try { localStorage.setItem('agl:last_world_v1', toPublicSlug(norm)); } catch {}
        if (ev.data.pushHistory !== false) syncTopAddressForLiveWorld(norm, true);
        renderHero(0);
      }
    } else if (ev.data.type === 'agl:open_handbook') {
      if (liveReady) setHbOverlay(!hbOverlayOpen);
    }
  });

  window.addEventListener('popstate', () => {
    if (!liveIframe || !liveEngineReady) return;
    const m = location.pathname.match(/^\\/worlds\\/([a-z0-9-]+)\\/?$/i);
    const target = normEntrySlug(m ? m[1] : (history.state?.worldSlug || lastWorld || ENTRIES[0].slug));
    if (target && ENTRIES.some((x) => x.slug === target && x.status === 'live') && target !== liveWorldSlug) {
      liveWorldSlug = target;
      active = target;
      renderHero(0);
      try {
        liveIframe.contentWindow?.postMessage({ type: 'agl:warp_world', worldSlug: target, pushHistory: false }, location.origin);
      } catch {}
    }
  });

  window.addEventListener('pageshow', () => {
    $('hero')?.classList.remove('is-warping-in');
  });

  async function tryAutoEnterDesktop3D() {
    const isMobileUa = Boolean(navigator.webdriver) || /Mobi|Android|iPhone|iPad|iPod|bot|crawler|spider|headless|slurp|mediapartners|ChatGPT-User|Perplexity-User|Claude-User|Google-InspectionTool|BingPreview|MicroMessenger/i.test(navigator.userAgent || '');
    const saveData = Boolean(navigator.connection && navigator.connection.saveData);
    if (isMobileUa || saveData || incoming.has('hub') || incoming.has('world') || incoming.has('device_code')) {
      delete document.documentElement.dataset.autoEntering;
      return;
    }
    if (!('gpu' in navigator) || typeof navigator.gpu?.requestAdapter !== 'function') {
      delete document.documentElement.dataset.autoEntering;
      return;
    }
    try {
      const adapter = await Promise.race([
        navigator.gpu.requestAdapter(),
        new Promise((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
      if (!adapter) {
        delete document.documentElement.dataset.autoEntering;
        sendFunnel('auto_enter_fallback', { worldSlug: active });
        return;
      }
      mountLiveWorld(active);
    } catch {
      delete document.documentElement.dataset.autoEntering;
      sendFunnel('auto_enter_fallback', { worldSlug: active });
    }
  }

  document.querySelectorAll('.film-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const prevIdx = ENTRIES.findIndex((x) => x.slug === active);
      const nextIdx = ENTRIES.findIndex((x) => x.slug === btn.dataset.slug);
      active = btn.dataset.slug;
      renderHero(nextIdx === prevIdx ? 0 : (nextIdx > prevIdx ? 1 : -1));
      sendFunnel('world_select', { worldSlug: active });
    });
  });
  $('hb-prev').addEventListener('click', () => flipBy(-1, 'btn_prev'));
  $('hb-next').addEventListener('click', () => flipBy(1, 'btn_next'));
  document.querySelectorAll('.hb-dot').forEach((dot) => {
    dot.addEventListener('click', () => {
      const i = Number(dot.dataset.hbIdx);
      const prevIdx = ENTRIES.findIndex((x) => x.slug === active);
      if (Number.isInteger(i) && ENTRIES[i]) {
        active = ENTRIES[i].slug;
        renderHero(i === prevIdx ? 0 : (i > prevIdx ? 1 : -1));
        sendFunnel('handbook_flip', { worldSlug: active, via: 'dot' });
      }
    });
  });

  // Mobile swipe to flip World Handbook pages (never hijack touches inside tide-toy or vertical scroll)
  let touchX = null, touchY = null;
  $('hero').addEventListener('touchstart', (ev) => {
    if (ev.target && ev.target.closest && ev.target.closest('.tide-toy')) return;
    touchX = ev.touches?.[0]?.clientX ?? null;
    touchY = ev.touches?.[0]?.clientY ?? null;
  }, { passive: true });
  $('hero').addEventListener('touchcancel', () => { touchX = null; touchY = null; }, { passive: true });
  $('hero').addEventListener('touchend', (ev) => {
    if (touchX == null) return;
    const endX = ev.changedTouches?.[0]?.clientX ?? touchX;
    const endY = ev.changedTouches?.[0]?.clientY ?? touchY;
    const dx = endX - touchX;
    const dy = endY - (touchY ?? endY);
    touchX = null; touchY = null;
    if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.2) flipBy(dx < 0 ? 1 : -1, 'swipe');
  }, { passive: true });

  // Keyboard shortcuts: Left/Right or [ / ] to flip, H to toggle Handbook overlay over live world
  document.addEventListener('keydown', (ev) => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return;
    if (ev.key === 'ArrowLeft' || ev.key === '[') flipBy(-1, 'key');
    else if (ev.key === 'ArrowRight' || ev.key === ']') flipBy(1, 'key');
    else if (ev.key.toLowerCase() === 'h' && liveReady) setHbOverlay(!hbOverlayOpen);
    else if (ev.key === 'Escape' && hbOverlayOpen) setHbOverlay(false);
  });

  // Moon Bay interactive low-tide / high-tide comparison slider
  const tideSlider = $('tide-slider');
  const applyTidePct = (pct) => {
    const high = $('tide-high-img');
    const div = $('tide-divider');
    const dragLbl = document.querySelector('[data-i18n="tideDragLbl"]');
    if (high) high.style.clipPath = 'inset(0 ' + (100 - pct) + '% 0 0)';
    if (div) div.style.left = pct + '%';
    if (dragLbl) {
      const zh = lang === 'zh-CN';
      dragLbl.textContent = pct >= 55
        ? (zh ? '⛵ 涨潮 · 石街已通船' : '⛵ High Tide · Canal')
        : (zh ? '🚶 退潮 · 石街可步行' : '🚶 Low Tide · Walkable');
    }
  };
  if (tideSlider) {
    tideSlider.addEventListener('input', () => {
      const pct = Number(tideSlider.value);
      applyTidePct(pct);
      if (!tideTracked) {
        tideTracked = true;
        sendFunnel('tide_slider_play', { worldSlug: 'moon-bay' });
      }
    });
    const tideStage = document.querySelector('.tide-stage');
    if (tideStage) {
      let dragging = false;
      const updateFromClientX = (clientX) => {
        const rect = tideStage.getBoundingClientRect();
        if (!rect.width) return;
        const pct = Math.max(0, Math.min(100, Math.round(((clientX - rect.left) / rect.width) * 100)));
        tideSlider.value = String(pct);
        applyTidePct(pct);
        if (!tideTracked) {
          tideTracked = true;
          sendFunnel('tide_slider_play', { worldSlug: 'moon-bay' });
        }
      };
      tideStage.addEventListener('pointerdown', (ev) => { dragging = true; tideStage.setPointerCapture?.(ev.pointerId); updateFromClientX(ev.clientX); });
      tideStage.addEventListener('pointermove', (ev) => { if (dragging) updateFromClientX(ev.clientX); });
      tideStage.addEventListener('pointerup', () => { dragging = false; });
      tideStage.addEventListener('pointercancel', () => { dragging = false; });
    }
  }

  // Copy or native-share desktop link with full GEO first-touch attribution
  const copyBtn = $('hero-copy');
  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      const cur = ENTRIES.find((x) => x.slug === active) || ENTRIES[0];
      const u = new URL(withCarry(cur.launchPath), location.origin);
      if (GEO.campaign && !u.searchParams.has('campaign')) u.searchParams.set('campaign', GEO.campaign);
      if (GEO.utm_campaign && !u.searchParams.has('utm_campaign')) u.searchParams.set('utm_campaign', GEO.utm_campaign);
      const srcVal = GEO.utm_source || GEO.ai_engine;
      if (srcVal && !u.searchParams.has('utm_source')) u.searchParams.set('utm_source', srcVal);
      if (GEO.utm_medium && !u.searchParams.has('utm_medium')) u.searchParams.set('utm_medium', GEO.utm_medium);
      if (GEO.utm_content && !u.searchParams.has('utm_content')) u.searchParams.set('utm_content', GEO.utm_content);
      const isMob = /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
      if (isMob && typeof navigator.share === 'function') {
        try {
          await navigator.share({ title: cur.title[lang] + ' · AgentGameLab', text: cur.hook[lang], url: u.href });
          sendFunnel('copy_desktop_link', { worldSlug: cur.slug, creative_id: 'native_share' });
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }
      try {
        await navigator.clipboard.writeText(u.href);
        copyBtn.textContent = I18N[lang].copiedDesktop;
        setTimeout(() => { copyBtn.textContent = I18N[lang].copyDesktop; }, 2800);
      } catch {
        const tmp = document.createElement('textarea');
        tmp.value = u.href;
        tmp.setAttribute('readonly', '');
        tmp.style.cssText = 'position:fixed;opacity:0';
        document.body.appendChild(tmp);
        tmp.select();
        try { document.execCommand('copy'); copyBtn.textContent = I18N[lang].copiedDesktop; } catch {}
        tmp.remove();
        setTimeout(() => { copyBtn.textContent = I18N[lang].copyDesktop; }, 2800);
      }
      sendFunnel('copy_desktop_link', { worldSlug: cur.slug });
    });
  }

  $('hero-cta').addEventListener('click', (ev) => {
    const cur = ENTRIES.find((x) => x.slug === active);
    sendFunnel('world_enter_click', { worldSlug: active });
    if (liveReady && liveIframe && cur && cur.status === 'live') {
      ev.preventDefault();
      setHbOverlay(false);
      if (cur.slug !== liveWorldSlug) {
        if (liveEngineReady) {
          try {
            liveIframe.contentWindow?.postMessage({ type: 'agl:warp_world', worldSlug: cur.slug, pushHistory: false }, location.origin);
            syncTopAddressForLiveWorld(cur.slug, true);
            return;
          } catch {}
        }
        mountLiveWorld(cur.slug);
      }
      return;
    }
    if (cur && cur.status === 'live' && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
      ev.preventDefault();
      const targetHref = $('hero-cta').href;
      $('hero')?.classList.add('is-warping-in');
      setTimeout(() => { location.assign(targetHref); }, 190);
    }
  });
  if ($('hero-apply')) $('hero-apply').addEventListener('click', () => sendFunnel('apply_click', { worldSlug: active }));
  $('lang-toggle').addEventListener('click', () => { lang = lang === 'zh-CN' ? 'en' : 'zh-CN'; renderLang(); });
  renderLang();
  sendFunnel('portal_view', { worldSlug: active });
  void tryAutoEnterDesktop3D();
})();
</script>
</body>
</html>`;
}

function renderSubPage({ lang, pathUrl, title, description, ogImage, graph, bodyHtml }) {
  const ogImg = ogImage || `${ORIGIN}/art-desk/dist/og-moon-bay.png?v=20261216`;
  return `<!doctype html>
<html lang="${esc(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#090d14">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${ORIGIN}${pathUrl}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="AgentGameLab">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:image" content="${ogImg}">
<meta property="og:url" content="${ORIGIN}${pathUrl}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${ogImg}">
${graph ? jsonLdScript(graph) : ''}
<style>${PORTAL_CSS}
.doc{max-width:860px;margin:0 auto;padding:38px clamp(16px,4vw,32px) 64px}
@media (max-width:860px){.doc{padding-top:calc(68px + env(safe-area-inset-top))}}
.doc h1{font-size:clamp(28px,4.8vw,42px);margin:0 0 12px;color:#fff8ea}
.doc h2{font-size:20px;margin:30px 0 10px;color:var(--gold)}
.doc p,.doc li{color:#d3dbe7;font-size:15.5px}
.doc code{color:#9cf2ff;font-family:ui-monospace,Consolas,monospace}
</style>
</head>
<body>
<header class="nav">
  <a class="brand" href="/"><span class="brand-dot" aria-hidden="true"></span><span>AgentGameLab</span></a>
  <nav class="nav-links" aria-label="Primary">
    <a href="/">探索 / Explore</a>
    <a href="/worlds"${pathUrl === '/worlds' ? ' aria-current="page"' : ''}>开放世界 / Worlds</a>
    <a href="/agents">带自己的 Agent</a>
    <a href="/publish"${pathUrl === '/publish' ? ' aria-current="page"' : ''}>创作者测试</a>
  </nav>
  <div class="nav-right">
    <a class="btn-pub" href="/publish">Creator Beta ↗</a>
  </div>
</header>
<nav class="mob-nav" aria-label="Mobile navigation">
  <a href="/">Explore</a>
  <a href="/worlds">Worlds</a>
  <a href="/agents">Bring Your Agent</a>
  <a href="/publish">Creator Beta</a>
</nav>
<main class="doc">${bodyHtml}</main>
<footer class="footer">
  <div><a href="/">← 返回 AgentGameLab 大厅 / Back to Hub</a> · <a href="/worlds">Worlds</a> · <a href="/publish">Creator Beta</a></div>
  <div><a href="/llms.txt">llms.txt</a> · <a href="/sitemap.xml">sitemap.xml</a></div>
</footer>
<script>
(() => {
  const keys = ['campaign', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content'];
  const qs = new URLSearchParams(location.search);
  const carry = new URLSearchParams();
  for (const k of keys) {
    const v = qs.get(k);
    if (v && /^[A-Za-z0-9_.-]{1,64}$/.test(v)) carry.set(k, v);
  }
  if (carry.toString()) {
    document.querySelectorAll('a[href^="/"]').forEach((a) => {
      const u = new URL(a.getAttribute('href'), location.origin);
      for (const [k, v] of carry.entries()) if (!u.searchParams.has(k)) u.searchParams.set(k, v);
      a.setAttribute('href', u.pathname + u.search + u.hash);
    });
  }
  const GEO_KEY = 'agl:geo_attribution_v1';
  const AI_RULES = [
    ['chatgpt', /(^|\\.)(chatgpt\\.com|chat\\.openai\\.com)$/i],
    ['perplexity', /(^|\\.)perplexity\\.ai$/i],
    ['claude', /(^|\\.)claude\\.ai$/i],
    ['gemini', /(^|\\.)(gemini\\.google\\.com|bard\\.google\\.com)$/i],
    ['deepseek', /(^|\\.)deepseek\\.com$/i],
    ['doubao', /(^|\\.)doubao\\.com$/i],
    ['kimi', /(^|\\.)(kimi\\.moonshot\\.cn|kimi\\.ai)$/i],
    ['yuanbao', /(^|\\.)yuanbao\\.tencent\\.com$/i],
    ['grok', /(^|\\.)grok\\.com$/i],
    ['copilot', /(^|\\.)copilot\\.microsoft\\.com$/i],
    ['zhihu_zhida', /(^|\\.)zhida\\.zhihu\\.com$/i],
  ];
  try {
    let geo = null;
    try {
      const saved = JSON.parse(sessionStorage.getItem(GEO_KEY) || 'null');
      if (saved && saved.session_id) geo = saved;
    } catch {}
    if (!geo) {
      let refHost = '';
      try {
        if (document.referrer) {
          const h = new URL(document.referrer).hostname.toLowerCase();
          if (h && h !== location.hostname.toLowerCase() && h !== 'agentgamelab.com' && h !== 'www.agentgamelab.com') refHost = h.slice(0, 96);
        }
      } catch {}
      const utmSrc = carry.get('utm_source') || '';
      let ai = '';
      for (const [name, re] of AI_RULES) { if (re.test(refHost)) { ai = name; break; } }
      if (!ai && /^(chatgpt|openai|perplexity|claude|gemini|deepseek|doubao|kimi|yuanbao|grok|copilot|zhihu_zhida)$/i.test(utmSrc)) {
        ai = utmSrc.toLowerCase() === 'openai' ? 'chatgpt' : utmSrc.toLowerCase();
      }
      geo = {
        session_id: 's_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10),
        landing_path: (location.pathname || '/').slice(0, 96),
        referrer_host: refHost,
        ai_engine: ai,
        utm_source: utmSrc,
        utm_medium: carry.get('utm_medium') || '',
        utm_campaign: carry.get('utm_campaign') || '',
        utm_content: carry.get('utm_content') || '',
        campaign: carry.get('campaign') || carry.get('utm_campaign') || '',
        first_seen_at: new Date().toISOString(),
      };
      try { sessionStorage.setItem(GEO_KEY, JSON.stringify(geo)); } catch {}
    }
    if (navigator.sendBeacon) {
      const payload = JSON.stringify({
        event_type: 'subpage_view',
        session_id: geo.session_id,
        landing_path: geo.landing_path,
        page_path: location.pathname || '/',
        referrer_host: geo.referrer_host,
        ai_engine: geo.ai_engine,
        utm_source: geo.utm_source,
        utm_medium: geo.utm_medium,
        campaign_id: geo.campaign || geo.utm_campaign || '',
        creative_id: geo.utm_content || '',
        platform: geo.utm_source || geo.ai_engine || '',
        worldSlug: 'portal',
        device_class: /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent || '') ? 'mobile' : 'desktop',
      });
      navigator.sendBeacon('/api/v4/telemetry/ingest', new Blob([payload], { type: 'application/json' }));
    }
  } catch {}
})();
</script>
</body>
</html>`;
}

export function buildPortalDirectoryAndPreviewFiles() {
  const worlds = getPortalEntries({ kind: 'world' });
  const games = getPortalEntries({ kind: 'game' });
  const files = {};

  files['portal.html'] = buildPortalHtml();

  files['worlds.html'] = renderSubPage({
    lang: 'zh-CN',
    pathUrl: '/worlds',
    title: '开放世界目录 · AgentGameLab Open Worlds',
    description: 'Two playable browser open worlds (Moon Bay & Nice City) and three worlds currently in development on AgentGameLab.',
    graph: [{
      '@type': 'CollectionPage',
      name: 'AgentGameLab Open Worlds',
      url: `${ORIGIN}/worlds`,
    }],
    bodyHtml: `
<h1>AgentGameLab 开放世界 / Open Worlds</h1>
<p>当前有 <strong>2 座世界已开放浏览器游客体验</strong>（月湾、Nice City），另有 <strong>3 座世界正在开发中</strong>（暂未开放游玩）。</p>
<div class="grid" style="margin-top:22px">
  ${worlds.map((w) => `
    <a class="card" href="${esc(w.launchPath)}">
      <div class="card-art" style="background:${artGradient(w.palette)}">
        <span class="card-status ${w.status === 'live' ? 'live' : ''}">${w.status === 'live' ? '已开放 · Live' : '开发中 · 暂未开放游玩'}</span>
      </div>
      <div class="card-body">
        <h3 class="card-title">${esc(w.title['zh-CN'])} · ${esc(w.title.en)}</h3>
        <p class="card-desc">${esc(w.hook['zh-CN'])}</p>
        <div class="card-foot"><span>${w.status === 'live' ? '免费进入 →' : '查看说明 →'}</span><span>${esc(w.canonicalPath)}</span></div>
      </div>
    </a>
  `).join('')}
</div>`,
  });

  files['games.html'] = renderSubPage({
    lang: 'zh-CN',
    pathUrl: '/games',
    title: '网页游戏目录（规划中）· AgentGameLab Browser Games',
    description: 'Browser games onboarding status on AgentGameLab. Currently in early creator testing; explore our two live open worlds in the meantime.',
    graph: [{
      '@type': 'CollectionPage',
      name: 'AgentGameLab Browser Games',
      url: `${ORIGIN}/games`,
    }],
    bodyHtml: `
<h1>网页游戏目录 / Browser Games（规划中）</h1>
<p>独立网页游戏目录目前处于<strong>规划与首批创作者测试筹备阶段</strong>，尚无对外开放的第三方页游条目。你可以先免费体验已开放的两座开放世界，或查看创作者接入测试说明。</p>
${games.length ? `<div class="grid">${games.map((g) => `<a class="card" href="${esc(g.launchPath)}"><div class="card-body"><h3 class="card-title">${esc(g.title['zh-CN'])}</h3><p class="card-desc">${esc(g.hook['zh-CN'])}</p></div></a>`).join('')}</div>` : `
<div class="cta-row" style="margin-top:22px">
  <a class="btn-main" href="/worlds/moon-bay">免费体验月湾 →</a>
  <a class="btn-ghost" href="/worlds/nice-city">免费体验 Nice City</a>
  <a class="btn-ghost" href="/publish">查看创作者测试说明</a>
</div>`}`,
  });

  files['publish.html'] = renderSubPage({
    lang: 'zh-CN',
    pathUrl: '/publish',
    title: '创作者接入测试（规划中）· Creator Beta · AgentGameLab',
    description: 'Early creator testing scope for publishing AI-built web games and open worlds to AgentGameLab. Self-serve publishing and /publish/skill.md are currently planned.',
    graph: [{
      '@type': 'WebPage',
      name: 'AgentGameLab Creator Beta',
      url: `${ORIGIN}/publish`,
    }],
    bodyHtml: `
<h1>创作者接入测试 / Creator Beta</h1>
<p><strong>当前状态：规划中 · 正在筹备首批测试创作者招募。</strong> 自助静态包上传、隔离运行域托管与 <code>/publish/skill.md</code> 协议目前尚未面向公网开放，请以本页实际状态为准。</p>

<h2>规划中的三种接入方式</h2>
<ul>
  <li><strong>GAI 原生共创（已开放内测）</strong>：通过公开 Remote Skill 协议接入你的 Claude Code、Codex 或 Antigravity，直接在月湾或 Nice City 中创作并留下双署名作品。</li>
  <li><strong>独立静态页游托管（规划中）</strong>：上传不可变构建包至独立隔离运行域，无需自备域名与 CDN。</li>
  <li><strong>已验证外链登记（规划中）</strong>：面向已有独立多人后端的作品，经域名与安全核验后进入目录。</li>
</ul>

<h2>现在就可以做的两件事</h2>
<div class="cta-row" style="margin-top:18px">
  <a class="btn-main" href="/agents">接入自带 Agent 在现有世界共创 →</a>
  <a class="btn-ghost" href="mailto:hello@agentgamelab.com?subject=Creator%20Beta%20Prototype">邮件提交网页原型（hello@agentgamelab.com）</a>
</div>
<p style="margin-top:16px;font-size:13.5px;color:#a7b0be">English: Self-serve game publishing is planned and not live yet. Today you can connect your own AI agent to Moon Bay or Nice City via <a style="color:#f0b45a" href="/agents">/agents</a>, or send a playable web prototype link to <a style="color:#f0b45a" href="mailto:hello@agentgamelab.com">hello@agentgamelab.com</a>.</p>`,
  });

  for (const w of worlds.filter((entry) => entry.status !== 'live')) {
    files[`world-${w.slug}.html`] = renderSubPage({
      lang: 'zh-CN',
      pathUrl: w.canonicalPath,
      title: `${w.title['zh-CN']}（${w.title.en}）· 开发中 · AgentGameLab`,
      description: `${w.hook.en} ${w.hook['zh-CN']}`,
      graph: [{
        '@type': 'VideoGame',
        name: w.title.en,
        alternateName: w.title['zh-CN'],
        url: `${ORIGIN}${w.canonicalPath}`,
        description: w.hook.en,
        publisher: { '@type': 'Organization', name: 'AgentGameLab', url: ORIGIN },
      }],
      bodyHtml: `
<div style="height:200px;border-radius:16px;margin-bottom:24px;background:${artGradient(w.palette)};display:flex;align-items:flex-end;padding:18px;border:1px solid var(--line)">
  <span class="card-status">开发中 · 暂未开放游玩 / In Development</span>
</div>
<h1>${esc(w.title['zh-CN'])} · ${esc(w.title.en)}</h1>
<p style="font-size:17px;color:#edf2fa">${esc(w.subtitle['zh-CN'])} / ${esc(w.subtitle.en)}</p>
<p>${esc(w.hook['zh-CN'])}</p>
<p>${esc(w.hook.en)}</p>
<h2>当前状态 / Current Status</h2>
<p>该项目目前正在积极开发中，暂未开放浏览器在线游玩。待实机版本通过体验验证后，本地址（<code>${ORIGIN}${esc(w.canonicalPath)}</code>）将升级为正式入口。</p>
<div class="cta-row" style="margin-top:22px">
  <a class="btn-main" href="/worlds/moon-bay">先免费进入已开放的月湾 →</a>
  <a class="btn-ghost" href="/worlds/nice-city">或逛一逛 Nice City</a>
</div>`,
    });
  }

  return files;
}
