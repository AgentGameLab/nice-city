// Tactile in-world 《世界手账 / World Handbook》 & Dimensional Horizon Warp transition.
// Single-sourced from tools/portal-registry.mjs so every world/game entry stays aligned
// across the static GEO Portal (/) and the live 3D WebGPU runtime.

import { getFeaturedEntries, getPortalEntries } from '../../tools/portal-registry.mjs';
import { getLang, onLangChange } from './i18n.js';
import { recordFunnelEvent } from './plot-hud.js';

const STYLE_ID = 'agl-world-handbook-style';

function reducedMotion() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function artGradient(p = {}) {
  return `radial-gradient(circle at 74% 28%, ${p.accent || '#ffd38a'}38 0%, transparent 46%), linear-gradient(164deg, ${p.skyTop || '#101b2d'} 0%, ${p.skyMid || '#274060'} 50%, ${p.horizon || '#d88c6a'} 82%, ${p.ground || '#0a0f18'} 100%)`;
}

export function emblemSvgForSlug(slug) {
  if (slug === 'cloud-and-mortals') {
    return `<svg class="whb-emblem" viewBox="0 0 320 180" fill="none" aria-hidden="true">
      <circle cx="236" cy="48" r="26" fill="rgba(255,233,198,.22)" stroke="rgba(255,233,198,.65)" stroke-width="1.5"/>
      <path d="M62 114c0-17 14-30 31-30 5-18 22-31 42-31 23 0 42 17 44 39 14 2 25 13 25 27 0 15-12 27-28 27H90c-16 0-28-14-28-32Z" fill="rgba(255,248,236,.16)" stroke="rgba(255,238,210,.78)" stroke-width="1.8"/>
      <path d="M36 146q82-16 164 0t84 0" stroke="rgba(255,233,198,.38)" stroke-width="1.3" stroke-dasharray="4 5"/>
    </svg>`;
  }
  if (slug === 'shanhaijing') {
    return `<svg class="whb-emblem" viewBox="0 0 320 180" fill="none" aria-hidden="true">
      <path d="M24 148 L92 78 L142 118 L204 56 L296 148 Z" fill="rgba(255,196,112,.1)" stroke="rgba(255,209,138,.62)" stroke-width="1.6"/>
      <circle cx="204" cy="42" r="10" fill="rgba(255,214,142,.85)"/>
      <circle cx="204" cy="42" r="22" stroke="rgba(255,214,142,.38)" stroke-width="1.2" stroke-dasharray="3 4"/>
    </svg>`;
  }
  if (slug === 'perfume-mask') {
    return `<svg class="whb-emblem" viewBox="0 0 320 180" fill="none" aria-hidden="true">
      <rect x="138" y="42" width="44" height="14" rx="4" stroke="rgba(255,214,232,.75)" stroke-width="1.6"/>
      <path d="M148 56h24l18 24v52a12 12 0 0 1-12 12h-36a12 12 0 0 1-12-12V80l18-24Z" fill="rgba(245,176,214,.13)" stroke="rgba(255,220,236,.78)" stroke-width="1.7"/>
      <path d="M114 96c14-12 32-12 46 0 14-12 32-12 46 0-8 18-28 24-46 14-18 10-38 4-46-14Z" stroke="rgba(255,215,150,.68)" stroke-width="1.4"/>
    </svg>`;
  }
  return '';
}

export function buildHandbookCatalog() {
  const live = getFeaturedEntries().filter((e) => e.status === 'live');
  const coast = live.find((e) => e.slug === 'polite-coast' || e.slug === 'nice-city') || live[0];
  const orderedLive = coast ? [coast, ...live.filter((e) => e.slug !== coast.slug)] : live;
  const upcoming = getPortalEntries({ kind: 'world' }).filter((e) => e.status !== 'live');

  const pages = [
    ...orderedLive.map((e) => ({
      slug: e.slug,
      publicSlug: e.slug === 'polite-coast' ? 'nice-city' : e.slug,
      status: 'live',
      launchPath: e.launchPath,
      applyPath: e.applyPath || '/apply?world=polite-coast',
      title: e.title,
      subtitle: e.subtitle,
      hook: e.hook,
      badges: e.badges,
      hero: e.art?.heroDesktop || '',
      palette: e.palette || {},
      bg: artGradient(e.palette),
      hasTideToy: e.slug === 'moon-bay',
      arrivalSub: e.slug === 'moon-bay'
        ? { 'zh-CN': '一天四潮 · 海风正漫过下层石街与铜管潮琴…', en: 'Four daily tides · Sea breeze drifting across the stone quay…' }
        : { 'zh-CN': '落日海滨 · 粉色敞篷车与霓虹海岸线已就绪…', en: 'Sunset coast · Pink convertible & neon boulevard ready…' },
    })),
    ...upcoming.map((e) => ({
      slug: e.slug,
      publicSlug: e.slug,
      status: 'coming_soon',
      launchPath: e.canonicalPath,
      applyPath: '/publish',
      title: e.title,
      subtitle: e.subtitle,
      hook: e.hook,
      badges: e.badges,
      hero: '',
      palette: e.palette || {},
      bg: artGradient(e.palette),
      hasTideToy: false,
      emblem: emblemSvgForSlug(e.slug),
    })),
    {
      slug: 'publish',
      publicSlug: 'publish',
      status: 'creator_beta',
      launchPath: '/publish',
      applyPath: '/apply?world=polite-coast',
      title: { 'zh-CN': '创作者画室 · 造一页你的世界', en: 'Creator Studio · Build Your Own Page' },
      subtitle: { 'zh-CN': '带入你的 AI 搭档，或发布独立网页游戏', en: 'Bring your AI agent or publish a browser game' },
      hook: {
        'zh-CN': '不托管你的模型，不收调用费；双署名永久保留，让陌生人玩到你和 AI 留下的跳台、机关或独立世界。',
        en: 'We never host your model or charge token fees. Leave playable ramps, contraptions, or web worlds with dual attribution.',
      },
      badges: {
        'zh-CN': ['Claude Code / Codex / Antigravity', '人与 AI 双署名', '独立页游托管规划中'],
        en: ['Claude Code / Codex / Antigravity', 'Dual Attribution', 'Web Game Hosting Planned'],
      },
      hero: '/art-desk/dist/shot-agent-arrived.webp',
      palette: { skyTop: '#0d1628', skyMid: '#18304f', horizon: '#45b6d6', accent: '#72e8ff', ground: '#090d14' },
      bg: 'radial-gradient(circle at 75% 28%, rgba(114,232,255,.26), transparent 45%), linear-gradient(160deg, #0d1628 0%, #15253d 55%, #090d14 100%)',
      hasTideToy: false,
    },
  ];
  return pages.map((p, idx) => ({ ...p, pageNo: String(idx + 1).padStart(2, '0'), index: idx }));
}

