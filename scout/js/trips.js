// Saving a trip for use without signal: map, terrain, sights, parking, paths,
// forecast, history, legends and photos for the area around a pin.
//
// Limits this file keeps to, on purpose:
// - OpenFreeMap allows offline downloads of at most 3,000 tiles and 50 MB each,
//   with at most 4 requests at a time, each started by the user
//   (https://openfreemap.org/tos/, read Dec 2026). So saving always needs a tap,
//   and an update is a new download the user starts.
// - Esri's satellite tiles may not be stored by this app, so satellite needs signal.
// - Overpass requests go one after the other, like everywhere else in the app.
import { wikiSummary, commonsNearby, photoRadius, overpass, forecastAhead, lightForecast } from './api.js';
import { areaQuery, splitParts, PARKING_RADIUS, PARKING_FAR_RADIUS } from './scan.js';
import { bboxOf, toSubjects } from './places.js';
import { toLayerItems, photoDensity } from './layers.js';
import { findVantages, walkQuery } from './vantage.js';
import { tilesAround, TILE_URL } from './terrain.js';
import { storiesFor } from './lore.js';
import { forecastPoints } from './today.js';
import { loadMystic } from './mystic.js';
import { destination } from './geo.js';
import { TILE_CACHE, SHELL_CACHE, tripCacheName, packKey, listTrips, writeTrips, loadPack, forgetPack, recordInto, packWalk } from './offline.js';

export const MAP_MARGIN = 4000;    // map beyond the search area: camera spots are often outside it
// The most detailed tiles are most of the download (Kastav, 2 km: 42 MB in all), so they reach less far.
const closeUpMargin = radius => radius <= 2000 ? 3000 : 1500;
export const WALK_MAX = 5000;      // paths are kept this far from the pin, plus WALK_MARGIN
export const WALK_MARGIN = 1000;
export const MAX_TILES = 3000;
export const MAX_BYTES = 50e6;
const PARALLEL = 4;
const MAX_ZOOM = 14;               // OpenFreeMap's deepest tiles; closer zooms are drawn from them
const DETAILS = 20;                // subjects that get history, legends and photos
const PHOTOS_EACH = 4;
export const STYLE_URLS = ['positron', 'liberty', 'dark'].map(s => `https://tiles.openfreemap.org/styles/${s}`);

/** Where a tile is stored: without the date OpenFreeMap puts in the address. Same rule in sw.js. */
export function tileKey(url) { return url.replace(/(tiles\.openfreemap\.org\/planet\/)[^/]+(\/\d+\/\d+\/\d+\.pbf).*$/, '$1saved$2'); }

export const tripId = p => `${p.lat.toFixed(4)}_${p.lng.toFixed(4)}`;
export const tripAt = p => listTrips().find(t => t.id === tripId(p)) || null;

/** Map tiles for a trip: the world and region for orientation, then full detail, nearest first. */
export function mapTiles(center, radius, { minzoom = 0, maxzoom = MAX_ZOOM } = {}) {
  const out = [];
  for (let z = minzoom; z <= Math.min(maxzoom, MAX_ZOOM); z++) {
    // Zoomed out, keep about a screen around the pin so the map isn't an island.
    const half = 40075016 * Math.cos(center.lat * Math.PI / 180) / 2 ** z / 2;
    out.push(...tilesAround(center, Math.max(radius + (z === MAX_ZOOM ? closeUpMargin(radius) : MAP_MARGIN), Math.min(half, 2e6)), z));
  }
  return out;
}

/** Letters to keep: Latin, Greek, Cyrillic and punctuation, plus whatever the area's names use. */
export function glyphRanges(names) {
  const starts = new Set([0, 256, 512, 768, 1024, 7680, 8192]);
  for (const n of names) for (const ch of String(n || '')) {
    const c = ch.codePointAt(0);
    // Chinese, Japanese and Korean letters are drawn from the device's own fonts.
    if (c > 0xffff || (c >= 0x2e80 && c <= 0xd7ff) || (c >= 0xf900 && c <= 0xfaff)) continue;
    starts.add(Math.floor(c / 256) * 256);
  }
  return [...starts].sort((a, b) => a - b).map(s => `${s}-${s + 255}`);
}

