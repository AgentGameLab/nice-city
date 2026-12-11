// Unified Left Studio Drawer (#studio): 455 CC0 Asset Catalog + Starter Plans & 5 Procedural Generators + PBR Materials.
const $ = (id) => document.getElementById(id);
const PAGE_SIZE = 60;

const CATEGORY_DEFS = [
  { id: 'all', label: '全部', match: () => true },
  {
    id: 'furniture',
    label: '家具',
    match: (item) => item.pack === 'kaykit-furniture'
      || ['table', 'chair', 'bed', 'sofa', 'cabinet', 'shelf', 'book', 'decor', 'rug', 'floor', 'wall', 'door', 'pillar'].includes(item.cat),
  },
  {
    id: 'dining',
    label: '餐饮',
    match: (item) => item.pack === 'kaykit-restaurant'
      || ['food', 'tableware', 'cookware', 'appliance', 'container', 'condiment', 'counter', 'menu', 'kitchenware'].includes(item.cat),
  },
  {
    id: 'nature',
    label: '自然',
    match: (item) => item.pack === 'kenney-nature'
      || ['tree', 'plant', 'rock', 'nature', 'water', 'path', 'bridge', 'fence'].includes(item.cat),
  },
  {
    id: 'city',
    label: '城市',
    match: (item) => item.pack === 'kaykit-city'
      || ['building', 'road', 'vehicle', 'prop', 'crate', 'scene'].includes(item.cat),
  },
  {
    id: 'character',
    label: '角色',
    match: (item) => item.pack === 'kaykit-characters' || item.cat === 'character',
  },
  {
    id: 'light',
    label: '灯具',
    match: (item) => item.cat === 'light' || Boolean(item.lightSocket),
  },
];

const PLAN_FALLBACK_META = {
  'lakeside-cafe': { name: '湖畔咖啡馆', summary: '木栈露台、户外咖啡座、遮阳摊位、木栈道与招牌' },
  'forest-camp': { name: '森林营地', summary: '林间木屋、篝火火星、原木桌椅与夏夜萤火虫' },
  'night-street': { name: '街角夜摊', summary: '集市摊位、暖光灯串、霓虹招牌与夜宵餐桌' },
  'cozy-room': { name: '温馨室内', summary: '暖调室内家具、书柜餐桌、柔和灯具与陈设' },
};

const GENERATOR_PRESETS = [
  {
    id: 'path-stone',
    kind: 'path',
    kindTag: '路径',
    name: '石板路',
    blurb: '贴地自然石板小径',
    params: { style: 'stone', width: 1.4, spacing: 0.9, points: [[-4.5, 0], [0, 0.7], [4.5, 0]], drape: true, seed: 11 },
  },
  {
    id: 'path-lights',
    kind: 'path',
    kindTag: '路径',
    name: '暖光灯串',
    blurb: '悬垂暖光小灯泡（夜间自亮）',
    params: { style: 'string_lights', height: 2.8, spacing: 0.9, postEvery: 3, sag: 0.45, points: [[-5, 0], [0, 0.4], [5, 0]], drape: true, emit: '#ffcf86', seed: 17 },
  },
  {
    id: 'path-wood',
    kind: 'path',
    kindTag: '路径',
    name: '木栈道',
    blurb: '原木板铺装步道',
    params: { style: 'wood', width: 1.5, spacing: 0.55, points: [[-5, 0], [0, 0.5], [5, 0]], drape: true, seed: 23 },
  },
  {
    id: 'path-fence',
    kind: 'path',
    kindTag: '路径',
    name: '木篱笆',
    blurb: '双横杆木质围栏',
    params: { style: 'fence', height: 1.0, spacing: 0.9, postEvery: 2, points: [[-4.5, 0], [0, 0], [4.5, 0]], drape: true, seed: 31 },
  },
  {
    id: 'scatter-flowers',
    kind: 'scatter',
    kindTag: '群落',
    name: '野花草丛',
    blurb: '五色野花自然散布',
    params: { preset: 'flowers', radius: 5, count: 140, seed: 42, avoidPads: true },
  },
  {
    id: 'scatter-trees',
    kind: 'scatter',
    kindTag: '群落',
    name: '有机树林',
    blurb: '高低错落林木群落',
    params: { preset: 'trees', radius: 14, count: 28, seed: 77, avoidPads: true },
  },
  {
    id: 'scatter-grass',
    kind: 'scatter',
    kindTag: '群落',
    name: '风吹草海',
    blurb: '随风摇曳 GPU 草簇',
    params: { preset: 'grass', radius: 7, count: 280, seed: 53, avoidPads: true },
  },
  {
    id: 'arch-awning',
    kind: 'arch',
    kindTag: '建筑',
    name: '条纹遮阳亭',
    blurb: '户外条纹棚顶凉亭',
    params: { preset: 'awning', width: 4.4, depth: 3.4, height: 2.9, roofStyle: 'striped', litWindows: true, seed: 7 },
  },
  {
    id: 'arch-cabin',
    kind: 'arch',
    kindTag: '建筑',
    name: '暖窗小木屋',
    blurb: '坡顶木屋（夜间暖窗自亮）',
    params: { preset: 'cabin', width: 5.0, depth: 4.2, height: 3.1, roofStyle: 'pitched', litWindows: true, seed: 13 },
  },
  {
    id: 'sign-neon',
    kind: 'sign',
    kindTag: '招牌',
    name: '霓虹招牌',
    blurb: '双语发光灯牌（可改字）',
    params: { text: '深夜食堂\nNIGHT BISTRO', style: 'neon', width: 2.0, height: 0.95, color: '#ffcf70', bgColor: '#1b1724', emissive: true, postHeight: 1.5 },
  },
  {
    id: 'fx-campfire',
    kind: 'fx',
    kindTag: '特效',
    name: '篝火火星',
    blurb: '上升暖橘火星粒子',
    params: { preset: 'campfire', radius: 0.9, height: 2.4, count: 140, intensity: 1.2, seed: 19 },
  },
  {
    id: 'fx-fireflies',
    kind: 'fx',
    kindTag: '特效',
    name: '夏夜萤火虫',
    blurb: '轻盈漂浮暖黄光点',
    params: { preset: 'fireflies', radius: 4.5, height: 2.8, count: 120, intensity: 1.1, seed: 29 },
  },
];

