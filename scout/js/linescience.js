// The measurable side of energy lines: what can actually be calculated and
// tested, kept apart from the belief side in mystic.js.
//
// 1. Ley alignments vs. chance (Monte Carlo). The method statisticians used on
//    ley lines (Broadbent 1980, "Simulating the ley hunter", J. R. Stat. Soc. A
//    143; Furness 1984; Williamson & Bellamy 1983): count the alignments in
//    the real sites, then in many random sets of the same number of sites in
//    the same area, and see how often chance does as well. Two kinds of random
//    set: spread evenly (the classic test) and "clustered", each real site
//    moved a short random distance so towns and ridges keep their clumps
//    (Broadbent's main criticism of the even test).
// 2. Synchronic line candidates vs. chance: how often random sites give a
//    great circle from Damanhur through as many sites as the best real one.
// 3. Damanhur's own geometry: its two published statements checked as maths.
// 4. Active faults (measured): the GEM Global Active Faults Database, and a
//    test of whether this area's sacred places sit closer to faults than
//    random points do. Faults are the one physical thing energy-line writers
//    point to (e.g. the "tectonic strain" idea of Persinger and Devereux)
//    that is mapped and testable.
import { recorderFor, savedJSON } from './offline.js';
import { distance, bearing, destination, EARTH_RADIUS } from './geo.js';
import { detectAlignments, crossTrack, DAMANHUR } from './mystic.js';

/** Seeded random numbers, so every result can be reproduced exactly. */
export function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const kLng = lat => 111320 * Math.cos(lat * Math.PI / 180);

/** A random point evenly spread in the disc of `radius` m around origin. */
function inDisc(origin, radius, r) {
  const d = radius * Math.sqrt(r()), a = r() * 2 * Math.PI;
  return { lat: origin.lat + d * Math.cos(a) / 111320, lng: origin.lng + d * Math.sin(a) / kLng(origin.lat) };
}

/** p moved a random distance up to `max` m in a random direction. */
function jitter(p, max, r) {
  const d = max * Math.sqrt(r()), a = r() * 2 * Math.PI;
  return { lat: p.lat + d * Math.cos(a) / 111320, lng: p.lng + d * Math.sin(a) / kLng(p.lat) };
}

/** Share of trials at least as extreme as observed, with the +1 correction so p is never 0. */
const pValue = (hits, trials) => (hits + 1) / (trials + 1);

/** Plain words for a p value. */
export function verdict(p) {
  if (p < 0.01) return 'very unlikely to be chance';
  if (p < 0.05) return 'unlikely to be chance (p < 0.05)';
  if (p < 0.2) return 'weak: chance gives this fairly often';
  return 'what chance alone gives';
}

/**
 * Ley alignments vs. chance. `pool` is the site list leyLines() searched,
 * `observed` the number of lines it found. Returns, for each kind of random
 * set, the mean number of lines and p = share of random sets with at least as
 * many lines, and the same for the most sites on one line (`bestObserved`).
 * `observed` must be counted with the same `cap` (not the 6
 * lines the list shows), or the comparison is unfair.
 */
export async function leySignificance(pool, origin, radius, opts, observed, bestObserved, { trials = 20, clusterShift, cap = 150 } = {}) {
  const shift = clusterShift ?? Math.max(300, radius / 12);
  const run = async (make, salt) => {
    const r = rng(pool.length * 7919 + Math.round(radius) + salt);
    let total = 0, hits = 0, bestHits = 0, bestTotal = 0;
    for (let t = 0; t < trials; t++) {
      const fake = pool.map(p => ({ ...make(p, r), lineWeight: p.lineWeight }));
      const found = detectAlignments(fake, origin, { ...opts, maxLines: cap });
      const n = found.length, best = found.reduce((m, l) => Math.max(m, l.distinct), 0);
      total += n;
      bestTotal += best;
      if (n >= observed) hits++;
      if (best >= bestObserved) bestHits++;
      // Let the page breathe between trials (this runs on phones too).
      await new Promise(res => setTimeout(res, 0));
    }
    return { mean: total / trials, p: pValue(hits, trials), bestMean: bestTotal / trials, bestP: pValue(bestHits, trials) };
  };
  const uniform = await run((p, r) => inDisc(origin, radius, r), 1);
  const clustered = await run((p, r) => jitter(p, shift, r), 2);
  return { trials, shift: Math.round(shift), observed, best: bestObserved, cap, uniform, clustered, p: Math.max(uniform.p, clustered.p), bestP: Math.max(uniform.bestP, clustered.bestP) };
}

