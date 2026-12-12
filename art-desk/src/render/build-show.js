// Blueprint 风格「分阶段逐层盖房生长演示」引擎（100% 实时 60fps WebGPU）
// 吸收 Nyxera0x/blueprint 核心机制：
// 1. 按木匠施工工序自动分 5 个阶段（地面底板 → 绿墙裙老墙 → 老式家具 → 90年代道具 → 软胶角色登场）；
// 2. 零件从高空弹性飞入落地（easeOutBack），左上角实时显示施工阶段徽章与零件计数；
// 3. 移植 blueprint/sfx/synth.py 思路，用 Web Audio API 实时合成木头/石材/软胶落地轻响（零外部音频依赖）。

const STAGES = [
  { id: 'floor', label: '① 地基与水磨石', color: '#f2c14e', win: [0.2, 1.4], dropY: 1.6, freq: 155 },
  { id: 'walls', label: '② 90年代绿墙裙', color: '#45b884', win: [1.1, 3.0], dropY: 2.8, freq: 210 },
  { id: 'furniture', label: '③ 老式实木家具', color: '#c98242', win: [2.6, 4.6], dropY: 2.2, freq: 280 },
  { id: 'props', label: '④ 怀旧英雄道具', color: '#5897e8', win: [4.2, 6.2], dropY: 1.8, freq: 390 },
  { id: 'chars', label: '⑤ 软胶主角登场', color: '#f26498', win: [5.9, 7.6], dropY: 1.5, freq: 520 },
];

const TOTAL_DUR = 8.4;
const DELTA_DUR = 2.2;

const prefersReducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function classifyNode(json) {
  const kind = json?.kind || '';
  const name = json?.name || '';
  if (kind === 'sdf-char' || (kind === 'model' && /mama-chars|妈妈|娃/i.test(json?.params?.src || name))) return 4;
  if (kind === 'mama-prop' || kind === 'lamp' || kind === 'sign') return 3;
  if (kind === 'asset' || kind === 'model') return 2;
  if (kind === 'mama-wall' || kind === 'arch' || /墙|门/.test(name)) return 1;
  return 0;
}

