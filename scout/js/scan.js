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
import { orSaved, savedAround, isFresh } from './offline.js';
import { distance } from './geo.js';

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

// Up to this radius the server first reads everything in the area once and then
// picks from that in memory. Measured Dec 2026: Kastav at 2 km took 5–28 s with a
// filter per kind of thing (each reads the area's ways again), and ~3–4 s this way.
export const SET_MAX_RADIUS = 3000;

// "a.n" filters a set already in memory; "(s,w,n,e)" searches the database.
const from = (filter, src) => src.startsWith('(') ? filter + src : filter.replace(/^(nwr|node|way|rel)/, `$1.${src}`);

export function areaQuery(p, radius, { strategy = radius <= SET_MAX_RADIUS ? 'set' : 'filters' } = {}) {
  const c = snapPoint(p);
  const s = `(${bboxOf(c, radius + SNAP_MARGIN)})`;
  const lr = Math.min(radius, LAYER_MAX_RADIUS) + SNAP_MARGIN;
  const kr = PARKING_RADIUS + SNAP_MARGIN;
  const l = `(${bboxOf(c, lr)})`;
  const k = `(${bboxOf(c, kr)})`;
  let head = '', S = s, L = l, K = k;
  if (strategy === 'set') {
    // One read of the area that covers all three parts.
    const outer = Math.max(radius, PARKING_RADIUS) + SNAP_MARGIN;
    head = `nwr(${bboxOf(c, outer)})->.a;\n`;
    S = 'a';
    L = lr >= outer ? 'a' : `a${l}`;
    K = kr >= outer ? 'a' : `a${k}`;
  }
  const pick = (f, src) => src.startsWith('a(') ? from(f, 'a') + src.slice(1) : from(f, src);
  return `[out:json][timeout:25];
${head}(
  ${SUBJECT_FILTERS.map(f => pick(f, S)).join(';\n  ')};
);
out center tags qt 500;
make ${MARK} part="layers";
out;
(
  ${LAYER_FILTERS.map(f => pick(f, L)).join(';\n  ')};
);
out geom qt 600;
make ${MARK} part="parking";
out;
${pick('nwr[amenity=parking]', K)};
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
  // Inside a saved trip the answer is already here: use it at once, signal or not.
  const saved = await savedScan(origin, radius);
  if (saved?.saved.full && isFresh(saved.saved.trip)) return saved;
  return orSaved(liveScan(origin, radius, { signal, onSlow }), () => saved, { signal, patience: 8000 });
}

const centreOf = el => Number.isFinite(el.lat) ? el : el.center || el.geometry?.[0];
/** The same result worked out from a saved trip, for any pin inside it, or null. */
export async function savedScan(origin, radius) {
  const s = await savedAround(origin, radius);
  if (!s) return null;
  const within = (list, r) => list.filter(el => { const c = centreOf(el); return c && distance(origin, { lat: c.lat, lng: c.lon }) <= r + 3000; });
  const { parts } = s.pack;
  const lr = Math.min(radius, LAYER_MAX_RADIUS);
  const parkingAll = toParking(within(parts.parking, PARKING_FAR_RADIUS), origin);
  const near = parkingAll.filter(p => p.distance <= PARKING_RADIUS);
  return {
    subjects: toSubjects(within(parts.subjects, radius), origin).filter(x => x.distance <= radius * 1.05),
    layerItems: toLayerItems(within(parts.layers, lr), origin).filter(x => x.distance <= lr * 1.05),
    parking: needsFarParking(near) ? parkingAll.filter(p => p.distance <= PARKING_FAR_RADIUS) : near,
    saved: { trip: s.trip, full: s.full },
  };
}

async function liveScan(origin, radius, { signal, onSlow } = {}) {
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
