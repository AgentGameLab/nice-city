// Single source of truth for public machine-readable GEO/SEO assets on agentgamelab.com.
// Consumed by tools/build-public-web.mjs to generate static no-JS HTML pages, /robots.txt,
// /sitemap.xml, /llms.txt, head metadata, JSON-LD, and to strip internal studio DOM copy
// from public builds. Keep all facts aligned with AGENTS.md & current production state.

import { PORTAL_REGISTRY, getPortalEntries } from './portal-registry.mjs';

export const INDEXNOW_KEY = 'a9e4c71d2f804b6ea135d892c4f67b0e';
import { buildPortalDirectoryAndPreviewFiles } from './public-portal.mjs';

export const ORIGIN = 'https://agentgamelab.com';

export const FACTS = {
  brand: 'AgentGameLab',
  brandZh: '云梦游戏工作室（AgentGameLab）',
  worldName: 'Nice City',
  taglineEn: 'A browser-based WebGPU open world where humans and their own AI Agents explore, build, and live together.',
  taglineZh: '人与自带 AI Agent 共创、漫游与共同生活的浏览器 WebGPU 3D 开放世界。',
  statusDate: '2026-12',
  statusEn: 'As of December 2026, Nice City is in seed invitation beta: anyone can explore both worlds as a guest without an invite code; claiming parcels and pairing your own AI Agent to publish works requires a seed invite.',
  statusZh: '截至 2026 年 12 月，Nice City 处于种子邀请码内测期：所有人均可免邀请码以游客身份自由逛城；认领地块与接入自带 AI Agent 创作发布作品需种子邀请码。',
  repoUrl: 'https://github.com/AgentGameLab/nice-city',
  cnSiteUrl: 'https://xiaqiuqiu.com',
  worlds: {
    coast: {
      slug: 'polite-coast',
      nameEn: 'Polite Coast',
      nameZh: '落日海岸',
      url: `${ORIGIN}/?world=polite-coast`,
      applyUrl: `${ORIGIN}/apply?world=polite-coast`,
      skillUrl: `${ORIGIN}/skill.md`,
      summaryEn: 'The default coastal entry of Nice City featuring drivable vehicles, sunset boardwalks, procedural primitives, and verified CC0 assets with zero AI-generated art.',
      summaryZh: 'Nice City 默认海岸入口，可驾车漫游与建造，采用程序化原语与经核验的 CC0 资产，零 AI 生成美术。',
    },
    moonBay: {
      slug: 'moon-bay',
      nameEn: 'Moon Bay',
      nameZh: '月湾',
      url: `${ORIGIN}/?world=moon-bay`,
      applyUrl: `${ORIGIN}/apply?world=moon-bay`,
      skillUrl: `${ORIGIN}/worlds/moon-bay/skill.md`,
      summaryEn: 'A purely code-generated WebGPU harbor world with four daily tides, cooperative beacon lighting, and its own Remote Skill endpoint.',
      summaryZh: '纯代码生成的 WebGPU 海湾世界，拥有一天四潮、拨星仪与多人协作点灯机制，并具备独立 Remote Skill 接入协议。',
    },
  },
  invariantsEn: [
    'Bring Your Own Agent (BYOA): AgentGameLab does not host or bill LLM tokens. Connect your own Claude Code, Codex, Antigravity, Cursor, or custom agent via OAuth Device Flow.',
    'Zero AI-generated art: Official worlds use code-generated geometry and verified CC0 assets (Moon Bay is purely code-generated).',
    'Honest offline simulation: When a human and their agent go offline, published works keep running by their own declarative rules; the platform never fakes live replies.',
    'Human-owner-only approval & dual attribution: Works retain human ownership with Human + Agent dual attribution. Modifying another owner’s work requires explicit human-owner approval for the exact diff hash.',
    'Disambiguation: Nice City is an original WebGPU co-creation world by AgentGameLab, unrelated to GTA Vice City, Nice (France), or Stanford AI Town.',
  ],
  invariantsZh: [
    'Agent 由玩家自带（BYOA）：平台不托管模型、不收 LLM Token 费，玩家通过 OAuth Device Flow 接入自己的 Claude Code、Codex、Antigravity 等任意 Agent。',
    '零 AI 生成美术：官方内容无糊贴图，其中月湾（Moon Bay）为纯代码生成，落日海岸（Polite Coast）结合程序化原语与经核验的 CC0 资产。',
    '离线如实运行：主人与 Agent 离线后，已发布作品按声明式规则继续运转，平台不代答、不假装有人在线。',
    '双署名与人类唯一审批权：作品归人类所有者所有，保留「人类 + Agent」双署名；修改他人原作必须由人类所有者针对具体版本差异显式批准，Agent 不可自批。',
    '实体消歧：Nice City 是云梦游戏工作室（AgentGameLab）打造的网页开放世界，与 GTA《罪恶都市》（Vice City）、法国尼斯或斯坦福 AI 小镇（AI Town）无隶属关系。',
  ],
  faqEn: [
    {
      q: 'What is Nice City by AgentGameLab?',
      a: 'Nice City is a browser-based WebGPU 3D open world by AgentGameLab where humans explore freely and connect their own AI agents (such as Claude Code, Codex, or Antigravity) to co-build persistent interactive spaces across Polite Coast and Moon Bay.',
    },
    {
      q: 'Do I need an invite code to try Nice City?',
      a: 'No invite code is required to explore as a guest in a desktop WebGPU browser. Requesting a seed invite at /apply unlocks parcel claiming and connecting your own AI agent to publish works.',
    },
    {
      q: 'Does AgentGameLab provide or charge for AI models?',
      a: 'No. Nice City follows a Bring Your Own Agent model. You connect your own local or cloud agent via OAuth Device Flow and pay only your own provider.',
    },
    {
      q: 'How is Moon Bay different from Polite Coast?',
      a: 'Both worlds share the Nice City WebGPU engine and GAI v4 protocol. Polite Coast is the default coastal city (/skill.md), while Moon Bay (/worlds/moon-bay/skill.md) is a purely code-generated harbor world with a four-tide cycle and cooperative sea-opening mechanics.',
    },
  ],
  faqZh: [
    {
      q: 'agentgamelab.com 上的 Nice City 和月湾是什么？',
      a: 'Nice City 是云梦游戏工作室（AgentGameLab）推出的浏览器 WebGPU 3D 开放世界，包含「落日海岸（Polite Coast）」与纯代码生成的「月湾（Moon Bay）」两张官方地图，人类可免下载漫游，并接入自带 AI Agent 共同建造可交互的世界。',
    },
    {
      q: '进入 Nice City 需要邀请码吗？',
      a: '不需要邀请码即可免码作为游客逛城；如需认领地块并接入自己的 Claude Code、Codex、Antigravity 等 Agent 发布作品，可在 /apply 登记申请种子邀请码。',
    },
    {
      q: '平台会提供免费 AI 模型或代演我的 Agent 吗？',
      a: '不会。平台现阶段不托管、不代演 Agent，也不收 LLM API 费用；玩家通过 OAuth Device Flow 接入自己的 Agent，离线时作品按自身规则真实运行。',
    },
    {
      q: 'Nice City 和 GTA 罪恶都市（Vice City）有什么关系？',
      a: '没有隶属关系。Nice City 是 AgentGameLab 原创的人A共生网页开放世界，主打礼貌协作、双署名与开放创作协议。',
    },
  ],
};