/** Most sacred sites any single great circle from Damanhur collects (the same search synchronicCandidates does). */
export function bestFromHall(pts, tolerance) {
  let best = 0;
  for (const p of pts) {
    const brg = bearing(DAMANHUR, p);
    let n = 0;
    for (const q of pts) if (Math.abs(crossTrack(q, DAMANHUR, brg)) <= tolerance) n++;
    if (n > best) best = n;
  }
  return best;
}

/** Synchronic candidates vs. chance: how often random sites give a line from the Hall as full as the best real one. */
export function syncSignificance(pts, origin, radius, best, { tolerance = 150, trials = 200 } = {}) {
  if (!best || pts.length < 3) return null;
  const r = rng(pts.length * 104729 + Math.round(radius));
  let hits = 0, total = 0;
  for (let t = 0; t < trials; t++) {
    const fake = pts.map(() => inDisc(origin, radius, r));
    const b = bestFromHall(fake, tolerance);
    total += b;
    if (b >= best) hits++;
  }
  return { trials, best, mean: total / trials, p: pValue(hits, trials) };
}

/**
 * Damanhur's statements as geometry. Damanhur says its 18 main lines "join
 * together at the north and south poles" and that four of them meet at the
 * Hall of Spheres (and four in Tibet). A straight line on the globe through
 * both poles is a meridian, and meridians only cross at the poles. So:
 * - exactly one straight pole-to-pole line can pass the Hall: its meridian;
 * - the other three lines meeting there cannot be straight, so their routes
 *   cannot be calculated from these statements.
 * Returns that meridian as a MysticLine, with the pin's distance from it.
 */
export function hallMeridian(origin) {
  const lng = DAMANHUR.lng;
  // Ground distance from the pin to the meridian (a great circle): asin(sin Δλ · cos φ).
  const dl = (origin.lng - lng) * Math.PI / 180;
  const dist = Math.abs(Math.asin(Math.sin(dl) * Math.cos(origin.lat * Math.PI / 180))) * EARTH_RADIUS;
  const path = [];
  for (let lat = -84; lat <= 84; lat += 2) path.push({ lat, lng });
  return {
    id: 'sync-meridian', type: 'synchronic', claim: 'derived',
    name: 'Pole-to-pole line through the Hall of Spheres',
    note: `Damanhur says all 18 main synchronic lines join at the North and South Poles, and four meet at the Hall. The only straight line on the globe that does both is the Hall's meridian, ${lng.toFixed(3)}° E, so this one is worked out from Damanhur's own words. Straight pole-to-pole lines cross nowhere but at the poles, so the other three lines through the Hall (and the four Damanhur places in Tibet) must curve: their routes can't be calculated, only copied from Tarassaco's maps.`,
    sources: [{ label: 'Damanhur: lines join at the poles', url: 'https://www.natureevolutionaries.com/ne/2018/12/1/findhorn-meets-the-matrix' }, ...DAMANHUR.sources.slice(0, 1)],
    path, members: [], distanceFromPin: Math.round(dist),
    stats: { meridian: lng, fromPin: Math.round(dist) },
  };
}

// ---------- Active faults (GEM Global Active Faults Database) ----------

export const FAULTS_SOURCE = {
  label: 'GEM Global Active Faults (Styron & Pagani 2020, CC BY-SA 4.0)',
  url: 'https://github.com/GEMScienceTools/gem-global-active-faults',
};
const TILE = 5;

