// Cross-device quality tier manager (CONTRACT.md §11).
// Ensures all mainstream devices (iGPUs, laptops, mobile/WebGL2 fallback, discrete GPUs)
// run smoothly without altering scene semantics, geometry coordinates, or terrain heights.

export const QUALITY_TIERS = Object.freeze(['low', 'medium', 'high']);
export const QUALITY_MODES = Object.freeze(['auto', 'low', 'medium', 'high']);

export const QUALITY_PRESETS = Object.freeze({
  low: Object.freeze({
    tier: 'low',
    label: '低',
    dprCap: 1.0,
    shadowSize: 1024,
    csmCascades: 0,
    postFx: false,
    bloom: false,
    gtao: false,
    fxaa: false,
    pmremSize: 128,
    densityScale: 0.35,
    maxLocalLights: 2,
    maxShadowLights: 0,
    terrainDetail: 'low',
    waterDetail: 'low',
  }),
  medium: Object.freeze({
    tier: 'medium',
    label: '中',
    dprCap: 1.5,
    shadowSize: 1536,
    csmCascades: 2,
    postFx: true,
    bloom: true,
    gtao: true,
    fxaa: true,
    pmremSize: 256,
    densityScale: 0.70,
    maxLocalLights: 6,
    maxShadowLights: 1,
    terrainDetail: 'medium',
    waterDetail: 'medium',
  }),
  high: Object.freeze({
    tier: 'high',
    label: '高',
    dprCap: 2.0,
    shadowSize: 2048,
    csmCascades: 3,
    postFx: true,
    bloom: true,
    gtao: true,
    fxaa: true,
    pmremSize: 256,
    densityScale: 1.0,
    maxLocalLights: 8,
    maxShadowLights: 3,
    terrainDetail: 'high',
    waterDetail: 'high',
  }),
});

const STORAGE_KEY = 'art-desk:quality';
const SOFTWARE_RE = /swiftshader|llvmpipe|softpipe|basic render driver|microsoft basic|warp|software|lavapipe/i;
const DISCRETE_RE = /\bnvidia\b|geforce|rtx|gtx|titan|quadro|lovelace|blackwell|ampere|turing|\bada\b|radeon\s*(rx|pro|vii|r9)|rdna\s*[2-9]|navi\s*\d|arc\s*a\d|apple\s*m[2-9]\s*(pro|max|ultra)/i;
const INTEGRATED_RE = /intel.*(uhd|hd graphics|iris|xe)|radeon\(tm\)\s*graphics|vega\s*\d|mali|adreno|powervr|apple\s*m1\b/i;
const MOBILE_RE = /Android|iPhone|iPad|iPod|Mobile|Tablet/i;

function readWebGLInfo(renderer) {
  try {
    const gl = renderer?.backend?.gl || renderer?.getContext?.();
    if (!gl || typeof gl.getParameter !== 'function') return { adapter: '', maxTex: 0 };
    const ext = gl.getExtension?.('WEBGL_debug_renderer_info');
    const adapter = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : String(gl.getParameter(gl.RENDERER) || '');
    const maxTex = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0;
    return { adapter, maxTex };
  } catch {
    return { adapter: '', maxTex: 0 };
  }
}

async function readWebGPUInfo(renderer) {
  try {
    const device = renderer?.backend?.device;
    const maxTex = Number(device?.limits?.maxTextureDimension2D) || 0;
    const info = device?.adapterInfo || renderer?.backend?.adapter?.info;
    if (info) {
      const parts = [info.vendor, info.architecture, info.device, info.description].filter(Boolean);
      if (parts.length) return { adapter: parts.join(' '), maxTex };
    }
    if (typeof navigator !== 'undefined' && navigator.gpu?.requestAdapter) {
      const adapter = await navigator.gpu.requestAdapter();
      const aInfo = adapter?.info;
      const parts = [aInfo?.vendor, aInfo?.architecture, aInfo?.device, aInfo?.description].filter(Boolean);
      return {
        adapter: parts.join(' '),
        maxTex: maxTex || Number(adapter?.limits?.maxTextureDimension2D) || 0,
        isFallbackAdapter: !!adapter?.isFallbackAdapter,
      };
    }
    return { adapter: '', maxTex };
  } catch {
    return { adapter: '', maxTex: 0 };
  }
}