function packBadge(pack = '') {
  if (pack.startsWith('kaykit')) return 'KayKit';
  if (pack.startsWith('kenney')) return 'Kenney';
  return pack ? pack.slice(0, 10) : 'CC0';
}

function primaryNameOf(item) {
  const aliases = Array.isArray(item.alias) ? item.alias : [];
  const zh = aliases.find((a) => /[\u4e00-\u9fff]/.test(String(a)));
  if (zh) return String(zh);
  if (aliases[0]) return String(aliases[0]);
  return String(item.id || '').split('/').pop().replace(/_/g, ' ');
}

function secondaryNameOf(item, primary) {
  const slug = String(item.id || '').split('/').pop().replace(/_/g, ' ');
  const aliases = Array.isArray(item.alias) ? item.alias : [];
  const en = aliases.find((a) => !/[\u4e00-\u9fff]/.test(String(a)) && a !== primary);
  return en && en.toLowerCase() !== slug.toLowerCase() ? `${en} · ${slug}` : slug;
}

function fmtDim(v) {
  if (!Number.isFinite(v)) return '0';
  return v >= 10 ? v.toFixed(0) : (v >= 1 ? v.toFixed(1) : v.toFixed(2));
}

function formatSize(size) {
  if (!Array.isArray(size) || size.length < 3) return '';
  return `${fmtDim(size[0])}×${fmtDim(size[1])}×${fmtDim(size[2])}m`;
}

function buildSearchHaystack(item) {
  return [
    item.id,
    item.cat,
    item.pack,
    item.variantGroup,
    ...(Array.isArray(item.alias) ? item.alias : []),
    ...(Array.isArray(item.tags) ? item.tags : []),
  ].filter(Boolean).join(' ').toLowerCase();
}

