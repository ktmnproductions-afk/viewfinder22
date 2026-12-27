// Saved trips: what is kept on this device, and how the rest of the app reads it.
//
// A trip is one Cache Storage cache holding a "pack" (sights, parking, paths and
// forecast for the area, as JSON) plus the exact replies the app got for history,
// legends and photos. Map and terrain tiles sit in one shared cache, so trips that
// overlap don't store the same tile twice. js/trips.js fills these; this file only
// reads them, and has no imports from the rest of the app except plain geometry.
//
// Rule for freshness: replies from the network win whenever they arrive in time.
// The exception is map data inside a saved trip, which is used straight away and
// says so on screen, because that is the point of saving it.
import { distance } from './geo.js';

export const TRIPS_KEY = 'photo-scout-trips';
export const TILE_CACHE = 'photo-scout-offline-tiles-v1';
export const SHELL_CACHE = 'photo-scout-offline-shell-v1';
export const tripCacheName = id => `photo-scout-trip-${id}`;
const origin = () => globalThis.location?.origin && globalThis.location.origin !== 'null' ? globalThis.location.origin : 'https://photo-scout.invalid';
export const packKey = () => `${origin()}/__photo-scout-trip/pack`;

/** After this long a saved trip is still used without signal, but not in place of live data. */
export const FRESH_FOR = 30 * 24 * 3600 * 1000;
/** With saved data in hand, how long to wait for the network before using it. */
export const PATIENCE = 2500;

// ---------- The list of trips ----------
export function listTrips() {
  try {
    const v = JSON.parse(localStorage.getItem(TRIPS_KEY) || '[]');
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}
export function writeTrips(list) { localStorage.setItem(TRIPS_KEY, JSON.stringify(list)); }

const packs = new Map();
export function forgetPack(id) { packs.delete(id); }
export function loadPack(id) {
  if (!packs.has(id)) {
    packs.set(id, (async () => {
      const c = await caches.open(tripCacheName(id));
      const res = await c.match(packKey());
      if (!res) return null;
      const pack = await res.json();
      pack.walk = unpackWalk(pack.walk);
      return pack;
    })().catch(() => null));
  }
  return packs.get(id);
}

/** Saved trips around a point, best cover first. `full`: the whole circle asked for is inside. */
export function tripsNear(p, radius = 0, { reach = t => t.radius } = {}) {
  return listTrips()
    .map(t => ({ trip: t, d: distance(p, t), full: distance(p, t) + radius <= reach(t) + 250 }))
    .filter(x => x.d <= x.trip.radius + 250)
    .sort((a, b) => (b.full - a.full) || (a.d - b.d) || (b.trip.savedAt - a.trip.savedAt));
}
export const isFresh = t => Date.now() - t.savedAt < FRESH_FOR;

/** { pack, trip, full } for the best trip around a point, or null. */
export async function savedAround(p, radius, opts) {
  for (const x of tripsNear(p, radius, opts)) {
    const pack = await loadPack(x.trip.id);
    if (pack) return { ...x, pack };
  }
  return null;
}

/**
 * Network first, but never wait long when there is a saved copy: it is used when
 * the network fails, or has not answered after `patience` ms (one bar of signal).
 */
export function orSaved(live, getSaved, { signal, patience = PATIENCE } = {}) {
  if (!listTrips().length) return live;
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn, v) => { if (!done) { done = true; clearTimeout(timer); fn(v); } };
    const timer = setTimeout(() => {
      Promise.resolve(getSaved()).then(v => { if (v != null) finish(resolve, v); }, () => {});
    }, globalThis.navigator?.onLine === false ? 0 : patience);
    live.then(v => finish(resolve, v), err => {
      if (signal?.aborted) { finish(reject, err); return; }
      Promise.resolve(getSaved()).then(v => v != null ? finish(resolve, v) : finish(reject, err), () => finish(reject, err));
    });
  });
}

/** A reply stored with any trip, by address. */
export async function savedResponse(url, { freshOnly = false } = {}) {
  if (!globalThis.caches) return null;
  for (const t of listTrips()) {
    if (freshOnly && !isFresh(t)) continue;
    const res = await (await caches.open(tripCacheName(t.id))).match(url, { ignoreVary: true });
    if (res) return res;
  }
  return freshOnly ? null : await (await caches.open(TILE_CACHE)).match(url, { ignoreVary: true }) || null;
}
export async function savedJSON(url, opts) {
  try { const r = await savedResponse(url, opts); return r ? await r.json() : null; } catch { return null; }
}

// ---------- Recording while a trip is saved ----------
// The save runs the app's own functions with an abort signal that has a recorder
// attached, so exactly the replies the app will ask for later are kept, and
// nothing else that happens to load meanwhile.
const recorders = new WeakMap();
export function recordInto(signal, recorder) { recorders.set(signal, recorder); }
export const recorderFor = signal => signal ? recorders.get(signal) || null : null;