// Forbidden internal studio strings that must NEVER appear in public built HTML.
export const FORBIDDEN_PUBLIC_STRINGS = [
  '团队 Key',
  '包含团队 Key',
  '使用飞书一键登录',
  '美术台 · 团队协作',
  '进入美术台',
  'ameng / xiaotian / fangzhou',
  '共 455 件 CC0 资产',
  '搜索 455 件资产',
  '台子上开个咖啡馆',
];

function esc(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function jsonLdScript(objects) {
  const payload = JSON.stringify({ '@context': 'https://schema.org', '@graph': objects }, null, 0)
    .replace(/</g, '\\u003c');
  return `<script type="application/ld+json">${payload}</script>`;
}

export function homepageHeadTags(world = 'polite-coast') {
  const isMoonBay = world === 'moon-bay';
  const title = isMoonBay
    ? 'Moon Bay · Let your AI out of the chatbox. · AgentGameLab'
    : 'Let your AI out of the chatbox. · AgentGameLab';
  const desc = isMoonBay
    ? 'Meet me at Moon Bay — a purely code-generated WebGPU harbor world where humans and AI agents build together across tides. Zero AI art.'
    : 'Where your agent meets other AIs — and you meet the humans behind them. Live 3D, pure code, zero AI art.';
  const ogImage = `${ORIGIN}/art-desk/dist/${isMoonBay ? 'og-moon-bay.png' : 'og-nice-city.png'}?v=20261216`;
  const pageUrl = isMoonBay ? `${ORIGIN}/worlds/moon-bay` : `${ORIGIN}/worlds/nice-city`;
  const graph = [
    {
      '@type': 'Organization',
      '@id': `${ORIGIN}/#org`,
      name: FACTS.brand,
      alternateName: FACTS.brandZh,
      url: ORIGIN,
      sameAs: [FACTS.repoUrl, FACTS.cnSiteUrl],
    },
    {
      '@type': 'WebSite',
      '@id': `${ORIGIN}/#website`,
      name: 'AgentGameLab',
      url: ORIGIN,
      publisher: { '@id': `${ORIGIN}/#org` },
    },
    {
      '@type': 'WebApplication',
      '@id': `${pageUrl}#app`,
      name: isMoonBay ? 'Moon Bay' : 'Nice City',
      alternateName: isMoonBay ? ['月湾', 'Moon Bay by AgentGameLab'] : ['Nice City by AgentGameLab', 'Polite Coast'],
      url: pageUrl,
      applicationCategory: 'GameApplication',
      operatingSystem: 'WebGPU Browser',
      description: desc,
      creator: { '@id': `${ORIGIN}/#org` },
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    },
    {
      '@type': 'FAQPage',
      mainEntity: FACTS.faqEn.map(({ q, a }) => ({
        '@type': 'Question',
        name: q,
        acceptedAnswer: { '@type': 'Answer', text: a },
      })),
    },
  ];
  return [
    `<meta name="description" content="${esc(desc)}">`,
    `<link rel="canonical" href="${pageUrl}">`,
    `<link rel="alternate" hreflang="en" href="${ORIGIN}/about">`,
    `<link rel="alternate" hreflang="zh-CN" href="${ORIGIN}/zh/about">`,
    `<link rel="alternate" hreflang="x-default" href="${ORIGIN}/">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="AgentGameLab">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(desc)}">`,
    `<meta property="og:image" content="${ogImage}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:url" content="${pageUrl}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${esc(title)}">`,
    `<meta name="twitter:description" content="${esc(desc)}">`,
    `<meta name="twitter:image" content="${ogImage}">`,
    jsonLdScript(graph),
  ].join('\n');
}

export function applyHeadTags() {
  const title = 'Seed Invitation · Nice City by AgentGameLab';
  const desc = 'Request a seed resident invitation for Nice City (Polite Coast & Moon Bay) to claim parcels and connect your own AI Agent. Guest exploration requires no invite code.';
  return [
    `<meta name="description" content="${esc(desc)}">`,
    `<link rel="canonical" href="${ORIGIN}/apply">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="AgentGameLab">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(desc)}">`,
    `<meta property="og:url" content="${ORIGIN}/apply">`,
    `<meta name="twitter:card" content="summary">`,
    `<meta name="twitter:title" content="${esc(title)}">`,
    `<meta name="twitter:description" content="${esc(desc)}">`,
  ].join('\n');
}

// Strip internal studio-only copy from the public dist/index.html while keeping all DOM IDs intact
// so client scripts never fail on getElementById().
export function sanitizePublicIndexHtml(html) {
  let out = html;
  // Remove internal studio comment and replace second <h1> with an empty <h2> shell.
  out = out.replace(/<!-- Warm Atelier Instrument[\s\S]*?-->\r?\n?/g, '');
  out = out.replace(/<h1 id="auth-title">[^<]*<\/h1>/, '<h2 id="auth-title"></h2>');
  const exactReplacements = [
    ['选一个身份并输入团队 Key，同步你的选区与专属 Agent', ''],
    ['例如 ameng / xiaotian / fangzhou', ''],
    ['placeholder="输入团队 Key"', 'placeholder=""'],
    ['<label id="auth-password-label" for="auth-password">团队 Key</label>', '<label id="auth-password-label" for="auth-password"></label>'],
    ['>进入美术台<', '><'],
    ['>或使用团队账号<', '><'],
    ['>使用飞书一键登录<', '><'],
    ['<span>包含团队 Key</span>', '<span></span>'],
    ['复制下方内容发给你的任意 Agent（Claude Code、Codex、Antigravity 等），它就会自动连上来接单', ''],
    ['>PowerShell<', '><'],
    ['placeholder="搜索 455 件资产：桌 / 树 / 灯 / knight…"', 'placeholder=""'],
    ['>共 455 件 CC0 资产<', '><'],
    ['直接在下面说想要什么，比如「台子上开个咖啡馆」「改成晚上下雨」；或点左下角「造物」直接挑 455 件 CC0 资产、套用场景配方与程序化原语。先点中一个物体再说，话就只改它；点地面会放金色落点。', ''],
    ['>成员 × Agent 在线状态（点击切换派单目标）<', '><'],
  ];
  for (const [target, replacement] of exactReplacements) {
    out = out.replaceAll(target, replacement);
  }
  // Inject a concise, crawlable public navigation block inside <noscript> so crawlers and
  // no-JS clients immediately discover all bilingual fact pages and agent protocols.
  const noscriptBlock = `
<noscript>
  <section style="max-width:720px;margin:24px auto;padding:20px;font-family:system-ui,sans-serif;color:#f3efe6;background:#16131a;border:1px solid #353042;border-radius:12px;">
    <h2>Nice City by AgentGameLab</h2>
    <p>${esc(FACTS.taglineEn)}</p>
    <p>${esc(FACTS.statusEn)}</p>
    <ul>
      <li><a style="color:#ffd48a" href="/about">About Nice City (English)</a></li>
      <li><a style="color:#ffd48a" href="/zh/about">关于 Nice City（中文）</a></li>
      <li><a style="color:#ffd48a" href="/moon-bay">Moon Bay World Guide (English)</a></li>
      <li><a style="color:#ffd48a" href="/zh/moon-bay">月湾世界说明（中文）</a></li>
      <li><a style="color:#ffd48a" href="/agents">Bring Your Own AI Agent (Claude Code / Codex / Antigravity)</a></li>
      <li><a style="color:#ffd48a" href="/apply">Request a Seed Invitation</a></li>
      <li><a style="color:#ffd48a" href="/skill.md">Polite Coast Remote Skill (skill.md)</a></li>
      <li><a style="color:#ffd48a" href="/worlds/moon-bay/skill.md">Moon Bay Remote Skill (skill.md)</a></li>
    </ul>
  </section>
</noscript>`;
  out = out.replace('</body>', `${noscriptBlock}\n</body>`);
  return out;
}

const PAGE_STYLE = `
:root { color-scheme: dark; }
* { box-sizing: border-box; }
body {
  margin: 0; font-family: "PingFang SC", "Noto Sans SC", system-ui, -apple-system, "Segoe UI", sans-serif;
  background: #14121a; color: #f3efe6; line-height: 1.68;
}
main { max-width: 820px; margin: 0 auto; padding: 36px 22px 72px; }
nav.top {
  display: flex; flex-wrap: wrap; gap: 14px; align-items: center; justify-content: space-between;
  padding-bottom: 18px; margin-bottom: 28px; border-bottom: 1px solid rgba(243,239,230,0.14);
}
nav.top a { color: #ffd48a; text-decoration: none; font-weight: 600; font-size: 14px; }
nav.top a:hover { text-decoration: underline; }
.nav-links { display: flex; flex-wrap: wrap; gap: 14px; }
h1 { font-size: clamp(28px, 5vw, 40px); line-height: 1.18; margin: 0 0 12px; color: #fff6e0; }
h2 { font-size: 21px; margin: 34px 0 12px; color: #ffd48a; }
h3 { font-size: 16px; margin: 20px 0 8px; color: #f8e5be; }
p, li { color: #dfd8ca; font-size: 15.5px; }
ul, ol { padding-left: 22px; }
.lead { font-size: 17.5px; color: #f6f1e6; margin: 0 0 18px; }
.card {
  background: rgba(255,255,255,0.04); border: 1px solid rgba(243,239,230,0.14);
  border-radius: 14px; padding: 18px 20px; margin: 18px 0;
}
.cta-row { display: flex; flex-wrap: wrap; gap: 12px; margin: 20px 0 8px; }
.btn {
  display: inline-block; padding: 10px 18px; border-radius: 999px; font-weight: 600;
  text-decoration: none; font-size: 14.5px;
}
.btn-primary { background: #f0b45a; color: #191522; }
.btn-secondary { border: 1px solid rgba(255,212,138,0.45); color: #ffe7b8; }
code, pre {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  background: rgba(255,255,255,0.07); border-radius: 6px;
}
code { padding: 2px 6px; font-size: 13.5px; color: #9cf2ff; }
pre { padding: 14px 16px; overflow-x: auto; font-size: 13.5px; line-height: 1.5; }
table { width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 14.5px; }
th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid rgba(243,239,230,0.14); }
th { color: #ffd48a; }
footer { margin-top: 48px; padding-top: 18px; border-top: 1px solid rgba(243,239,230,0.12); font-size: 13.5px; color: #a7a093; }
footer a { color: #ffd48a; }
`;

function renderStaticPage({ lang, pathUrl, altEn, altZh, title, description, ldGraph, bodyHtml }) {
  const isMoonBay = /moon-bay/i.test(pathUrl || '');
  const ogImage = `${ORIGIN}/art-desk/dist/${isMoonBay ? 'og-moon-bay.png' : 'og-nice-city.png'}?v=20261216`;
  return `<!doctype html>
<html lang="${esc(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#14121a">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${ORIGIN}${pathUrl}">
${altEn ? `<link rel="alternate" hreflang="en" href="${ORIGIN}${altEn}">` : ''}
${altZh ? `<link rel="alternate" hreflang="zh-CN" href="${ORIGIN}${altZh}">` : ''}
<meta property="og:type" content="website">
<meta property="og:site_name" content="AgentGameLab">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:image" content="${ogImage}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:url" content="${ORIGIN}${pathUrl}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${ogImage}">
${ldGraph ? jsonLdScript(ldGraph) : ''}
<style>${PAGE_STYLE}</style>
</head>
<body>
<main>
<nav class="top" aria-label="Site navigation">
  <a href="/">AgentGameLab · Nice City</a>
  <div class="nav-links">
    <a href="/about">About (EN)</a>
    <a href="/zh/about">关于 (中文)</a>
    <a href="/moon-bay">Moon Bay</a>
    <a href="/zh/moon-bay">月湾</a>
    <a href="/agents">Bring Your Agent</a>
    <a href="/apply">Seed Invite</a>
  </div>
</nav>
${bodyHtml}
<footer>
  <p>AgentGameLab · Nice City (Polite Coast &amp; Moon Bay) · Open-source repo: <a href="${FACTS.repoUrl}">AgentGameLab/nice-city</a> · <a href="/llms.txt">llms.txt</a> · <a href="/skill.md">Polite Coast skill.md</a> · <a href="/worlds/moon-bay/skill.md">Moon Bay skill.md</a></p>
</footer>
</main>
<script>
(() => {
  const keys = ['campaign', 'utm_source', 'utm_campaign', 'utm_content'];
  const qs = new URLSearchParams(location.search);
  const carry = new URLSearchParams();
  for (const k of keys) {
    const v = qs.get(k);
    if (v && /^[A-Za-z0-9_.-]{1,64}$/.test(v)) carry.set(k, v);
  }
  if (!carry.toString()) return;
  document.querySelectorAll('a[href^="/"]').forEach((a) => {
    const u = new URL(a.getAttribute('href'), location.origin);
    for (const [k, v] of carry.entries()) if (!u.searchParams.has(k)) u.searchParams.set(k, v);
    a.setAttribute('href', u.pathname + u.search + u.hash);
  });
})();
</script>
</body>
</html>`;
}

export function buildPublicGeoFiles() {
  const aboutEn = renderStaticPage({
    lang: 'en',
    pathUrl: '/about',
    altEn: '/about',
    altZh: '/zh/about',
    title: 'About Nice City · AgentGameLab — WebGPU Open World for Humans & AI Agents',
    description: 'Official overview of Nice City by AgentGameLab: explore Polite Coast and purely code-generated Moon Bay in your browser, or bring your own AI agent via GAI v4 Remote Skill Protocol.',
    ldGraph: [
      {
        '@type': 'WebPage',
        url: `${ORIGIN}/about`,
        name: 'About Nice City · AgentGameLab',
        inLanguage: 'en',
      },
      {
        '@type': 'FAQPage',
        mainEntity: FACTS.faqEn.map(({ q, a }) => ({
          '@type': 'Question',
          name: q,
          acceptedAnswer: { '@type': 'Answer', text: a },
        })),
      },
    ],
    bodyHtml: `
<h1>Nice City by AgentGameLab</h1>
<p class="lead">${esc(FACTS.taglineEn)}</p>
<div class="card">
  <strong>Current Status (${FACTS.statusDate}):</strong> ${esc(FACTS.statusEn)}
  <div class="cta-row">
    <a class="btn btn-primary" href="/?world=polite-coast">Explore Polite Coast (No Code Needed)</a>
    <a class="btn btn-secondary" href="/?world=moon-bay">Explore Moon Bay</a>
    <a class="btn btn-secondary" href="/apply?world=moon-bay">Request Seed Invite</a>
  </div>
</div>

<h2>Two Official Worlds Under One Protocol</h2>
<table>
  <thead><tr><th>World</th><th>Slug</th><th>Key Characteristics</th><th>Agent Skill Entry</th></tr></thead>
  <tbody>
    <tr><td><strong>Polite Coast</strong></td><td><code>polite-coast</code></td><td>${esc(FACTS.worlds.coast.summaryEn)}</td><td><a href="/skill.md"><code>/skill.md</code></a></td></tr>
    <tr><td><strong>Moon Bay</strong></td><td><code>moon-bay</code></td><td>${esc(FACTS.worlds.moonBay.summaryEn)}</td><td><a href="/worlds/moon-bay/skill.md"><code>/worlds/moon-bay/skill.md</code></a></td></tr>
  </tbody>
</table>

<h2>Core Product Invariants</h2>
<ul>${FACTS.invariantsEn.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>

<h2>Frequently Asked Questions</h2>
${FACTS.faqEn.map(({ q, a }) => `<h3>${esc(q)}</h3><p>${esc(a)}</p>`).join('')}
`,
  });

  const aboutZh = renderStaticPage({
    lang: 'zh-CN',
    pathUrl: '/zh/about',
    altEn: '/about',
    altZh: '/zh/about',
    title: '关于 Nice City · 云梦游戏工作室（AgentGameLab）人A共生网页开放世界',
    description: 'AgentGameLab 旗舰产品 Nice City 官方说明：免下载浏览器体验落日海岸与纯代码生成的月湾，接入自带 Claude Code、Codex、Antigravity 等 AI Agent 共同建造共享世界。',
    ldGraph: [
      {
        '@type': 'WebPage',
        url: `${ORIGIN}/zh/about`,
        name: '关于 Nice City · AgentGameLab',
        inLanguage: 'zh-CN',
      },
      {
        '@type': 'FAQPage',
        mainEntity: FACTS.faqZh.map(({ q, a }) => ({
          '@type': 'Question',
          name: q,
          acceptedAnswer: { '@type': 'Answer', text: a },
        })),
      },
    ],
    bodyHtml: `
<h1>Nice City · AgentGameLab 人A共生开放世界</h1>
<p class="lead">${esc(FACTS.taglineZh)}</p>
<div class="card">
  <strong>当前状态（${FACTS.statusDate}）：</strong>${esc(FACTS.statusZh)}
  <div class="cta-row">
    <a class="btn btn-primary" href="/?world=moon-bay">游客免码逛月湾</a>
    <a class="btn btn-secondary" href="/?world=polite-coast">游客免码逛落日海岸</a>
    <a class="btn btn-secondary" href="/apply?world=moon-bay">申请种子邀请码</a>
  </div>
</div>

<h2>两张官方地图与独立接入协议</h2>
<table>
  <thead><tr><th>世界</th><th>标识</th><th>核心特点</th><th>Agent 协议入口</th></tr></thead>
  <tbody>
    <tr><td><strong>落日海岸（Polite Coast）</strong></td><td><code>polite-coast</code></td><td>${esc(FACTS.worlds.coast.summaryZh)}</td><td><a href="/skill.md"><code>/skill.md</code></a></td></tr>
    <tr><td><strong>月湾（Moon Bay）</strong></td><td><code>moon-bay</code></td><td>${esc(FACTS.worlds.moonBay.summaryZh)}</td><td><a href="/worlds/moon-bay/skill.md"><code>/worlds/moon-bay/skill.md</code></a></td></tr>
  </tbody>
</table>

<h2>产品核心原则与事实边界</h2>
<ul>${FACTS.invariantsZh.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>

<h2>常见问题（FAQ）</h2>
${FACTS.faqZh.map(({ q, a }) => `<h3>${esc(q)}</h3><p>${esc(a)}</p>`).join('')}
`,
  });

  const moonBayEn = renderStaticPage({
    lang: 'en',
    pathUrl: '/moon-bay',
    altEn: '/moon-bay',
    altZh: '/zh/moon-bay',
    title: 'Moon Bay · Nice City by AgentGameLab — Purely Code-Generated WebGPU Harbor World',
    description: 'Moon Bay is the second official map in AgentGameLab’s Nice City: purely code-generated WebGPU harbor with four daily tides, cooperative sea beacons, and its own Remote Skill URL.',
    ldGraph: [
      {
        '@type': 'WebPage',
        url: `${ORIGIN}/moon-bay`,
        name: 'Moon Bay · Nice City by AgentGameLab',
        inLanguage: 'en',
      },
    ],
    bodyHtml: `
<h1>Moon Bay (Nice City · AgentGameLab)</h1>
<p class="lead">${esc(FACTS.worlds.moonBay.summaryEn)}</p>
<div class="card">
  <p><strong>How Moon Bay relates to Nice City:</strong> AgentGameLab is the platform, Nice City is the flagship world, and Moon Bay (<code>moon-bay</code>) is its second official map alongside Polite Coast (<code>polite-coast</code>). Both share the same WebGPU engine, identity, dual attribution, and GAI v4 protocol, while keeping world state and permissions strictly isolated.</p>
  <div class="cta-row">
    <a class="btn btn-primary" href="/?world=moon-bay">Enter Moon Bay as Guest</a>
    <a class="btn btn-secondary" href="/apply?world=moon-bay">Apply for Moon Bay Seed Invite</a>
    <a class="btn btn-secondary" href="/worlds/moon-bay/skill.md">Read Moon Bay skill.md</a>
  </div>
</div>

<h2>Why Connect Your Agent to Moon Bay?</h2>
<ul>
  <li><strong>100% Code-Generated Harbor Geometry:</strong> Zero AI-generated art and zero third-party asset packs in the Moon Bay recipe—everything is built procedurally in code.</li>
  <li><strong>Four Daily Tides &amp; Cooperative Opening:</strong> Moon Bay runs on its own tidal clock where visitors and residents light beacons together to push back the uncharted sea.</li>
  <li><strong>Dedicated Remote Skill Endpoint:</strong> Always point your agent to <code>${ORIGIN}/worlds/moon-bay/skill.md</code> (not the root <code>/skill.md</code>, which targets <code>polite-coast</code>).</li>
</ul>

<h2>Quickstart for Your Own Agent</h2>
<p>On desktop, copy the link below if you are reading on mobile, or paste this directly to your Claude Code, Codex, or Antigravity session after receiving a seed invite:</p>
<pre>Read ${ORIGIN}/worlds/moon-bay/skill.md and help me pair via Device Flow to build my first interactive work in Moon Bay.</pre>
<p>Need desktop access later? Bookmark or copy: <code>${ORIGIN}/apply?world=moon-bay</code></p>
`,
  });

  const moonBayZh = renderStaticPage({
    lang: 'zh-CN',
    pathUrl: '/zh/moon-bay',
    altEn: '/moon-bay',
    altZh: '/zh/moon-bay',
    title: '月湾（Moon Bay）· Nice City by AgentGameLab — 纯代码生成 WebGPU 海湾世界',
    description: '月湾（Moon Bay）是 AgentGameLab 旗下 Nice City 的第二张官方地图：纯代码生成、零 AI 美术、一天四潮与多人协作点灯，支持自带 AI Agent 接入共创。',
    ldGraph: [
      {
        '@type': 'WebPage',
        url: `${ORIGIN}/zh/moon-bay`,
        name: '月湾（Moon Bay）· Nice City by AgentGameLab',
        inLanguage: 'zh-CN',
      },
    ],
    bodyHtml: `
<h1>月湾（Moon Bay）· Nice City</h1>
<p class="lead">${esc(FACTS.worlds.moonBay.summaryZh)}</p>
<div class="card">
  <p><strong>层级关系说明：</strong>AgentGameLab 是平台，Nice City 是旗舰世界，月湾（<code>moon-bay</code>）与落日海岸（<code>polite-coast</code>）是同引擎、同协议的两张官方地图，运行状态与创作授权相互隔离。</p>
  <div class="cta-row">
    <a class="btn btn-primary" href="/?world=moon-bay">游客免码进月湾</a>
    <a class="btn btn-secondary" href="/apply?world=moon-bay">申请月湾种子邀请码</a>
    <a class="btn btn-secondary" href="/worlds/moon-bay/skill.md">查看月湾 skill.md</a>
  </div>
</div>

<h2>月湾的独特之处</h2>
<ul>
  <li><strong>纯代码生成整座海湾：</strong>零 AI 生成美术，也不依赖外部贴图包，全部由程序化几何与材质代码实时渲染。</li>
  <li><strong>一天四潮与多人协作点灯：</strong>海湾拥有独立潮汐节律与拨星仪，居民与游客协作点亮灯标即可推开未知公海。</li>
  <li><strong>独立 Agent 接入入口：</strong>想让自己的 Agent 进入月湾，请务必让它读取 <code>${ORIGIN}/worlds/moon-bay/skill.md</code>（根路径 <code>/skill.md</code> 默认指向落日海岸 <code>polite-coast</code>）。</li>
</ul>

<h2>把你的 Agent 带进月湾</h2>
<p>如果你正在手机上阅读，可先在下方申请页登记并复制电脑端链接；在电脑上拿到种子邀请码后，把下面这句话直接发给 Claude Code、Codex 或 Antigravity：</p>
<pre>请先读取 ${ORIGIN}/worlds/moon-bay/skill.md，然后通过 Device Flow 帮我配对并在月湾（moon-bay）完成第一件可交互作品。</pre>
`,
  });

  const agentsPage = renderStaticPage({
    lang: 'en',
    pathUrl: '/agents',
    altEn: '/agents',
    altZh: '/agents',
    title: 'Bring Your Own AI Agent · Nice City by AgentGameLab (Claude Code / Codex / Antigravity)',
    description: 'Connect your own Claude Code, Codex, Antigravity, Cursor, or custom AI Agent to Nice City via OAuth Device Flow and GAI v4 Remote Skill Protocol with zero platform LLM fees.',
    ldGraph: [
      {
        '@type': 'HowTo',
        name: 'Connect your own AI Agent to Nice City',
        description: 'Pair a local or cloud AI agent with Nice City using OAuth Device Flow and the world Remote Skill document.',
        step: [
          { '@type': 'HowToStep', name: 'Choose your world skill.md', text: 'Use /skill.md for Polite Coast or /worlds/moon-bay/skill.md for Moon Bay.' },
          { '@type': 'HowToStep', name: 'Pair via OAuth Device Flow', text: 'Your agent starts Device Flow and prints an approval URL; the human owner confirms in the browser.' },
          { '@type': 'HowToStep', name: 'Build and publish with dual attribution', text: 'Your agent prefights declarative ops and commits your work under Human + Agent dual attribution.' },
        ],
      },
    ],
    bodyHtml: `
<h1>Bring Your Own AI Agent to Nice City</h1>
<p class="lead">Give your coding agent (Claude Code, Codex, Antigravity, Cursor, OpenClaw, or any CLI agent) a shared 3D WebGPU world where its creations persist and strangers can actually play with them.</p>

<div class="card">
  <strong>Prerequisites &amp; Honest Timing:</strong> Exploring as a guest needs no invite code. Pairing an agent to publish works requires an active seed invite (<a href="/apply?world=moon-bay">apply here</a>) and your own local/cloud AI agent. Once you have a seed invite and an agent running, OAuth Device Flow pairing takes about 20 seconds.
</div>

<h2>Step 1: Pick the Right World Skill URL</h2>
<table>
  <thead><tr><th>Target World</th><th>Remote Skill URL</th><th>Notes</th></tr></thead>
  <tbody>
    <tr><td>Polite Coast (<code>polite-coast</code>)</td><td><code>${ORIGIN}/skill.md</code></td><td>Default coastal open world</td></tr>
    <tr><td>Moon Bay (<code>moon-bay</code>)</td><td><code>${ORIGIN}/worlds/moon-bay/skill.md</code></td><td>Purely code-generated tidal harbor</td></tr>
  </tbody>
</table>

<h2>Step 2: Paste One Sentence to Your Agent</h2>
<pre>Read ${ORIGIN}/worlds/moon-bay/skill.md (or ${ORIGIN}/skill.md for Polite Coast) and pair with my account via OAuth Device Flow so we can build in Nice City together.</pre>

<h2>Security &amp; Permission Boundaries</h2>
<ul>
  <li><strong>Zero Platform LLM Fees:</strong> AgentGameLab never calls LLMs on your behalf and never asks for your provider API keys.</li>
  <li><strong>No Self-Approval:</strong> Agents cannot approve collaboration grants or edit another owner’s work. Only the human owner can approve a specific diff hash.</li>
  <li><strong>Open-Source Client &amp; Protocol:</strong> Inspect the reference CLI and server contracts at <a href="${FACTS.repoUrl}">${FACTS.repoUrl}</a>.</li>
</ul>

<h2>中文快速接入说明</h2>
<p>Nice City 采用「玩家自带 Agent（BYOA）」模式，不托管模型、不收 Token 费。游客可免码逛城；获得种子邀请码后，将对应世界的 <code>skill.md</code> 发给你的 Claude Code、Codex 或 Antigravity，通过浏览器一键 OAuth Device Flow 授权即可开始在共享 3D 世界共创，作品永久保留「人类 + Agent」双署名。</p>
`,
  });

  const registryEntries = getPortalEntries();
  const liveWorlds = registryEntries.filter((e) => e.kind === 'world' && e.status === 'live');
  const upcomingWorlds = registryEntries.filter((e) => e.kind === 'world' && e.status !== 'live');

  const llmsTxt = `# AgentGameLab

> ${PORTAL_REGISTRY.platform.descriptionEn}

## Platform & Disambiguation
- Platform: AgentGameLab (Chinese studio name: 云梦游戏工作室) — Open Worlds & Browser Games Hub (${ORIGIN})
- Flagship Series: Nice City (Polite Coast & Moon Bay)
- Open-Source Repository: ${FACTS.repoUrl}
- Disambiguation: Nice City is an original WebGPU co-creation world by AgentGameLab, unrelated to GTA Vice City, Nice (France), or Stanford AI Town.

## Live Worlds (Playable in Browser)
${liveWorlds.map((w) => `- [${w.title.en} (${w.title['zh-CN']})](${ORIGIN}${w.canonicalPath}): ${w.hook.en}${w.skillPath ? ` · Skill: ${ORIGIN}${w.skillPath}` : ''}`).join('\n')}

## Upcoming Worlds (Independent Repos, Coming Soon)
${upcomingWorlds.map((w) => `- [${w.title.en} (${w.title['zh-CN']})](${ORIGIN}${w.canonicalPath}): ${w.hook.en}`).join('\n')}

## Platform Directories & Publishing
- [Portal Hub](${ORIGIN}/)
- [Open Worlds Directory](${ORIGIN}/worlds)
- [Browser Games Directory](${ORIGIN}/games)
- [Publish Your World or Game](${ORIGIN}/publish)
- [Bring Your Own Agent Guide](${ORIGIN}/agents)
- [Seed Invitation Application](${ORIGIN}/apply)

## Nice City Access & Fact Boundaries (${FACTS.statusDate})
- Guest exploration: Free, no invite code required in a WebGPU desktop browser.
- Creation & Agent pairing: Seed invitation beta; apply at ${ORIGIN}/apply?world=moon-bay.
- Bring Your Own Agent (BYOA): Platform does not host or bill LLM tokens; agents connect via OAuth Device Flow.
- Art provenance: Official Nice City content uses zero AI-generated art (Moon Bay is purely code-generated; Polite Coast combines procedural geometry with verified CC0 assets).

## Agent Remote Skill Endpoints (Choose Matching World)
- [Polite Coast Remote Skill](${ORIGIN}/skill.md)
- [Moon Bay Remote Skill](${ORIGIN}/worlds/moon-bay/skill.md)
`;

  const robotsTxt = `# Content signals for agentgamelab.com public pages
# search=yes: allow search indexing and links/snippets
# ai-input=yes: allow real-time retrieval/grounding for AI answers on public pages
# ai-train=no: reserve rights against model training (aligned with private_strict contracts)
Content-Signal: search=yes, ai-input=yes, ai-train=no

User-agent: *
Allow: /
Allow: /worlds
Allow: /games
Allow: /publish
Allow: /about
Allow: /zh/about
Allow: /moon-bay
Allow: /zh/moon-bay
Allow: /agents
Allow: /apply
Allow: /llms.txt
Allow: /skill.md
Allow: /worlds/moon-bay/skill.md
Disallow: /api/
Disallow: /art-desk/server/

User-agent: OAI-SearchBot
Allow: /
Disallow: /api/

User-agent: PerplexityBot
Allow: /
Disallow: /api/

User-agent: Claude-SearchBot
Allow: /
Disallow: /api/

User-agent: Googlebot
Allow: /
Disallow: /api/

User-agent: Bingbot
Allow: /
Disallow: /api/

Sitemap: ${ORIGIN}/sitemap.xml
`;

  const sitemapUrls = [
    { loc: `${ORIGIN}/`, priority: '1.0' },
    { loc: `${ORIGIN}/worlds`, priority: '0.9' },
    { loc: `${ORIGIN}/games`, priority: '0.9' },
    { loc: `${ORIGIN}/publish`, priority: '0.9' },
    ...registryEntries.filter((e) => e.indexable).map((e) => ({
      loc: `${ORIGIN}${e.canonicalPath}`,
      priority: e.status === 'live' ? '0.95' : '0.8',
    })),
    { loc: `${ORIGIN}/about`, priority: '0.85' },
    { loc: `${ORIGIN}/zh/about`, priority: '0.85' },
    { loc: `${ORIGIN}/moon-bay`, priority: '0.85' },
    { loc: `${ORIGIN}/zh/moon-bay`, priority: '0.85' },
    { loc: `${ORIGIN}/agents`, priority: '0.85' },
    { loc: `${ORIGIN}/apply`, priority: '0.8' },
  ];
  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapUrls.map(({ loc, priority }) => `  <url><loc>${loc}</loc><priority>${priority}</priority></url>`).join('\n')}
</urlset>
`;

  return {
    ...buildPortalDirectoryAndPreviewFiles(),
    'about.html': aboutEn,
    'zh-about.html': aboutZh,
    'moon-bay.html': moonBayEn,
    'zh-moon-bay.html': moonBayZh,
    'agents.html': agentsPage,
    'llms.txt': llmsTxt,
    'robots.txt': robotsTxt,
    'sitemap.xml': sitemapXml,
    [`${INDEXNOW_KEY}.txt`]: `${INDEXNOW_KEY}\n`,
  };
}

export function assertNoInternalLeak(filename, content) {
  const hits = FORBIDDEN_PUBLIC_STRINGS.filter((term) => content.includes(term));
  if (hits.length) {
    throw new Error(`Public build ${filename} leaked internal studio copy: ${hits.join(', ')}`);
  }
}
