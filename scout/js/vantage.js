// Finding camera positions ("vantage points") from which to photograph a target.
//
// 1. From the target's size and the 18–150 mm zoom, work out the distance band
//    in which the target fills a good part of the frame.
// 2. Sample rings of points in that band all around the target.
// 3. Snap each sample to somewhere a person can stand: a mapped path, street,
//    square, pier or viewpoint (OpenStreetMap via Overpass).
// 4. Check the line of sight over the terrain (Copernicus 90 m DEM).
// 5. Score by access, sightline, focal length, height and light, and keep a
//    few well-spread positions.
import { overpass, elevations } from './api.js';
import { distance, bearing, destination, interpolate, closestOnLine, angleDiff, compass } from './geo.js';
import { CAMERA, distanceFor, lensAdvice, subjectSize } from './optics.js';
import { sunTimes, sunPosition, lightingFor } from './sun.js';

const WALKABLE = 'footway|path|pedestrian|steps|track|living_street|residential|unclassified|tertiary|secondary|primary|service|cycleway|bridleway';
const EFFECTIVE_RADIUS = 6371008.8 * 4 / 3; // standard refraction

const SPOT_LABEL = {
  viewpoint: 'Mapped viewpoint', peak: 'Summit', pier: 'Pier', bridge: 'Bridge', footway: 'Footpath',
  path: 'Path', pedestrian: 'Square or pedestrian street', steps: 'Steps', track: 'Track', cycleway: 'Cycle path',
  bridleway: 'Path', living_street: 'Quiet street', residential: 'Street', unclassified: 'Minor road',
  service: 'Service road', tertiary: 'Road', secondary: 'Main road', primary: 'Main road',
};

const SPOT_BONUS = {
  viewpoint: 25, peak: 15, pier: 12, bridge: 12, pedestrian: 10, footway: 8, path: 8, steps: 8, cycleway: 5,
  bridleway: 5, track: 4, living_street: 4, residential: 1, unclassified: 0, service: -2, tertiary: -4,
  secondary: -8, primary: -10,
};

/** Distance band (metres) in which the zoom frames the target well. */
export function distanceBand(target, mode) {
  const kind = mode === 'town' ? 'town' : target.kind;
  const sz = subjectSize({ ...target, kind });
  const fill = mode === 'town' ? 0.85 : kind === 'peak' ? 0.7 : 0.6;
  const opts = { fill, axis: sz.axis };
  let near = distanceFor(sz.size, 24, opts);
  let far = distanceFor(sz.size, 135, opts);
  const cap = sz.size < 8 ? 120 : sz.size < 40 ? 900 : sz.size < 150 ? 2500 : 6000;
  const floor = mode === 'town' || kind === 'peak' ? 300 : 6;
  near = Math.max(floor, near);
  far = Math.max(near * 1.6, Math.min(cap, far));
  return { near, far, size: sz.size, axis: sz.axis, sizeSource: sz.source, fill };
}

function rings(band) {
  const mid = Math.sqrt(band.near * band.far);
  return [band.near * 1.1, mid, band.far * 0.85];
}

export function samplePoints(target, band) {
  const pts = [];
  for (const r of rings(band)) {
    const snap = Math.max(15, Math.min(200, r * 0.22));
    for (let b = 0; b < 360; b += 22.5) pts.push({ ...destination(target, b, r), ring: r, snap });
  }
  return pts;
}

export function vantageQuery(target, band, samples, { strategy = 'set' } = {}) {
  const c = `${target.lat.toFixed(6)},${target.lng.toFixed(6)}`;
  const r = Math.round(band.far * 1.1);
  const walk = `[highway~"^(${WALKABLE})$"][access!~"^(private|no)$"]`;
  const near = s => `(around:${Math.round(s.snap)},${s.lat.toFixed(6)},${s.lng.toFixed(6)})`;
  if (strategy === 'set') {
    // Read the walkable ways around the target once, then snap each sample
    // point to that set in memory instead of searching the database 48 times.
    const reach = Math.round(Math.max(...samples.map(s => distance(target, s) + s.snap)) + 10);
    return `[out:json][timeout:25];
way(around:${reach},${c})${walk}->.w;
(
  ${samples.map(s => `way.w${near(s)};`).join('\n  ')}
  way(around:${r},${c})[man_made=pier];
  nwr(around:${r},${c})[tourism=viewpoint];
  node(around:${r},${c})[natural=peak];
);
out geom qt;`;
  }
  return `[out:json][timeout:25];
(
  ${samples.map(s => `way${near(s)}${walk};`).join('\n  ')}
  way(around:${r},${c})[man_made=pier];
  nwr(around:${r},${c})[tourism=viewpoint];
  node(around:${r},${c})[natural=peak];
);
out geom qt;`;
}