export function mountStudioDrawer({
  api,
  sceneId,
  newNodeId,
  getPlacementPoint,
  send,
  pull,
  select,
  frameHero,
  openInspector,
  openMaterialsLibrary,
  getSelectedNode,
  showToast,
  showBanner,
  onOpenChange,
}) {
  const drawer = $('studio');
  const tabs = [...drawer.querySelectorAll('#studio-tabs [role="tab"]')];
  const panes = {
    assets: $('studio-pane-assets'),
    compose: $('studio-pane-compose'),
    materials: $('material-library'),
  };

  let currentTab = 'assets';
  let catalogItems = null;
  let catalogLoading = false;
  let plansData = null;
  let plansLoading = false;
  let activeCat = 'all';
  let query = '';
  let visibleLimit = PAGE_SIZE;

  function syncSelection() {
    const hint = $('material-hint');
    if (!hint) return;
    const node = getSelectedNode?.();
    if (!node) {
      hint.textContent = '先点中场景里的物体，再点材质即可替换';
      hint.dataset.state = 'idle';
    } else {
      hint.textContent = `点击材质将应用到「${node.name || node.kind}」`;
      hint.dataset.state = 'ready';
    }
  }

  function setTab(nextTab, { focusTab = false } = {}) {
    if (!panes[nextTab]) return;
    currentTab = nextTab;
    for (const btn of tabs) {
      const active = btn.dataset.tab === nextTab;
      btn.setAttribute('aria-selected', String(active));
      btn.tabIndex = active ? 0 : -1;
      if (active && focusTab) btn.focus();
    }
    for (const [key, pane] of Object.entries(panes)) {
      pane.hidden = key !== nextTab;
    }
    if (nextTab === 'assets') ensureCatalog();
    else if (nextTab === 'compose') ensurePlans();
    else if (nextTab === 'materials') {
      syncSelection();
      openMaterialsLibrary?.();
    }
  }

  // Tab keyboard navigation (ARIA tablist pattern)
  for (const [idx, btn] of tabs.entries()) {
    btn.addEventListener('click', () => setTab(btn.dataset.tab));
    btn.addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      let nextIdx = idx;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = tabs.length - 1;
      setTab(tabs[nextIdx].dataset.tab, { focusTab: true });
    });
  }

  // ---------- Tab 1: 455 CC0 Asset Catalog ----------
  const searchInput = $('asset-search');
  const catsRail = $('asset-cats');
  const countEl = $('asset-count');
  const listEl = $('asset-list');
  const moreBtn = $('asset-more');

  function renderCategoryChips() {
    catsRail.replaceChildren();
    for (const cat of CATEGORY_DEFS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.dataset.cat = cat.id;
      btn.setAttribute('aria-pressed', String(cat.id === activeCat));
      const count = catalogItems ? catalogItems.filter(cat.match).length : null;
      btn.textContent = count !== null && cat.id !== 'all' ? `${cat.label} ${count}` : cat.label;
      btn.addEventListener('click', () => {
        activeCat = cat.id;
        visibleLimit = PAGE_SIZE;
        for (const c of catsRail.querySelectorAll('.chip')) {
          c.setAttribute('aria-pressed', String(c.dataset.cat === activeCat));
        }
        renderCatalogList();
      });
      catsRail.append(btn);
    }
  }

  function filteredCatalog() {
    if (!catalogItems) return [];
    const catDef = CATEGORY_DEFS.find((c) => c.id === activeCat) || CATEGORY_DEFS[0];
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return catalogItems.filter((item) => {
      if (!catDef.match(item)) return false;
      if (!terms.length) return true;
      return terms.every((t) => item._haystack.includes(t));
    });
  }

  async function placeCatalogItem(item) {
    const pos = getPlacementPoint();
    const label = item._primary;
    const node = {
      id: newNodeId(),
      kind: 'asset',
      name: label,
      parent: null,
      transform: { p: pos, r: [0, 0, 0], s: [1, 1, 1] },
      params: { asset: item.id },
      overrides: {},
    };
    const res = await send(`放置 ${label}`, [{ op: 'add', node }]);
    if (!res) return;
    select(node.id);
    showToast('已放置', `「${label}」已落位 · Ctrl+Z 可撤回`, 'done');
  }

  function renderCatalogList() {
    listEl.replaceChildren();
    if (!catalogItems) return;
    const matches = filteredCatalog();
    const total = catalogItems.length;
    const shown = matches.slice(0, visibleLimit);

    countEl.textContent = matches.length === total
      ? `共 ${total} 件 CC0 资产 · 点击即落位`
      : `找到 ${matches.length} / ${total} 件 · 点击即落位`;

    if (!shown.length) {
      const empty = document.createElement('div');
      empty.className = 'studio-empty';
      empty.textContent = '没有匹配的资产，换个关键词或切换分类试试。';
      listEl.append(empty);
      moreBtn.hidden = true;
      return;
    }

    const frag = document.createDocumentFragment();
    for (const item of shown) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'asset-row';
      btn.title = `${item._primary} (${item.id})\n点击放置在当前落点`;

      const main = document.createElement('span');
      main.className = 'asset-main';
      const titleRow = document.createElement('span');
      titleRow.className = 'asset-title';
      titleRow.textContent = item._primary;
      if (item.lightSocket) {
        const lamp = document.createElement('span');
        lamp.className = 'lamp-dot';
        lamp.title = '含夜灯光源';
        lamp.setAttribute('aria-label', '含夜灯光源');
        titleRow.append(lamp);
      }
      const sub = document.createElement('span');
      sub.className = 'asset-sub';
      sub.textContent = item._secondary;
      main.append(titleRow, sub);

      const meta = document.createElement('span');
      meta.className = 'asset-meta';
      const pack = document.createElement('span');
      pack.className = 'pack-tag';
      pack.textContent = item._packBadge;
      const dims = document.createElement('span');
      dims.className = 'dim-tag';
      dims.textContent = item._dims;
      meta.append(pack, dims);

      btn.append(main, meta);
      btn.addEventListener('click', () => placeCatalogItem(item));
      frag.append(btn);
    }
    listEl.append(frag);

    const remaining = matches.length - shown.length;
    moreBtn.hidden = remaining <= 0;
    if (remaining > 0) {
      moreBtn.textContent = `显示更多（剩余 ${remaining} 件）`;
    }
  }

  async function ensureCatalog() {
    if (catalogItems || catalogLoading) return;
    catalogLoading = true;
    countEl.textContent = '正在加载资产目录…';
    try {
      const res = await api.catalog();
      if (!res.ok || !Array.isArray(res.data?.items)) {
        throw new Error(res.data?.error || `HTTP ${res.status}`);
      }
      catalogItems = res.data.items.map((item) => {
        const primary = primaryNameOf(item);
        return {
          ...item,
          _primary: primary,
          _secondary: secondaryNameOf(item, primary),
          _packBadge: packBadge(item.pack),
          _dims: formatSize(item.size),
          _haystack: buildSearchHaystack(item),
        };
      });
      searchInput.placeholder = `搜索 ${catalogItems.length} 件资产：桌 / 树 / 灯 / knight…`;
      renderCategoryChips();
      renderCatalogList();
    } catch (err) {
      countEl.textContent = '资产目录暂时不可用';
      listEl.replaceChildren();
      const empty = document.createElement('div');
      empty.className = 'studio-empty';
      const msg = document.createElement('p');
      msg.textContent = `无法读取资产目录（${err.message}）。`;
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'ghost';
      retry.textContent = '重试加载';
      retry.addEventListener('click', () => { catalogItems = null; ensureCatalog(); });
      empty.append(msg, retry);
      listEl.append(empty);
    } finally {
      catalogLoading = false;
    }
  }

  searchInput.addEventListener('input', () => {
    query = searchInput.value;
    visibleLimit = PAGE_SIZE;
    renderCatalogList();
  });
  moreBtn.addEventListener('click', () => {
    visibleLimit += PAGE_SIZE;
    renderCatalogList();
  });
  renderCategoryChips();

  // ---------- Tab 2: Starter Plans + 5 Procedural Generators ----------
  const planListEl = $('plan-list');
  const genGridEl = $('gen-presets');

  async function applyStarterPlan(plan, triggerBtn) {
    const prevText = triggerBtn.textContent;
    triggerBtn.disabled = true;
    triggerBtn.textContent = '落位中…';
    try {
      const res = await api.applyPlan({ sceneId, planId: plan.id });
      if (!res.ok) {
        showBanner(`套用配方失败：${res.data?.error || res.status}`);
        return;
      }
      const placedRaw = res.data?.placed;
      const droppedRaw = res.data?.dropped;
      const count = Array.isArray(placedRaw) ? placedRaw.length : (Number.isFinite(placedRaw) ? placedRaw : 0);
      const dropped = Array.isArray(droppedRaw) ? droppedRaw.length : (Number.isFinite(droppedRaw) ? droppedRaw : 0);
      const title = plan.name || PLAN_FALLBACK_META[plan.id]?.name || plan.id;
      if (count === 0) {
        await pull();
        showBanner(`未能落位「${title}」${dropped > 0 ? `（跳过 ${dropped} 件）` : ''}：当前区域空间不足或地面高度不匹配。`);
        showToast('未能落位', `「${title}」未放置任何物件${dropped > 0 ? `（跳过 ${dropped} 件）` : ''}`, 'failed', 5500);
        return;
      }
      await pull();
      frameHero();
      if (dropped > 0) {
        showToast('部分落位', `已落位 ${count} 件，跳过 ${dropped} 件（Ctrl+Z 可一键撤回）`, 'info', 5500);
      } else {
        showToast('配方已套用', `已落位 ${count} 件（Ctrl+Z 可一键撤回）`, 'done');
      }
    } catch (err) {
      showBanner(`套用配方失败：${err.message}`);
    } finally {
      triggerBtn.disabled = false;
      triggerBtn.textContent = prevText;
    }
  }

  function renderPlans(plans) {
    planListEl.replaceChildren();
    if (!plans.length) {
      const empty = document.createElement('div');
      empty.className = 'studio-empty';
      empty.textContent = '暂无可用场景配方。';
      planListEl.append(empty);
      return;
    }
    for (const plan of plans) {
      const fb = PLAN_FALLBACK_META[plan.id] || {};
      const title = plan.name || fb.name || plan.id;
      const summary = plan.summary || fb.summary || `${plan.itemCount ?? '?'} 件组合场景`;
      const countLabel = Number.isFinite(plan.itemCount) ? `${plan.itemCount} 件` : '';

      const row = document.createElement('div');
      row.className = 'plan-row';

      const info = document.createElement('div');
      info.className = 'plan-info';
      const head = document.createElement('div');
      head.className = 'plan-head';
      const nameEl = document.createElement('span');
      nameEl.className = 'plan-name';
      nameEl.textContent = title;
      head.append(nameEl);
      if (countLabel) {
        const badge = document.createElement('span');
        badge.className = 'dim-tag';
        badge.textContent = countLabel;
        head.append(badge);
      }
      const desc = document.createElement('div');
      desc.className = 'plan-desc';
      desc.textContent = summary;
      info.append(head, desc);

      const applyBtn = document.createElement('button');
      applyBtn.type = 'button';
      applyBtn.className = 'plan-apply';
      applyBtn.textContent = '套用';
      applyBtn.setAttribute('aria-label', `套用「${title}」场景配方`);
      applyBtn.addEventListener('click', () => applyStarterPlan(plan, applyBtn));

      row.append(info, applyBtn);
      planListEl.append(row);
    }
  }

  async function ensurePlans() {
    if (plansData || plansLoading) return;
    plansLoading = true;
    planListEl.replaceChildren(Object.assign(document.createElement('div'), { className: 'studio-empty', textContent: '正在加载场景配方…' }));
    try {
      const res = await api.plans();
      if (!res.ok || !Array.isArray(res.data?.plans)) {
        throw new Error(res.data?.error || `HTTP ${res.status}`);
      }
      plansData = res.data.plans;
      renderPlans(plansData);
    } catch (err) {
      planListEl.replaceChildren();
      const empty = document.createElement('div');
      empty.className = 'studio-empty';
      const msg = document.createElement('p');
      msg.textContent = `暂时无法加载场景配方（${err.message}）。`;
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'ghost';
      retry.textContent = '重试';
      retry.addEventListener('click', () => { plansData = null; ensurePlans(); });
      empty.append(msg, retry);
      planListEl.append(empty);
    } finally {
      plansLoading = false;
    }
  }

  async function placeGeneratorPreset(preset) {
    const pos = getPlacementPoint();
    const node = {
      id: newNodeId(),
      kind: preset.kind,
      name: preset.name,
      parent: null,
      transform: { p: pos, r: [0, 0, 0], s: [1, 1, 1] },
      params: structuredClone(preset.params),
      overrides: {},
    };
    const res = await send(`生成 ${preset.name}`, [{ op: 'add', node }]);
    if (!res) return;
    select(node.id);
    openInspector?.();
    showToast('已生成', `「${preset.name}」已落位，右侧可实时细调`, 'done');
  }

  function renderGeneratorPresets() {
    genGridEl.replaceChildren();
    for (const preset of GENERATOR_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'gen-btn';
      btn.title = `${preset.name}（${preset.kind}）· ${preset.blurb}`;

      const top = document.createElement('span');
      top.className = 'gen-top';
      const name = document.createElement('span');
      name.className = 'gen-name';
      name.textContent = preset.name;
      const tag = document.createElement('span');
      tag.className = 'pack-tag';
      tag.textContent = preset.kindTag;
      top.append(name, tag);

      const blurb = document.createElement('span');
      blurb.className = 'gen-blurb';
      blurb.textContent = preset.blurb;

      btn.append(top, blurb);
      btn.addEventListener('click', () => placeGeneratorPreset(preset));
      genGridEl.append(btn);
    }
  }
  renderGeneratorPresets();

  // ---------- Drawer Open / Close / Toggle ----------
  function open(tab = null) {
    drawer.hidden = false;
    onOpenChange?.(true);
    setTab(tab || currentTab);
    if ((tab || currentTab) === 'assets') searchInput.focus();
    else drawer.querySelector('#studio-tabs [aria-selected="true"]')?.focus();
  }

  function close() {
    if (drawer.hidden) return;
    drawer.hidden = true;
    onOpenChange?.(false);
  }

  function toggle(tab = null) {
    if (drawer.hidden) {
      open(tab || currentTab);
      return true;
    }
    if (tab && tab !== currentTab) {
      setTab(tab);
      return true;
    }
    close();
    return false;
  }

  return {
    open,
    close,
    toggle,
    setTab,
    syncSelection,
    isOpen: () => !drawer.hidden,
    activeTab: () => currentTab,
  };
}
