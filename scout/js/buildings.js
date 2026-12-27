// Which buildings stand in the way of a photo?
//
// The Views list checks hills only. Here every camera spot is checked again
// against the building footprints in OpenStreetMap: rays go from the camera to
// a grid of points across the subject, and a ray is blocked when it meets a
// building that is taller than the ray is there.
//
// Few buildings have a mapped height (measured Dec 2026: 23% in the centre of
// Rijeka, about 1% in Kastav and Opatija), so each one gets a lowest, a likely
// and a highest height. If the answer is the same for all three it does not hang
// on the guess; if not, the result says so.
import { overpass } from './api.js';
import { distance, destination, bearing, compass, angleDiff } from './geo.js';
import { distanceBand, WALKABLE, SPOT_LABEL, SPOT_BONUS } from './vantage.js';
import { lensAdvice } from './optics.js';
import { loadDEM, sightline } from './terrain.js';

const EYE = 1.6;
const EFFECTIVE_RADIUS = 6371008.8 * 4 / 3; // standard refraction
const SEE_THROUGH = /^(roof|carport|canopy|no|ruins|collapsed|demolished|bridge|tent|grandstand)$/;

// ---------- Heights ----------

const TYPE_HEIGHT = [
  [/^(garages?|shed|hut|shelter|kiosk|toilets|greenhouse|service|container|cabin|stable|sty|cowshed)$/, [2.2, 3, 5]],
  [/^(house|detached|semidetached_house|terrace|bungalow|farm|villa)$/, [4, 7.5, 12]],
  [/^(apartments|residential|dormitory)$/, [6, 13, 30]],
  [/^(church|cathedral|mosque|temple|synagogue|basilica)$/, [8, 15, 35]],
  [/^(chapel|shrine)$/, [4, 6, 12]],
  [/^(industrial|warehouse|retail|supermarket|hangar|barn|farm_auxiliary|parking)$/, [4, 7, 15]],
  [/^(commercial|office|hotel|hospital|school|university|public|civic|government|train_station)$/, [6, 11, 26]],
];

const metres = v => {
  const s = String(v ?? '').trim().replace(',', '.');
  const n = parseFloat(s);
  if (!Number.isFinite(n) || n <= 0) return null;
  return /'|ft|feet/.test(s) ? n * 0.3048 : n;
};

/** Lowest, likely and highest height in metres, and whether the map gave it. */
export function heightOf(tags = {}, area = 120) {
  const h = metres(tags.height) ?? metres(tags['building:height']);
  if (h) return { low: h, likely: h, high: h, source: 'height' };
  const levels = metres(tags['building:levels']);
  if (levels) {
    const n = levels + (metres(tags['roof:levels']) || 0) * 0.7;
    return { low: n * 2.7, likely: n * 3 + 1.5, high: n * 3.5 + 3, source: 'levels' };
  }
  const type = TYPE_HEIGHT.find(([re]) => re.test(tags.building || ''));
  const [low, likely, high] = type ? type[1]
    : area < 30 ? [2.2, 3, 5] : area < 60 ? [2.5, 4.5, 9] : area < 250 ? [3, 7.5, 14] : [4, 10, 24];
  return { low, likely, high, source: 'estimate' };
}

// ---------- Footprints ----------

/** Metres east and north of an origin: exact enough over a few kilometres. */
function projector(o) {
  const ky = 111195, kx = ky * Math.cos(o.lat * Math.PI / 180);
  return p => [(p.lng - o.lng) * kx, (p.lat - o.lat) * ky];
}

const ringArea = r => Math.abs(r.reduce((s, [x, y], i) => { const [u, v] = r[(i + 1) % r.length]; return s + x * v - u * y; }, 0)) / 2;

/** Buildings from an Overpass reply, as line rings in metres around `origin`. */
export function toBuildings(elements, origin) {
  const xy = projector(origin);
  const out = [], seen = new Set();
  for (const el of elements || []) {
    const t = el.tags || {};
    const id = `${el.type}/${el.id}`;
    if (!t.building || seen.has(id) || SEE_THROUGH.test(t.building)) continue;
    // Upper parts you can see under (arches, passages) and underground ones block nothing.
    if (metres(t.min_height) || metres(t['building:min_level']) || t.location === 'underground' || parseFloat(t.layer) < 0) continue;
    const outer = el.type === 'relation' ? (el.members || []).filter(m => m.type === 'way' && m.role !== 'inner' && m.geometry).map(m => m.geometry) : el.geometry ? [el.geometry] : [];
    const lines = outer.map(g => g.filter(Boolean).map(p => ({ lat: p.lat, lng: p.lon ?? p.lng }))).filter(g => g.length > 1);
    if (!lines.length) continue;
    seen.add(id);
    const rings = lines.map(l => l.map(xy));
    const all = rings.flat();
    const xs = all.map(p => p[0]), ys = all.map(p => p[1]);
    const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const flat = lines.flat();
    out.push({
      id, name: t.name || '', tags: t, rings, lines, box,
      center: { lat: flat.reduce((s, p) => s + p.lat, 0) / flat.length, lng: flat.reduce((s, p) => s + p.lng, 0) / flat.length },
      h: heightOf(t, rings.reduce((s, r) => s + ringArea(r), 0)),
    });
  }
  return out;
}

