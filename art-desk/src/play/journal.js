// The visitor's journal: works met and works tried, kept in this browser only.
// Met ids stay under the original key so older data and older builds keep working;
// tried ids sit beside them. Slugs never contain ':', so the two keys cannot collide.
export const MET_PREFIX = 'nc:journal:', TRIED_PREFIX = 'nc:journal:tried:';
const KEEP = 400;

function ids(storage, key) {
  try {
    const list = JSON.parse(storage?.getItem(key) || '[]');
    return Array.isArray(list) ? list.map(String) : [];
  } catch { return []; }
}

export function readJournal(storage, slug) {
  const met = new Set(ids(storage, MET_PREFIX + slug));
  const tried = new Set(ids(storage, TRIED_PREFIX + slug));
  // Trying a work is a way of meeting it.
  for (const id of tried) met.add(id);
  return { met, tried };
}

export function saveJournal(storage, slug, { met, tried }) {
  try {
    storage?.setItem(MET_PREFIX + slug, JSON.stringify([...met].slice(-KEEP)));
    if (tried.size) storage?.setItem(TRIED_PREFIX + slug, JSON.stringify([...tried].slice(-KEEP)));
  } catch {}
}

// Returns true when the work was not tried before.
export function markTried(journal, id) {
  if (!id || journal.tried.has(id)) return false;
  journal.tried.add(id);
  journal.met.add(id);
  return true;
}

// The nearest credited work that can be operated here and has not been tried yet.
// `operable` maps a work id to the position of its machine.
export function nextToTry(works, journal, me, operable) {
  let best = null;
  for (const w of works) {
    const at = operable?.get(w.id);
    if (!at || journal.tried.has(w.id)) continue;
    const d = Math.hypot(at.x - me.x, at.z - me.z);
    if (!best || d < best.d) best = { ...w, x: at.x, z: at.z, d };
  }
  return best;
}
