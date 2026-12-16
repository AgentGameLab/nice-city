// 预热：在空闲时把视野外的近处物件提前编译到「真实出图时同一个 render context」。
// 不依赖浏览器与 three，便于单测；desk.js 注入相机、节点与空闲回调。
//
// 根因（vendor three r18x）：材质缓存键含 renderContext.id，而 renderer.compileAsync
// 固定以 callDepth=0 取 context；世界 pass 的真实出图发生在 RenderPipeline 的嵌套
// render 里（callDepth ≥ 1），两者取到不同 context，预热结果在第一次转镜时全部不命中。

// ---------- render context 窄适配 ----------

// 从 renderer 已有的 context 表里找「这个 target + MRT 真实出图时用过的 callDepth」。
// 只读私有表，不创建条目。找不到、有歧义或格式不认识时返回 null（调用方按原行为编译）。
export function observedContextDepth(renderer, target, mrt = null) {
  const store = renderer?._renderContexts;
  const table = store?._renderContexts;
  if (!target || !table || typeof table !== 'object' || typeof store.get !== 'function') return null;
  const texture = target.texture;
  const textures = target.textures;
  if (!texture || !Array.isArray(textures)) return null;
  // 与 vendor RenderContexts.get 的 renderStateKey 拼法一致；vendor 改格式时这里匹配不到，自然降级。
  const prefix = `${textures.length}:${texture.format}:${texture.type}:${target.samples}:`
    + `${target.depthBuffer}:${target.stencilBuffer}-${mrt ? mrt.id : 'default'}-`;
  let depth = null;
  for (const key of Object.keys(table)) {
    if (!key.startsWith(prefix)) continue;
    const tail = key.slice(prefix.length);
    if (!/^\d+$/.test(tail)) continue;
    const d = Number(tail);
    if (d <= 0) continue; // 0 是 compileAsync 自己的默认 context
    const ctx = table[key];
    if ((ctx?.mrt ?? null) !== (mrt ?? null)) continue;
    // 同格式的其他 target 可能共用这个键：要求它最近一次就是给这个 target 出的图。
    if (!sameTextures(ctx?.textures, textures)) continue;
    if (depth !== null && depth !== d) return null; // 多个深度都像，宁可不猜
    depth = d;
  }
  return depth;
}