/** Tile names (south-west corners) covering a box around origin. */
export function faultTiles(origin, radius) {
  const dLat = radius / 111320, dLng = radius / kLng(origin.lat);
  const out = new Set();
  for (const lat of [origin.lat - dLat, origin.lat + dLat]) for (const lng of [origin.lng - dLng, origin.lng + dLng]) {
    out.add(`${Math.floor(lat / TILE) * TILE}_${Math.floor(lng / TILE) * TILE}`);
  }
  return [...out];
}

/** Distance (m) from p to a polyline of [lng, lat] pairs (flat local projection, fine below ~100 km). */
export function distanceToPolyline(p, coords) {
  const k = kLng(p.lat);
  let best = Infinity;
  for (let i = 0; i < coords.length - 1; i++) {
    const ax = (coords[i][0] - p.lng) * k, ay = (coords[i][1] - p.lat) * 111320;
    const bx = (coords[i + 1][0] - p.lng) * k, by = (coords[i + 1][1] - p.lat) * 111320;
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

/** Nearest fault to p: { fault, dist }. */
export function nearestFault(p, faults) {
  let best = { fault: null, dist: Infinity };
  for (const f of faults) {
    const d = distanceToPolyline(p, f.c);
    if (d < best.dist) best = { fault: f, dist: d };
  }
  return best;
}

/**
 * Do the area's sacred places sit closer to active faults than random points?
 * Compares their median distance with the median of the same number of random
 * points in the same disc. p = share of random sets at least as close.
 */
export function faultProximityTest(sites, faults, origin, radius, { trials = 200 } = {}) {
  if (!faults.length || sites.length < 5) return null;
  const median = a => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const observed = median(sites.map(p => nearestFault(p, faults).dist));
  const r = rng(sites.length * 15485863 + Math.round(radius));
  let hits = 0, total = 0;
  for (let t = 0; t < trials; t++) {
    const m = median(sites.map(() => nearestFault(inDisc(origin, radius, r), faults).dist));
    total += m;
    if (m <= observed) hits++;
  }
  return { trials, sites: sites.length, observed: Math.round(observed), random: Math.round(total / trials), p: pValue(hits, trials) };
}

/** Load the fault tiles for the area (same-origin static files) and keep faults within `keep` m. */
export async function loadFaults(origin, radius, { signal, base = new URL('../data/faults/', import.meta.url) } = {}) {
  const keep = radius * 4;
  const lists = await Promise.all(faultTiles(origin, keep).map(async t => {
    const url = new URL(`${t}.json`, base).href;
    const keep = async list => { await recorderFor(signal)?.json(url, list); return list; };
    const res = await fetch(url, { signal }).catch(async err => {
      const saved = await savedJSON(url);
      if (!saved) throw err;
      return { ok: true, json: () => saved };
    });
    if (res.status === 404) return keep([]);
    if (!res.ok) throw new Error(`faults ${res.status}`);
    return keep(await res.json());
  }));
  const seen = new Set();
  const out = [];
  for (const f of lists.flat()) {
    const key = f.c[0].join() + f.c.at(-1).join();
    if (seen.has(key)) continue;
    seen.add(key);
    if (distanceToPolyline(origin, f.c) <= keep) out.push(f);
  }
  return out;
}

/** Faults as MysticLines (type 'fault', claim 'measured'), nearest first. */
export function faultLines(faults, origin) {
  return faults.map((f, i) => {
    const dist = distanceToPolyline(origin, f.c);
    let length = 0;
    for (let j = 1; j < f.c.length; j++) length += distance({ lng: f.c[j - 1][0], lat: f.c[j - 1][1] }, { lng: f.c[j][0], lat: f.c[j][1] });
    return {
      id: `fault-${i + 1}`, type: 'fault', claim: 'measured',
      name: f.n ? `${f.n} fault` : 'Active fault (unnamed)',
      path: f.c.map(([lng, lat]) => ({ lat, lng })), members: [],
      distanceFromPin: Math.round(dist),
      stats: { length: Math.round(length), slip: f.t || '', rate: Number.isFinite(f.r) ? f.r : null, catalog: f.k || '' },
      sources: [FAULTS_SOURCE],
    };
  }).sort((a, b) => a.distanceFromPin - b.distanceFromPin);
}

