// Upgraded Right Inspector (#tune): Environment & Look + 5 Generator Editors + Terrain Pad Surface + Emit & Motion.
import { loadKind, paramDefaults, DEFAULT_OVERRIDES, applyOverrides } from '../runtime.js';
import { FX_DEFAULTS } from '../objects/generators-core.js';
import { WEATHER_UNIFORMS } from '../render/weather-uniforms.js';
import { showMapCards } from '../kit-controls.js';

const $ = (id) => document.getElementById(id);

const TIME_PRESETS = [
  { label: '清晨 07:00', value: 7.0 },
  { label: '正午 12:30', value: 12.5 },
  { label: '黄昏 17:45', value: 17.75 },
  { label: '深夜 22:30', value: 22.5 },
];

const WEATHER_PRESETS = [
  ['clear', '晴'],
  ['cloudy', '多云'],
  ['rain', '雨'],
  ['snow', '雪'],
  ['fog', '雾'],
];

// All look presets strictly pass server/lib/scene.mjs lookFields validation
// (preset in natural|warm|cool|cinematic|stylized; 黑白 uses cinematic + low saturation).
const LOOK_CHIPS = [
  { id: 'natural', label: '自然', apply: (outline) => ({ preset: 'natural', outline }) },
  { id: 'cinematic', label: '电影', apply: (outline) => ({ preset: 'cinematic', outline }) },
  { id: 'warm', label: '暖调', apply: (outline) => ({ preset: 'warm', outline }) },
  { id: 'cool', label: '清冷', apply: (outline) => ({ preset: 'cool', outline }) },
  { id: 'noir', label: '黑白', apply: (outline) => ({ preset: 'cinematic', saturation: 0.12, contrast: 1.22, vignette: 0.32, outline }) },
];

const MOTION_OPTIONS = [
  ['none', '无'],
  ['float', '漂浮 float'],
  ['spin', '自转 spin'],
  ['sway', '摇摆 sway'],
  ['breathe', '呼吸 breathe'],
  ['orbit', '环绕 orbit'],
];

const SURFACE_OPTIONS = [
  ['lawn', '草坪 lawn'],
  ['stone', '石板 stone'],
  ['wood', '木栈 wood'],
  ['gravel', '碎石 gravel'],
  ['sand', '沙地 sand'],
];

const OV_FIELDS = [
  { key: 'tint', label: '色调', type: 'color' },
  { key: 'brightness', label: '亮度倍率', type: 'number', min: 0, max: 3, step: 0.01 },
  { key: 'roughnessMul', label: '粗糙度倍率', type: 'number', min: 0, max: 2, step: 0.01 },
  { key: 'metalnessMul', label: '金属度倍率', type: 'number', min: 0, max: 2, step: 0.01 },
  { key: 'visible', label: '显示', type: 'bool' },
];

function setPath(obj, path, v) {
  const ks = path.split('.');
  let o = obj;
  for (const k of ks.slice(0, -1)) o = o[k] ??= {};
  o[ks.at(-1)] = v;
}

function activeLookId(look) {
  if (!look || typeof look !== 'object') return 'natural';
  if (Number.isFinite(look.saturation) && look.saturation <= 0.2) return 'noir';
  return ['natural', 'cinematic', 'warm', 'cool'].includes(look.preset) ? look.preset : 'natural';
}

function formatHour(v) {
  if (!Number.isFinite(v) || v < 0) return '手调';
  const totalMin = Math.round(v * 60);
  const hh = Math.floor(totalMin / 60) % 24;
  const mm = totalMin % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function groupTitle(t) {
  const d = document.createElement('div');
  d.className = 'group-title';
  d.textContent = t;
  return d;
}

function ghostBtn(text, fn, cls = 'ghost') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = text;
  b.addEventListener('click', fn);
  return b;
}

function chipRow(items, activeVal, onSelect) {
  const wrap = document.createElement('div');
  wrap.className = 'chip-grid';
  for (const [val, label] of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.dataset.val = String(val);
    b.textContent = label;
    b.setAttribute('aria-pressed', String(val === activeVal));
    b.addEventListener('click', () => {
      for (const el of wrap.querySelectorAll('.chip')) {
        el.setAttribute('aria-pressed', String(el === b));
      }
      onSelect(val);
    });
    wrap.append(b);
  }
  return wrap;
}

function collapsible(title, children, open = false) {
  const details = document.createElement('details');
  details.className = 'ins-fold';
  details.open = open;
  const sum = document.createElement('summary');
  sum.textContent = title;
  details.append(sum, ...children);
  return details;
}