// ---------- Paths, compactly ----------
const E5 = 1e5;
/** Overpass elements to a short form: five decimals (about a metre), stored as differences. */
export function packWalk(elements) {
  const keep = ['highway', 'bridge', 'man_made', 'name', 'tourism', 'natural', 'place'];
  const seen = new Set();
  const out = [];
  for (const el of elements) {
    const key = `${el.type}/${el.id}`;
    if (seen.has(key)) continue;
    const pts = el.geometry ? el.geometry.filter(Boolean) : Number.isFinite(el.lat) ? [el] : el.center ? [el.center] : [];
    if (!pts.length) continue;
    seen.add(key);
    const t = {};
    for (const k of keep) if (el.tags?.[k]) t[k] = el.tags[k];
    const g = [];
    let la = 0, lo = 0;
    for (const p of pts) {
      const a = Math.round(p.lat * E5), o = Math.round(p.lon * E5);
      g.push(a - la, o - lo);
      la = a; lo = o;
    }
    out.push([el.geometry ? 1 : 0, t, g]);
  }
  return out;
}
export function unpackWalk(list) {
  return (list || []).map(([line, tags, g], i) => {
    const geometry = [];
    let la = 0, lo = 0;
    for (let k = 0; k < g.length; k += 2) {
      la += g[k]; lo += g[k + 1];
      geometry.push({ lat: la / E5, lon: lo / E5 });
    }
    return line ? { type: 'way', id: i, tags, geometry } : { type: 'node', id: i, tags, ...geometry[0] };
  });
}

/** Paths, piers, viewpoints, peaks and place names within `reach` of a point, from a trip. */
export async function savedWalk(target, reach) {
  const s = await savedAround(target, reach, { reach: t => t.walkRadius || 0 });
  if (!s?.pack.walk.length) return null;
  // By extent, not by corner points: a long straight road can pass close by with none near.
  const dLat = (reach + 200) / 111320, dLng = dLat / Math.cos(target.lat * Math.PI / 180);
  const touches = (vals, mid, d) => Math.min(...vals) <= mid + d && Math.max(...vals) >= mid - d;
  const elements = s.pack.walk.filter(el => el.geometry
    ? touches(el.geometry.map(g => g.lat), target.lat, dLat) && touches(el.geometry.map(g => g.lon), target.lng, dLng)
    : distance(target, { lat: el.lat, lng: el.lon }) <= reach + 1600);
  return { elements, full: s.full && isFresh(s.trip) && !s.trip.missing?.includes('paths') };
}

/** The forecast that was current when the trip was saved or last opened online. */
export async function savedForecast(p) {
  const near = listTrips().map(t => ({ t, d: distance(p, t) })).filter(x => x.d <= x.t.radius + 10000).sort((a, b) => a.d - b.d);
  for (const { t } of near) {
    const f = (await loadPack(t.id))?.forecast;
    if (f) return f;
  }
  return null;
}

/**
 * The layered forecast kept with a trip, for "Shoot today". It covers 16 days at the pin
 * and along the lines toward sunrise and sunset. Those lines turn only a few degrees in
 * that time, so they stand in for the exact points of any later day.
 */
export async function savedLight(points) {
  for (const x of tripsNear(points[0])) {
    const light = (await loadPack(x.trip.id))?.light;
    if (light?.length === points.length) return light;
  }
  return null;
}

/** Name for a pin without signal: the trip itself, or the nearest saved village. */
export async function savedPlaceName(p) {
  const s = await savedAround(p, 0);
  if (!s) return null;
  if (s.d < 200) return { town: s.trip.name, country: '', label: s.trip.name };
  let best = null;
  for (const el of s.pack.walk) {
    if (!el.tags.place || !el.tags.name || el.geometry) continue;
    const d = distance(p, { lat: el.lat, lng: el.lon });
    if (!best || d < best.d) best = { d, name: el.tags.name };
  }
  const town = best && best.d < 2500 ? best.name : `Near ${s.trip.name}`;
  return { town, country: '', label: town };
}

const plain = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Search in what is saved: trips, villages, sights and car parks. */
export async function savedSearch(q, limit = 7) {
  const want = plain(q).trim();
  if (!want) return [];
  const out = [];
  for (const t of listTrips()) {
    const add = (name, lat, lng, type) => {
      const n = plain(name);
      const at = n.indexOf(want);
      if (at < 0 || out.some(o => o.name === name && distance(o, { lat, lng }) < 300)) return;
      out.push({ name, context: `Saved trip: ${t.name}`, lat, lng, type, rank: at ? 1 : 0 });
    };
    add(t.name, t.lat, t.lng, 'trip');
    const pack = await loadPack(t.id);
    if (!pack) continue;
    for (const el of pack.walk) if (el.tags.name && !el.geometry) add(el.tags.name, el.lat, el.lon, el.tags.place || '');
    for (const part of ['subjects', 'layers', 'parking']) for (const el of pack.parts[part]) {
      const c = Number.isFinite(el.lat) ? el : el.center || el.geometry?.[0];
      if (el.tags?.name && c) add(el.tags.name, c.lat, c.lon, part);
    }
  }
  return out.sort((a, b) => a.rank - b.rank).slice(0, limit);
}