function elementPoint(el) {
  if (Number.isFinite(el.lat)) return { lat: el.lat, lng: el.lon };
  const g = el.geometry || [];
  if (!g.length) return null;
  const s = g.reduce((a, p) => ({ lat: a.lat + p.lat, lng: a.lng + p.lon }), { lat: 0, lng: 0 });
  return { lat: s.lat / g.length, lng: s.lng / g.length };
}

/** Candidate standing spots from the Overpass reply. Exported for tests. */
export function candidatesFrom(elements, target, band, samples) {
  const lines = [];
  const spots = [];
  for (const el of elements) {
    const t = el.tags || {};
    if (t.tourism === 'viewpoint' || t.natural === 'peak') {
      const p = elementPoint(el);
      if (!p) continue;
      const d = distance(target, p);
      if (d < band.near * 0.6 || d > band.far * 1.15) continue;
      spots.push({ ...p, spot: t.tourism === 'viewpoint' ? 'viewpoint' : 'peak', name: t.name || '', fixed: true });
    } else if (el.type === 'way' && el.geometry) {
      const line = el.geometry.map(g => ({ lat: g.lat, lng: g.lon }));
      const spot = t.man_made === 'pier' ? 'pier' : t.bridge && t.bridge !== 'no' ? 'bridge' : t.highway;
      lines.push({ line, spot, name: t.name || '' });
    }
  }
  for (const s of samples) {
    let best = null;
    for (const l of lines) {
      const c = closestOnLine(s, l.line);
      if (c && c.dist <= s.snap && (!best || c.dist < best.dist)) best = { ...c, spot: l.spot, name: l.name };
    }
    if (!best) continue;
    const d = distance(target, best.point);
    if (d < band.near * 0.7) continue;
    spots.push({ ...best.point, spot: best.spot, name: best.name });
  }
  // De-duplicate close spots, keeping fixed viewpoints first.
  spots.sort((a, b) => (b.fixed ? 1 : 0) - (a.fixed ? 1 : 0));
  const kept = [];
  for (const s of spots) {
    const minGap = Math.max(12, distance(target, s) * 0.18);
    if (!kept.some(k => distance(k, s) < minGap)) kept.push(s);
  }
  return kept;
}

/** Terrain line of sight from a camera (eye height 1.6 m) to an aim point. */
export function lineOfSight(eyeElev, aimElev, profile, totalDist, { skipNearTarget = 0.92 } = {}) {
  let worst = Infinity;
  for (const { t, elev } of profile) {
    if (t > skipNearTarget) continue;
    const x = t * totalDist;
    const bulge = (x * (totalDist - x)) / (2 * EFFECTIVE_RADIUS);
    const lineH = eyeElev + (aimElev - eyeElev) * t;
    worst = Math.min(worst, lineH - (elev + bulge));
  }
  if (!Number.isFinite(worst)) return { status: 'unknown', margin: null };
  return { status: worst > -4 ? 'clear' : 'blocked', margin: Math.round(worst) };
}

const STEPS = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];

function aimHeight(target, band, mode) {
  if (mode === 'town') return 10;
  if (target.kind === 'peak') return 0;
  return band.axis === 'height' ? band.size * 0.6 : 8;
}

export function lightPlan(target, spot, date) {
  if (!date) return null;
  const view = bearing(spot, target);
  const noon = new Date(date);
  const times = sunTimes(noon, target.lat, target.lng);
  const at = (d, label) => {
    if (!d) return null;
    const pos = sunPosition(d, target.lat, target.lng);
    return { label, time: d, azimuth: pos.azimuth, light: lightingFor(view, pos.azimuth) };
  };
  const morning = at(times.goldenMorningEnd && new Date(times.goldenMorningEnd.getTime() - 30 * 60000), 'Morning golden hour');
  const evening = at(times.goldenEveningStart && new Date(times.goldenEveningStart.getTime() + 30 * 60000), 'Evening golden hour');
  const options = [morning, evening].filter(Boolean);
  const pref = { 'front-lit': 2, 'side-lit': 3, backlit: 1 }; // side light shows texture best
  options.sort((a, b) => pref[b.light] - pref[a.light]);
  return { view, morning, evening, best: options[0] || null };
}