export function createInspector({
  runtime,
  env,
  quality,
  fixedKinds,
  getCurrent,
  getSelected,
  getSelectedPart,
  getHit,
  isMarkerVisible,
  partLabel,
  send,
  addAtHit,
  stampAtHit,
  openStudio,
  showBanner,
  onWishSchema,
}) {
  let inspectorVersion = 0;

  function fieldFor(p, value, onChange) {
    const wrap = document.createElement('div');
    wrap.className = 'field';
    const id = `f_${p.key.replace(/\W/g, '_')}_${Math.random().toString(36).slice(2, 6)}`;
    const label = document.createElement('label');
    label.htmlFor = id;
    label.textContent = p.label;
    const out = document.createElement('output');
    let input;

    if (p.type === 'color') {
      input = Object.assign(document.createElement('input'), { type: 'color', value: value || '#ffffff' });
      out.textContent = input.value;
      input.addEventListener('input', () => { out.textContent = input.value; onChange(input.value, false); });
      input.addEventListener('change', () => onChange(input.value, true));
    } else if (p.type === 'number') {
      const numVal = Number.isFinite(Number(value)) ? Number(value) : (p.min ?? 0);
      const format = p.format || ((v) => (p.step && p.step >= 1 ? String(Math.round(v)) : Number(v).toFixed(2)));
      input = Object.assign(document.createElement('input'), { type: 'range', min: p.min, max: p.max, step: p.step, value: numVal });
      out.textContent = format(Number(input.value));
      input.addEventListener('input', () => {
        const n = Number(input.value);
        out.textContent = format(n);
        onChange(n, false);
      });
      input.addEventListener('change', () => onChange(Number(input.value), true));
    } else if (p.type === 'select') {
      input = document.createElement('select');
      for (const [v, t] of p.options) {
        input.append(Object.assign(document.createElement('option'), { value: v, textContent: t, selected: v === value }));
      }
      input.addEventListener('change', () => onChange(input.value, true));
    } else if (p.type === 'bool') {
      input = Object.assign(document.createElement('input'), { type: 'checkbox', checked: value !== false });
      input.addEventListener('change', () => onChange(input.checked, true));
    } else if (p.type === 'textarea') {
      wrap.classList.add('field-stack');
      input = Object.assign(document.createElement('textarea'), { rows: p.rows || 2, value: value ?? '', placeholder: p.placeholder || '' });
      input.addEventListener('change', () => onChange(input.value, true));
    } else if (p.type === 'vec3') {
      input = Object.assign(document.createElement('input'), { type: 'text', value: (value || []).join(' ') });
      input.addEventListener('change', () => {
        const v = input.value.trim().split(/[\s,，]+/).map(Number);
        if (v.length === 3 && v.every((x) => Number.isFinite(x) && x >= p.min && x <= p.max)) onChange(v, true);
        else { input.value = (value || []).join(' '); showBanner(`${p.label} 要三个 ${p.min}–${p.max} 之间的数，用空格隔开`); }
      });
    } else {
      input = Object.assign(document.createElement('input'), { type: 'text', value: value ?? '' });
      input.addEventListener('change', () => onChange(input.value.trim(), true));
    }
    input.id = id;
    wrap.append(label, input, out);
    return wrap;
  }

  async function edit(node, path, value, commit, label) {
    const current = getCurrent();
    setPath(node, path, value);
    const rec = runtime.nodes.get(node.id);
    if (rec && path.startsWith('overrides.')) {
      applyOverrides(rec.content, { ...DEFAULT_OVERRIDES, ...node.overrides }, () => runtime.kit);
    } else if (path.startsWith('params.') && current) {
      await runtime.apply(current);
    }
    if (commit) await send(`调 ${node.name || node.kind} ${label}`, [{ op: 'set', id: node.id, path, value }]);
  }

  function placeRow(node = null) {
    const wrap = document.createElement('div');
    const add = document.createElement('div');
    add.className = 'row';
    add.append(
      ghostBtn('放方块', () => addAtHit('box', '方块')),
      ghostBtn('放灯', () => addAtHit('lamp', '灯')),
      ghostBtn('造物库…', () => openStudio?.('assets')),
    );
    wrap.append(add);
    if (node?.kind === 'terrain' && getHit() && isMarkerVisible()) {
      const brush = document.createElement('div');
      brush.className = 'row';
      brush.append(
        ghostBtn('这里抬高', () => stampAtHit(node, 'raise', 35, 15)),
        ghostBtn('这里压低', () => stampAtHit(node, 'lower', 35, 12)),
        ghostBtn('这里整平', () => stampAtHit(node, 'flat', 25)),
      );
      wrap.append(brush);
    }
    return wrap;
  }

  // ---------- Environment Mode ----------
  function renderEnv(body, current) {
    const e = current.env || (current.env = {});

    async function applyEnvField(path, label, value, commit = true) {
      setPath(e, path, value);
      env.apply(e);
      if (Number.isFinite(e.wind)) WEATHER_UNIFORMS.uWindStrength.value = e.wind;
      if (commit) await send(`调 ${label}`, [{ op: 'env', path, value }]);
    }

    // 1. Time-of-Day quick chips + 24h slider
    body.append(groupTitle('时刻与天光'));
    const curTime = Number.isFinite(e.time) ? e.time : -1;
    const matchedTime = TIME_PRESETS.find((t) => curTime >= 0 && Math.abs(curTime - t.value) < 0.4)?.value ?? null;
    const timeChips = chipRow(
      TIME_PRESETS.map((t) => [t.value, t.label]),
      matchedTime,
      async (val) => {
        if (timeSliderEl) {
          timeSliderEl.value = String(val);
          timeOutEl.textContent = formatHour(val);
        }
        await applyEnvField('time', '时刻', val, true);
      },
    );
    timeChips.classList.add('cols-2');
    const timeField = fieldFor(
      { key: 'time', label: '时刻 24h', type: 'number', min: -1, max: 24, step: 0.25, format: formatHour },
      curTime,
      async (v, commit) => {
        for (const c of timeChips.querySelectorAll('.chip')) {
          c.setAttribute('aria-pressed', String(v >= 0 && Math.abs(v - Number(c.dataset.val)) < 0.4));
        }
        await applyEnvField('time', '时刻', v, commit);
      },
    );
    const timeSliderEl = timeField.querySelector('input');
    const timeOutEl = timeField.querySelector('output');
    body.append(timeChips, timeField);

    // 2. Weather quick chips
    body.append(groupTitle('天气'));
    const curWeather = e.weather || 'clear';
    body.append(chipRow(WEATHER_PRESETS, curWeather, (val) => applyEnvField('weather', '天气', val, true)));

    // 3. Look preset + Toon outline toggle
    body.append(groupTitle('画面风格'));
    const curLook = e.look || {};
    const curLookId = activeLookId(curLook);
    const curOutline = Boolean(curLook.outline);

    const lookChips = chipRow(
      LOOK_CHIPS.map((c) => [c.id, c.label]),
      curLookId,
      async (id) => {
        const def = LOOK_CHIPS.find((c) => c.id === id) || LOOK_CHIPS[0];
        const nextLook = def.apply(Boolean(e.look?.outline));
        e.look = nextLook;
        env.apply(e);
        await send(`画面风格·${def.label}`, [{ op: 'env', path: 'look', value: nextLook }]);
      },
    );
    body.append(lookChips);

    const tier = quality?.getQuality?.().active;
    const outlineLabel = tier === 'high' ? '卡通描边' : '卡通描边（高画质生效）';
    const outlineField = fieldFor(
      { key: 'look-outline', label: outlineLabel, type: 'bool' },
      curOutline,
      async (checked) => {
        const nextLook = { ...(e.look || { preset: 'natural' }), outline: checked };
        e.look = nextLook;
        env.apply(e);
        await send(checked ? '开启卡通描边' : '关闭卡通描边', [{ op: 'env', path: 'look', value: nextLook }]);
      },
    );
    body.append(outlineField);

    // 4. Core sliders: exposure, wind, fog
    body.append(groupTitle('大气与曝光'));
    body.append(
      fieldFor({ key: 'exposure', label: '曝光', type: 'number', min: 0.2, max: 3, step: 0.01 }, e.exposure ?? 1.0,
        (v, commit) => applyEnvField('exposure', '曝光', v, commit)),
      fieldFor({ key: 'wind', label: '风力', type: 'number', min: 0, max: 2, step: 0.05 }, Number.isFinite(e.wind) ? e.wind : WEATHER_UNIFORMS.uWindStrength.value,
        async (v, commit) => {
          e.wind = v;
          WEATHER_UNIFORMS.uWindStrength.value = v;
          if (commit) await send('调风力', [{ op: 'env', path: 'wind', value: v }]);
        }),
      fieldFor({ key: 'fog.near', label: '雾起始（米）', type: 'number', min: 0, max: 1500, step: 1 }, e.fog?.near ?? 30,
        (v, commit) => applyEnvField('fog.near', '雾起始', v, commit)),
      fieldFor({ key: 'fog.far', label: '雾全浓（米）', type: 'number', min: 1, max: 4000, step: 1 }, e.fog?.far ?? 120,
        (v, commit) => applyEnvField('fog.far', '雾全浓', v, commit)),
    );

    // 5. Collapsible advanced sky/sun color controls
    const advControls = [
      ['sky', '天色', 'color', e.sky || '#9fb4c8'],
      ['ground', '地面反光色', 'color', e.ground || '#6f7468'],
      ['sun.color', '日光色', 'color', e.sun?.color || '#fff3e0'],
      ['sun.intensity', '日光强度', 'number', e.sun?.intensity ?? 2.2, 0, 8, 0.05],
      ['ambient', '天光强度', 'number', e.ambient ?? 0.55, 0, 3, 0.01],
    ].map(([path, label, type, value, min, max, step]) =>
      fieldFor({ key: path, label, type, min, max, step }, value, (v, commit) => applyEnvField(path, label, v, commit)));
    body.append(collapsible('高级天光色板', advControls, false));

    body.append(groupTitle('快捷摆放'), placeRow());
  }

  // ---------- 5 Generator Tailored Editors ----------
  function seedRow(node, params, rerollLabel = '换一批') {
    const wrap = document.createElement('div');
    wrap.className = 'seed-row';
    const f = fieldFor(
      { key: 'seed', label: '随机种子', type: 'number', min: 1, max: 9999, step: 1 },
      params.seed ?? 1,
      (v, commit) => edit(node, 'params.seed', Math.round(v), commit, '种子'),
    );
    const btn = ghostBtn(rerollLabel, async () => {
      const nextSeed = 1 + Math.floor(Math.random() * 9998);
      const inp = f.querySelector('input');
      const out = f.querySelector('output');
      if (inp) inp.value = String(nextSeed);
      if (out) out.textContent = String(nextSeed);
      await edit(node, 'params.seed', nextSeed, true, '种子');
    });
    btn.className = 'ghost seed-reroll';
    wrap.append(f, btn);
    return wrap;
  }

  function renderGeneratorEditor(body, node, mod, params) {
    const byKey = new Map((mod.PARAMS || []).map((p) => [p.key, p]));
    const numField = (key, labelOverride) => {
      const p = byKey.get(key);
      if (!p) return null;
      return fieldFor(
        { ...p, label: labelOverride || p.label },
        params[key],
        (v, commit) => edit(node, `params.${key}`, p.step === 1 ? Math.round(v) : v, commit, labelOverride || p.label),
      );
    };

    if (node.kind === 'sign') {
      body.append(groupTitle('招牌内容与样式'));
      body.append(
        fieldFor(
          { key: 'text', label: '招牌文字（换行分两行）', type: 'textarea', rows: 2, placeholder: '湖畔咖啡\nLAKESIDE CAFE' },
          params.text || '',
          (v, commit) => commit && edit(node, 'params.text', v, true, '招牌文字'),
        ),
        chipRow(byKey.get('style').options, params.style, (v) => edit(node, 'params.style', v, true, '样式')),
        fieldFor({ key: 'color', label: '字色', type: 'color' }, params.color, (v, commit) => edit(node, 'params.color', v, commit, '字色')),
        fieldFor({ key: 'bgColor', label: '底色', type: 'color' }, params.bgColor, (v, commit) => edit(node, 'params.bgColor', v, commit, '底色')),
        fieldFor({ key: 'emissive', label: '自发光', type: 'bool' }, params.emissive, (v) => edit(node, 'params.emissive', v, true, '发光')),
        numField('width', '宽（米）'),
        numField('height', '高（米）'),
        numField('postHeight', '立柱高'),
      );
      return true;
    }

    if (node.kind === 'arch') {
      body.append(groupTitle('建筑结构'));
      body.append(
        chipRow(byKey.get('preset').options, params.preset, (v) => edit(node, 'params.preset', v, true, '建筑类型')),
        numField('width', '宽（米）'),
        numField('depth', '深（米）'),
        numField('height', '高（米）'),
      );
      if (params.preset !== 'deck') {
        body.append(
          groupTitle('屋顶与夜窗'),
          chipRow(byKey.get('roofStyle').options, params.roofStyle, (v) => edit(node, 'params.roofStyle', v, true, '屋顶')),
          fieldFor({ key: 'litWindows', label: '夜间暖窗', type: 'bool' }, params.litWindows, (v) => edit(node, 'params.litWindows', v, true, '夜间暖窗')),
        );
      }
      return true;
    }

    if (node.kind === 'path') {
      body.append(groupTitle('路径样式与尺寸'));
      body.append(
        chipRow(byKey.get('style').options, params.style, (v) => edit(node, 'params.style', v, true, '样式')),
        numField('width', '宽度（米）'),
        numField('spacing', '间距（米）'),
      );
      if (params.style === 'fence' || params.style === 'string_lights') {
        body.append(numField('height', '高度（米）'), numField('postEvery', '立柱间隔'));
      }
      if (params.style === 'string_lights') {
        body.append(
          numField('sag', '下垂弧度'),
          fieldFor({ key: 'emit', label: '灯光色', type: 'color' }, params.emit, (v, commit) => edit(node, 'params.emit', v, commit, '灯光色')),
        );
      } else {
        body.append(fieldFor({ key: 'color', label: '主色', type: 'color' }, params.color, (v, commit) => edit(node, 'params.color', v, commit, '主色')));
      }
      body.append(
        fieldFor({ key: 'drape', label: '自动贴地', type: 'bool' }, params.drape, (v) => edit(node, 'params.drape', v, true, '贴地')),
        seedRow(node, params, '随机微调'),
      );
      return true;
    }

    if (node.kind === 'scatter') {
      body.append(groupTitle('自然群落撒播'));
      body.append(
        chipRow(byKey.get('preset').options, params.preset, (v) => edit(node, 'params.preset', v, true, '群落类型')),
        numField('count', '数量'),
        numField('radius', '散布半径'),
        seedRow(node, params, '换一批'),
        collapsible('坡度与避让', [
          numField('minSlope', '最小坡度'),
          numField('maxSlope', '最大坡度'),
          fieldFor({ key: 'avoidPads', label: '避让地基', type: 'bool' }, params.avoidPads, (v) => edit(node, 'params.avoidPads', v, true, '避让地基')),
        ], false),
      );
      return true;
    }

    if (node.kind === 'fx') {
      body.append(groupTitle('粒子特效'));
      const defaultHex = FX_DEFAULTS[params.preset]?.color || '#ffe47a';
      const activeColor = params.color && /^#[0-9a-f]{6}$/i.test(params.color.trim()) ? params.color.trim() : defaultHex;
      const colorWrap = document.createElement('div');
      colorWrap.className = 'seed-row';
      const colorField = fieldFor(
        { key: 'fx-color', label: '粒子颜色', type: 'color' },
        activeColor,
        (v, commit) => edit(node, 'params.color', v, commit, '颜色'),
      );
      const resetColorBtn = ghostBtn('默认色', async () => {
        const inp = colorField.querySelector('input');
        const out = colorField.querySelector('output');
        if (inp) inp.value = defaultHex;
        if (out) out.textContent = defaultHex;
        await edit(node, 'params.color', '', true, '颜色');
      });
      resetColorBtn.className = 'ghost seed-reroll';
      colorWrap.append(colorField, resetColorBtn);

      body.append(
        chipRow(byKey.get('preset').options, params.preset, (v) => edit(node, 'params.preset', v, true, '特效预设')),
        numField('count', '粒子数'),
        numField('radius', '范围半径'),
        numField('height', '飘散高度'),
        numField('intensity', '亮度强度'),
        colorWrap,
        seedRow(node, params, '换一批'),
      );
      return true;
    }

    return false;
  }

  // ---------- Terrain Quick Look + Pad Surface Editor ----------
  function renderTerrainEditor(body, node, mod, params) {
    const byKey = new Map((mod.PARAMS || []).map((p) => [p.key, p]));
    const quickKeys = ['water', 'grass', 'snowLine', 'leaf', 'sea'];
    body.append(groupTitle('地形实时外观'));
    for (const key of quickKeys) {
      const p = byKey.get(key);
      if (!p) continue;
      body.append(fieldFor(p, params[key], (v, commit) => edit(node, `params.${key}`, v, commit, p.label)));
    }

    // Pad surface selector
    body.append(groupTitle('地基铺装材质'));
    const pads = Array.isArray(node.params?.pads) ? node.params.pads : [];
    if (!pads.length) {
      const empty = document.createElement('p');
      empty.className = 'meta';
      empty.textContent = '当前地形暂无地基区域。';
      body.append(empty);
    } else {
      const padBox = document.createElement('div');
      padBox.className = 'pad-list';
      pads.forEach((pad, idx) => {
        const isArr = Array.isArray(pad);
        const px = isArr ? pad[0] : pad.x;
        const pz = isArr ? pad[1] : pad.z;
        const r = isArr ? pad[2] : pad.r;
        const curSurf = String((isArr ? pad[5] : pad.surface) || 'lawn').toLowerCase();
        const normalizedSurf = curSurf === 'auto' ? 'lawn' : curSurf;

        const row = document.createElement('div');
        row.className = 'field pad-row';
        const lbl = document.createElement('label');
        const selId = `pad_surf_${idx}_${Math.random().toString(36).slice(2, 6)}`;
        lbl.htmlFor = selId;
        lbl.textContent = `地基 #${idx + 1}`;
        lbl.title = `坐标 (${Number(px).toFixed(0)}, ${Number(pz).toFixed(0)}) · 半径 ${Number(r).toFixed(1)}m`;

        const sel = document.createElement('select');
        sel.id = selId;
        for (const [val, text] of SURFACE_OPTIONS) {
          sel.append(Object.assign(document.createElement('option'), { value: val, textContent: text, selected: val === normalizedSurf }));
        }
        sel.addEventListener('change', async () => {
          const nextPads = structuredClone(node.params.pads || []);
          const targetPad = nextPads[idx];
          if (Array.isArray(targetPad)) {
            while (targetPad.length < 5) targetPad.push(0);
            targetPad[5] = sel.value;
          } else if (targetPad && typeof targetPad === 'object') {
            targetPad.surface = sel.value;
          }
          await edit(node, 'params.pads', nextPads, true, `地基 #${idx + 1} 铺装`);
        });

        const dim = document.createElement('output');
        dim.textContent = `R${Number(r || 0).toFixed(0)}m`;
        row.append(lbl, sel, dim);
        padBox.append(row);
      });
      body.append(padBox);
    }

    // Remaining terrain params tucked cleanly into collapsible fold
    const restParams = (mod.PARAMS || []).filter((d) => !d.hidden && d.type !== 'hidden' && !quickKeys.includes(d.key));
    if (restParams.length) {
      const controls = restParams.map((p) =>
        fieldFor(p.type === 'boolean' ? { ...p, type: 'bool' } : p, params[p.key], (v, commit) => edit(node, `params.${p.key}`, v, commit, p.label)));
      body.append(collapsible('更多地貌与植被参数', controls, false));
    }
  }

  // ---------- Emit & Motion Editor (for any non-fixed node) ----------
  function renderEmitMotionSection(body, node) {
    const emit = node.overrides?.emit || null;
    const motion = node.overrides?.motion || null;
    const hasActive = Boolean(emit || motion);

    const children = [];

    // Emit controls
    const emitColorVal = emit?.color || '#ffcf86';
    const emitIntVal = Number.isFinite(emit?.intensity) ? emit.intensity : 0;
    const emitAutoNight = Boolean(emit?.autoNight);

    async function updateEmit(nextColor, nextIntensity, nextAutoNight, commit) {
      const rec = runtime.nodes.get(node.id);
      if (nextIntensity <= 0.001) {
        if (node.overrides) delete node.overrides.emit;
        if (rec?.content) applyOverrides(rec.content, { ...DEFAULT_OVERRIDES, ...(node.overrides || {}) }, () => runtime.kit);
        if (commit) await send(`关闭 ${node.name || node.kind} 发光`, [{ op: 'unset', id: node.id, path: 'overrides.emit' }]);
        return;
      }
      const nextEmit = { color: nextColor, intensity: Number(nextIntensity.toFixed(2)), autoNight: Boolean(nextAutoNight) };
      setPath(node, 'overrides.emit', nextEmit);
      if (rec?.content) applyOverrides(rec.content, { ...DEFAULT_OVERRIDES, ...(node.overrides || {}) }, () => runtime.kit);
      if (commit) await send(`调 ${node.name || node.kind} 发光`, [{ op: 'set', id: node.id, path: 'overrides.emit', value: nextEmit }]);
    }

    let curEmitColor = emitColorVal;
    let curEmitIntensity = emitIntVal;
    let curEmitNight = emitAutoNight;

    const emitIntField = fieldFor({ key: 'emit-intensity', label: '自发光强度', type: 'number', min: 0, max: 4, step: 0.05 }, curEmitIntensity,
      (v, commit) => { curEmitIntensity = v; updateEmit(curEmitColor, curEmitIntensity, curEmitNight, commit); });
    const emitColorField = fieldFor({ key: 'emit-color', label: '发光颜色', type: 'color' }, curEmitColor,
      (v, commit) => {
        curEmitColor = v;
        if (curEmitIntensity <= 0.001) {
          curEmitIntensity = 1.6;
          const inp = emitIntField.querySelector('input');
          const out = emitIntField.querySelector('output');
          if (inp) inp.value = String(curEmitIntensity);
          if (out) out.textContent = curEmitIntensity.toFixed(2);
        }
        updateEmit(curEmitColor, curEmitIntensity, curEmitNight, commit);
      });
    const emitNightField = fieldFor({ key: 'emit-night', label: '仅夜间亮', type: 'bool' }, curEmitNight,
      (v) => {
        curEmitNight = v;
        if (curEmitIntensity > 0.001) updateEmit(curEmitColor, curEmitIntensity, curEmitNight, true);
      });

    children.push(emitIntField, emitColorField, emitNightField);

    // Motion controls
    let curMotionType = motion?.type || 'none';
    let curSpeed = Number.isFinite(motion?.speed) ? motion.speed : 1.0;
    let curAmp = Number.isFinite(motion?.amp) ? motion.amp : 0.2;

    const motionParamsWrap = document.createElement('div');
    motionParamsWrap.hidden = curMotionType === 'none';

    async function updateMotion(commit) {
      const rec = runtime.nodes.get(node.id);
      if (curMotionType === 'none') {
        if (node.overrides) delete node.overrides.motion;
        if (rec) {
          rec.motion = null;
          if (rec.basePos) rec.group.position.set(...rec.basePos);
          if (rec.baseRot) rec.group.rotation.set(...rec.baseRot);
          if (rec.baseScale) rec.group.scale.set(...rec.baseScale);
        }
        if (commit) await send(`关闭 ${node.name || node.kind} 动效`, [{ op: 'unset', id: node.id, path: 'overrides.motion' }]);
        return;
      }
      const nextMotion = { type: curMotionType, speed: Number(curSpeed.toFixed(2)), amp: Number(curAmp.toFixed(2)) };
      setPath(node, 'overrides.motion', nextMotion);
      if (rec) rec.motion = nextMotion;
      if (commit) await send(`调 ${node.name || node.kind} 动效`, [{ op: 'set', id: node.id, path: 'overrides.motion', value: nextMotion }]);
    }

    const motionSelect = fieldFor(
      { key: 'motion-type', label: '动效类型', type: 'select', options: MOTION_OPTIONS },
      curMotionType,
      async (v) => {
        curMotionType = v;
        if (v === 'breathe' && curAmp > 0.4) curAmp = 0.08;
        motionParamsWrap.hidden = v === 'none';
        await updateMotion(true);
      },
    );

    motionParamsWrap.append(
      fieldFor({ key: 'motion-speed', label: '动效速度', type: 'number', min: 0.1, max: 5, step: 0.05 }, curSpeed,
        (v, commit) => { curSpeed = v; updateMotion(commit); }),
      fieldFor({ key: 'motion-amp', label: '动效幅度', type: 'number', min: 0.01, max: 2, step: 0.01 }, curAmp,
        (v, commit) => { curAmp = v; updateMotion(commit); }),
    );

    children.push(motionSelect, motionParamsWrap);
    body.append(collapsible('发光与动效', children, hasActive));
  }

  // ---------- Main Render ----------
  // 面板收起时不建表单 DOM，只同步一句话工单要用的参数表；面板一打开（hidden 摘掉）立刻补建
  const panel = $('tune');
  let stale = false;
  if (panel) {
    new MutationObserver(() => {
      if (stale && !panel.hidden) render();
    }).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
  }

  async function syncWishSchema(version) {
    const current = getCurrent();
    const selected = getSelected();
    const node = current && selected && current.nodes.find((n) => n.id === selected);
    if (!node) return;
    const mod = await loadKind(node.kind, runtime.kindVersions.get(node.kind) || 0);
    if (version !== inspectorVersion || getSelected() !== node.id) return;
    onWishSchema?.({ id: node.id, params: mod.PARAMS });
  }

  async function render() {
    const version = ++inspectorVersion;
    const body = $('ins-body');
    if (panel?.hidden) {
      stale = true;
      body.replaceChildren();
      return syncWishSchema(version);
    }
    stale = false;
    const current = getCurrent();
    const selected = getSelected();
    const selectedPart = getSelectedPart();

    body.replaceChildren();
    if (!current) return;

    if (!selected) {
      $('ins-title').textContent = '场景环境';
      renderEnv(body, current);
      return;
    }

    const node = current.nodes.find((n) => n.id === selected);
    if (!node) return;
    $('ins-title').textContent = node.name || node.kind;

    const meta = document.createElement('p');
    meta.className = 'meta tabular';
    meta.textContent = `${node.kind} · ${node.id} · (${node.transform.p.map((v) => v.toFixed(2)).join(', ')})`;
    body.append(meta);

    if (getHit() && isMarkerVisible()) {
      body.append(groupTitle('落点快捷操作'), placeRow(node));
    }

    const mod = await loadKind(node.kind, runtime.kindVersions.get(node.kind) || 0);
    if (version !== inspectorVersion || getSelected() !== node.id) return;
    onWishSchema?.({ id: node.id, params: mod.PARAMS });

    const params = mod.resolve
      ? mod.resolve({ ...paramDefaults(mod), ...node.params })
      : { ...paramDefaults(mod), ...node.params };

    // Tailored editors for 5 generators & terrain; generic PARAMS for everything else
    if (node.kind === 'terrain') {
      renderTerrainEditor(body, node, mod, params);
    } else if (!renderGeneratorEditor(body, node, mod, params) && mod.PARAMS?.length) {
      body.append(groupTitle('物件参数'));
      for (const p of mod.PARAMS.filter((d) => !d.hidden && d.type !== 'hidden')) {
        body.append(fieldFor(p.type === 'boolean' ? { ...p, type: 'bool' } : p, params[p.key], (v, commit) => edit(node, `params.${p.key}`, v, commit, p.label)));
      }
    }

    // PBR material map preview + scale + switch
    const ov = { ...DEFAULT_OVERRIDES, ...node.overrides };
    const materials = showMapCards(runtime.nodes.get(node.id)?.content, selectedPart, () => runtime.kit.pbr);
    if (materials) {
      const path = selectedPart ? `overrides.parts.${selectedPart}` : 'overrides';
      const scale = selectedPart ? ov.parts?.[selectedPart]?.pbrScale ?? ov.pbrScale : ov.pbrScale;
      const pbrActions = document.createElement('div');
      pbrActions.className = 'row';
      pbrActions.append(
        ghostBtn('更换材质…', () => openStudio?.('materials')),
        ghostBtn('停用配方', () => send('停用配方', [{ op: 'set', id: node.id, path: `${path}.pbrRecipe`, value: '' }])),
      );
      body.append(
        groupTitle('PBR 材质配方'),
        materials,
        fieldFor({ key: 'pbrScale', label: '贴图重复倍率', type: 'number', min: 0.1, max: 16, step: 0.1 }, scale ?? 1,
          (value, commit) => edit(node, `${path}.pbrScale`, value, commit, '贴图重复倍率')),
        pbrActions,
      );
    }

    // New Emit & Motion section for any non-fixed node
    if (!fixedKinds.has(node.kind)) {
      renderEmitMotionSection(body, node);
    }

    // Selected part overrides
    if (selectedPart && !fixedKinds.has(node.kind)) {
      const po = { tint: '#ffffff', brightness: 1, roughnessMul: 1, metalnessMul: 1, visible: true, ...(node.overrides?.parts?.[selectedPart] || {}) };
      body.append(groupTitle(`局部 · ${partLabel(selectedPart)}`));
      for (const p of OV_FIELDS) {
        body.append(fieldFor({ ...p, key: `part-${p.key}` }, po[p.key], (v, commit) => edit(node, `overrides.parts.${selectedPart}.${p.key}`, v, commit, `部件${p.label}`)));
      }
    }

    // Overall material overrides + name
    body.append(groupTitle('整体外观'));
    for (const p of OV_FIELDS) {
      body.append(fieldFor(p, ov[p.key], (v, commit) => edit(node, `overrides.${p.key}`, v, commit, p.label)));
    }
    body.append(
      fieldFor({ key: 'name', label: '名称', type: 'text' }, node.name || '', (v, commit) => commit && edit(node, 'name', v, true, '名称')),
    );
  }

  return { render };
}
