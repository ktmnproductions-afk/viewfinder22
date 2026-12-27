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
import { distance, destination, bearing } from './geo.js';
import { distanceBand } from './vantage.js';
import { loadDEM } from './terrain.js';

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

/** The buildings that are not part of the subject itself. */
export function othersThan(target, band, buildings, xy) {
  const c = xy(target);
  const own = band.axis === 'width' && target.kind !== 'peak' ? band.size * 0.35 : 0;
  return buildings.filter(b => b.id !== target.id && !contains(b, c) && (!own || gapTo(b, c) > own));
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

/** The strips of ground between each spot and the subject, widening toward it. */
export function strips(spots, target, grid, own = 0) {
  const out = [];
  for (const s of spots) {
    const total = distance(s, target), end = Math.max(20, total - own * 0.8), brg = bearing(s, target);
    const cuts = [0, ...[250, 900, 2500].filter(d => d < end * 0.75), end];
    for (let i = 1; i < cuts.length; i++) {
      out.push({ a: cuts[i - 1] ? destination(s, brg, cuts[i - 1]) : s, b: destination(s, brg, cuts[i]), r: Math.ceil(grid.half * cuts[i] / total + 8) });
    }
  }
  return out;
}

export function buildingQuery(target, spots, grid, own = 0) {
  const c = p => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
  const far = Math.max(...spots.map(s => distance(s, target)));
  if (far <= 450) return `[out:json][timeout:25];\nwr(around:${Math.ceil(far + 10)},${c(target)})[building];\nout geom qt;`;
  // One read of the area when it is small enough, otherwise a search per strip.
  const set = far <= 2000;
  const src = set ? 'wr.b' : 'wr';
  const f = set ? '' : '[building]';
  return `[out:json][timeout:25];
${set ? `wr(around:${Math.ceil(far + 10)},${c(target)})[building]->.b;\n` : ''}(
  ${strips(spots, target, grid, own).map(s => `${src}(around:${s.r},${c(s.a)},${c(s.b)})${f};`).join('\n  ')}
);
out geom qt;`;
}

const ORDER = { clear: 0, partly: 1, unknown: 2, blocked: 3, hill: 4 };

/**
 * Check camera spots (from findVantages) against the buildings around them.
 * Resolves with the spots, best first, each with its `walls` result.
 */
export async function checkBuildings(target, vantages, { signal } = {}) {
  const band = distanceBand(target, target.kind === 'town' ? 'town' : 'subject');
  const grid = subjectGrid(target, band);
  if (!vantages.length) return { spots: [], buildings: 0, mapped: 0, grid, band };
  const own = band.axis === 'width' && target.kind !== 'peak' ? band.size * 0.35 : 0;
  const far = Math.max(...vantages.map(v => distance(v, target)));
  const [data, dem] = await Promise.all([
    overpass(buildingQuery(target, vantages, grid, own), { signal, near: target }),
    loadDEM(target, far + grid.half + 100, { signal }),
  ]);
  const xy = projector(target);
  const all = othersThan(target, band, toBuildings(data.elements, target), xy);
  const elevation = p => dem.elevation(p);
  const spots = vantages.map((v, i) => {
    const walls = checkSpot(v, target, grid, all, elevation, xy);
    return { ...v, index: i, walls: v.los?.status === 'blocked' ? { ...walls, status: 'hill', sure: true } : walls };
  });
  spots.sort((a, b) => ORDER[a.walls.status] - ORDER[b.walls.status] || Math.round((b.walls.seen - a.walls.seen) * 10) || b.score - a.score);
  return { spots, buildings: all.length, mapped: all.filter(b => b.h.source !== 'estimate').length, grid, band };
}