let sharedAudioCtx = null;
function playSubtleSound(kind = 'flip', slug = '') {
  if (reducedMotion() || typeof window === 'undefined') return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  try {
    sharedAudioCtx ||= new AC();
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
      if (sharedAudioCtx.state === 'suspended') return;
    }
    const ctx = sharedAudioCtx;
    const now = ctx.currentTime;
    if (kind === 'flip') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(780, now + 0.055);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.018, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.07);
      return;
    }
    // Gentle dimensional portal chord
    const freqs = slug === 'moon-bay' ? [349.23, 523.25, 659.25] : [293.66, 440.0, 554.37];
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, now);
    filter.frequency.exponentialRampToValueAtTime(1650, now + 0.28);
    filter.frequency.exponentialRampToValueAtTime(620, now + 0.72);
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(0.032, now + 0.14);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 0.75);
    filter.connect(master).connect(ctx.destination);
    freqs.forEach((f, i) => {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, now + i * 0.025);
      osc.connect(filter);
      osc.start(now + i * 0.025);
      osc.stop(now + 0.76);
    });
  } catch {
    // Ignore audio errors when locked by browser autoplay policy
  }
}

function ensureStyles() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
.whb-trigger-pill{display:inline-flex;align-items:center;gap:5px;height:36px;padding:0 12px;border-radius:12px;border:1px solid rgba(255,255,255,.18);background:rgba(24,30,42,.72);color:#f4f7fb;font:600 13px/1 "PingFang SC","Microsoft YaHei UI","Segoe UI",sans-serif;cursor:pointer;backdrop-filter:blur(14px);white-space:nowrap;text-decoration:none;box-shadow:0 6px 20px rgba(0,0,0,.24);transition:border-color .15s ease,background .15s ease}
.whb-trigger-pill:hover,.whb-trigger-pill:focus-visible{border-color:#ffd38a;background:rgba(30,38,54,.92);outline:none}
.whb-quick-pill{display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 11px;border-radius:12px;border:1px solid rgba(255,211,138,.4);background:rgba(18,24,38,.8);color:#fff3d6;font:700 12.5px/1 "PingFang SC","Microsoft YaHei UI","Segoe UI",sans-serif;cursor:pointer;backdrop-filter:blur(12px);transition:transform .16s ease,border-color .16s ease,background .16s ease,box-shadow .16s ease;white-space:nowrap;box-shadow:0 6px 20px rgba(0,0,0,.25)}
.whb-quick-pill:hover,.whb-quick-pill:focus-visible{border-color:#ffd38a;background:rgba(24,33,52,.94);transform:translateY(-1px);box-shadow:0 8px 22px rgba(0,0,0,.35);outline:none}
.whb-quick-dot{width:8px;height:8px;border-radius:999px;background:var(--whb-dot,#72e8ff);box-shadow:0 0 10px var(--whb-dot,#72e8ff)}
.whb-quick-kbd{padding:2px 5px;border-radius:5px;background:rgba(255,255,255,.1);color:rgba(255,243,214,.78);font:600 10.5px/1 ui-monospace,Consolas,monospace}

.whb-backdrop{position:fixed;inset:0;z-index:120;display:grid;place-items:center;padding:clamp(12px,3vw,28px);background:rgba(7,10,18,.66);backdrop-filter:blur(14px) saturate(1.16);opacity:0;transition:opacity .22s ease}
.whb-backdrop.is-open{opacity:1}
.whb-backdrop[hidden]{display:none!important}

.whb-book-wrap{width:min(940px,100%);perspective:1800px}
.whb-book{position:relative;display:grid;grid-template-columns:1.12fr 1fr;min-height:450px;border-radius:24px;background:linear-gradient(145deg,rgba(20,26,40,.96),rgba(12,16,26,.98));border:1px solid rgba(255,211,138,.34);box-shadow:0 32px 84px rgba(0,0,0,.68),inset 0 1px 0 rgba(255,255,255,.12);overflow:hidden;transform-style:preserve-3d;color:#f4f6fa;font-family:"PingFang SC","Microsoft YaHei UI","Segoe UI",sans-serif}
.whb-book::after{content:"";position:absolute;top:0;bottom:0;left:52.8%;width:24px;transform:translateX(-50%);background:linear-gradient(90deg,transparent,rgba(0,0,0,.42) 48%,rgba(255,255,255,.06) 54%,transparent);pointer-events:none}
.whb-book.is-flipping-next{animation:whbFlipNext .36s cubic-bezier(.22,1,.36,1)}
.whb-book.is-flipping-prev{animation:whbFlipPrev .36s cubic-bezier(.22,1,.36,1)}
@keyframes whbFlipNext{
  0%{transform:rotateY(0deg) scale(1)}
  38%{transform:rotateY(-6.5deg) scale(.986)}
  100%{transform:rotateY(0deg) scale(1)}
}
@keyframes whbFlipPrev{
  0%{transform:rotateY(0deg) scale(1)}
  38%{transform:rotateY(6.5deg) scale(.986)}
  100%{transform:rotateY(0deg) scale(1)}
}
.whb-sheen{position:absolute;inset:0;pointer-events:none;background:linear-gradient(105deg,transparent 30%,rgba(255,232,184,.12) 50%,transparent 70%);transform:translateX(-120%);z-index:5}
.whb-book.is-flipping-next .whb-sheen,.whb-book.is-flipping-prev .whb-sheen{animation:whbSheen .38s ease-out}
@keyframes whbSheen{to{transform:translateX(120%)}}

.whb-left{position:relative;padding:20px;display:flex;flex-direction:column;justify-content:space-between;overflow:hidden}
.whb-plate{position:relative;flex:1;min-height:260px;border-radius:16px;overflow:hidden;border:1px solid rgba(255,255,255,.16);box-shadow:0 16px 38px rgba(0,0,0,.42);display:flex;align-items:center;justify-content:center}
.whb-plate-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;transition:transform .38s cubic-bezier(.22,1,.36,1)}
.whb-plate:hover .whb-plate-img{transform:scale(1.025)}
.whb-emblem{width:84%;max-width:300px;height:auto;filter:drop-shadow(0 10px 24px rgba(0,0,0,.38))}
.whb-tide-high{clip-path:inset(0 50% 0 0)}
.whb-tide-line{position:absolute;top:0;bottom:0;left:50%;width:2px;background:#72e8ff;box-shadow:0 0 12px #72e8ff;pointer-events:none}
.whb-tide-line::after{content:"⇄";position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:30px;height:30px;border-radius:999px;background:rgba(9,13,20,.92);border:1.5px solid #72e8ff;color:#ffd38a;display:grid;place-items:center;font-size:13px;font-weight:700}
.whb-tide-tags{position:absolute;inset:10px 10px auto;display:flex;justify-content:space-between;pointer-events:none;font-size:11.5px;font-weight:700}
.whb-tide-tags span{padding:4px 9px;border-radius:999px;background:rgba(9,13,20,.78);border:1px solid rgba(255,255,255,.18);color:#f3f7fc}
.whb-plate-cap{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:12px;font-size:12px;color:#cbd5e4}

.whb-right{padding:24px 26px 22px;display:flex;flex-direction:column;justify-content:space-between;gap:14px}
.whb-head-row{display:flex;align-items:center;justify-content:space-between;gap:8px}
.whb-folio{font:700 11.5px/1 ui-monospace,Consolas,monospace;letter-spacing:.12em;color:#ffd38a;text-transform:uppercase}
.whb-close{width:32px;height:32px;border-radius:999px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:#e7ecf5;font-size:16px;cursor:pointer;display:grid;place-items:center}
.whb-close:hover,.whb-close:focus-visible{border-color:#ffd38a;color:#fff;outline:none}
.whb-stamp{display:inline-flex;align-items:center;gap:6px;align-self:flex-start;padding:4px 10px;border-radius:999px;font-size:11.5px;font-weight:700;letter-spacing:.05em}
.whb-stamp.is-here{background:rgba(114,232,255,.14);border:1px solid rgba(114,232,255,.48);color:#9bf0ff}
.whb-stamp.is-live{background:rgba(240,180,90,.16);border:1px solid rgba(255,211,138,.55);color:#ffe0a3}
.whb-stamp.is-dev{background:rgba(255,255,255,.06);border:1px dashed rgba(255,211,138,.45);color:#d7c7a9}
.whb-title{margin:4px 0 0;font-size:clamp(24px,3vw,32px);font-weight:800;line-height:1.15;color:#fff8eb;letter-spacing:-.02em}
.whb-sub{margin:4px 0 0;font-size:13.5px;font-weight:600;color:#ffd38a}
.whb-hook{margin:10px 0 0;font-size:14.2px;line-height:1.6;color:#d3dce8}
.whb-badges{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}
.whb-badge{padding:4px 9px;border-radius:999px;font-size:11.5px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);color:#cfd8e6}

.whb-actions{display:flex;flex-wrap:wrap;gap:9px;margin-top:6px}
.whb-cta-main{flex:1;min-width:170px;height:44px;padding:0 18px;border-radius:12px;border:0;background:linear-gradient(135deg,#ffd38a 0%,#ff8c7a 100%);color:#19131c;font:800 14px/1 inherit;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:8px;text-decoration:none;box-shadow:0 10px 26px rgba(255,152,118,.28);transition:transform .15s ease,filter .15s ease}
.whb-cta-main:hover,.whb-cta-main:focus-visible{transform:translateY(-1px);filter:brightness(1.06);outline:none}
.whb-cta-sec{height:44px;padding:0 14px;border-radius:12px;border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.06);color:#eef2f8;font:600 13px/1 inherit;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;text-decoration:none}
.whb-cta-sec:hover,.whb-cta-sec:focus-visible{border-color:#ffd38a;color:#fff;outline:none}

.whb-ribbon{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:12px;padding:10px 14px;border-radius:16px;background:rgba(12,16,26,.88);border:1px solid rgba(255,255,255,.12)}
.whb-tabs{display:flex;align-items:center;gap:6px;overflow-x:auto;scrollbar-width:none}
.whb-tabs::-webkit-scrollbar{display:none}
.whb-tab{cursor:pointer;padding:6px 11px;border-radius:999px;border:1px solid transparent;background:transparent;color:#aeb9ca;font:600 12px/1 inherit;white-space:nowrap;transition:all .15s ease}
.whb-tab:hover{color:#fff}
.whb-tab[aria-selected="true"]{background:rgba(255,211,138,.16);border-color:rgba(255,211,138,.52);color:#fff4d8}
.whb-arrows{display:inline-flex;gap:6px;flex-shrink:0}
.whb-arr{width:34px;height:34px;border-radius:999px;border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.06);color:#fff;font-size:16px;cursor:pointer;display:grid;place-items:center}
.whb-arr:hover,.whb-arr:focus-visible{border-color:#ffd38a;background:rgba(255,211,138,.16);outline:none}

/* Dimensional Horizon Warp Veil */
.whb-warp{position:fixed;inset:0;z-index:160;pointer-events:auto;overflow:hidden;display:grid;place-items:center;opacity:0;transition:opacity .24s cubic-bezier(.22,1,.36,1)}
.whb-warp[hidden]{display:none!important}
.whb-warp.is-entering{opacity:1}
.whb-warp.is-revealing{pointer-events:none;animation:whbIrisReveal .52s cubic-bezier(.16,1,.3,1) forwards}
@keyframes whbIrisReveal{
  0%{opacity:1;transform:scale(1);filter:blur(0px)}
  100%{opacity:0;transform:scale(1.07);filter:blur(10px)}
}
.whb-warp-bg{position:absolute;inset:-4%;background-size:cover;background-position:center;filter:blur(18px) saturate(1.2) brightness(.62);transform:scale(1.08);transition:transform .7s cubic-bezier(.16,1,.3,1)}
.whb-warp.is-entering .whb-warp-bg{transform:scale(1.01)}
.whb-warp-tint{position:absolute;inset:0;opacity:.86}
.whb-warp-card{position:relative;z-index:2;text-align:center;padding:24px 32px;max-width:540px;color:#fff8eb;font-family:"PingFang SC","Microsoft YaHei UI","Segoe UI",sans-serif}
.whb-warp-ring{width:68px;height:68px;margin:0 auto 16px;border-radius:999px;border:1.5px solid rgba(255,222,163,.65);display:grid;place-items:center;box-shadow:0 0 36px rgba(114,232,255,.28),inset 0 0 18px rgba(255,211,138,.22);animation:whbPulse 1.2s ease-in-out infinite alternate}
@keyframes whbPulse{to{transform:scale(1.08);border-color:#72e8ff}}
.whb-warp-eyebrow{font:700 11.5px/1 ui-monospace,Consolas,monospace;letter-spacing:.22em;color:#ffd38a;text-transform:uppercase}
.whb-warp-title{margin:10px 0 8px;font-size:clamp(30px,5vw,46px);font-weight:900;letter-spacing:-.02em;text-shadow:0 10px 30px rgba(0,0,0,.5)}
.whb-warp-sub{margin:0;font-size:14.5px;color:#e3ebf6;opacity:.92}
.whb-warp-line{width:min(240px,62vw);height:2px;margin:18px auto 0;border-radius:999px;background:rgba(255,255,255,.16);overflow:hidden}
.whb-warp-line::after{content:"";display:block;width:45%;height:100%;background:linear-gradient(90deg,transparent,#ffd38a,#72e8ff,transparent);animation:whbSweep .9s ease-in-out infinite}
@keyframes whbSweep{0%{transform:translateX(-100%)}100%{transform:translateX(260%)}}

@media (max-width:860px){
  .whb-trig-lbl,.whb-quick-kbd{display:none}
  .whb-trigger-pill{padding:0 10px}
}
@media (max-width:780px){
  .whb-book{grid-template-columns:1fr;min-height:0;max-height:82svh;overflow-y:auto}
  .whb-book::after{display:none}
  .whb-left{padding:14px 14px 6px}
  .whb-plate{min-height:190px}
  .whb-right{padding:12px 16px 16px}
}
@media (max-width:680px){
  .whb-quick-lbl{display:none}
  .whb-quick-pill{padding:0 9px}
}
@media (prefers-reduced-motion:reduce){
  .whb-book.is-flipping-next,.whb-book.is-flipping-prev,.whb-sheen,.whb-warp-ring,.whb-warp-line::after{animation:none!important}
  .whb-backdrop,.whb-warp,.whb-warp-bg,.whb-plate-img,.whb-quick-pill,.whb-trigger-pill,.whb-cta-main,.whb-tab{transition:none!important}
  .whb-warp.is-revealing{animation:none!important;opacity:0;transition:none!important}
}
`;
  document.head.appendChild(style);
}

export function createWorldWarpController({ mountEl } = {}) {
  ensureStyles();
  const host = mountEl || (typeof document !== 'undefined' ? document.body : null);
  const el = typeof document !== 'undefined' ? document.createElement('div') : null;
  let covering = false;
  let startedAt = 0;

  if (el && host) {
    el.id = 'nc-world-warp';
    el.className = 'whb-warp';
    el.hidden = true;
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.innerHTML = `
      <div class="whb-warp-bg"></div>
      <div class="whb-warp-tint"></div>
      <div class="whb-warp-card">
        <div class="whb-warp-ring" aria-hidden="true">✦</div>
        <div class="whb-warp-eyebrow"></div>
        <div class="whb-warp-title"></div>
        <p class="whb-warp-sub"></p>
        <div class="whb-warp-line" aria-hidden="true"></div>
      </div>
    `;
    host.appendChild(el);
  }

  async function begin(entry) {
    if (!el) return;
    const lang = getLang() === 'zh-CN' ? 'zh-CN' : 'en';
    const bg = el.querySelector('.whb-warp-bg');
    const tint = el.querySelector('.whb-warp-tint');
    bg.style.backgroundImage = entry?.hero ? `url("${entry.hero}")` : 'none';
    tint.style.background = entry?.bg || artGradient(entry?.palette);
    el.querySelector('.whb-warp-eyebrow').textContent =
      (lang === 'zh-CN' ? '跨世界折跃 · PAGE ' : 'WORLD WARP · PAGE ') + (entry?.pageNo || '01');
    el.querySelector('.whb-warp-title').textContent = entry?.title?.[lang] || entry?.title?.en || entry?.slug || '';
    el.querySelector('.whb-warp-sub').textContent =
      entry?.arrivalSub?.[lang] || entry?.subtitle?.[lang] || '';

    el.classList.remove('is-revealing');
    el.hidden = false;
    covering = true;
    startedAt = performance.now();
    playSubtleSound('warp', entry?.slug);
    // Force style flush so opacity transition runs cleanly
    void el.offsetWidth;
    el.classList.add('is-entering');
    await new Promise((r) => setTimeout(r, reducedMotion() ? 60 : 210));
  }

  async function reveal() {
    if (!el || el.hidden) {
      covering = false;
      return;
    }
    const minDwell = reducedMotion() ? 120 : 340;
    const elapsed = performance.now() - startedAt;
    if (elapsed < minDwell) {
      await new Promise((r) => setTimeout(r, minDwell - elapsed));
    }
    covering = false;
    el.classList.remove('is-entering');
    el.classList.add('is-revealing');
    await new Promise((r) => setTimeout(r, reducedMotion() ? 170 : 520));
    el.hidden = true;
    el.classList.remove('is-revealing');
  }

  return {
    begin,
    reveal,
    isCovering: () => covering,
  };
}

export function mountWorldHandbook({
  mountEl,
  quickSlotEl,
  triggerBtnEl,
  getCurrentSlug,
  onSelectLiveWorld,
  onPrefetchWorld,
  onOpenPostcard,
  onLayerOpen,
  canTriggerShortcut,
} = {}) {
  if (typeof document === 'undefined') {
    return { open() {}, close() {}, toggle() {}, sync() {}, dispose() {} };
  }
  ensureStyles();
  const pages = buildHandbookCatalog();
  const livePages = pages.filter((p) => p.status === 'live');
  let isOpen = false;
  let activeIdx = 0;
  let wheelLockUntil = 0;
  let tidePct = 50;
  let tidePlayed = false;
  let lastFocusedEl = null;

  const normSlug = (s) => (s === 'nice-city' ? 'polite-coast' : String(s || 'polite-coast'));

  // 1. One-click Quick-Flip Next World pill ("一翻就是下一个世界")
  const quickBtn = document.createElement('button');
  quickBtn.type = 'button';
  quickBtn.className = 'whb-quick-pill';
  quickBtn.dataset.el = 'quick-flip-btn';
  if (quickSlotEl) quickSlotEl.appendChild(quickBtn);

  function nextLivePage() {
    const cur = normSlug(getCurrentSlug?.());
    return livePages.find((p) => p.slug !== cur) || livePages[0];
  }

  function syncQuickPill() {
    const zh = getLang() === 'zh-CN';
    if (triggerBtnEl) {
      triggerBtnEl.classList.add('whb-trigger-pill');
      triggerBtnEl.innerHTML = `<span aria-hidden="true">📖</span><span class="whb-trig-lbl">${zh ? '世界手账' : 'Handbook'}</span>`;
      triggerBtnEl.setAttribute('aria-label', zh ? '翻开世界手账 (H)' : 'Open World Handbook (H)');
      triggerBtnEl.title = zh ? '翻开世界手账 (快捷键 H)' : 'Open World Handbook (Press H)';
    }
    const target = nextLivePage();
    if (!target) {
      quickBtn.hidden = true;
      return;
    }
    quickBtn.hidden = false;
    const dotColor = target.slug === 'moon-bay' ? '#72e8ff' : '#ff9a76';
    quickBtn.style.setProperty('--whb-dot', dotColor);
    const label = target.title[zh ? 'zh-CN' : 'en'] || target.title.en;
    const aria = zh
      ? `一键折跃至 ${label} (快捷键 ] )`
      : `Instant flip to ${label} (Press ] )`;
    quickBtn.title = aria;
    quickBtn.setAttribute('aria-label', aria);
    quickBtn.innerHTML = `<span class="whb-quick-dot" aria-hidden="true"></span><span>⇥</span><span class="whb-quick-lbl">${esc(label)}</span><kbd class="whb-quick-kbd">]</kbd>`;
  }

  quickBtn.addEventListener('pointerenter', () => {
    const target = nextLivePage();
    if (target) onPrefetchWorld?.(target.slug);
  });
  quickBtn.addEventListener('click', () => {
    const target = nextLivePage();
    if (!target) return;
    void recordFunnelEvent('handbook_flip', { worldSlug: target.slug, via: 'quick_pill' });
    onSelectLiveWorld?.(target.slug, target);
  });

  // 2. Full 3D Two-Page World Handbook Overlay
  const backdrop = document.createElement('div');
  backdrop.className = 'whb-backdrop';
  backdrop.hidden = true;
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'World Handbook');
  backdrop.innerHTML = `
    <div class="whb-book-wrap">
      <div class="whb-book">
        <div class="whb-sheen" aria-hidden="true"></div>
        <div class="whb-left"></div>
        <div class="whb-right"></div>
      </div>
      <div class="whb-ribbon">
        <div class="whb-tabs" role="tablist"></div>
        <div class="whb-arrows">
          <button type="button" class="whb-arr" data-whb="prev" aria-label="Previous page">‹</button>
          <button type="button" class="whb-arr" data-whb="next" aria-label="Next page">›</button>
        </div>
      </div>
    </div>
  `;
  (mountEl || document.body).appendChild(backdrop);

  const bookEl = backdrop.querySelector('.whb-book');
  const leftEl = backdrop.querySelector('.whb-left');
  const rightEl = backdrop.querySelector('.whb-right');
  const tabsEl = backdrop.querySelector('.whb-tabs');

  function renderSpread(flipDir = 0) {
    const lang = getLang() === 'zh-CN' ? 'zh-CN' : 'en';
    const zh = lang === 'zh-CN';
    const curSlug = normSlug(getCurrentSlug?.());
    const p = pages[activeIdx] || pages[0];
    const isHere = p.slug === curSlug;

    if (p.status === 'live' && !isHere) {
      onPrefetchWorld?.(p.slug);
    }

    if (flipDir !== 0 && !reducedMotion()) {
      bookEl.classList.remove('is-flipping-next', 'is-flipping-prev');
      void bookEl.offsetWidth;
      bookEl.classList.add(flipDir > 0 ? 'is-flipping-next' : 'is-flipping-prev');
      playSubtleSound('flip');
    }

    if (p.hasTideToy) {
      leftEl.innerHTML = `
        <div class="whb-plate" data-tide-plate style="background:${p.bg};cursor:ew-resize;touch-action:pan-y">
          <img class="whb-plate-img" src="/art-desk/dist/shot-moonbay-lowtide.webp" alt="${esc(p.title[lang])}">
          <img class="whb-plate-img whb-tide-high" src="/art-desk/dist/shot-moonbay-hightide.webp" alt="" style="clip-path:inset(0 ${100 - tidePct}% 0 0)">
          <div class="whb-tide-line" style="left:${tidePct}%"></div>
          <div class="whb-tide-tags">
            <span>${zh ? '⛵ 涨潮通船' : '⛵ High Tide'}</span>
            <span>${zh ? '🚶 退潮石街' : '🚶 Low Tide'}</span>
          </div>
        </div>
        <div class="whb-plate-cap">
          <span>${zh ? '⇄ 左右拖动画面预览一天四潮水位变化' : '⇄ Drag across image to preview tidal street'}</span>
          <span>${p.pageNo} / 0${pages.length}</span>
        </div>
      `;
      const plate = leftEl.querySelector('[data-tide-plate]');
      const highImg = leftEl.querySelector('.whb-tide-high');
      const line = leftEl.querySelector('.whb-tide-line');
      let dragging = false;
      const scrub = (clientX) => {
        const r = plate.getBoundingClientRect();
        if (!r.width) return;
        tidePct = Math.max(4, Math.min(96, Math.round(((clientX - r.left) / r.width) * 100)));
        highImg.style.clipPath = `inset(0 ${100 - tidePct}% 0 0)`;
        line.style.left = `${tidePct}%`;
        if (!tidePlayed) {
          tidePlayed = true;
          void recordFunnelEvent('tide_slider_play', { worldSlug: 'moon-bay' });
        }
      };
      plate.addEventListener('pointerdown', (ev) => { dragging = true; plate.setPointerCapture?.(ev.pointerId); scrub(ev.clientX); });
      plate.addEventListener('pointermove', (ev) => { if (dragging) scrub(ev.clientX); });
      plate.addEventListener('pointerup', () => { dragging = false; });
      plate.addEventListener('pointercancel', () => { dragging = false; });
    } else {
      leftEl.innerHTML = `
        <div class="whb-plate" style="background:${p.bg}">
          ${p.hero ? `<img class="whb-plate-img" src="${esc(p.hero)}" alt="${esc(p.title[lang])}">` : (p.emblem || '')}
        </div>
        <div class="whb-plate-cap">
          <span>${esc(p.subtitle[lang] || '')}</span>
          <span>${p.pageNo} / 0${pages.length}</span>
        </div>
      `;
    }

    const stampClass = isHere ? 'is-here' : p.status === 'live' ? 'is-live' : 'is-dev';
    const stampText = isHere
      ? (zh ? '● 当前所在世界' : '● YOU ARE HERE')
      : p.status === 'live'
        ? (zh ? '✦ 零加载即刻折跃' : '✦ INSTANT WARP')
        : p.status === 'creator_beta'
          ? (zh ? '✦ 创作者接入测试' : '✦ CREATOR BETA')
          : (zh ? '◌ 研发中 · 预告印章' : '◌ IN DEVELOPMENT');

    let actionsHtml = '';
    if (isHere) {
      actionsHtml = `
        <button type="button" class="whb-cta-main" data-whb="resume">${zh ? '✓ 继续探索当前世界 (Esc)' : '✓ Continue Exploring (Esc)'}</button>
        <button type="button" class="whb-cta-sec" data-whb="postcard">${zh ? '📸 拍明信片' : '📸 Postcard'}</button>
      `;
    } else if (p.status === 'live') {
      actionsHtml = `
        <button type="button" class="whb-cta-main" data-whb="warp">${zh ? `✦ 立即折跃至 ${p.title[lang]} (Enter) →` : `✦ Warp to ${p.title[lang]} (Enter) →`}</button>
        <a class="whb-cta-sec" href="${esc(p.applyPath)}">${zh ? '申请种子码' : 'Seed Invite'}</a>
      `;
    } else {
      actionsHtml = `
        <a class="whb-cta-main" href="${esc(p.launchPath)}" target="_blank" rel="noopener">${zh ? '查看世界设定页 ↗' : 'Read World Overview ↗'}</a>
        <a class="whb-cta-sec" href="${esc(p.applyPath)}">${zh ? '创作者测试' : 'Creator Beta'}</a>
      `;
    }

    rightEl.innerHTML = `
      <div>
        <div class="whb-head-row">
          <span class="whb-folio">${zh ? '📖 世界手账 · 第 ' + p.pageNo + ' 页' : '📖 WORLD HANDBOOK · P.' + p.pageNo}</span>
          <button type="button" class="whb-close" data-whb="close" aria-label="Close">×</button>
        </div>
        <div style="margin-top:12px"><span class="whb-stamp ${stampClass}">${esc(stampText)}</span></div>
        <h2 class="whb-title">${esc(p.title[lang])}</h2>
        <p class="whb-sub">${esc(p.subtitle[lang])}</p>
        <p class="whb-hook">${esc(p.hook[lang])}</p>
        <div class="whb-badges">
          ${(p.badges[lang] || []).map((b) => `<span class="whb-badge">${esc(b)}</span>`).join('')}
        </div>
      </div>
      <div>
        <div class="whb-actions">${actionsHtml}</div>
        <div style="margin-top:10px;font-size:11.5px;color:#93a1b5;display:flex;justify-content:space-between">
          <span>${zh ? '← / → 或滚轮翻页 · ] 键一键切下个世界' : '← / → or scroll to flip · ] for quick switch'}</span>
          <span>H / Esc</span>
        </div>
      </div>
    `;

    tabsEl.innerHTML = pages.map((item, i) => `
      <button type="button" class="whb-tab" role="tab" data-whb-idx="${i}" aria-selected="${i === activeIdx}">
        ${item.pageNo} · ${esc(item.title[lang])}
      </button>
    `).join('');
  }

  function flip(delta, source = 'btn') {
    activeIdx = (activeIdx + delta + pages.length) % pages.length;
    renderSpread(delta >= 0 ? 1 : -1);
    void recordFunnelEvent('handbook_flip', { worldSlug: pages[activeIdx].slug, via: source });
  }

  function open(initialSlug = '') {
    lastFocusedEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const cur = normSlug(initialSlug || getCurrentSlug?.());
    // Default to the NEXT live world when opening so 1 press of Enter warps immediately!
    const nextLive = livePages.find((p) => p.slug !== cur);
    const targetSlug = initialSlug ? normSlug(initialSlug) : (nextLive?.slug || cur);
    const idx = pages.findIndex((p) => p.slug === targetSlug);
    activeIdx = idx >= 0 ? idx : 0;
    isOpen = true;
    try { onLayerOpen?.('handbook'); } catch {}
    backdrop.hidden = false;
    renderSpread(0);
    void backdrop.offsetWidth;
    backdrop.classList.add('is-open');
    backdrop.querySelector('.whb-cta-main')?.focus?.();
    void recordFunnelEvent('handbook_open', { worldSlug: cur });
  }

  function close({ restoreFocus = true } = {}) {
    if (!isOpen) return;
    isOpen = false;
    backdrop.classList.remove('is-open');
    backdrop.hidden = true;
    if (restoreFocus) {
      const fallback = document.getElementById('view');
      const target = (lastFocusedEl && lastFocusedEl.isConnected) ? lastFocusedEl : fallback;
      try { target?.focus?.({ preventScroll: true }); } catch {}
    }
    lastFocusedEl = null;
  }

  function toggle() {
    if (isOpen) close();
    else open();
  }

  if (triggerBtnEl) {
    triggerBtnEl.addEventListener('click', (ev) => {
      ev.preventDefault();
      toggle();
    });
  }

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) {
      close();
      return;
    }
    const tab = ev.target.closest('[data-whb-idx]');
    if (tab) {
      const next = Number(tab.dataset.whbIdx);
      if (Number.isInteger(next) && next !== activeIdx && pages[next]) {
        const dir = next > activeIdx ? 1 : -1;
        activeIdx = next;
        renderSpread(dir);
        void recordFunnelEvent('handbook_flip', { worldSlug: pages[activeIdx].slug, via: 'tab' });
      }
      return;
    }
    const act = ev.target.closest('[data-whb]')?.dataset.whb;
    if (!act) return;
    if (act === 'close' || act === 'resume') close();
    else if (act === 'prev') flip(-1, 'arrow');
    else if (act === 'next') flip(1, 'arrow');
    else if (act === 'postcard') { close({ restoreFocus: false }); onOpenPostcard?.(); }
    else if (act === 'warp') {
      const p = pages[activeIdx];
      if (p && p.status === 'live') {
        close({ restoreFocus: false });
        onSelectLiveWorld?.(p.slug, p);
      }
    }
  });

  // Mouse wheel / horizontal trackpad page turning
  backdrop.addEventListener('wheel', (ev) => {
    if (!isOpen) return;
    const now = performance.now();
    if (now < wheelLockUntil) return;
    const delta = Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY;
    if (Math.abs(delta) < 26) return;
    wheelLockUntil = now + 270;
    flip(delta > 0 ? 1 : -1, 'wheel');
  }, { passive: true });

  // Touch swipe inside Handbook (excluding tide plate)
  let touchX = null, touchY = null;
  backdrop.addEventListener('touchstart', (ev) => {
    if (ev.target.closest?.('[data-tide-plate]')) return;
    touchX = ev.touches?.[0]?.clientX ?? null;
    touchY = ev.touches?.[0]?.clientY ?? null;
  }, { passive: true });
  backdrop.addEventListener('touchend', (ev) => {
    if (touchX == null) return;
    const dx = (ev.changedTouches?.[0]?.clientX ?? touchX) - touchX;
    const dy = (ev.changedTouches?.[0]?.clientY ?? touchY) - (touchY ?? 0);
    touchX = null; touchY = null;
    if (Math.abs(dx) >= 42 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      flip(dx < 0 ? 1 : -1, 'swipe');
    }
  }, { passive: true });

  // Global keyboard shortcuts (capture phase so modal Escape/Tab cannot be hijacked by background layers)
  const onKeyDown = (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (isOpen) {
      if (ev.key === 'Tab') {
        const focusables = [...backdrop.querySelectorAll('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')]
          .filter((el) => !el.hidden && el.offsetParent !== null);
        if (focusables.length) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (ev.shiftKey && (document.activeElement === first || !backdrop.contains(document.activeElement))) {
            ev.preventDefault();
            last.focus();
          } else if (!ev.shiftKey && document.activeElement === last) {
            ev.preventDefault();
            first.focus();
          }
        }
        return;
      }
      if (ev.key === 'Escape' || ev.key.toLowerCase() === 'h') {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        close();
      } else if (ev.key === 'ArrowLeft' || ev.key === '[') {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        flip(-1, 'key');
      } else if (ev.key === 'ArrowRight' || ev.key === ']') {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        flip(1, 'key');
      } else if (ev.key === 'Enter' && !/^(A|BUTTON)$/.test(document.activeElement?.tagName || '')) {
        const p = pages[activeIdx];
        const cur = normSlug(getCurrentSlug?.());
        if (p && p.status === 'live' && p.slug !== cur) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          close({ restoreFocus: false });
          onSelectLiveWorld?.(p.slug, p);
        } else if (p && p.slug === cur) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          close();
        }
      }
      return;
    }

    if (ev.defaultPrevented) return;
    const tag = document.activeElement?.tagName || '';
    if (/INPUT|TEXTAREA|SELECT/.test(tag) || document.activeElement?.isContentEditable) return;
    if (document.querySelector('dialog[open], [role="dialog"]:not([hidden]), #fc-card:not([hidden]), .nc-journal:not([hidden]), .home-panel:not([hidden]), .life-panel:not([hidden])')) return;
    if (typeof canTriggerShortcut === 'function' && !canTriggerShortcut()) return;
    if (ev.key.toLowerCase() === 'h') {
      ev.preventDefault();
      open();
    } else if (ev.key === ']') {
      const target = nextLivePage();
      if (target) {
        ev.preventDefault();
        void recordFunnelEvent('handbook_flip', { worldSlug: target.slug, via: 'hotkey_bracket' });
        onSelectLiveWorld?.(target.slug, target);
      }
    }
  };
  document.addEventListener('keydown', onKeyDown, true);

  const offLang = onLangChange(() => {
    syncQuickPill();
    if (isOpen) renderSpread(0);
  });
  syncQuickPill();

  return {
    open,
    close,
    toggle,
    isOpen: () => isOpen,
    sync: () => {
      syncQuickPill();
      if (isOpen) renderSpread(0);
    },
    getEntry: (slug) => pages.find((p) => p.slug === normSlug(slug)) || null,
    dispose() {
      offLang();
      document.removeEventListener('keydown', onKeyDown, true);
      quickBtn.remove();
      backdrop.remove();
    },
  };
}
