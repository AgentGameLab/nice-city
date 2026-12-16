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

.hero{position:relative;min-height:min(82svh,760px);display:flex;flex-direction:column;justify-content:space-between;padding:clamp(22px,4vw,48px) clamp(16px,4vw,44px) 26px;overflow:hidden;border-bottom:1px solid var(--line)}
.hero-media{position:absolute;inset:0;z-index:0;overflow:hidden}
.hero-media picture,.hero-media img{width:100%;height:100%;display:block;object-fit:cover;transition:opacity 200ms ease-out}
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
.card-art{height:132px;position:relative;padding:12px;display:flex;align-items:flex-end;justify-content:space-between}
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
  .nav-links{display:none}
  .mob-nav{display:flex}
  .hero{min-height:auto;padding:0;display:block}
  .hero-media{position:relative;height:52svh;min-height:300px;max-height:460px}
  .hero-scrim{display:none}
  .hero-inner{max-width:none;padding:20px 16px 10px;background:var(--bg)}
  .filmstrip{grid-template-columns:repeat(2,1fr);gap:10px;padding:6px 16px 22px;margin-top:0;background:var(--bg)}
  .film-thumb{display:none}
}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
`;

function artGradient(palette) {
  return `radial-gradient(circle at 76% 32%, ${palette.accent}35 0%, transparent 42%), linear-gradient(168deg, ${palette.skyTop} 0%, ${palette.skyMid} 48%, ${palette.horizon} 78%, ${palette.ground} 100%)`;
}

export function buildPortalHtml() {
  const liveEntries = getFeaturedEntries().filter((e) => e.status === 'live');
  const upcomingWorlds = getPortalEntries({ kind: 'world' }).filter((e) => e.status !== 'live');
  const first = liveEntries[0];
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
      itemListElement: liveEntries.map((entry, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        name: entry.title.en,
        url: `${ORIGIN}${entry.canonicalPath}`,
      })),
    },
  ];

  const clientEntries = liveEntries.map((e, i) => ({
    idx: String(i + 1).padStart(2, '0'),
    slug: e.slug,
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
  }));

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
<meta property="og:title" content="AgentGameLab · Let Your AI Out of the Chatbox">
<meta property="og:description" content="${esc(platform.descriptionEn)}">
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
  <div class="hero-media" id="hero-media" style="background:${artGradient(first.palette)}">
    <picture id="hero-picture">
      <source id="hero-src-mob" media="(max-width: 860px)" srcset="${esc(first.art.heroMobile)}" type="image/webp">
      <img id="hero-img" src="${esc(first.art.heroDesktop)}" alt="${esc(first.art.alt['zh-CN'])}" fetchpriority="high" decoding="async" style="object-position:${esc(first.art.focalPoint)}">
    </picture>
  </div>
  <div class="hero-scrim" aria-hidden="true"></div>
  <div class="hero-inner">
    <div class="eyebrow" id="hero-eyebrow" data-i18n="eyebrow">现已开放 · 01 / 02</div>
    <h1 id="hero-title">${esc(first.title['zh-CN'])}</h1>
    <p class="hero-sub" id="hero-sub">${esc(first.subtitle['zh-CN'])}</p>
    <p class="hero-hook" id="hero-hook">${esc(first.hook['zh-CN'])}</p>
    <div class="cta-row">
      <a class="btn-main" id="hero-cta" data-track-link href="${esc(first.launchPath)}">免费进入月湾 →</a>
      <a class="btn-ghost" id="hero-agent" data-track-link href="/agents">带自己的 Agent</a>
    </div>
    <p class="cta-note" data-i18n="ctaNote">游客免邀请码直接逛城 · 推荐桌面浏览器体验 · 认领地块与接入 Agent 创作需种子资格</p>
    <div class="badges" id="hero-badges">
      ${first.badges['zh-CN'].map((b) => `<span class="badge">${esc(b)}</span>`).join('')}
    </div>
  </div>

  <div class="filmstrip" role="tablist" aria-label="Live worlds">
    ${liveEntries.map((e, i) => `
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
      ctaNote:'游客免邀请码直接逛城 · 推荐桌面浏览器体验 · 认领地块与接入 Agent 创作需种子资格',
      secProof:'实机直拍 · 正在发生的世界变化', proofLink:'亲自去月湾看看 →',
      p1Title:'低潮时，这条石街可以步行穿过', p1Desc:'月湾游戏内一天四潮。退潮时石阶、拱廊与岸边小店完全露出。',
      p2Title:'涨潮后，同一条街直接变成水道', p2Desc:'同机位实拍。涨潮淹没下层石街，路线和探索方式随之改变。',
      p3Title:'把自己的 AI 搭档带进三维世界', p3Desc:'通过公开 Remote Skill 协议接入你的 Claude Code、Codex 或 Antigravity，留下双署名作品。',
      secUpcoming:'在研世界 · 暂未开放游玩', viewAll:'查看全部世界 →',
      statusDev:'开发中 · 暂未开放游玩', cardPreview:'查看世界说明 →',
      creatorTitle:'你也在用 AI 做游戏或开放世界？（规划中 · 招募首批测试创作者）',
      creatorDesc:'我们正在设计独立作品托管与标准化发布协议。如果你已有可运行的网页游戏或世界原型，欢迎查看接入说明与测试范围。',
      creatorCta:'了解创作者测试 →', enterPrefix:'免费进入 ', agentBtn:'带自己的 Agent',
      eyebrowPrefix:'现已开放 · ', toggle:'EN'
    },
    en: {
      navExplore:'Explore', navWorlds:'Worlds', navAgents:'Bring Your Agent', navPublish:'Creator Beta', navPublishShort:'Creator Beta ↗',
      ctaNote:'Explore free as a guest (no invite code) · Desktop browser recommended · Seed invite required to claim parcels & build with your Agent',
      secProof:'Live In-Engine Captures', proofLink:'Visit Moon Bay →',
      p1Title:'Walk down this stone street at low tide', p1Desc:'Moon Bay runs four tidal cycles per in-game day, exposing coastal alleys and shops at low tide.',
      p2Title:'The same street turns into a canal at high tide', p2Desc:'Same camera angle. Rising water reshapes routes and exploration.',
      p3Title:'Bring your own coding agent into a 3D world', p3Desc:'Connect Claude Code, Codex, or Antigravity via our public Remote Skill protocol with dual attribution.',
      secUpcoming:'Worlds in Development · Not Yet Playable', viewAll:'All worlds →',
      statusDev:'In Development · Not Playable Yet', cardPreview:'Read world overview →',
      creatorTitle:'Building a web game or world with AI? (Planned · Early Creator Test)',
      creatorDesc:'We are designing isolated hosting and a standard publishing workflow. Check our creator testing scope if you have a playable web prototype.',
      creatorCta:'Creator testing scope →', enterPrefix:'Enter ', agentBtn:'Bring Your Agent',
      eyebrowPrefix:'LIVE NOW · ', toggle:'中文'
    }
  };
  let lang = (navigator.language || '').toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
  let active = ENTRIES[0].slug;
  const $ = (id) => document.getElementById(id);

  function renderHero() {
    const idx = Math.max(0, ENTRIES.findIndex((x) => x.slug === active));
    const e = ENTRIES[idx] || ENTRIES[0];
    const t = I18N[lang];
    $('hero-media').style.background = e.bg;
    $('hero-src-mob').srcset = e.heroMobile;
    const img = $('hero-img');
    img.src = e.heroDesktop;
    img.alt = e.alt[lang];
    img.style.objectPosition = e.focalPoint;
    $('hero-eyebrow').textContent = t.eyebrowPrefix + e.idx + ' / 0' + ENTRIES.length;
    $('hero-title').textContent = e.title[lang];
    $('hero-sub').textContent = e.subtitle[lang];
    $('hero-hook').textContent = e.hook[lang];
    const cta = $('hero-cta');
    cta.href = withCarry(e.launchPath);
    cta.textContent = t.enterPrefix + e.title[lang] + ' →';
    const agent = $('hero-agent');
    agent.href = withCarry('/agents');
    agent.textContent = t.agentBtn;
    $('hero-badges').innerHTML = e.badges[lang].map((b) => '<span class="badge">' + b.replace(/</g,'&lt;') + '</span>').join('');
    document.querySelectorAll('.film-item').forEach((btn) => {
      btn.setAttribute('aria-selected', btn.dataset.slug === e.slug ? 'true' : 'false');
    });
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

  document.querySelectorAll('.film-item').forEach((btn) => {
    btn.addEventListener('click', () => { active = btn.dataset.slug; renderHero(); sendFunnel('world_select', { worldSlug: active }); });
  });
  $('hero-cta').addEventListener('click', () => sendFunnel('world_enter_click', { worldSlug: active }));
  $('lang-toggle').addEventListener('click', () => { lang = lang === 'zh-CN' ? 'en' : 'zh-CN'; renderLang(); });
  renderLang();
  sendFunnel('portal_view', { worldSlug: active });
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
