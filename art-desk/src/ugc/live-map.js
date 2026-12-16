// X points right, +Z points down. All markers and click targets use the same projection.
const labels = {
  en: { map: 'Map · Select a work or a location', changed: 'A work you visited changed', go: 'Visit' },
  'zh-CN': { map: '地图 · 点选作品或位置', changed: '你看过的作品有更新', go: '去看看' },
  ja: { map: '地図 · 作品や場所を選ぶ', changed: '訪れた作品が更新されました', go: '見に行く' },
};
export const mapLabels = lang => labels[lang] || labels.en;
const size = 224, mid = size / 2, scale = 1.8;
const point = (x, z, frame) => [mid + (x - frame.x) * scale, mid + (z - frame.z) * scale];
const valid = n => Number.isSafeInteger(n) && n > 0;

export function mapEntries(scene) {
  const works = new Map(), roads = [], buildings = [];
  for (const n of scene?.nodes || []) {
    const p = n.transform?.p;
    if (!Array.isArray(p) || !p.every(Number.isFinite) || n.overrides?.visible === false) continue;
    const [x, , z] = p, yaw = (n.transform.r?.[1] || 0) * Math.PI / 180;
    const { workId, subjectRev } = n.meta || {};
    if (typeof workId === 'string' && workId && !works.has(workId)) {
      works.set(workId, { id: n.id, workId, x, z, rev: subjectRev, kind: n.kind });
    }
    const q = n.params || {};
    if (n.kind === 'path' && Array.isArray(q.points) && !['fence', 'string_lights'].includes(q.style)) {
      roads.push({ x, z, yaw, width: q.width || 1.4, points: q.points, road: q.style === 'asphalt', s: n.transform.s });
    }
    if (n.kind === 'box' && q.size?.[1] >= 1) buildings.push({ x, z, yaw, w: q.size[0], h: q.size[2] });
  }
  return { works, roads, buildings };
}

export function pickMap(frame, x, y, tolerance = 14) {
  let closest = null, distance = tolerance;
  for (const work of frame.works.values()) {
    const [u, v] = point(work.x, work.z, frame);
    if (Math.hypot(u - mid, v - mid) > mid - 4) continue;
    const d = Math.hypot(x - u, y - v);
    if (d < distance) { closest = work; distance = d; }
  }
  if (closest) return { nodeIds: [closest.id] };
  return { x: frame.x + (x - mid) / scale, z: frame.z + (y - mid) / scale };
}

// Local, bounded & public-only. No world text, coordinates, user identity, session or timestamps.
export function checkVisits(storage, slug, works, visiting = null) {
  if (!storage || !slug) return null;
  const key = 'nc:visits:1:' + slug;
  let rows;
  try { rows = JSON.parse(storage.getItem(key) || '[]'); } catch { rows = []; }
  const kept = [];
  let change;
  for (const row of Array.isArray(rows) ? rows.slice(0, 24) : []) {
    if (!Array.isArray(row)) continue;
    const [id, rev, told] = row, work = works.get(id);
    if (!work || !valid(rev) || !valid(work.rev) || id === visiting?.workId || work.rev < rev) continue;
    if (!visiting && !change && work.rev > rev && told !== work.rev) change = { ...work, previous: rev };
    kept.push([id, rev, id === change?.workId ? work.rev : valid(told) ? told : rev]);
  }
  if (visiting && valid(visiting.rev)) kept.unshift([visiting.workId, visiting.rev, visiting.rev]);
  try {
    if (kept.length) storage.setItem(key, JSON.stringify(kept.slice(0, 24)));
    else storage.removeItem(key);
  } catch { /* Navigation still works without storage. */ }
  return change;
}

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const sea = '#23394a', deep = rgb('#165271'), shallow = rgb('#257793'), sand = rgb('#c5ac85'), land = rgb('#41575a');

