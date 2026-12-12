import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { diffSceneNodes, applyDeltaToScene, loadWorldDelta } from '../../src/ugc/world-scene.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const threeCoreUrl = pathToFileURL(path.resolve(__dirname, '../../vendor/three/build/three.core.js')).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'three') {
      return { url: threeCoreUrl, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

test('scheme L · 500 Agent crowd instanced 3-tier LOD stays strictly within <=16 drawCalls and <=37,168 triangles', async () => {
  const THREE = await import('three');
  const {
    createAgentCrowdRenderer,
    buildHumanAvatar,
    buildAgentAvatar,
    MAX_AGENT_CUSTOM_PRIMITIVES,
    MAX_AGENT_ATTACHMENT_EXTENT,
    MAX_AGENT_EMISSIVE_INTENSITY,
  } = await import('../../src/play/avatar-builder.js');

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 500);
  camera.position.set(0, 4, 0);

  const t0 = performance.now();
  const crowd = createAgentCrowdRenderer(scene, {
    maxAgents: 512,
    nearBudget: 12,
    midBudget: 48,
    nearDist: 30,
    midDist: 90,
  });

  // 均匀分布 500 个不同 genome 的 Agent（近 12、中 48、远 440）
  for (let i = 0; i < 500; i++) {
    let dist;
    if (i < 12) dist = 4 + i * 1.5;
    else if (i < 60) dist = 35 + (i - 12) * 1.0;
    else dist = 100 + (i - 60) * 0.4;
    const angle = i * 2.39996;
    crowd.upsertAgent(`agent_${i}`, {
      agentId: `a${i}`,
      position: [Math.cos(angle) * dist, 0, Math.sin(angle) * dist],
      rotationY: angle,
      scale: 1,
    });
  }
  crowd.update(0.016, 1.0, camera, { reducedMotion: false });
  const buildMs = performance.now() - t0;

  const stats = crowd.getStats();
  assert.equal(stats.agentCount, 500);
  assert.equal(stats.nearCount, 12);
  assert.equal(stats.midCount, 48);
  assert.equal(stats.farCount, 440);
  assert.ok(stats.drawCalls <= 16, `drawCalls ${stats.drawCalls} exceeded 16`);
  assert.ok(stats.triangles <= 37168, `triangles ${stats.triangles} exceeded 37,168`);
  assert.ok(buildMs < 80, `500-agent crowd build+update took ${buildMs.toFixed(2)}ms (expected < 80ms vs 153.9ms baseline)`);

  // 验证 60fps 热更新路径与 prefers-reduced-motion
  const u0 = performance.now();
  for (let f = 0; f < 30; f++) {
    crowd.update(0.016, 1.0 + f * 0.016, camera, { reducedMotion: f % 2 === 0 });
  }
  const avgFrameMs = (performance.now() - u0) / 30;
  assert.ok(avgFrameMs < 2.0, `crowd avg update ${avgFrameMs.toFixed(3)}ms exceeded 2.0ms`);

  // 回归校验：单体 buildHumanAvatar + buildAgentAvatar L2 硬校验与 dispose 兼容
  const human = buildHumanAvatar({ paletteId: 'sunset-coral', headwear: 'cap', mode: 'solid' });
  const pal2 = human.userData.avatarApi.cyclePalette();
  assert.notEqual(pal2.id, 'sunset-coral');
  assert.equal(human.userData.avatarApi.setVisualMode('holo'), 'holo');
  human.userData.avatarApi.dispose();

  const overAttachments = Array.from({ length: 24 }, (_, idx) => ({
    shape: 'box',
    size: [3.0, 2.5, 2.0],
    position: [0, 1.2, 0],
    emissive: '#38e8ff',
    emissiveIntensity: 9.0,
    color: idx % 2 ? '#ff5c93' : '#38e8ff',
  }));
  const agentL2 = buildAgentAvatar({ agentId: 'bot-l2', attachments: overAttachments });
  assert.equal(agentL2.userData.validation.tier, 'L2');
  assert.equal(agentL2.userData.validation.primitiveCount, MAX_AGENT_CUSTOM_PRIMITIVES);
  assert.equal(agentL2.userData.validation.maxExtentMeters, MAX_AGENT_ATTACHMENT_EXTENT);
  assert.equal(agentL2.userData.validation.maxEmissiveIntensity, MAX_AGENT_EMISSIVE_INTENSITY);
  assert.ok(agentL2.userData.validation.rejectedCount === 8);
  agentL2.userData.avatarApi.dispose();

  crowd.dispose();
  assert.equal(crowd.getStats().agentCount, 0);
  console.log(
    `[scheme-L] 500 agents -> build+firstFrame=${buildMs.toFixed(2)}ms, avgUpdate=${avgFrameMs.toFixed(3)}ms, drawCalls=${stats.drawCalls}/16, triangles=${stats.triangles}/37168 (near=${stats.nearCount}, mid=${stats.midCount}, far=${stats.farCount})`,
  );
});