function contains(b, [x, y]) {
  if (x < b.box[0] || x > b.box[2] || y < b.box[1] || y > b.box[3]) return false;
  let inside = false;
  for (const r of b.rings) for (let i = 1; i < r.length; i++) {
    const [ax, ay] = r[i - 1], [bx, by] = r[i];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

/** First and last place (0–1 along p→q) where a line crosses a building's walls, or null. */
export function crossing(b, p, q) {
  if (Math.max(p[0], q[0]) < b.box[0] || Math.min(p[0], q[0]) > b.box[2] || Math.max(p[1], q[1]) < b.box[1] || Math.min(p[1], q[1]) > b.box[3]) return null;
  const dx = q[0] - p[0], dy = q[1] - p[1];
  let first = Infinity, last = -Infinity;
  for (const r of b.rings) for (let i = 1; i < r.length; i++) {
    const [ax, ay] = r[i - 1], ex = r[i][0] - ax, ey = r[i][1] - ay;
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((ax - p[0]) * ey - (ay - p[1]) * ex) / den;
    const u = ((ax - p[0]) * dy - (ay - p[1]) * dx) / den;
    if (t < 0 || t > 1 || u < 0 || u > 1) continue;
    first = Math.min(first, t); last = Math.max(last, t);
  }
  return last < 0 ? null : [first, last];
}

function gapTo(b, [x, y]) {
  let best = Infinity;
  for (const r of b.rings) for (let i = 1; i < r.length; i++) {
    const [ax, ay] = r[i - 1], ex = r[i][0] - ax, ey = r[i][1] - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1)));
    best = Math.min(best, Math.hypot(ax + ex * t - x, ay + ey * t - y));
  }
  return best;
}

// ---------- The check ----------

/** What has to be in the picture: how far to each side, and which heights above its ground. */
export function subjectGrid(target, band) {
  const { size, axis } = band;
  if (target.kind === 'peak') return { half: 120, heights: [-60, -40, -20, 0] };
  if (target.kind === 'town') return { half: 180, heights: [3, 6, 9, 12, 15] };
  if (axis === 'height') return { half: Math.min(8, size * 0.2), heights: [0.1, 0.27, 0.44, 0.61, 0.78, 0.95].map(k => k * size) };
  const top = Math.max(3, Math.min(12, size * 0.25));
  return { half: Math.min(180, size * 0.4), heights: [0.2, 0.4, 0.6, 0.8, 1].map(k => k * top) };
}

const SIDES = [-1, -0.5, 0, 0.5, 1];
const LEVELS = ['low', 'likely', 'high'];
const classOf = share => share >= 0.8 ? 'clear' : share >= 0.35 ? 'partly' : 'blocked';

const CHURCH = /^(church|cathedral|chapel|basilica)$/;

/** The buildings that are not part of the subject itself. */
export function othersThan(target, band, buildings, xy) {
  const c = xy(target);
  const own = band.axis === 'width' && target.kind !== 'peak' ? band.size * 0.35 : 0;
  // A church mapped as a point beside its own walls is still that church.
  const itself = b => (target.name && b.name === target.name && gapTo(b, c) < 60)
    || (CHURCH.test(target.kind) && CHURCH.test(b.tags.building) && gapTo(b, c) < 15);
  return buildings.filter(b => b.id !== target.id && !contains(b, c) && !itself(b) && (!own || gapTo(b, c) > own));
}

/**
 * How much of the subject can be seen past the buildings from one spot.
 * `elevation(p)` gives the ground height. Returns
 * { status: 'clear'|'partly'|'blocked', sure, seen, seenLow, seenHigh, from, blockers }
 * where `seen` is the visible share with the likely heights and `from` is the height
 * above the subject's foot from which it shows, straight ahead (0 = all of it).
 */
