// Terrain for finding where a place can be seen from.
//
// Elevation comes from the open Terrarium tiles (AWS Open Data, SRTM ~30 m in
// Europe, CORS open), decoded in the browser. With the terrain around the
// place in memory we sweep rays outward from the place and mark every point
// whose view onto it is not blocked by hills. That "viewshed" is what tells us
// that Kastav can be seen from across the valley in Viskovo, and not from the
// far side of the next ridge.
import { EARTH_RADIUS, destination, distance } from './geo.js';
import { savedResponse } from './offline.js';

export const TILE_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const EFFECTIVE_RADIUS = EARTH_RADIUS * 4 / 3; // standard refraction
const TILE = 256;

const tileCache = new Map();

async function browserTile(url, signal) {
  const res = await fetch(url, { signal, mode: 'cors' }).catch(async err => {
    const saved = signal?.aborted ? null : await savedResponse(url);
    if (saved) return saved;
    throw err;
  });
  if (!res.ok) throw new Error(`Terrain tile HTTP ${res.status}`);
  const bmp = await createImageBitmap(await res.blob());
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(TILE, TILE) : Object.assign(document.createElement('canvas'), { width: TILE, height: TILE });
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  return ctx.getImageData(0, 0, TILE, TILE).data; // RGBA
}

let tileLoader = browserTile;
/** Tests in Node swap in their own PNG decoder. The loader returns RGBA or RGB bytes. */
export function setTileLoader(fn) { tileLoader = fn; tileCache.clear(); }

function decode(px) {
  const channels = px.length / (TILE * TILE);
  const out = new Float32Array(TILE * TILE);
  for (let i = 0; i < out.length; i++) {
    const o = i * channels;
    out[i] = px[o] * 256 + px[o + 1] + px[o + 2] / 256 - 32768;
  }
  return out;
}

function lngToX(lng, z) { return (lng + 180) / 360 * 2 ** z; }
function latToY(lat, z) {
  const r = lat * Math.PI / 180;
  return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z;
}

/** Zoom 12 is ~27 m a pixel at 45°, zoom 11 ~55 m: plenty for hills and valleys. */
export function zoomFor(radius) { return radius > 5000 ? 11 : 12; }

/** Tile range covering `radius` metres around a point. */
function tileRange(center, radius, z) {
  const n = destination(center, 0, radius), s = destination(center, 180, radius);
  const e = destination(center, 90, radius), w = destination(center, 270, radius);
  return {
    x0: Math.floor(lngToX(w.lng, z)), x1: Math.floor(lngToX(e.lng, z)),
    y0: Math.floor(latToY(n.lat, z)), y1: Math.floor(latToY(s.lat, z)),
  };
}
/** [z, x, y] of every tile covering `radius` metres around a point, nearest first. */
export function tilesAround(center, radius, z) {
  const { x0, x1, y0, y1 } = tileRange(center, radius, z);
  const n = 2 ** z, cx = lngToX(center.lng, z) - 0.5, cy = latToY(center.lat, z) - 0.5;
  const out = [];
  for (let x = x0; x <= x1; x++) for (let y = Math.max(0, y0); y <= Math.min(n - 1, y1); y++) out.push([z, ((x % n) + n) % n, y, Math.hypot(x - cx, y - cy)]);
  out.sort((a, b) => a[3] - b[3]);
  const seen = new Set();
  return out.map(t => t.slice(0, 3)).filter(t => !seen.has(t.join()) && seen.add(t.join()));
}

/**
 * Load the terrain within `radius` metres of `center`.
 * Returns { elevation(p), z } where elevation is bilinear, or NaN off the map.
 */