// Terrain is sampled into one ImageData (2×2 pixels per sample) and put once,
// instead of one fillRect per sample. Same thresholds and colours.
function paintBase(g, frame, records) {
  let image = null;
  for (const rec of records.values()) {
    if (rec.json?.kind !== 'terrain') continue;
    const field = rec.content?.userData;
    if (!field?.heightAt || !field.terrainState) continue;
    if (!image) {
      image = g.createImageData(size, size);
      const [r, gr, b] = rgb(sea), px = image.data;
      for (let i = 0; i < px.length; i += 4) { px[i] = r; px[i + 1] = gr; px[i + 2] = b; px[i + 3] = 255; }
    }
    const px = image.data, p = rec.json.transform.p;
    for (let u = 0; u < size; u += 2) for (let v = 0; v < size; v += 2) {
      const x = frame.x + (u - mid) / scale - p[0], z = frame.z + (v - mid) / scale - p[2];
      const d = field.heightAt(x, z) - field.terrainState.seaY;
      const c = d < -0.8 ? deep : d < 0 ? shallow : d < 0.4 ? sand : land;
      for (let i = (v * size + u) * 4, row = 0; row < 2; row++, i += size * 4) {
        px[i] = px[i + 4] = c[0]; px[i + 1] = px[i + 5] = c[1]; px[i + 2] = px[i + 6] = c[2]; px[i + 3] = px[i + 7] = 255;
      }
    }
  }
  if (image) g.putImageData(image, 0, 0);
  else { g.fillStyle = sea; g.fillRect(0, 0, size, size); }
  g.save();
  g.translate(mid - frame.x * scale, mid - frame.z * scale);
  g.scale(scale, scale);
  for (const b of frame.buildings) {
    g.save(); g.translate(b.x, b.z); g.rotate(-b.yaw);
    g.fillStyle = '#293740'; g.fillRect(-b.w / 2, -b.h / 2, b.w, b.h); g.restore();
  }
  for (const road of frame.roads) {
    g.save(); g.translate(road.x, road.z); g.rotate(-road.yaw);
    g.scale(road.s?.[0] || 1, road.s?.[2] || 1);
    g.lineJoin = 'round'; g.beginPath();
    for (const pt of road.points) if (Array.isArray(pt)) g.lineTo(pt[0], pt.at(-1));
    g.lineWidth = road.width; g.strokeStyle = road.road ? '#182a42' : '#d3b48a'; g.stroke();
    if (road.road) {
      g.setLineDash([3, 3]); g.lineWidth = 0.85; g.strokeStyle = '#f7ebce'; g.stroke();
    }
    g.restore();
  }
  g.restore();
  for (const work of frame.works.values()) {
    const [x, y] = point(work.x, work.z, frame);
    if (Math.hypot(x - mid, y - mid) > mid - 4) continue;
    g.beginPath(); g.arc(x, y, 6, 0, Math.PI * 2);
    g.fillStyle = work.kind === 'vehicle' ? '#ff758e' : '#ffd166';
    g.fill(); g.lineWidth = 2.5; g.strokeStyle = '#162032'; g.stroke();
  }
}

export function mountLiveMap(button, { getMapScene, onMinimapFocus, onToast, getLang }) {
  const canvas = button.querySelector('canvas');
  const g = canvas.getContext('2d');
  const layer = document.createElement('canvas');
  layer.width = layer.height = size;
  let data, frame, scene, interval, last, returnCheck;
  const records = (s) => {
    if (scene !== s.scene) {
      scene = s.scene;
      data = mapEntries(scene);
      frame = null;
    }
    return data.works;
  };
  function history(s, id) {
    if (!s?.remember || !s.scene) return;
    const works = records(s);
    const work = id && works.get(s.records.get(id)?.json?.meta?.workId);
    if (id && !work) return;
    let storage;
    try { storage = localStorage; } catch { return; }
    const changed = checkVisits(storage, s.slug, works, work);
    if (!changed) return;
    const l = mapLabels(getLang());
    onToast(l.changed, 'v' + changed.previous + ' → v' + changed.rev, 'info', 9000, {
      label: l.go,
      onClick() {
        const now = getMapScene();
        if (!now?.remember || now.slug !== s.slug) return;
        const current = records(now).get(changed.workId);
        if (current && current.rev >= changed.rev) onMinimapFocus({ nodeIds: [current.id] });
      },
    });
  }
  function draw() {
    const s = getMapScene();
    if (!g || !s?.scene || button.hidden) return;
    records(s);
    const { x, z, yaw } = s.actor || s.target;
    if (!frame || Math.hypot(frame.x - x, frame.z - z) > 26) {
      frame = { ...data, x, z };
      paintBase(layer.getContext('2d'), frame, s.records);
    } else if (last?.x === x && last.z === z && last.yaw === yaw) return;
    last = { x, z, yaw };
    g.drawImage(layer, 0, 0);
    g.save(); g.translate(...point(x, z, frame));
    g.fillStyle = '#77fcff'; g.strokeStyle = '#101d30'; g.lineWidth = 3;
    g.beginPath();
    if (s.actor) {
      g.rotate(Math.PI - yaw); g.moveTo(0, -15); g.lineTo(10, 11); g.lineTo(0, 7); g.lineTo(-10, 11); g.closePath();
      g.fill(); g.stroke();
    } else {
      g.arc(0, 0, 10, 0, Math.PI * 2); g.strokeStyle = '#77fcff'; g.stroke();
    }
    g.restore();
  }
  function choose(event) {
    draw();
    if (!frame) return;
    const r = canvas.getBoundingClientRect();
    const hit = pickMap(frame, event.detail ? (event.clientX - r.left) * size / r.width : mid,
      event.detail ? (event.clientY - r.top) * size / r.height : mid);
    const s = getMapScene();
    onMinimapFocus(hit.nodeIds ? hit : { center: [hit.x, s.groundY(hit.x, hit.z) ?? 0, hit.z] });
  }
  button.addEventListener('click', choose);
  return {
    start() {
      if (interval) return;
      draw();
      // The first live pulse may replace a cached public scene just after adoption.
      returnCheck = setTimeout(() => history(getMapScene()), 1250);
      interval = setInterval(draw, 120);
    },
    visit: id => { if (id) history(getMapScene(), id); },
    destroy() { clearTimeout(returnCheck); clearInterval(interval); button.removeEventListener('click', choose); },
  };
}