export function checkSpot(spot, target, grid, buildings, elevation, xy) {
  const eye = elevation(spot) + EYE;
  const tElev = elevation(target);
  if (!Number.isFinite(eye) || !Number.isFinite(tElev)) return { status: 'unknown', sure: false, seen: null, blockers: [] };
  const p = xy(spot), view = bearing(spot, target), total = distance(spot, target);
  // A spot on a street through a building or under an arch is not inside a wall.
  const near = buildings.filter(b => !contains(b, p));
  const hits = new Map();
  const count = { low: 0, likely: 0, high: 0 };
  let rays = 0, from = null;
  for (const side of SIDES) {
    const aim = side ? destination(target, view + 90, side * grid.half) : target;
    const q = xy(aim);
    const ground = target.kind === 'peak' ? tElev : elevation(aim);
    const base = Number.isFinite(ground) ? ground : tElev;
    const walls = [];
    for (const b of near) {
      const c = crossing(b, p, q);
      if (c && !contains(b, q)) walls.push({ b, c });
    }
    for (const up of grid.heights) {
      rays++;
      const spare = t => { // height of the ray above sea level, less the curve of the earth
        const x = t * total;
        return eye + (base + up - eye) * t - (x * (total - x)) / (2 * EFFECTIVE_RADIUS);
      };
      const hidden = { low: false, likely: false, high: false };
      for (const { b, c } of walls) {
        const g = b.ground ??= elevation(b.center);
        if (!Number.isFinite(g)) continue;
        const z = Math.min(spare(c[0]), spare(c[1])) - g;
        for (const l of LEVELS) if (z < b.h[l]) hidden[l] = true;
        if (z < b.h.likely || z < b.h.high) {
          const h = hits.get(b) || { building: b, distance: c[0] * total, rays: 0, maybe: 0 };
          h.distance = Math.min(h.distance, c[0] * total);
          if (z < b.h.likely) h.rays++; else h.maybe++;
          hits.set(b, h);
        }
      }
      for (const l of LEVELS) if (!hidden[l]) count[l]++;
      if (side === 0 && !hidden.likely && from === null) from = up === grid.heights[0] ? 0 : up;
    }
  }
  const [seenHigh, seen, seenLow] = [count.low, count.likely, count.high].map(n => n / rays);
  const status = classOf(seen);
  return {
    status, seen, seenLow, seenHigh, from,
    sure: classOf(seenLow) === status && classOf(seenHigh) === status,
    blockers: [...hits.values()].sort((a, b) => b.rays - a.rays || b.maybe - a.maybe || a.distance - b.distance)
      .map(h => ({ ...h, share: h.rays / rays })),
  };
}

// ---------- Map data ----------

const TALL = 30; // metres: where the view passes higher than this, only a rare tower could reach it
export const SEARCH_RADIUS = 450;

/**
 * The strips of ground where buildings can matter: from each spot to the subject,
 * widening toward it, leaving out stretches where the view passes high over a valley.
 */
export function strips(spots, target, grid, own = 0, elevation = () => 0) {
  const out = [];
  for (const s of spots) {
    const total = distance(s, target), end = Math.max(20, total - own * 0.8), brg = bearing(s, target);
    const eye = elevation(s) + EYE, foot = elevation(target) + grid.heights[0];
    const at = d => d ? destination(s, brg, d) : s;
    const step = Math.min(50, end / 4);
    const low = d => {
      const over = eye + (foot - eye) * d / total - d * (total - d) / (2 * EFFECTIVE_RADIUS) - elevation(at(d));
      return !(over > TALL); // unknown ground counts as low
    };
    const add = (a, b) => out.push({ a: at(a), b: at(b), r: Math.ceil(grid.half * b / total + 8) });
    let from = null;
    for (let d = 0; d < end; d += step) {
      const to = Math.min(end, d + step);
      const need = low(d) || low(to);
      if (need && from === null) from = d;
      // Cut long stretches so the narrow part near the camera is not searched as wide as the far end.
      if (from !== null && (!need || to - from >= Math.max(250, from))) { add(from, need ? to : d); from = null; }
    }
    if (from !== null) add(from, end);
  }
  return out;
}

export function buildingQuery(target, spots, grid, { own = 0, elevation, streets = 0 } = {}) {
  const c = p => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
  const inside = spots.filter(s => distance(s, target) <= SEARCH_RADIUS), outside = spots.filter(s => !inside.includes(s));
  const round = Math.ceil(Math.max(streets, ...inside.map(s => distance(s, target))) + 10);
  const parts = strips(outside, target, grid, own, elevation).map(s => `wr(around:${s.r},${c(s.a)},${c(s.b)})[building];`);
  if (streets || inside.length) parts.unshift(`wr(around:${round},${c(target)})[building];`);
  if (streets) parts.push(`way(around:${streets},${c(target)})[highway~"^(${WALKABLE})$"][access!~"^(private|no)$"][tunnel!=yes][indoor!=yes];`);
  return `[out:json][timeout:25];\n(\n  ${parts.join('\n  ')}\n);\nout geom qt;`;
}

// ---------- Looking for open views ----------

/**
 * In narrow streets most sampled spots end up behind a house. This walks every
 * mapped street and path near the subject and keeps the places that do see it.
 */