/** Boxes of at most `size` metres that together cover a circle, so no single request is heavy. */
export function boxes(center, radius, size = 4000) {
  const n = Math.ceil(2 * radius / size), step = 2 * radius / n;
  const out = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const x = -radius + (i + 0.5) * step, y = -radius + (j + 0.5) * step;
    if (Math.hypot(Math.max(0, Math.abs(x) - step / 2), Math.max(0, Math.abs(y) - step / 2)) > radius) continue;
    out.push(bboxOf(destination(destination(center, 90, x), 0, y), step / 2));
  }
  return out;
}

async function pool(items, worker, { signal, width = PARALLEL } = {}) {
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      signal?.throwIfAborted();
      await worker(items[next++]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, run));
}

async function get(url, { signal, timeout = 20000, reload = false } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { mode: 'cors', cache: reload ? 'reload' : 'default', signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]) });
      if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status} from ${new URL(url).host}`), { status: res.status });
      return res;
    } catch (err) {
      if (signal.aborted || attempt >= 2 || (err.status >= 400 && err.status < 500 && err.status !== 429)) throw err;
      await new Promise(r => setTimeout(r, 800 * (attempt + 1) ** 2));
    }
  }
}

/** Fetch and store one file. Returns { bytes, sent, blob }: size kept, and size sent (compressed) when the server says. */
async function keep(cache, url, key, opts) {
  const res = await get(url, opts);
  const blob = await res.blob();
  await cache.put(key, new Response(blob, { headers: { 'Content-Type': res.headers.get('Content-Type') || blob.type || 'application/octet-stream' } }));
  return { bytes: blob.size, sent: +res.headers.get('Content-Length') || blob.size, blob };
}

// ---------- The app itself ----------

/** Every versioned file a page loads, read from its HTML. */
export function shellFiles(html) {
  return [...new Set([...html.matchAll(/["'](?:\.\/)?((?:js|vendor)\/[\w./-]+|styles\.css)(\?v=[\w.-]+)["']/g)].map(m => m[1] + m[2]))];
}

/** Keep one complete build of the app, so it opens without signal. Skipped if it is already kept. */
export async function saveShell({ base = document.baseURI.replace(/[?#].*$/, '').replace(/[^/]*$/, '') } = {}) {
  const res = await fetch(`${base}index.html`, { cache: 'reload' });
  if (!res.ok) return false;
  const html = await res.text();
  const cache = await caches.open(SHELL_CACHE);
  const page = `${base}index.html`;
  const files = [...shellFiles(html).map(f => base + f), `${base}manifest.webmanifest`, new URL('../app-icon.svg', base).href];
  const have = new Set((await cache.keys()).map(r => r.url));
  const old = await cache.match(page);
  if (old && await old.text() === html && files.every(f => have.has(f))) return true;
  // Files first and the page last: an interrupted save leaves the previous build working.
  for (const f of files) {
    const r = await fetch(f, { cache: 'reload' });
    if (!r.ok) return false;
    await cache.put(f, r);
  }
  await cache.put(page, new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
  for (const r of await cache.keys()) if (r.url !== page && !files.includes(r.url)) await cache.delete(r);
  return true;
}

// ---------- Saving ----------

const PART_SHARE = { map: 0.4, terrain: 0.08, sights: 0.12, paths: 0.15, details: 0.25 };

/**
 * Save the area around a pin. `onProgress({ share, bytes, doing })` is called as it goes.
 * The map, the sights and the parking must succeed; anything else that fails is
 * listed in the trip's `missing`, which the app shows.
 */
export async function saveTrip({ pin, radius, name, energy = false, signal, onProgress = () => {} }) {
  const id = tripId(pin);
  const before = listTrips().find(t => t.id === id) || null;
  const work = `${tripCacheName(id)}`;
  const staging = `${work}-new`;
  await caches.delete(staging);
  const cache = await caches.open(staging);
  const tiles = await caches.open(TILE_CACHE);
  const missing = [];
  const done = Object.fromEntries(Object.keys(PART_SHARE).map(k => [k, 0]));
  let bytes = 0, doing = 'Starting';
  const report = () => onProgress({ share: Object.entries(PART_SHARE).reduce((s, [k, w]) => s + w * Math.min(1, done[k]), 0), bytes, doing });
  const step = (part, share, text) => { done[part] = share; if (text) doing = text; report(); };

  // Everything the app's own functions fetch with this signal is kept with the trip.
  const ctrl = new AbortController();
  const stop = () => ctrl.abort(signal.reason);
  if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
  let mapReplies = 0;
  recordInto(ctrl.signal, {
    fresh: !!before,
    asked: new Set(),
    async json(url, data) {
      if (url.includes('__photo-scout-overpass')) mapReplies++;
      const text = JSON.stringify(data);
      bytes += text.length;
      await cache.put(url, new Response(text, { headers: { 'Content-Type': 'application/json' } }));
    },
  });
  const own = { signal: ctrl.signal, reload: !!before };
  // For replies that go into the pack instead: same abort, no recorder.
  const packed = { signal: AbortSignal.any([ctrl.signal]), near: pin, fresh: !!before };
  const tileKeys = new Set();
  let partialMap = false;

  const saveMap = async names => {
    // Style, sprite and font files, then the tiles every style shares.
    const templates = new Map();
    const stacks = new Map();
    let mapBytes = 0;
    for (const url of STYLE_URLS) {
      const { blob, bytes: b } = await keep(tiles, url, url, own);
      mapBytes += b; tileKeys.add(url);
      const style = JSON.parse(await blob.text());
      for (const src of Object.values(style.sources || {})) {
        let s = src;
        if (src.url) {
          const got = await keep(tiles, src.url, src.url, own);
          mapBytes += got.bytes; tileKeys.add(src.url);
          s = JSON.parse(await got.blob.text());
        }
        if (s.tiles?.[0]) templates.set(s.tiles[0], { minzoom: s.minzoom || 0, maxzoom: s.maxzoom ?? MAX_ZOOM });
      }
      for (const base of [style.sprite].flat().filter(Boolean).map(x => x.url || x)) {
        for (const end of ['.json', '.png', '@2x.json', '@2x.png']) {
          if (tileKeys.has(base + end)) continue;
          mapBytes += (await keep(tiles, base + end, base + end, own)).bytes;
          tileKeys.add(base + end);
        }
      }
      if (style.glyphs) for (const l of style.layers) for (const f of fontStacks(l.layout?.['text-font'])) stacks.set(f, style.glyphs);
    }
    const jobs = [];
    for (const [t, zooms] of templates) for (const [z, x, y] of mapTiles(pin, radius, zooms)) jobs.push({ z, url: t.replace('{z}', z).replace('{x}', x).replace('{y}', y) });
    // Whole region first, then detail from the pin outward: if a limit is hit, only the edge is thin.
    jobs.sort((a, b) => a.z - b.z);
    const fonts = [...stacks].flatMap(([stack, tpl]) => glyphRanges(names).map(range => ({ font: true, url: tpl.replace('{fontstack}', encodeURIComponent(stack)).replace('{range}', range) })));
    const room = Math.max(0, MAX_TILES - fonts.length - tileKeys.size);
    if (jobs.length > room) { partialMap = true; jobs.length = room; }
    bytes += mapBytes;
    let n = 0, failed = 0;
    const all = [...fonts, ...jobs];
    await pool(all, async job => {
      const key = tileKey(job.url);
      if (mapBytes > MAX_BYTES - 1e6) { partialMap = true; return; }
      const kept = !before && await tiles.match(key);
      if (kept) {
        const size = (await kept.blob()).size;
        bytes += size; tileKeys.add(key);
      } else {
        try {
          const got = await keep(tiles, job.url, key, own);
          mapBytes += got.sent; bytes += got.bytes; tileKeys.add(key);
        } catch (err) {
          if (ctrl.signal.aborted || err.name === 'QuotaExceededError') throw err;
          // Some letter ranges don't exist for a font, and open sea can have no tile.
          if (!job.font && err.status !== 404) failed++;
          if (failed > 10 && failed > n / 4) throw new Error('The map server stopped answering');
        }
      }
      n++;
      step('map', n / all.length, 'Saving the map');
    }, own);
    if (failed) partialMap = true;
  };

  const saveTerrain = async () => {
    const list = [...tilesAround(pin, radius + 6300, 12), ...tilesAround(pin, radius + 14000, 11),
      ...tilesAround(pin, radius + 27000, 10), // far hills that hide a low sun, for Shoot today
      ...tilesAround(pin, radius + 41000, 9)]; // and the skyline behind a camera spot, for the shot planner
    let n = 0, failed = 0;
    await pool(list, async ([z, x, y]) => {
      const url = TILE_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y);
      try {
        const kept = await tiles.match(url);
        // Not "bytes += await …": that reads the total before waiting, and loses what others add.
        const size = kept ? (await kept.blob()).size : (await keep(tiles, url, url, own)).bytes;
        bytes += size;
        tileKeys.add(url);
      } catch (err) { if (ctrl.signal.aborted) throw err; failed++; }
      step('terrain', ++n / list.length);
    }, own);
    if (failed) missing.push('terrain');
  };

  const saveSights = async () => {
    step('sights', 0.1, 'Saving sights and parking');
    const data = await overpass(areaQuery(pin, radius), packed);
    const parts = splitParts(data.elements);
    if (!parts.complete) throw new Error('incomplete reply from the map data service');
    step('sights', 0.6);
    // Parking for any pin in the area, not only this one.
    const reach = Math.max(PARKING_FAR_RADIUS, radius + PARKING_RADIUS);
    const cars = await overpass(`[out:json][timeout:25];\nnwr(${bboxOf(pin, reach)})[amenity=parking];\nout center tags qt 3000;`, { ...packed, store: false });
    step('sights', 1);
    return { subjects: parts.subjects, layers: parts.layers, parking: cars.elements };
  };

  const savePaths = async () => {
    const elements = [];
    const walkRadius = Math.min(radius, WALK_MAX) + WALK_MARGIN;
    const list = boxes(pin, walkRadius);
    let failed = 0;
    for (const [i, b] of list.entries()) {
      step('paths', i / (list.length + 1), 'Saving paths to shoot from');
      try { elements.push(...(await overpass(walkQuery(b), { ...packed, store: false })).elements); }
      catch (err) {
        if (ctrl.signal.aborted) throw err;
        failed++;
      }
    }
    if (failed) missing.push('paths');
    step('paths', list.length / (list.length + 1), 'Working out views of here');
    // The views of the pin reach further than the paths kept above, so their reply is kept as is.
    const asked = mapReplies;
    try { await findVantages({ ...pin, name, kind: 'town', tags: {} }, { ...own, mode: 'town', date: new Date() }); }
    catch (err) { if (ctrl.signal.aborted) throw err; }
    if (mapReplies === asked) missing.push('views');
    step('paths', 1);
    return { walk: packWalk(elements), walkRadius };
  };

  const saveDetails = async parts => {
    const items = [...toSubjects(parts.subjects, pin), ...toLayerItems(parts.layers, pin)]
      .filter((s, i, a) => a.findIndex(x => x.id === s.id) === i)
      .sort((a, b) => b.score - a.score).slice(0, DETAILS);
    let n = 0, failed = 0, wanted = 0, lost = 0;
    await pool(items, async s => {
      const pictures = [];
      const tries = [
        s.tags.wikipedia || s.tags.wikidata ? wikiSummary(s.tags, own).then(w => { if (w?.thumbnail) pictures.push(w.thumbnail); }) : null,
        commonsNearby(s, photoRadius(s.kind), own).then(l => { pictures.push(...l.slice(0, PHOTOS_EACH).map(p => p.thumb)); }),
        storiesFor(s, own),
      ].filter(Boolean);
      const got = await Promise.allSettled(tries);
      ctrl.signal.throwIfAborted();
      failed += got.some(r => r.status === 'rejected') ? 1 : 0;
      for (const url of pictures) {
        wanted++;
        try { const { bytes: size } = await keep(cache, url, url, own); bytes += size; } catch { ctrl.signal.throwIfAborted(); lost++; }
      }
      step('details', ++n / items.length, 'Saving history, legends and photos');
    }, { ...own, width: 2 });
    if (failed > items.length / 3 || lost > wanted / 3) missing.push('history and photos');
  };

  try {
    step('sights', 0, 'Saving sights and parking');
    const terrain = saveTerrain();
    terrain.catch(() => {});
    const parts = await saveSights();
    const names = [...parts.subjects, ...parts.layers, ...parts.parking].map(el => el.tags?.name);
    const soft = (what, p) => p.catch(err => { if (ctrl.signal.aborted) throw err; missing.push(what); return null; });
    const map = saveMap(names);
    // If one of these throws, the others stop too.
    const [, , paths, , forecast, light, photos] = await Promise.all([
      map, terrain, savePaths(), saveDetails(parts),
      soft('forecast', forecastAhead(pin, own)),
      lightAhead(pin, packed).catch(() => null),
      photoDensity(pin, radius, own).catch(() => null),
    ]);
    if (energy) await soft('energy', loadMystic(pin, radius, own));
    ctrl.signal.throwIfAborted();
    if (partialMap) missing.push('map edges');

    const pack = JSON.stringify({ v: 1, parts: slim(parts), walk: paths.walk, forecast, light, photos, tileKeys: [...tileKeys] });
    await cache.put(packKey(), new Response(pack, { headers: { 'Content-Type': 'application/json' } }));
    bytes += pack.length;

    // Only now does the new copy replace the old one.
    await caches.delete(work);
    const final = await caches.open(work);
    for (const req of await cache.keys()) await final.put(req, await cache.match(req));
    await caches.delete(staging);
    forgetPack(id);
    const trip = { id, name, lat: pin.lat, lng: pin.lng, radius, walkRadius: paths.walkRadius, savedAt: Date.now(), bytes, tiles: tileKeys.size, missing };
    writeTrips([trip, ...listTrips().filter(t => t.id !== id)]);
    await dropUnusedTiles();
    step('details', 1, 'Saved');
    return trip;
  } catch (err) {
    ctrl.abort(err);
    await caches.delete(staging);
    // Cancelled: tidy up. Failed: keep the tiles, so trying again carries on from there.
    if (signal.aborted) await dropUnusedTiles().catch(() => {});
    throw err;
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

/** Cloud by layer, wind and rain for the next 16 days, for Shoot today. */
const lightAhead = (p, { signal }) => lightForecast(forecastPoints(new Date(), { lat: p.lat, lng: p.lng }), new Date(), new Date(Date.now() + 15 * 864e5), { signal });

/** Font names in a text-font value, which can be a list or an expression. */
export function fontStacks(v) {
  if (!Array.isArray(v)) return [];
  if (v.every(x => typeof x === 'string') && !['literal', 'case', 'step', 'match', 'get'].includes(v[0])) return [v.join(',')];
  return v.flatMap(x => Array.isArray(x) ? (x[0] === 'literal' ? [x[1].join(',')] : fontStacks(x)) : []);
}

function slim(parts) {
  const one = el => ({ type: el.type, id: el.id, lat: el.lat, lon: el.lon, center: el.center, geometry: el.geometry, tags: el.tags });
  return Object.fromEntries(['subjects', 'layers', 'parking'].map(k => [k, parts[k].map(one)]));
}

async function dropUnusedTiles() {
  const used = new Set();
  for (const t of listTrips()) {
    const pack = await loadPack(t.id);
    if (pack) pack.tileKeys.forEach(k => used.add(k));
  }
  const cache = await caches.open(TILE_CACHE);
  for (const r of await cache.keys()) if (!used.has(r.url)) await cache.delete(r);
}

export async function removeTrip(id) {
  writeTrips(listTrips().filter(t => t.id !== id));
  forgetPack(id);
  await caches.delete(tripCacheName(id));
  await dropUnusedTiles();
}

/** Has the browser cleared any of a trip? Returns the ids of trips that are no longer whole. */
export async function brokenTrips() {
  const trips = listTrips();
  if (!trips.length) return [];
  const have = new Set((await (await caches.open(TILE_CACHE)).keys()).map(r => r.url));
  const out = [];
  for (const t of trips) {
    const pack = await loadPack(t.id);
    if (!pack || pack.tileKeys.some(k => !have.has(k))) out.push(t.id);
  }
  return out;
}

/** Give trips a new forecast while there is signal. One small request each, at most every 3 hours. */
export async function refreshForecasts({ signal } = {}) {
  for (const t of listTrips().slice(0, 6)) {
    const c = await caches.open(tripCacheName(t.id));
    const res = await c.match(packKey());
    if (!res) continue;
    const pack = await res.json();
    if (Date.now() - (pack.forecast?.savedAt || 0) < 3 * 3600 * 1000) continue;
    try {
      pack.forecast = await forecastAhead(t, { signal });
      pack.light = await lightAhead(t, { signal }) || pack.light;
    } catch { return; }
    await c.put(packKey(), new Response(JSON.stringify(pack), { headers: { 'Content-Type': 'application/json' } }));
    forgetPack(t.id);
  }
}