export async function probeCapabilities(renderer) {
  const isWebGPU = !!renderer?.backend?.isWebGPUBackend;
  const backend = isWebGPU ? 'webgpu' : 'webgl2';
  const ua = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '';
  const isMobile = MOBILE_RE.test(ua);
  const cores = typeof navigator !== 'undefined' ? (Number(navigator.hardwareConcurrency) || 4) : 4;
  const memoryGB = typeof navigator !== 'undefined' ? (Number(navigator.deviceMemory) || 0) : 0;
  const dpr = typeof window !== 'undefined' ? (Number(window.devicePixelRatio) || 1) : 1;

  const gpuInfo = isWebGPU ? await readWebGPUInfo(renderer) : readWebGLInfo(renderer);
  const adapter = gpuInfo.adapter || '';
  const maxTextureDimension2D = gpuInfo.maxTex || (isWebGPU ? 8192 : 4096);
  const isSoftware = !!gpuInfo.isFallbackAdapter || SOFTWARE_RE.test(adapter);
  const isDiscrete = !isSoftware && DISCRETE_RE.test(adapter);
  const isIntegrated = !isSoftware && !isDiscrete && INTEGRATED_RE.test(adapter);

  let recommendedTier = 'medium';
  let reason = 'auto:mainstream-webgpu';

  if (!isWebGPU) {
    recommendedTier = 'low';
    reason = 'auto:webgl2-fallback';
  } else if (isSoftware) {
    recommendedTier = 'low';
    reason = 'auto:software-adapter';
  } else if (isMobile || maxTextureDimension2D < 4096 || (memoryGB > 0 && memoryGB <= 4) || cores <= 2) {
    recommendedTier = 'low';
    reason = isMobile ? 'auto:mobile-device' : 'auto:low-capability';
  } else if (isDiscrete && maxTextureDimension2D >= 8192) {
    recommendedTier = 'high';
    reason = 'auto:discrete-webgpu';
  } else if (isIntegrated) {
    recommendedTier = 'medium';
    reason = 'auto:integrated-webgpu';
  }

  return Object.freeze({
    backend,
    isWebGPU,
    adapter,
    maxTextureDimension2D,
    dpr,
    cores,
    memoryGB,
    isMobile,
    isSoftware,
    isDiscrete,
    isIntegrated,
    recommendedTier,
    reason,
  });
}

function readUrlQuality() {
  try {
    const q = new URLSearchParams(location.search).get('quality')?.toLowerCase();
    return QUALITY_MODES.includes(q) ? q : null;
  } catch {
    return null;
  }
}

function readStoredQuality() {
  try {
    const q = localStorage.getItem(STORAGE_KEY)?.toLowerCase();
    return QUALITY_MODES.includes(q) ? q : null;
  } catch {
    return null;
  }
}

function writeStoredQuality(mode) {
  try {
    if (mode === 'auto') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // Private browsing or storage unavailable
  }
}

export class QualityManager extends EventTarget {
  constructor() {
    super();
    this.urlPinned = readUrlQuality();
    this.mode = this.urlPinned || readStoredQuality() || 'auto';
    this.tier = this.mode === 'auto' ? 'medium' : this.mode;
    this.reason = this.urlPinned ? 'url-param' : (this.mode === 'auto' ? 'init' : 'stored-pref');
    this.caps = {
      backend: 'webgpu',
      isWebGPU: true,
      adapter: '',
      maxTextureDimension2D: 8192,
      dpr: 1,
      cores: 4,
      memoryGB: 0,
      isMobile: false,
      isSoftware: false,
      isDiscrete: false,
      isIntegrated: false,
      recommendedTier: 'medium',
      reason: 'init',
    };

    // Rolling 90-frame ring buffer for deterministic median frame time & FPS hysteresis
    this._samples = new Float32Array(90);
    this._sampleIdx = 0;
    this._sampleCount = 0;
    this._totalFrames = 0;
    this._emaFrameMs = 16.67;
    this._slowSinceMs = 0;
    this._fastSinceMs = 0;
    this._lastSwitchMs = 0;
    this._upgradedOnce = false;
    this._driving = false;
  }

  get preset() {
    return QUALITY_PRESETS[this.tier];
  }

  async init(renderer) {
    this.caps = await probeCapabilities(renderer);
    const prevTier = this.tier;
    if (this.mode === 'auto') {
      this.tier = this.caps.recommendedTier;
      this.reason = this.caps.reason;
    } else {
      this.tier = this.mode;
      this.reason = this.urlPinned ? 'url-param' : 'stored-pref';
    }
    this._lastSwitchMs = performance.now();
    if (this.tier !== prevTier) {
      this.#emitChange(prevTier);
    }
    return this.getQuality();
  }

  setQuality(mode, { persist = true, reason = 'user' } = {}) {
    const next = String(mode || '').toLowerCase();
    if (!QUALITY_MODES.includes(next)) {
      throw new Error(`无效画质档位: ${mode}（可选 auto | low | medium | high）`);
    }
    const prevTier = this.tier;
    const prevMode = this.mode;
    this.mode = next;
    this.tier = next === 'auto' ? this.caps.recommendedTier : next;
    this.reason = next === 'auto' ? this.caps.reason : reason;
    this._slowSinceMs = 0;
    this._fastSinceMs = 0;
    this._lastSwitchMs = performance.now();
    if (persist && !this.urlPinned) writeStoredQuality(next);
    if (this.tier !== prevTier || this.mode !== prevMode) {
      this.#emitChange(prevTier);
    }
    return this.getQuality();
  }

