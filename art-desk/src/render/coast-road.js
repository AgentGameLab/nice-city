// The original public boulevard used two bottom-anchored boxes whose tops
// coincide at 15.16 m. Later templates reuse both IDs for unrelated objects.
// Keep this render projection out of saved nodes, editor diffs and other cities.
const deckId = 'n_pc0002', paintId = 'n_pc0003';
const stripe = { width: .24, length: 134, color: '#ff9e5e' };
const bare = { stripe: null }, painted = { stripe }, absorbed = { absorbed: true };

function originalBox(node, y, size, color) {
  const { p, r, s } = node?.transform || {};
  const params = node?.params;
  return node?.kind === 'box' && !node.parent && !Object.keys(node.meta || {}).length
    && params?.color === color && Object.keys(params).every(k => k === 'size' || k === 'color')
    && params.size?.length === 3 && size.every((v, i) => params.size[i] === v)
    && p?.[0] === 0 && p[1] === y && p[2] === 0
    && Array.isArray(r) && r.length === 3 && r.every(v => v === 0)
    && Array.isArray(s) && s.length === 3 && s.every(v => v === 1);
}

export function coastRoadParts(sceneId, get) {
  const parts = new Map();
  if (sceneId !== 'polite-coast') return parts;
  const deck = get(deckId), paint = get(paintId);
  if (!originalBox(deck, 15.04, [11.5, .12, 140], '#2b2d38')
    || deck.overrides?.roughnessMul !== .45
    || Object.keys(deck.overrides).some(k => k !== 'roughnessMul' && k !== 'visible')) return parts;
  parts.set(deckId, bare);
  const emit = paint?.overrides?.emit;
  if (originalBox(paint, 15.12, [stripe.width, .04, stripe.length], stripe.color)
    && emit?.color === stripe.color && emit.intensity === 1.6 && emit.autoNight === false
    && Object.keys(paint.overrides).every(k => k === 'emit' || k === 'visible')) {
    if (paint.overrides.visible !== false) parts.set(deckId, painted);
    parts.set(paintId, absorbed);
  }
  return parts;
}
