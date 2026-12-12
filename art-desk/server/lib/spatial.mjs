import { CHUNK_SIZE_M, PARCEL_CELL_SIZE_M, MAX_CHUNKS_PER_COMMIT } from '../../tools/wishdesk-contract.mjs';
export { CHUNK_SIZE_M, PARCEL_CELL_SIZE_M, MAX_CHUNKS_PER_COMMIT };

function gridIndex(value, size) {
  const index = Math.floor(value / size);
  if (!Number.isFinite(value) || !Number.isSafeInteger(index)) {
    throw new RangeError('Invalid world coordinate');
  }
  return index || 0;
}

export function worldToChunk(x, z) {
  const cx = gridIndex(x, CHUNK_SIZE_M);
  const cz = gridIndex(z, CHUNK_SIZE_M);
  return { cx, cz, chunkId: `c_${cx}_${cz}` };
}

export function worldToParcelCell(x, z) {
  const gx = gridIndex(x, PARCEL_CELL_SIZE_M);
  const gz = gridIndex(z, PARCEL_CELL_SIZE_M);
  return { gx, gz, cellId: `p_${gx}_${gz}` };
}

function coordinates(point) {
  if (!Array.isArray(point)) return [point?.x, point?.z];
  if (point.length !== 2 && point.length !== 3) throw new RangeError('Invalid AABB point');
  return [point[0], point[point.length - 1]];
}

function gridBounds(min, max, size, prefix) {
  const [minX, minZ] = coordinates(min);
  const [maxX, maxZ] = coordinates(max);
  if (minX > maxX || minZ > maxZ) throw new RangeError('Invalid AABB bounds');
  const firstX = gridIndex(minX, size);
  const lastX = gridIndex(maxX, size);
  const firstZ = gridIndex(minZ, size);
  const lastZ = gridIndex(maxZ, size);
  const ids = [];
  // Closed AABBs include both endpoints. Iterate in numeric X, then Z order.
  for (let x = firstX; x <= lastX; x++) {
    for (let z = firstZ; z <= lastZ; z++) ids.push(`${prefix}_${x}_${z}`);
  }
  return ids;
}

export function aabbToChunks(min, max) {
  return gridBounds(min, max, CHUNK_SIZE_M, 'c');
}

export function aabbToParcelCells(min, max) {
  return gridBounds(min, max, PARCEL_CELL_SIZE_M, 'p');
}

export function validateCommitSpatialScope(touchedChunks, maxChunks = MAX_CHUNKS_PER_COMMIT) {
  const count = new Set(touchedChunks).size;
  return count > maxChunks
    ? { ok: false, count, maxChunks, code: 'CHUNK_SCOPE_EXCEEDED' }
    : { ok: true, count, maxChunks };
}