test('scheme K · 10,648-node single-edit diffSceneNodes completes in < 1ms (eliminating 10.2ms JSON.stringify)', () => {
  const COUNT = 10648;
  const baseNodes = new Array(COUNT);
  for (let i = 0; i < COUNT; i++) {
    baseNodes[i] = {
      id: `n_${i}`,
      kind: 'box',
      name: `Prop ${i}`,
      parent: null,
      transform: { p: [i % 100, 0, Math.floor(i / 100)], r: [0, 0, 0], s: [1, 1, 1] },
      params: { w: 1, h: 1, d: 1, color: '#e6b45c' },
      meta: { parcelId: `p_${i % 8}_${Math.floor(i / 8) % 8}` },
    };
  }
  const prevScene = { id: 'polite-coast', nodes: baseNodes };
  // 模拟真实增量同步场景：仅修改 1 个节点，其余复用同引用或同结构
  const nextNodesSameRef = baseNodes.slice();
  nextNodesSameRef[5000] = { ...baseNodes[5000], name: 'Prop 5000 Updated' };
  const nextSceneSameRef = { id: 'polite-coast', nodes: nextNodesSameRef };

  // 也测试跨 JSON 反序列化（全异引用但值相同，仅 1 节点修改）
  const nextNodesCloned = baseNodes.map((n, idx) => (
    idx === 5000
      ? { ...n, name: 'Prop 5000 Updated', transform: { p: [...n.transform.p], r: [...n.transform.r], s: [...n.transform.s] }, params: { ...n.params }, meta: { ...n.meta } }
      : { ...n, transform: { p: [...n.transform.p], r: [...n.transform.r], s: [...n.transform.s] }, params: { ...n.params }, meta: { ...n.meta } }
  ));
  const nextSceneCloned = { id: 'polite-coast', nodes: nextNodesCloned };

  // 预热 JIT
  for (let w = 0; w < 5; w++) {
    diffSceneNodes(prevScene, nextSceneSameRef);
    diffSceneNodes(prevScene, nextSceneCloned);
  }

  const samplesSameRef = [];
  for (let r = 0; r < 15; r++) {
    const t0 = performance.now();
    const d = diffSceneNodes(prevScene, nextSceneSameRef);
    samplesSameRef.push(performance.now() - t0);
    assert.deepEqual(d.addedIds, []);
    assert.deepEqual(d.updatedIds, ['n_5000']);
    assert.deepEqual(d.removedIds, []);
  }
  samplesSameRef.sort((a, b) => a - b);
  const p50SameRef = samplesSameRef[Math.floor(samplesSameRef.length / 2)];

  const samplesCloned = [];
  for (let r = 0; r < 15; r++) {
    const t0 = performance.now();
    const d = diffSceneNodes(prevScene, nextSceneCloned);
    samplesCloned.push(performance.now() - t0);
    assert.deepEqual(d.addedIds, []);
    assert.deepEqual(d.updatedIds, ['n_5000']);
    assert.deepEqual(d.removedIds, []);
  }
  samplesCloned.sort((a, b) => a - b);
  const p50Cloned = samplesCloned[Math.floor(samplesCloned.length / 2)];

  console.log(`[scheme-K] 10,648-node single-edit diffSceneNodes p50: sameRef=${p50SameRef.toFixed(3)}ms, cloned=${p50Cloned.toFixed(3)}ms (baseline 10.20ms)`);
  assert.ok(p50SameRef < 1.0, `sameRef diff p50 ${p50SameRef.toFixed(3)}ms exceeded 1.0ms`);
  assert.ok(p50Cloned < 5.0, `cloned diff p50 ${p50Cloned.toFixed(3)}ms exceeded 5.0ms (baseline 10.20ms)`);
});