  getQuality() {
    return {
      requested: this.mode,
      active: this.tier,
      tier: this.tier,
      backend: this.caps.backend,
      reason: this.reason,
      preset: this.preset,
      capabilities: this.caps,
    };
  }

  getEffectiveDpr() {
    const nativeDpr = typeof window !== 'undefined' ? (Number(window.devicePixelRatio) || 1) : 1;
    return Math.min(nativeDpr, this.preset.dprCap);
  }

  // driving：玩家正在操控载具（含停车未下车）。驾驶中不做一般降档和升档，
  // 只保留持续严重慢帧（中位 > 66ms 达 3 秒）的降档保护；下车后两者重新累积持续条件。
  recordFrame(frameMs, nowMs = performance.now(), driving = false) {
    driving = driving === true;
    if (driving !== this._driving) {
      this._driving = driving;
      this._slowSinceMs = 0;
      this._fastSinceMs = 0;
    }
    if (!Number.isFinite(frameMs) || frameMs <= 0) return;
    // 后台标签页的停顿不是设备慢，不计入
    if (typeof document !== 'undefined' && document.hidden) return;
    // 超长帧封顶计入而非丢弃：持续 250ms+ 的慢设备也能降档；
    // 切后台回来、断点这类孤立长停顿只占环形缓冲 1 个样本，压不动中位数，不会误降档
    frameMs = Math.min(frameMs, 250);
    this._totalFrames++;
    if (this._totalFrames <= 10) {
      this._emaFrameMs = frameMs;
      return;
    }
    this._emaFrameMs = this._emaFrameMs * 0.9 + frameMs * 0.1;
    this._samples[this._sampleIdx] = frameMs;
    this._sampleIdx = (this._sampleIdx + 1) % this._samples.length;
    if (this._sampleCount < this._samples.length) this._sampleCount++;

    // Runtime FPS hysteresis runs ONLY when mode === 'auto' and after warmup
    if (this.mode !== 'auto' || this._totalFrames < 60 || this._sampleCount < 45) return;
    if (nowMs - this._lastSwitchMs < 15000) return;

    const median = this.getMedianFrameMs();
    const idx = QUALITY_TIERS.indexOf(this.tier);

    // Step down if sustained > 38ms (< 26.3 FPS) for >= 3 seconds; while driving only > 66ms (< 15 FPS)
    if (median > (driving ? 66 : 38) && idx > 0) {
      if (!this._slowSinceMs) this._slowSinceMs = nowMs;
      this._fastSinceMs = 0;
      if (nowMs - this._slowSinceMs >= 3000) {
        const prev = this.tier;
        this.tier = QUALITY_TIERS[idx - 1];
        this.reason = `auto:fps-downgrade(${median.toFixed(1)}ms)`;
        this._slowSinceMs = 0;
        this._lastSwitchMs = nowMs;
        this.#emitChange(prev);
      }
      return;
    }
    this._slowSinceMs = 0;
    if (driving) {
      this._fastSinceMs = 0;
      return;
    }

    // Gentle step-up back toward recommendedTier if plenty of headroom (at most once, no thrashing)
    const maxAutoIdx = QUALITY_TIERS.indexOf(this.caps.recommendedTier);
    if (!this._upgradedOnce && idx < maxAutoIdx && median < 14.5) {
      if (!this._fastSinceMs) this._fastSinceMs = nowMs;
      if (nowMs - this._fastSinceMs >= 12000) {
        const prev = this.tier;
        this.tier = QUALITY_TIERS[idx + 1];
        this.reason = `auto:fps-upgrade(${median.toFixed(1)}ms)`;
        this._fastSinceMs = 0;
        this._upgradedOnce = true;
        this._lastSwitchMs = nowMs;
        this.#emitChange(prev);
      }
    } else {
      this._fastSinceMs = 0;
    }
  }

  getMedianFrameMs() {
    if (!this._sampleCount) return this._emaFrameMs;
    const copy = Array.from(this._samples.subarray(0, this._sampleCount));
    copy.sort((a, b) => a - b);
    return copy[Math.floor(copy.length / 2)];
  }

  getFrameStats() {
    const medianFrameMs = this.getMedianFrameMs();
    const frameMs = this._emaFrameMs;
    const fps = 1000 / Math.max(1, frameMs);
    return {
      fps: Number(fps.toFixed(1)),
      frameMs: Number(frameMs.toFixed(2)),
      medianFrameMs: Number(medianFrameMs.toFixed(2)),
    };
  }

  #emitChange(prevTier) {
    this.dispatchEvent(new CustomEvent('qualitychange', {
      detail: {
        mode: this.mode,
        tier: this.tier,
        prevTier,
        preset: this.preset,
        reason: this.reason,
      },
    }));
  }
}