export async function loadDEM(center, radius, { signal, z = zoomFor(radius) } = {}) {
  const { x0, x1, y0, y1 } = tileRange(center, radius, z);
  const tiles = new Map();
  const jobs = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
    const key = `${z}/${x}/${y}`;
    if (!tileCache.has(key)) {
      const url = TILE_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y);
      const p = Promise.resolve(tileLoader(url, signal)).then(decode);
      p.catch(() => tileCache.delete(key));
      tileCache.set(key, p);
    }
    jobs.push(tileCache.get(key).then(d => tiles.set(key, d)));
  }
  await Promise.all(jobs);
  const at = (px, py) => {
    const tx = Math.floor(px / TILE), ty = Math.floor(py / TILE);
    const t = tiles.get(`${z}/${tx}/${ty}`);
    if (!t) return NaN;
    return t[(py - ty * TILE) * TILE + (px - tx * TILE)];
  };
  return {
    z,
    pixel: 40075016.7 * Math.cos(center.lat * Math.PI / 180) / (TILE * 2 ** z),
    elevation(p) {
      const fx = lngToX(p.lng, z) * TILE - 0.5, fy = latToY(p.lat, z) * TILE - 0.5;
      const ix = Math.floor(fx), iy = Math.floor(fy), dx = fx - ix, dy = fy - iy;
      const a = at(ix, iy), b = at(ix + 1, iy), c = at(ix, iy + 1), d = at(ix + 1, iy + 1);
      return (a * (1 - dx) + b * dx) * (1 - dy) + (c * (1 - dx) + d * dx) * dy;
    },
  };
}

/**
 * Sweep rays out from `target` and work out, for every point along them,
 * whether a person standing there sees the aim point (target ground + aimH).
 *
 * Each sample: { lat, lng, d, bearing, elev, visible, clearance, drop }
 *  - clearance: metres by which the sightline clears the worst hill between
 *    (more = trees and houses are less likely to get in the way)
 *  - drop: how far the ground falls away in front of the camera, towards the
 *    target, within ~250 m (standing on an edge looking out over a valley)
 */
export function viewshed(dem, target, { aimH = 10, eye = 1.6, minDist = 300, maxDist = 6000, bearingStep = 3, skipNear = 120 } = {}) {
  const step = Math.max(20, dem.pixel || 30);
  const tElev = dem.elevation(target);
  if (!Number.isFinite(tElev)) return { targetElev: NaN, samples: [] };
  const aim = tElev + aimH;
  const out = [];
  for (let b = 0; b < 360; b += bearingStep) {
    const ray = [];
    for (let d = step; d <= maxDist; d += step) {
      const p = destination(target, b, d);
      const e = dem.elevation(p);
      ray.push({ ...p, d, e, h: e - (d * d) / (2 * EFFECTIVE_RADIUS) });
    }
    // Highest angle (seen from the aim point) of the terrain so far, and where.
    let maxAng = -Infinity;
    const lookAhead = Math.max(1, Math.round(250 / step));
    for (let i = 0; i < ray.length; i++) {
      const s = ray[i];
      if (!Number.isFinite(s.e)) break;
      if (s.d >= minDist) {
        const sight = (s.h + eye - aim) / s.d; // slope of the sightline
        let clearance = Infinity;
        for (let j = 0; j < i; j++) {
          const o = ray[j];
          if (o.d < skipNear) continue;
          clearance = Math.min(clearance, aim + sight * o.d - o.h);
        }
        if (!Number.isFinite(clearance)) clearance = 50;
        const front = ray[Math.max(0, i - lookAhead)];
        out.push({
          lat: s.lat, lng: s.lng, d: s.d, bearing: b, elev: Math.round(s.e),
          visible: clearance > 0 && sight >= maxAng - 1e-9,
          clearance: Math.round(clearance),
          drop: Math.round(s.e - front.e),
        });
      }
      if (s.d >= skipNear) maxAng = Math.max(maxAng, (s.h - aim) / s.d);
    }
  }
  return { targetElev: tElev, samples: out };
}

/** Line of sight between two points over the loaded terrain. */
export function sightline(dem, from, to, { eye = 1.6, aimH = 10, skipNear = 120 } = {}) {
  const total = distance(from, to);
  const fromE = dem.elevation(from), toE = dem.elevation(to);
  if (!Number.isFinite(fromE) || !Number.isFinite(toE)) return { status: 'unknown', margin: null };
  const step = Math.max(20, dem.pixel || 30);
  const a = fromE + eye, b = toE + aimH;
  let worst = Infinity;
  for (let x = step; x < total - skipNear; x += step) {
    const t = x / total;
    const p = { lat: from.lat + (to.lat - from.lat) * t, lng: from.lng + (to.lng - from.lng) * t };
    const e = dem.elevation(p);
    if (!Number.isFinite(e)) continue;
    const bulge = (x * (total - x)) / (2 * EFFECTIVE_RADIUS);
    worst = Math.min(worst, a + (b - a) * t - (e + bulge));
  }
  if (!Number.isFinite(worst)) worst = 50;
  return { status: worst > 0 ? 'clear' : 'blocked', margin: Math.round(worst) };
}