function sameTextures(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// 调用 compile()（内部同步段会以两个参数调用 _renderContexts.get）。只在这次同步调用期间，
// 把「同一 target + 同一 MRT、未指定深度」的取法改成真实出图观察到的深度；finally 立即恢复，
// 不等 promise。renderer 未初始化时 vendor 会先 await init，get 发生在恢复之后 → 原行为。
export function compileInContext(renderer, target, mrt, compile) {
  const depth = observedContextDepth(renderer, target, mrt);
  const store = renderer?._renderContexts;
  if (depth === null || !store) return { promise: compile(), depth: null, matched: false };
  const own = Object.prototype.hasOwnProperty.call(store, 'get');
  const original = store.get;
  let matched = false;
  store.get = function (renderTarget = null, renderMrt = null, callDepth) {
    if (callDepth === undefined && renderTarget === target && renderMrt === (mrt ?? null)) {
      matched = true;
      return original.call(this, renderTarget, renderMrt, depth);
    }
    return original.apply(this, arguments);
  };
  let promise;
  try {
    promise = compile();
  } finally {
    if (own) store.get = original;
    else delete store.get;
  }
  return { promise, depth, matched };
}

// ---------- 去重签名 ----------

// 同材质、同几何属性布局、同网格类型共用一份编译结果；签名全见过的根就不再预热。
export function meshSignature(mesh) {
  const geometry = mesh.geometry;
  const attrs = geometry?.attributes ? Object.keys(geometry.attributes).sort().join(',') : '';
  const morph = geometry?.morphAttributes ? Object.keys(geometry.morphAttributes).sort().join(',') : '';
  const kind = (mesh.isInstancedMesh ? 'I' : '') + (mesh.isSkinnedMesh ? 'S' : '') + (mesh.isBatchedMesh ? 'B' : '')
    + (mesh.isPoints ? 'P' : '') + (mesh.isLine ? 'L' : '') + (mesh.isSprite ? 'R' : '');
  const shadow = (mesh.receiveShadow ? 'r' : '') + (mesh.castShadow ? 'c' : '');
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  return materials.filter(Boolean).map(m => `${m.uuid ?? m.id}|${attrs}|${morph}|${geometry?.index ? 1 : 0}|${kind}|${shadow}`);
}

export function rootSignatures(root) {
  const out = new Set();
  const visit = (o) => {
    if (!o || o.visible === false && o !== root) return;
    if (o.material && o.geometry) for (const s of meshSignature(o)) out.add(s);
    for (const c of o.children || []) visit(c);
  };
  visit(root);
  return out;
}

// ---------- 规划 ----------

// records: [{ key, root, position:{x,z}, surface?:string, alive?:()=>bool }]
// 返回按离访客由近到远排好的待预热项；已见过的签名/表面、视野内与超出半径的不进队。
// 表面（通用 finish）不受半径限制但同样按距离排序，每种只取最近一个。
export function planWarm({ records, origin, radius, limit, warmed, inView = () => false }) {
  const ox = Number(origin?.x) || 0, oz = Number(origin?.z) || 0;
  const scored = [];
  for (const rec of records) {
    if (!rec?.root) continue;
    const dx = (rec.position?.x ?? 0) - ox, dz = (rec.position?.z ?? 0) - oz;
    const dist = Math.hypot(dx, dz);
    if (!Number.isFinite(dist)) continue;
    if (!rec.surface && dist > radius) continue;
    scored.push({ rec, dist });
  }
  scored.sort((a, b) => a.dist - b.dist);
  const queue = [];
  const planned = new Set();
  for (const { rec } of scored) {
    if (queue.length >= limit) break;
    if (inView(rec)) continue;
    let keys;
    if (rec.surface) keys = ['surface:' + rec.surface];
    else keys = [...rootSignatures(rec.root)];
    if (!keys.length) continue;
    if (keys.every(k => warmed.has(k) || planned.has(k))) continue;
    for (const k of keys) planned.add(k);
    queue.push({ ...rec, keys });
  }
  return queue;
}

// ---------- 调度 ----------

// 每个空闲片最多发起一次 warm(root)。时间不足就让出，但不能让连续短片饿死整条队列。
// request() 取消上一轮计划（已在途的那一次编译跑完后才会开始新一轮），cancel() 只停不重排。
// 计划在第一个空闲片才生成，用的是那一刻的访客位置与视锥。
export function createWarmScheduler({
  requestIdle, cancelIdle = () => {}, nextFrame = (fn) => fn(), warm,
  minIdleMs = 6, maxWaitMs = 180, now = () => performance.now(), warmed = new Set(), log = () => {},
}) {
  let generation = 0;
  let handle = null;
  let inflight = Promise.resolve();
  const stats = { passes: 0, warmed: 0, skipped: 0, failed: 0, cancelled: 0, matched: 0 };

  // 等待中的那一次（空闲片或下一帧）。取消时立即唤醒，让在途的 run 看到失效后退出，
  // 不然串行链会卡在一个永远不来的回调上。
  let wake = null;
  const settle = () => { const w = wake; wake = null; w?.(); };
  const idle = () => new Promise((resolve) => {
    wake = resolve;
    const until = now() + maxWaitMs;
    const tick = (deadline) => {
      if (wake !== resolve) return; // 已被取消的旧回调
      handle = null;
      const left = typeof deadline?.timeRemaining === 'function' ? deadline.timeRemaining() : Infinity;
      const remaining = until - now();
      if (left >= minIdleMs || deadline?.didTimeout || remaining <= 0) settle();
      else handle = requestIdle(tick, Math.ceil(remaining));
    };
    handle = requestIdle(tick, maxWaitMs);
  });
  const frame = () => new Promise((resolve) => {
    wake = resolve;
    nextFrame(() => { if (wake === resolve) settle(); });
  });

  function stop() {
    if (handle !== null) { cancelIdle(handle); handle = null; }
    settle();
  }

  function cancel() {
    generation++;
    stop();
    stats.cancelled++;
  }

  function request({ plan, valid = () => true }) {
    if (typeof requestIdle !== 'function' || typeof warm !== 'function') return null;
    generation++;
    stop();
    const gen = generation;
    const live = () => gen === generation && valid();
    const run = async () => {
      await frame();
      if (!live()) return;
      await idle();
      if (!live()) return;
      stats.passes++;
      let queue;
      try { queue = plan() || []; } catch (error) { stats.failed++; log('plan', error); return; }
      for (const item of queue) {
        if (!live()) return;
        if (item.alive && !item.alive()) { stats.skipped++; continue; }
        // 先记账：失败的也不在本轮/后续轮里反复重试同一对象。
        for (const k of item.keys || []) warmed.add(k);
        try {
          item.prepare?.();
          const result = await warm(item.root);
          stats.warmed++;
          if (result?.matched) stats.matched++;
        } catch (error) {
          stats.failed++;
          log('warm', error);
        }
        if (!live()) return;
        await idle();
      }
    };
    // 串行：新一轮要等在途编译结束，避免两次 compileAsync 交叠。
    inflight = inflight.then(run, run).catch(error => { stats.failed++; log('run', error); });
    return inflight;
  }

  return {
    request, cancel, warmed,
    stats: () => ({ ...stats, known: warmed.size }),
    reset() { cancel(); warmed.clear(); },
  };
}