function easeOutBack(t) {
  const c1 = 1.45;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

export function createBuildShow({ runtime, onDirtyShadow, onStateChange } = {}) {
  let active = false;
  let elapsed = 0;
  let totalDur = TOTAL_DUR;
  let isDeltaRun = false;
  let items = [];
  let audioCtx = null;
  let hudEl = null;

  function ensureHud() {
    if (hudEl || typeof document === 'undefined') return hudEl;
    hudEl = document.createElement('div');
    hudEl.id = 'build-show-hud';
    hudEl.style.cssText = [
      'position:fixed', 'top:64px', 'left:20px', 'z-index:40',
      'display:none', 'flex-direction:column', 'gap:6px',
      'padding:12px 16px', 'border-radius:14px',
      'background:rgba(24,22,20,0.78)', 'backdrop-filter:blur(12px)',
      'color:#faf4ea', 'font-family:system-ui,-apple-system,sans-serif',
      'box-shadow:0 10px 28px rgba(0,0,0,0.28)', 'min-width:210px',
      'pointer-events:none', 'border:1px solid rgba(255,245,230,0.14)',
    ].join(';');
    document.body.appendChild(hudEl);
    return hudEl;
  }

  function playThock(freq) {
    try {
      if (!audioCtx && typeof AudioContext !== 'undefined') audioCtx = new AudioContext();
      if (!audioCtx || audioCtx.state === 'suspended') return;
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq * (0.94 + Math.random() * 0.12), now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.45, now + 0.065);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.08);
    } catch { /* ignore audio policy errors */ }
  }

  function restoreAll() {
    for (const it of items) {
      it.group.visible = it.origVisible;
      it.group.position.copy(it.origPos);
      it.group.scale.copy(it.origScale);
    }
    items = [];
    active = false;
    if (hudEl) hudEl.style.display = 'none';
    onDirtyShadow?.();
    onStateChange?.(false);
  }

  function start(options = {}) {
    const filterIds = options?.nodeIds ? new Set(options.nodeIds) : null;
    const isDelta = Boolean(filterIds && filterIds.size > 0);
    if (active) {
      restoreAll();
      if (!isDelta) return false;
    }
    if (prefersReducedMotion()) {
      onDirtyShadow?.();
      return false;
    }
    if (audioCtx?.state === 'suspended') audioCtx.resume().catch(() => {});

    const grouped = STAGES.map(() => []);
    for (const [id, rec] of runtime.nodes.entries()) {
      if (!rec.group || !rec.json) continue;
      if (isDelta && !filterIds.has(id)) continue;
      const stageIdx = classifyNode(rec.json);
      grouped[stageIdx].push({
        id,
        stageIdx,
        group: rec.group,
        origPos: rec.group.position.clone(),
        origScale: rec.group.scale.clone(),
        origVisible: rec.group.visible,
        landed: false,
      });
    }

    items = [];
    const timeScale = isDelta ? (DELTA_DUR / TOTAL_DUR) : 1;
    for (let sIdx = 0; sIdx < STAGES.length; sIdx++) {
      const list = grouped[sIdx];
      // 按 X+Z 空间波浪顺序依次飞入，观感更有建筑生长节奏
      list.sort((a, b) => (a.origPos.x + a.origPos.z * 0.6) - (b.origPos.x + b.origPos.z * 0.6));
      const [t0, t1] = STAGES[sIdx].win;
      const scaledT0 = isDelta ? Math.min(0.6, t0 * timeScale) : t0;
      const scaledT1 = isDelta ? Math.min(DELTA_DUR - 0.5, t1 * timeScale) : t1;
      const span = Math.max(0.08, scaledT1 - scaledT0);
      list.forEach((it, idx) => {
        const frac = list.length > 1 ? idx / (list.length - 1) : 0.5;
        it.startT = scaledT0 + frac * span;
        it.dur = isDelta ? 0.38 : (sIdx === 4 ? 0.55 : 0.42);
        it.dropY = isDelta ? STAGES[sIdx].dropY * 0.75 : STAGES[sIdx].dropY;
        it.group.visible = false;
        items.push(it);
      });
    }

    if (!items.length) return false;

    elapsed = 0;
    totalDur = isDelta ? DELTA_DUR : TOTAL_DUR;
    isDeltaRun = isDelta;
    active = true;
    const hud = ensureHud();
    if (hud) hud.style.display = 'flex';
    onStateChange?.(true);
    return true;
  }

  function update(dt) {
    if (!active) return;
    elapsed += dt;
    let landedCount = 0;
    let activeStage = 0;
    let soundBudget = 2; // 每帧最多触发 2 次拟音防止破音

    for (const it of items) {
      const localT = (elapsed - it.startT) / it.dur;
      if (localT <= 0) {
        it.group.visible = false;
        continue;
      }
      activeStage = Math.max(activeStage, it.stageIdx);
      it.group.visible = it.origVisible;
      if (localT >= 1) {
        it.group.position.copy(it.origPos);
        it.group.scale.copy(it.origScale);
        if (!it.landed) {
          it.landed = true;
          if (soundBudget-- > 0) playThock(STAGES[it.stageIdx].freq);
        }
        landedCount++;
      } else {
        const k = easeOutBack(localT);
        const s = Math.max(0.05, Math.min(1.06, k));
        it.group.position.set(it.origPos.x, it.origPos.y + (1 - Math.min(1, localT * 1.15)) * it.dropY, it.origPos.z);
        it.group.scale.set(it.origScale.x * s, it.origScale.y * s, it.origScale.z * s);
      }
    }

    onDirtyShadow?.();

    if (hudEl) {
      const st = STAGES[activeStage] || STAGES[0];
      const title = isDeltaRun ? 'LIVE BUILD · 新增节点落位' : 'BLUEPRINT · 逐层盖房演示';
      hudEl.innerHTML = `
        <div style="font-size:11px;letter-spacing:0.08em;opacity:0.72;text-transform:uppercase">${title}</div>
        <div style="display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600">
          <span style="width:9px;height:9px;border-radius:99px;background:${st.color};display:inline-block"></span>
          <span>${st.label}</span>
        </div>
        <div style="font-size:12px;opacity:0.85;font-variant-numeric:tabular-nums">已拼装 <b>${landedCount}</b> / ${items.length} 件 · ${Math.min(elapsed, totalDur).toFixed(1)}s</div>
      `;
    }

    if (elapsed >= totalDur) {
      restoreAll();
    }
  }

  return {
    start,
    stop: restoreAll,
    update,
    isActive: () => active,
  };
}