export function openSpots(target, ways, { band, grid, buildings, dem, xy, reach, max = 6, taken = [] }) {
  const near = Math.max(8, band.near * 0.7), tried = new Set(), found = [];
  const elevation = p => dem.elevation(p);
  const aimH = band.axis === 'height' ? band.size * 0.6 : 8;
  for (const w of ways) {
    const line = w.geometry.filter(Boolean).map(g => ({ lat: g.lat, lng: g.lon }));
    for (let i = 1; i < line.length; i++) {
      const len = distance(line[i - 1], line[i]), n = Math.max(1, Math.round(len / 15));
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        const p = { lat: line[i - 1].lat + (line[i].lat - line[i - 1].lat) * t, lng: line[i - 1].lng + (line[i].lng - line[i - 1].lng) * t };
        const [x, y] = xy(p), cell = `${Math.round(x / 10)},${Math.round(y / 10)}`;
        const d = Math.hypot(x, y);
        if (d < near || d > reach || tried.has(cell)) continue;
        tried.add(cell);
        const walls = checkSpot(p, target, grid, buildings, elevation, xy);
        if (walls.status !== 'clear' && walls.status !== 'partly') continue;
        const lens = lensAdvice(band.size, d, { fill: band.fill, axis: band.axis });
        const kind = w.tags.bridge && w.tags.bridge !== 'no' ? 'bridge' : w.tags.highway;
        const score = walls.seen * 60 + walls.seenLow * 20 + (SPOT_BONUS[kind] ?? 0) - (lens.note ? 10 : 0);
        found.push({ ...p, d, walls, lens, kind, name: w.tags.name || '', score: Math.round(score) });
      }
    }
  }
  found.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const f of found) {
    const brg = bearing(target, f);
    const close = o => Math.abs(angleDiff(bearing(target, o), brg)) < 30 && Math.abs(distance(target, o) - f.d) < Math.max(25, f.d * 0.4);
    if (kept.some(close) || taken.some(close)) continue;
    const los = sightline(dem, f, target, { aimH, skipNear: 30 });
    if (los.status === 'blocked') continue;
    const view = bearing(f, target);
    kept.push({
      lat: f.lat, lng: f.lng, name: f.name, spot: f.kind, spotLabel: SPOT_LABEL[f.kind] || 'Mapped way', near: '',
      distance: f.d, viewBearing: view, viewCompass: compass(view), fromTarget: brg, lens: f.lens, los, score: f.score, walls: f.walls, found: true,
    });
    if (kept.length >= max) break;
  }
  return { spots: kept, tried: tried.size };
}

const ORDER = { clear: 0, partly: 1, unknown: 2, blocked: 3, hill: 4 };
const seesIt = s => s.walls.status === 'clear' || s.walls.status === 'partly';

/**
 * Check camera spots (from findVantages) against the buildings around them and,
 * for a subject seen from its own streets, look for open views nearby.
 * Resolves with the spots, best first, each with its `walls` result.
 */
export async function checkBuildings(target, vantages, { signal } = {}) {
  const town = target.kind === 'town';
  const band = distanceBand(target, town ? 'town' : 'subject');
  const grid = subjectGrid(target, band);
  const streets = town || target.kind === 'peak' ? 0 : Math.round(Math.min(SEARCH_RADIUS, band.far));
  if (!vantages.length && !streets) return { spots: [], buildings: 0, mapped: 0, tried: 0, grid, band };
  const own = band.axis === 'width' && target.kind !== 'peak' ? band.size * 0.35 : 0;
  const far = Math.max(streets, ...vantages.map(v => distance(v, target)));
  const dem = await loadDEM(target, far + grid.half + 100, { signal });
  const elevation = p => dem.elevation(p);
  const data = await overpass(buildingQuery(target, vantages, grid, { own, elevation, streets }), { signal, near: target });
  const xy = projector(target);
  const all = othersThan(target, band, toBuildings(data.elements, target), xy);
  const spots = vantages.map(v => {
    const walls = checkSpot(v, target, grid, all, elevation, xy);
    return { ...v, walls: v.los?.status === 'blocked' ? { ...walls, status: 'hill', sure: true } : walls };
  });
  let tried = 0;
  if (streets) {
    const ways = data.elements.filter(e => e.type === 'way' && e.tags?.highway && !e.tags.building && e.geometry);
    const open = openSpots(target, ways, { band, grid, buildings: all, dem, xy, reach: streets, taken: spots.filter(seesIt) });
    spots.push(...open.spots);
    tried = open.tried;
  }
  spots.sort((a, b) => ORDER[a.walls.status] - ORDER[b.walls.status] || Math.round((b.walls.seen - a.walls.seen) * 10) || b.score - a.score);
  return { spots, buildings: all.length, mapped: all.filter(b => b.h.source !== 'estimate').length, tried, streets, grid, band };
}
