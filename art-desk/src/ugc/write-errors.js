import { ROAD_CLEARANCE } from '../../tools/wishdesk-contract.mjs';

// Readable text for a rejected world write. A road clearance refusal names the
// blocking node and the road instead of showing only the error code.
export function writeErrorText(res, t, fallback = '') {
  if (res?.errorCode === ROAD_CLEARANCE.code) {
    const details = res.data?.error?.details || {};
    return t('build.roadBlocked', {
      node: details.nodeId || '?', road: details.roadId || '?', clearance: details.clearanceM ?? ROAD_CLEARANCE.clearanceM,
    });
  }
  return res?.errorMessage || fallback;
}