/**
 * Find good places to photograph `target` from.
 * mode 'subject': a building, statue, hill… mode 'town': a view onto the whole place.
 */
export async function findVantages(target, { mode = 'subject', date = null, signal, max = 6, strategy = null } = {}) {
  const band = distanceBand(target, mode);
  // Measured Dec 2026: reading the ways once wins for subjects (3.0 s vs 4.2 s);
  // for wide town views separate searches were quicker (3.1 s vs 4.2 s).
  strategy ||= band.far <= 2000 ? 'set' : 'filters';
  const samples = samplePoints(target, band);
  const data = await overpass(vantageQuery(target, band, samples, { strategy }), { signal, near: target });
  let spots = candidatesFrom(data.elements, target, band, samples);
  spots = spots.slice(0, 40);

  // Terrain profile for every candidate, in as few requests as possible.
  const pts = [target];
  const index = spots.map(s => {
    const start = pts.length;
    pts.push(s, ...STEPS.map(t => interpolate(s, target, t)));
    return start;
  });
  let elev = null;
  try { elev = await elevations(pts, { signal }); } catch (err) { if (signal?.aborted) throw err; }

  const targetElev = elev ? elev[0] : null;
  const aim = aimHeight(target, band, mode);
  const sizeOpts = { fill: band.fill, axis: band.axis };

  const results = spots.map((s, i) => {
    const d = distance(s, target);
    const lens = lensAdvice(band.size, d, sizeOpts);
    let los = { status: 'unknown', margin: null };
    let elevDiff = null;
    if (elev && Number.isFinite(elev[index[i]]) && Number.isFinite(targetElev)) {
      const eye = elev[index[i]] + 1.6;
      const profile = STEPS.map((t, k) => ({ t, elev: elev[index[i] + 1 + k] }));
      los = lineOfSight(eye, targetElev + aim, profile, d, { skipNearTarget: mode === 'town' || target.kind === 'peak' ? 0.8 : 0.92 });
      elevDiff = Math.round(elev[index[i]] - targetElev);
    }
    const light = lightPlan(target, s, date);
    let score = 50 + (SPOT_BONUS[s.spot] ?? 0);
    if (los.status === 'clear') score += 25;
    if (los.status === 'blocked') score -= 60;
    if (lens.ideal >= 24 && lens.ideal <= 120) score += 8;
    if (lens.note) score -= 8;
    if (elevDiff !== null) {
      const angle = Math.atan2(elevDiff, d) * 180 / Math.PI;
      if (mode === 'town' || target.kind === 'viewpoint') score += Math.max(-10, Math.min(20, angle * 2));
      else if (target.kind === 'peak') score += angle > 2 ? -6 : 4;
      else score += angle > -3 && angle < 15 ? 5 : 0;
    }
    if (light?.best && light.best.light !== 'backlit') score += 4;
    const view = bearing(s, target);
    return {
      lat: s.lat, lng: s.lng, name: s.name, spot: s.spot, spotLabel: SPOT_LABEL[s.spot] || 'Mapped way',
      distance: d, viewBearing: view, viewCompass: compass(view), fromTarget: bearing(target, s),
      lens, los, elevDiff, light, score: Math.round(score),
    };
  });

  results.sort((a, b) => b.score - a.score);
  const chosen = [];
  for (const r of results) {
    if (r.los.status === 'blocked' && chosen.length >= 2) continue;
    if (chosen.some(c => Math.abs(angleDiff(c.fromTarget, r.fromTarget)) < 35 && Math.abs(c.distance - r.distance) < r.distance * 0.5)) continue;
    chosen.push(r);
    if (chosen.length >= max) break;
  }
  return {
    band,
    vantages: chosen,
    checked: results.length,
    blocked: results.filter(r => r.los.status === 'blocked').length,
    terrainChecked: !!elev,
    camera: CAMERA,
  };
}

/** Field-of-view wedge polygon (GeoJSON coordinates) for drawing on the map. */
export function fovWedge(v, length) {
  const half = v.lens.fov / 2;
  const ring = [[v.lng, v.lat]];
  for (let a = -half; a <= half + 0.01; a += half / 4) {
    const p = destination(v, v.viewBearing + a, length);
    ring.push([p.lng, p.lat]);
  }
  ring.push([v.lng, v.lat]);
  return ring;
}
