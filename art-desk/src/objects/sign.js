// 招牌生成器：高 DPI 离屏 CanvasTexture 中文/双语排版与霓虹自发光灯牌（CONTRACT.md §10）。
import { SIGN_PARAMS as PARAMS, signShape as shape, signExpand as expand } from './generators-core.js';
import { WEATHER_UNIFORMS } from '../render/weather-uniforms.js';
import { getLang, resolveText } from '../ugc/i18n.js';
import { mergeStaticGroupByMaterial } from '../kit/modeling/merge-by-material.js';

export { PARAMS, shape, expand };

function renderSignCanvas(data) {
  if (typeof document === 'undefined') return null;
  const aspect = data.width / Math.max(0.25, data.height);
  const h = 320;
  const w = Math.max(256, Math.min(1024, Math.round(h * aspect)));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Background fill by style
  const bg = data.style === 'neon' ? '#14131c'
    : (data.style === 'street' ? '#1e4a7a'
      : (data.style === 'wood' ? '#5e3d24' : data.bgColor));
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle wood grain or frame border
  if (data.style === 'wood') {
    ctx.strokeStyle = 'rgba(0,0,0,0.14)';
    ctx.lineWidth = 4;
    for (let y = 18; y < h; y += 26) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y + 4); ctx.stroke();
    }
  }

  const pad = 18;
  ctx.strokeStyle = data.style === 'neon' ? data.color : (data.style === 'cafe' ? '#d9b166' : 'rgba(255,255,255,0.65)');
  ctx.lineWidth = data.style === 'neon' ? 7 : 5;
  if (data.style === 'neon') {
    ctx.shadowColor = data.color;
    ctx.shadowBlur = 18;
  }
  ctx.strokeRect(pad, pad, w - pad * 2, h - pad * 2);

  // Typography (Chinese + English crisp sizing)
  const lines = data.lines;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = data.color;

  const usableH = h - pad * 3;
  const lineH = usableH / Math.max(1, lines.length);
  lines.forEach((line, idx) => {
    const isSecondary = idx > 0 && lines.length > 1;
    let fontSize = Math.min(lineH * (isSecondary ? 0.56 : 0.72), w / Math.max(3, line.length * 0.78));
    fontSize = Math.max(22, Math.min(108, Math.round(fontSize)));
    ctx.font = `${isSecondary ? '600' : '700'} ${fontSize}px "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif`;
    const cy = pad * 1.5 + lineH * (idx + 0.5);
    ctx.fillText(line, w / 2, cy, w - pad * 3);
  });

  return canvas;
}

export function build(params, { THREE } = {}) {
  let lang=getLang();
  const localized=()=>expand(params.textI18n ? {...params,text:resolveText(params.textI18n,lang)||params.text} : params);
  const data=localized();
  const root = new THREE.Group();
  root.name = `sign-${data.style}`;

  const canvas = renderSignCanvas(data);
  let tex = null;
  if (canvas) {
    tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
  }

  const boardDepth = 0.08;
  const frameMat = new THREE.MeshStandardMaterial({
    color: data.style === 'street' ? '#4a5560' : (data.style === 'neon' ? '#1c1d26' : '#4a3220'),
    roughness: data.style === 'street' ? 0.45 : 0.78,
    metalness: data.style === 'street' ? 0.55 : 0.05,
  });

  const faceMat = new THREE.MeshStandardMaterial({
    color: tex ? '#ffffff' : data.bgColor,
    map: tex,
    emissive: data.emissive ? (tex ? '#ffffff' : data.color) : '#000000',
    emissiveMap: data.emissive ? tex : null,
    emissiveIntensity: data.emissive ? (data.style === 'neon' ? 0.68 : 0.45) : 0,
    roughness: data.style === 'neon' ? 0.77 : 0.65,
    metalness: 0.05,
  });
  faceMat.userData.noWeather = true;

  // BoxGeometry lists the four narrow sides first, then the two Z faces.
  // Split their index ranges once so the frame can batch with the posts.
  const sides = new THREE.BoxGeometry(data.width, data.height, boardDepth);
  const faces = sides.clone();
  const firstFace = sides.groups[4].start;
  for (const [geo, from, to] of [[sides, 0, firstFace], [faces, firstFace, faces.index.count]]) {
    geo.clearGroups();
    geo.setIndex(new THREE.BufferAttribute(geo.index.array.slice(from, to), 1));
  }
  const frame = new THREE.Mesh(sides, frameMat);
  frame.position.y = data.boardY;
  frame.castShadow = frame.receiveShadow = true;
  frame.name = 'sign-frame';
  root.add(frame);
  const board = new THREE.Mesh(faces, faceMat);
  board.position.y = data.boardY;
  board.castShadow = board.receiveShadow = true;
  board.name = 'sign-board';
  root.add(board);

  // Support posts when postHeight > 0
  if (data.postHeight > 0.05) {
    const postH = data.postHeight + data.height * 0.25;
    const postGeo = new THREE.CylinderGeometry(0.045, 0.052, postH, 6).translate(0, postH / 2, 0);
    const dx = Math.max(0.25, data.width * 0.36);
    for (const sx of data.style === 'street' || data.width < 1.0 ? [0] : [-dx, dx]) {
      const p = new THREE.Mesh(postGeo, frameMat);
      p.position.x = sx;
      p.castShadow = p.receiveShadow = true;
      root.add(p);
    }
    mergeStaticGroupByMaterial(THREE, root);
  }

  root.userData.selfEmissive = true;
  if (data.lightSocket) {
    // A broad luminous face spills light below the lettering. A point at
    // 25 cm in front of the text would blow out the centre of the canvas.
    root.userData.lightSocket = {
      ...data.lightSocket, offset: [0, data.boardY - data.height * 0.45, 0.78],
      intensity: data.lightSocket.intensity * 0.18,
    };
    root.userData.noHalo = true;
  }

  if (data.emissive || params.textI18n) {
    const isNeon = data.style === 'neon';
    root.userData.tick = () => {
      if (params.textI18n && tex && lang!==getLang()) {
        lang=getLang();
        tex.image=renderSignCanvas(localized());
        tex.needsUpdate=true;
      }
      if(!data.emissive)return;
      const night = WEATHER_UNIFORMS.uNightFactor.value;
      // SceneRuntime clones materials before applying per-part overrides.
      if (!board.material.userData.emitOverride) {
        board.material.emissiveIntensity = isNeon ? (0.65 + night * 0.34) : (0.20 + night * 0.64);
      }
    };
  }
  return root;
}
