// One Overpass request per pin: subjects, photo layers and parking together.
//
// Public Overpass servers give each visitor only a couple of query slots and
// start refusing (HTTP 429) or banning visitors who send many requests at once.
// Asking for everything in one request uses one slot, so the scan is faster and
// is not refused. The reply is split into its three parts by marker elements
// that the query itself writes between them.
import { overpass } from './api.js';
import { bboxOf, SUBJECT_FILTERS, toSubjects, toParking, parkingQuery } from './places.js';
import { LAYER_FILTERS, toLayerItems } from './layers.js';

export const PARKING_RADIUS = 1500;
export const PARKING_FAR_RADIUS = 4000;
export const LAYER_MAX_RADIUS = 5000;

// Pins are snapped to a ~200 m grid (and the scanned area grown to match) so
// that nearby pins reuse the same cached reply instead of asking again.
const GRID = 0.002;
const SNAP_MARGIN = 200;
export function snapPoint(p) {
  const q = n => Math.round(n / GRID) * GRID;
  return { lat: +q(p.lat).toFixed(6), lng: +q(p.lng).toFixed(6) };
}

const MARK = 'photoscout';

export function areaQuery(p, radius) {
  const c = snapPoint(p);
  const s = `(${bboxOf(c, radius + SNAP_MARGIN)})`;
  const l = `(${bboxOf(c, Math.min(radius, LAYER_MAX_RADIUS) + SNAP_MARGIN)})`;
  const k = `(${bboxOf(c, PARKING_RADIUS + SNAP_MARGIN)})`;
  return `[out:json][timeout:25];
(
  ${SUBJECT_FILTERS.map(f => f + s).join(';\n  ')};
);
out center tags qt 500;
make ${MARK} part="layers";
out;
(
  ${LAYER_FILTERS.map(f => f + l).join(';\n  ')};
);
out geom qt 600;
make ${MARK} part="parking";
out;
nwr[amenity=parking]${k};
out center tags qt 300;`;
}

/** Split a combined reply into its parts, at the marker elements. */
export function splitParts(elements) {
  const parts = { subjects: [], layers: [], parking: [] };
  let cur = parts.subjects;
  let markers = 0;
  for (const el of elements || []) {
    if (el.type === MARK) {
      markers++;
      cur = parts[el.tags?.part] || cur;
      continue;
    }
    cur.push(el);
  }
  parts.complete = markers === 2;
  return parts;
}

/**
 * Scan the area around a pin. Resolves with everything the place panel needs:
 * { subjects, layerItems, parking }. Parking looks further out (one extra,
 * small request) only when there are fewer than three free or check-on-site
 * car parks close by.
 */
export async function scanArea(origin, radius, { signal, onSlow } = {}) {
  const data = await overpass(areaQuery(origin, radius), { signal, onSlow, near: origin });
  const parts = splitParts(data.elements);
  if (!parts.complete) throw new Error('incomplete reply from the map data service');
  const subjects = toSubjects(parts.subjects, origin).filter(s => s.distance <= radius * 1.05);
  const lr = Math.min(radius, LAYER_MAX_RADIUS);
  const layerItems = toLayerItems(parts.layers, origin).filter(x => x.distance <= lr * 1.05);
  const parking = toParking(parts.parking, origin).filter(p => p.distance <= PARKING_RADIUS);
  return { subjects, layerItems, parking };
}

/** Car parks further out, for when there are few near the pin. */
export async function farParking(origin, { signal } = {}) {
  const data = await overpass(parkingQuery(snapPoint(origin), PARKING_FAR_RADIUS + SNAP_MARGIN), { signal, near: origin });
  return toParking(data.elements, origin).filter(p => p.distance <= PARKING_FAR_RADIUS);
}

export const needsFarParking = list => list.filter(p => p.fee !== 'paid').length < 3;