test('scheme K+I · loadWorldDelta handles noop, delta, resync fallback and 404 graceful downgrade', async () => {
  const prevScene = {
    id: 'polite-coast',
    name: 'Nice City',
    nodes: [
      { id: 'n_1', kind: 'box', name: 'A', transform: { p: [0, 0, 0] } },
      { id: 'n_2', kind: 'lamp', name: 'B', transform: { p: [5, 0, 0] } },
    ],
  };
  const world = { slug: 'polite-coast', name: 'Nice City', publishedRev: 5 };

  // 1) mode === 'noop'
  const noopRes = await loadWorldDelta(world, true, { sinceRev: 5, prevScene }, async () => ({
    ok: true,
    status: 200,
    json: async () => ({ ok: true, mode: 'noop', fromRev: 5, toRev: 5, upsertNodes: [], removeIds: [] }),
  }));
  assert.equal(noopRes.mode, 'noop');
  assert.equal(noopRes.scene, prevScene);

  // 2) mode === 'delta'
  const deltaRes = await loadWorldDelta(world, true, { sinceRev: 4, prevScene }, async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      mode: 'delta',
      fromRev: 4,
      toRev: 5,
      upsertNodes: [{ id: 'n_3', kind: 'arch', name: 'C', transform: { p: [10, 0, 0] } }],
      removeIds: ['n_2'],
    }),
  }));
  assert.equal(deltaRes.mode, 'delta');
  assert.equal(deltaRes.rev, 5);
  assert.deepEqual(deltaRes.scene.nodes.map((n) => n.id), ['n_1', 'n_3']);

  // 3) applyDeltaToScene 保持顺序且更新原地替换
  const updated = applyDeltaToScene(prevScene, [{ id: 'n_1', kind: 'box', name: 'A2' }], []);
  assert.equal(updated.nodes[0].name, 'A2');
  assert.equal(updated.nodes.length, 2);

  // 4) 增量接口 404 时优雅回退 loadWorldScene
  const calledUrls = [];
  const fallbackRes = await loadWorldDelta({ slug: 'my-studio', name: 'Studio', publishedRev: 2 }, true, { sinceRev: 1, prevScene }, async (url) => {
    calledUrls.push(url);
    if (url.includes('/chunks/delta')) return { ok: false, status: 404 };
    if (url.endsWith('/bases/lot.json')) return { ok: true, status: 200, json: async () => ({ id: 'my-studio', nodes: [{ id: 'n_ground', kind: 'ground' }] }) };
    if (url.endsWith('/chunks')) return { ok: true, status: 200, json: async () => ({ items: [{ chunkId: 'c_0_0' }], nextCursor: '' }) };
    if (url.includes('/chunks/c_0_0')) return { ok: true, status: 200, json: async () => ({ items: [{ node: { id: 'n_9', kind: 'lamp' } }], nextCursor: '' }) };
    return { ok: false, status: 404 };
  });
  assert.equal(fallbackRes.mode, 'full');
  assert.ok(calledUrls.some((u) => u.includes('/chunks/delta')));
  assert.ok(fallbackRes.scene.nodes.some((n) => n.id === 'n_9'));
});
