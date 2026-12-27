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
import { overpass, savedOverpass, elevations } from './api.js';
import { distance, bearing, destination, interpolate, closestOnLine, angleDiff, compass } from './geo.js';
import { CAMERA, distanceFor, lensAdvice, subjectSize } from './optics.js';
import { sunTimes, sunPosition, lightingFor } from './sun.js';
import { loadDEM, viewshed, sightline } from './terrain.js';
import { orSaved, savedWalk, recorderFor } from './offline.js';

export const WALKABLE = 'footway|path|pedestrian|steps|track|living_street|residential|unclassified|tertiary|secondary|primary|service|cycleway|bridleway';
const EFFECTIVE_RADIUS = 6371008.8 * 4 / 3; // standard refraction

export const SPOT_LABEL = {
  viewpoint: 'Mapped viewpoint', peak: 'Summit', pier: 'Pier', bridge: 'Bridge', footway: 'Footpath',
  path: 'Path', pedestrian: 'Square or pedestrian street', steps: 'Steps', track: 'Track', cycleway: 'Cycle path',
  bridleway: 'Path', living_street: 'Quiet street', residential: 'Street', unclassified: 'Minor road',
  service: 'Service road', tertiary: 'Road', secondary: 'Main road', primary: 'Main road',
};

export const SPOT_BONUS = {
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

/** Everything a person could stand on in a box, for keeping with a trip. */
export function walkQuery(bbox) {
  return `[out:json][timeout:25];
(
  way(${bbox})[highway~"^(${WALKABLE})$"][access!~"^(private|no)$"];
  way(${bbox})[man_made=pier];
  nwr(${bbox})[tourism=viewpoint];
  node(${bbox})[natural=peak];
  node(${bbox})[place~"^(${Object.keys(PLACE_RANK).join('|')})$"][name];
);
out geom qt;`;
}

/** Paths and viewpoints near a target: from a saved trip that covers it, else live. */
async function walkable(query, target, reach, { signal }) {
  const saved = recorderFor(signal) ? null : await savedWalk(target, reach);
  if (saved?.full) return saved;
  // The exact reply kept with the trip beats paths that cover only part of the search.
  return orSaved(overpass(query, { signal, near: target }), async () => await savedOverpass(query) || saved, { signal, patience: 8000 });
}

/** Heights from the terrain tiles, for when the elevation service can't be reached. */
async function tileElevations(pts, { signal }) {
  const dem = await loadDEM(pts[0], Math.max(...pts.map(p => distance(pts[0], p))) + 50, { signal, z: 12 });
  const out = pts.map(p => dem.elevation(p));
  return out.every(Number.isFinite) ? out : null;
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
  // Wide views (a whole town, a mountain) are found from the terrain first:
  // where can the place actually be seen from across the valleys?
  if (mode === 'town' || band.far >= 1500) {
    try {
      return await findWideViews(target, band, { mode, date, signal, max });
    } catch (err) {
      if (signal?.aborted) throw err;
      if (err?.noTerrain !== true) throw err;
      // Terrain tiles unavailable: fall back to sampling rings below.
    }
  }
  // Measured Dec 2026: reading the ways once wins for subjects (3.0 s vs 4.2 s);
  // for wide town views separate searches were quicker (3.1 s vs 4.2 s).
  strategy ||= band.far <= 2000 ? 'set' : 'filters';
  const samples = samplePoints(target, band);
  const reach = Math.max(...samples.map(s => distance(target, s) + s.snap));
  const data = await walkable(vantageQuery(target, band, samples, { strategy }), target, reach, { signal });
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
  try { elev = await orSaved(elevations(pts, { signal }), () => tileElevations(pts, { signal }), { signal }); } catch (err) { if (signal?.aborted) throw err; }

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

// ---------- Wide views from the terrain ----------

const PLACE_RANK = { town: 1, village: 2, suburb: 3, quarter: 4, hamlet: 5, neighbourhood: 6, isolated_dwelling: 8, locality: 9 };

/** How good a terrain cell is for photographing the target. Exported for tests. */
export function terrainScore(s, target, targetElev, band, mode) {
  const lens = lensAdvice(band.size, s.d, { fill: band.fill, axis: band.axis });
  const angle = Math.atan2(s.elev - targetElev, s.d) * 180 / Math.PI;
  let score = 0;
  score += Math.min(40, Math.max(0, s.clearance)) * 0.6; // sightline well above the hills between
  score += Math.max(-5, Math.min(40, s.drop)) / 3; // ground falls away in front: open view
  // Sweet spot around 50–100 mm: the place fills the frame without being a speck.
  score += Math.max(-8, 14 - Math.abs(Math.log2(lens.ideal / 70)) * 9);
  if (mode === 'town' || target.kind === 'peak') {
    // Level or a little above the place shows it best; far below only shows its walls.
    if (angle >= -10 && angle <= 3) score += 10;
    else if (angle > 3 && angle <= 8) score += 3;
    else score -= 6;
  }
  return score;
}

/** Strongest cells, spread around the target so the list is not six versions of one hill. */
export function pickCells(cells, { count = 14, minAngle = 18 } = {}) {
  const sorted = [...cells].sort((a, b) => b.tscore - a.tscore);
  const out = [];
  for (const c of sorted) {
    if (out.some(o => Math.abs(angleDiff(o.bearing, c.bearing)) < minAngle && Math.abs(o.d - c.d) < Math.max(o.d, c.d) * 0.45)) continue;
    out.push(c);
    if (out.length >= count) break;
  }
  return out;
}

export function wideQuery(target, cells, radius) {
  const c = `${target.lat.toFixed(6)},${target.lng.toFixed(6)}`;
  const walk = `[highway~"^(${WALKABLE})$"][access!~"^(private|no)$"]`;
  return `[out:json][timeout:25];
(
  ${cells.map(s => `way(around:160,${s.lat.toFixed(6)},${s.lng.toFixed(6)})${walk};`).join('\n  ')}
  nwr(around:${Math.round(radius)},${c})[tourism=viewpoint];
  node(around:${Math.round(radius)},${c})[natural=peak];
  node(around:${Math.round(radius)},${c})[place~"^(${Object.keys(PLACE_RANK).join('|')})$"][name];
);
out geom qt;`;
}

/** Nearest named village, hamlet or suburb, so a spot reads "from Viskovo". */
export function nearestPlace(p, places, max = 1600) {
  let best = null;
  for (const pl of places) {
    const d = distance(p, pl);
    // A town counts from further away than a hamlet.
    const reach = max * (PLACE_RANK[pl.kind] <= 2 ? 1 : 0.6);
    if (d > reach) continue;
    const w = d * (1 + PLACE_RANK[pl.kind] * 0.08);
    if (!best || w < best.w) best = { ...pl, d, w };
  }
  return best;
}

async function findWideViews(target, band, { mode, date, signal, max }) {
  const town = mode === 'town';
  const minDist = Math.max(band.near * 0.8, town ? 500 : 300);
  const maxDist = Math.min(9000, Math.max(band.far * 1.35, minDist * 3));
  const aimH = aimHeight(target, band, mode);
  let dem;
  try {
    dem = await loadDEM(target, maxDist + 300, { signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw Object.assign(new Error('Terrain unavailable'), { noTerrain: true });
  }
  const skipNear = town ? 200 : target.kind === 'peak' ? 150 : 60;
  const vs = viewshed(dem, target, { aimH, minDist, maxDist, bearingStep: 3, skipNear });
  if (!Number.isFinite(vs.targetElev)) throw Object.assign(new Error('Terrain unavailable'), { noTerrain: true });
  const tElev = vs.targetElev;
  const visible = vs.samples.filter(s => s.visible);
  for (const s of visible) s.tscore = terrainScore(s, target, tElev, band, mode);
  const cells = pickCells(visible, { count: 14 });

  let elements = [];
  try {
    const data = await walkable(wideQuery(target, cells, maxDist), target, maxDist, { signal });
    elements = data.elements || [];
  } catch (err) {
    if (signal?.aborted) throw err;
    // Without the map data we still know where the views are; say so on the card.
  }
  const places = [], fixed = [], lines = [];
  for (const el of elements) {
    const t = el.tags || {};
    if (t.place && PLACE_RANK[t.place] && Number.isFinite(el.lat)) places.push({ lat: el.lat, lng: el.lon, name: t.name, kind: t.place });
    else if (t.tourism === 'viewpoint' || t.natural === 'peak') {
      const p = elementPoint(el);
      if (p) fixed.push({ ...p, spot: t.tourism === 'viewpoint' ? 'viewpoint' : 'peak', name: t.name || '' });
    } else if (el.type === 'way' && el.geometry) {
      const spot = t.bridge && t.bridge !== 'no' ? 'bridge' : t.highway;
      lines.push({ line: el.geometry.map(g => ({ lat: g.lat, lng: g.lon })), spot, name: t.name || '' });
    }
  }

  // Turn each terrain cell into somewhere to stand: the nearest path or street.
  const spots = [];
  for (const c of cells) {
    let best = null;
    for (const l of lines) {
      const p = closestOnLine(c, l.line);
      if (p && p.dist <= 160 && (!best || p.dist < best.dist)) best = { ...p, spot: l.spot, name: l.name };
    }
    if (best) spots.push({ ...best.point, spot: best.spot, name: best.name, cell: c });
    else spots.push({ lat: c.lat, lng: c.lng, spot: 'open', name: '', cell: c, offPath: true });
  }
  for (const f of fixed) {
    const d = distance(target, f);
    if (d >= 250 && d <= maxDist) spots.push({ ...f, fixed: true });
  }

  // Aim points across the place, to see whether the whole of it is in view.
  const spread = town ? Math.min(250, band.size * 0.3) : band.axis === 'width' ? band.size * 0.3 : 0;
  const results = [];
  for (const s of spots) {
    const d = distance(s, target);
    const elev = dem.elevation(s);
    if (!Number.isFinite(elev)) continue;
    const los = sightline(dem, s, target, { aimH, skipNear });
    if (los.status === 'blocked' && !s.fixed) continue; // snapped off the visible side
    const view = bearing(s, target);
    let wide = null;
    if (spread) {
      const sides = [view - 90, view + 90].map(b => destination(target, b, spread));
      const seen = sides.filter(p => sightline(dem, s, p, { aimH, skipNear: Math.max(60, skipNear * 0.5) }).status === 'clear').length;
      wide = seen === 2 ? 'whole' : seen === 1 ? 'part' : 'centre';
    }
    const cell = { d, elev, clearance: los.margin ?? 0, drop: s.cell ? s.cell.drop : Math.round(elev - dem.elevation(interpolate(s, target, Math.min(0.5, 250 / d)))) };
    let score = 40 + terrainScore(cell, target, tElev, band, mode) + (SPOT_BONUS[s.spot] ?? 0);
    if (los.status === 'blocked') score -= 60;
    if (s.offPath) score -= 22;
    if (wide === 'whole') score += 10; else if (wide === 'part') score += 4;
    const near = nearestPlace(s, places);
    if (near && near.d < 900) score += 5;
    const lens = lensAdvice(band.size, d, { fill: band.fill, axis: band.axis });
    if (lens.note) score -= 6;
    const light = lightPlan(target, s, date);
    if (light?.best && light.best.light !== 'backlit') score += 4;
    results.push({
      lat: s.lat, lng: s.lng, name: s.name, spot: s.spot, spotLabel: s.offPath ? 'Open ground, no mapped path' : SPOT_LABEL[s.spot] || 'Mapped way',
      near: near ? near.name : '', nearDistance: near ? Math.round(near.d) : null,
      distance: d, viewBearing: view, viewCompass: compass(view), fromTarget: bearing(target, s),
      lens, los, elevDiff: Math.round(elev - tElev), light, wide, score: Math.round(score),
      source: s.fixed ? 'mapped' : 'computed',
    });
  }

  results.sort((a, b) => b.score - a.score);
  // Viewpoints and summits mapped in OpenStreetMap that can see the place
  // always stay in the list; computed spots fill the directions they miss.
  const chosen = [];
  for (const r of results) {
    if (r.source !== 'mapped' || r.los.status !== 'clear') continue;
    if (chosen.some(c => distance(c, r) < 150)) continue;
    chosen.push(r);
    if (chosen.length >= 4) break;
  }
  const mappedCount = chosen.length;
  const total = Math.max(max, mappedCount + (town ? 6 : 4));
  for (const r of results) {
    if (r.source === 'mapped' || chosen.length >= total) continue;
    if (chosen.some(c => Math.abs(angleDiff(c.fromTarget, r.fromTarget)) < 30 && Math.abs(c.distance - r.distance) < Math.max(c.distance, r.distance) * 0.5)) continue;
    if (r.near && chosen.filter(c => c.near === r.near).length >= 2) continue;
    chosen.push(r);
  }
  chosen.sort((a, b) => b.score - a.score);
  const hiddenMapped = results.filter(r => r.source === 'mapped' && r.los.status !== 'clear').length;
  return {
    band: { ...band, near: minDist, far: maxDist },
    vantages: chosen,
    checked: vs.samples.length,
    seenFrom: visible.length,
    blocked: vs.samples.length - visible.length,
    terrainChecked: true,
    terrainSource: 'terrain',
    mappedViews: mappedCount,
    hiddenMapped,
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
