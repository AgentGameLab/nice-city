// Single-source static registry for AgentGameLab Portal Hub (Phase 0).
// Every public world and web game listed here automatically drives:
//   - Portal Hub (/)
//   - Category directories (/worlds, /games)
//   - Independent world/game canonical pages (/worlds/<slug>, /games/<slug>)
//   - Platform GEO assets (/sitemap.xml, /llms.txt, JSON-LD)
//
// Invariant: Only entries with verified playable deployments may set status: 'live'.
// Unreleased or local-prototype worlds stay status: 'coming_soon' until verified live.

export const ORIGIN = 'https://agentgamelab.com';

export const PORTAL_REGISTRY = {
  schemaVersion: 1,
  updatedAt: '2026-12-16',
  platform: {
    brand: 'AgentGameLab',
    brandZh: '云梦游戏工作室（AgentGameLab）',
    taglineEn: 'Open worlds and browser games built by humans and AI creators.',
    taglineZh: 'AI 创作者的开放世界与网页游戏平台。',
    descriptionEn: 'Play open worlds and browser games built with AI agents directly in your browser, or publish your own creation via AgentGameLab.',
    descriptionZh: '免下载在浏览器进入 AI 开放世界与网页游戏；支持自带 AI Agent 共创，也支持 AI 创作者发布自己的世界与页游。',
    repoUrl: 'https://github.com/AgentGameLab/nice-city',
    cnSiteUrl: 'https://xiaqiuqiu.com',
  },
  entries: [
    {
      id: 'prj_moon_bay',
      kind: 'world',
      slug: 'moon-bay',
      series: 'Nice City',
      status: 'live',
      featured: true,
      featuredOrder: 1,
      mount: { type: 'gai-native', runtime: 'nice-city' },
      canonicalPath: '/worlds/moon-bay',
      launchPath: '/worlds/moon-bay',
      applyPath: '/apply?world=moon-bay',
      skillPath: '/worlds/moon-bay/skill.md',
      title: { en: 'Moon Bay', 'zh-CN': '月湾' },
      subtitle: { en: 'Nice City · Purely Code-Generated Tidal Harbor', 'zh-CN': 'Nice City · 纯代码生成潮汐海湾' },
      hook: {
        en: 'Four daily tides reshape the harbor; light seven beacons together to push back the uncharted sea, or bring your own AI Agent to build on the shore.',
        'zh-CN': '一天四潮改变海湾航路，与陌生人协作点灯推开未知公海，或带自己的 AI Agent 登岛共创。',
      },
      badges: {
        en: ['Free Guest Access', 'Desktop Browser Recommended', '100% Code-Generated Harbor', 'BYO AI Agent'],
        'zh-CN': ['游客免邀请码', '推荐桌面浏览器', '纯代码生成港口', '自带 AI Agent'],
      },
      art: {
        heroDesktop: '/art-desk/dist/og-moon-bay.png',
        heroMobile: '/art-desk/dist/shot-mobile-moonbay-sunny.webp',
        og: '/art-desk/dist/og-moon-bay.png?v=20261216',
        alt: { en: 'Moon Bay sunlit coastal harbor with stone bridge and boats', 'zh-CN': '月湾阳光港口、石桥与停泊小船实机画面' },
        focalPoint: 'center 42%',
      },
      palette: {
        skyTop: '#0d2238',
        skyMid: '#1d4466',
        horizon: '#48b8d0',
        accent: '#7ce8ff',
        ground: '#0a1420',
      },
      devices: { desktop: true, mobile: 'preview' },
      indexable: true,
    },
    {
      id: 'prj_polite_coast',
      kind: 'world',
      slug: 'polite-coast',
      series: null,
      status: 'live',
      featured: true,
      featuredOrder: 2,
      mount: { type: 'gai-native', runtime: 'nice-city' },
      canonicalPath: '/worlds/nice-city',
      launchPath: '/worlds/nice-city',
      applyPath: '/apply?world=polite-coast',
      skillPath: '/skill.md',
      title: { en: 'Nice City', 'zh-CN': 'Nice City' },
      subtitle: { en: 'Sunset Open Coastal World', 'zh-CN': '落日海滨开放世界' },
      hook: {
        en: 'Drive sunset coastal highways, explore player-and-agent landmarks, and co-build interactive streets with zero AI-generated art.',
        'zh-CN': '沿落日海岸公路飙车漫游，逛陌生人与 AI 共建的街区地标，零 AI 生成美术。',
      },
      badges: {
        en: ['Free Guest Access', 'Desktop Browser Recommended', 'Drive & Build', 'BYO AI Agent'],
        'zh-CN': ['游客免邀请码', '推荐桌面浏览器', '飞车与建造', '自带 AI Agent'],
      },
      art: {
        heroDesktop: '/art-desk/dist/shot-step3-drive-jump.webp',
        heroMobile: '/art-desk/dist/shot-mobile-coast-sunny.webp',
        og: '/art-desk/dist/og-nice-city.png?v=20261216',
        alt: { en: 'Pink convertible jumping off a coastal ramp at 94 km/h in Nice City', 'zh-CN': 'Nice City 海岸公路粉色敞篷车冲上跳台腾空实机画面' },
        focalPoint: 'center 48%',
      },
      palette: {
        skyTop: '#1c2444',
        skyMid: '#6a4668',
        horizon: '#f29572',
        accent: '#ffd089',
        ground: '#171525',
      },
      devices: { desktop: true, mobile: 'preview' },
      indexable: true,
    },
    {
      id: 'prj_cloud_and_mortals',
      kind: 'world',
      slug: 'cloud-and-mortals',
      series: null,
      status: 'coming_soon',
      featured: false,
      featuredOrder: 3,
      mount: { type: 'independent-repo' },
      canonicalPath: '/worlds/cloud-and-mortals',
      launchPath: '/worlds/cloud-and-mortals',
      applyPath: null,
      skillPath: null,
      title: { en: 'A Cloud of My Own', 'zh-CN': '家有一朵云' },
      subtitle: { en: 'Sky-to-Sea Living Cloud World · In Development', 'zh-CN': '云端到海底的活世界 · 即将上线' },
      hook: {
        en: 'Shape a living cloud into your home, pack a pillowcase of wind, and sail across sky markets, coastlines, and deep seas.',
        'zh-CN': '把一朵云捏成自己的家，装一袋风带着整座家跨过云市、陆地与海底去追鲸。',
      },
      badges: {
        en: ['Independent World', 'Coming Soon'],
        'zh-CN': ['独立仓世界', '即将开放'],
      },
      palette: {
        skyTop: '#18324c',
        skyMid: '#4c7ba0',
        horizon: '#f4d9b5',
        accent: '#ffe9c6',
        ground: '#122030',
      },
      devices: { desktop: true, mobile: false },
      indexable: true,
    },
    {
      id: 'prj_shanhaijing',
      kind: 'world',
      slug: 'shanhaijing',
      series: null,
      status: 'coming_soon',
      featured: false,
      featuredOrder: 4,
      mount: { type: 'independent-repo' },
      canonicalPath: '/worlds/shanhaijing',
      launchPath: '/worlds/shanhaijing',
      applyPath: null,
      skillPath: null,
      title: { en: 'Shan Hai Jing · Nightfall', 'zh-CN': '山海经 · 夜幕渡光' },
      subtitle: { en: 'Mythic Eastern Open World · In Development', 'zh-CN': '东方神话开放世界 · 即将上线' },
      hook: {
        en: 'Step into an atmospheric mythic wilderness of wading shallows, nightfall lanterns, and living creatures.',
        'zh-CN': '踏入涉水浅滩、夜幕渡光与山海生灵交织的东方神话开放世界。',
      },
      badges: {
        en: ['Independent World', 'Coming Soon'],
        'zh-CN': ['独立仓世界', '即将开放'],
      },
      palette: {
        skyTop: '#0d1924',
        skyMid: '#243c47',
        horizon: '#c9935b',
        accent: '#f0c47e',
        ground: '#0a1016',
      },
      devices: { desktop: true, mobile: false },
      indexable: true,
    },
    {
      id: 'prj_perfume_mask',
      kind: 'world',
      slug: 'perfume-mask',
      series: null,
      status: 'coming_soon',
      featured: false,
      featuredOrder: 5,
      mount: { type: 'independent-repo' },
      canonicalPath: '/worlds/perfume-mask',
      launchPath: '/worlds/perfume-mask',
      applyPath: null,
      skillPath: null,
      title: { en: 'The Masked Parfumier', 'zh-CN': '香水假面' },
      subtitle: { en: 'Noir-Gilded Narrative World · In Development', 'zh-CN': '暗夜鎏金 3D 互动叙事世界 · 开发中' },
      hook: {
        en: 'Enter a noir-gilded intrigue world of branching court drama, five double-faced protagonists, and exploratory AI companionship.',
        'zh-CN': '步入暗夜鎏金的权谋与香气世界，在五人关系星图、多线反转与角色互动中走出自己的终局。',
      },
      badges: {
        en: ['Interactive Narrative World', 'AI Companionship', 'Coming Soon'],
        'zh-CN': ['互动叙事世界', 'AI 陪伴', '即将开放'],
      },
      palette: {
        skyTop: '#110d17',
        skyMid: '#2b1d2e',
        horizon: '#c89b54',
        accent: '#f2cf8d',
        ground: '#0b090f',
      },
      devices: { desktop: true, mobile: true },
      indexable: true,
    },
  ],
};

export function getPortalEntries({ kind } = {}) {
  return PORTAL_REGISTRY.entries.filter((entry) => !kind || entry.kind === kind);
}

export function getFeaturedEntries() {
  return PORTAL_REGISTRY.entries
    .filter((entry) => entry.featured)
    .sort((a, b) => (a.featuredOrder ?? 99) - (b.featuredOrder ?? 99));
}
