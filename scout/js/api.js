// Network access to the free open-data services Photo Scout uses.
// Every call has a deadline, and Overpass falls back across public mirrors.
import { orSaved, savedJSON, savedSearch, savedPlaceName, savedForecast, savedLight, recorderFor } from './offline.js';

// Public Overpass servers that answer browsers (checked Dec 2026). The old
// overpass.kumi.systems is the same server as private.coffee, and overpass.osm.jp
// and maps.mail.ru no longer answer, so they are gone from the list.
// dresel.systems runs one server per continent; the one for the pin is used.
// Order from browser timings in CI (Dec 2026, Kastav 2 km): dresel.systems 3–8 s;
// overpass-api.de mostly "at capacity" (502) or 27–39 s; private.coffee and
// VK Maps returning errors. Broken servers are rested automatically, so they
// stay in the list for when they recover.
export const OVERPASS_MIRRORS = [
  'https://ovp.dresel.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.vk.com/osm/tools/overpass/api/interpreter',
];

/** The dresel.systems server for the continent a point is on. */
export function dreselFor(p) {
  if (!p) return 'https://ovp.dresel.systems/api/interpreter';
  const { lat, lng } = p;
  let r = '';
  if (lng < -30) r = lat > 24 ? 'api-na' : lat > 7 ? 'api-ca' : 'api-sa';
  else if (lng < 60 && lat < 35 && !(lng > 34 && lat > 12)) r = 'api-af';
  else if (lng >= 110 && lat < -8 || lng >= 160) r = 'api-oc';
  else if (lng >= 45 || lng > 26 && lat < 42 && lat > 12) r = 'api-as';
  return `https://ovp.dresel.systems/${r || 'api'}/interpreter`;
}

const cache = new Map();

/**
 * GET (or POST) and parse JSON. Inside a saved trip, a stored copy of the same
 * reply stands in when there is no signal or almost none.
 */
export function fetchJSON(url, opts = {}) {
  const rec = recorderFor(opts.signal);
  const live = fetchLive(url, opts);
  if (rec) return live.then(async data => { await rec.json(url, data); return data; });
  return orSaved(live, () => savedJSON(url), { signal: opts.signal });
}

async function fetchLive(url, { timeout = 15000, init = {}, signal } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('timeout')), timeout);
  const onAbort = () => ctrl.abort(signal.reason);
  if (signal) {
    if (signal.aborted) ctrl.abort(signal.reason);
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`${new URL(url).host} sent a non-JSON reply: ${text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160)}`);
    }
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

const MIRROR_KEY = 'photo-scout-overpass-mirror';
const COOL_KEY = 'photo-scout-overpass-cooldown';
const CACHE_NAME = 'photo-scout-overpass-v1';
const CACHE_TTL = 3 * 24 * 3600 * 1000;
const CACHE_MAX = 60;

function hash(str) {
  let a = 0x811c9dc5, b = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619);
    b = (b * 31 + c) | 0;
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

// Replies are kept for a few days on the device (Cache Storage), so opening a
// place again, or a pin nearby, is instant and costs the servers nothing.
function cacheKey(query) {
  const base = globalThis.location?.origin && globalThis.location.origin !== 'null' ? globalThis.location.origin : 'https://photo-scout.invalid';
  return `${base}/__photo-scout-overpass/${hash(query)}`;
}
async function readStored(query) {
  try {
    if (!globalThis.caches) return null;
    const c = await caches.open(CACHE_NAME);
    const res = await c.match(cacheKey(query));
    if (!res) return null;
    const v = await res.json();
    if (v.q !== query || Date.now() - v.t > CACHE_TTL) { c.delete(cacheKey(query)); return null; }
    return v.d;
  } catch { return null; }
}
async function writeStored(query, data) {
  try {
    if (!globalThis.caches) return;
    const c = await caches.open(CACHE_NAME);
    await c.put(cacheKey(query), new Response(JSON.stringify({ q: query, t: Date.now(), d: data }), { headers: { 'Content-Type': 'application/json' } }));
    const keys = await c.keys();
    for (const k of keys.slice(0, Math.max(0, keys.length - CACHE_MAX))) await c.delete(k);
  } catch { /* storage full or blocked */ }
}

function readJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; }
}
function writeJSON(key, v) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* no storage */ }
}

// A server that refused us (busy, rate limit, ban) is rested before it is asked
// again. The main server bans visitors that keep retrying after a refusal, so
// this also keeps Photo Scout's visitors in its good books.
function coolDown(mirror, ms) {
  const c = readJSON(COOL_KEY, {});
  c[mirror] = Date.now() + ms;
  writeJSON(COOL_KEY, c);
}
function refusal(err) {
  const m = String(err?.message || err);
  if (/banned/i.test(m)) return 6 * 3600 * 1000;
  if (/HTTP (429|406|403)|rate.?limit|too many/i.test(m)) return 60 * 1000;
  if (/runtime error|No such file/i.test(m)) return 15 * 60 * 1000; // the server's database is broken
  if (/HTTP 5\d\d|capacity|non-JSON|fetch|network/i.test(m)) return 2 * 60 * 1000;
  return 0;
}

/** Servers to ask, best first: last one that answered, then the list order, rested ones last. */
export function mirrorOrder(near) {
  const list = OVERPASS_MIRRORS.map(m => m.includes('dresel.systems') ? dreselFor(near) : m);
  const best = (() => { try { return localStorage.getItem(MIRROR_KEY); } catch { return null; } })();
  const cool = readJSON(COOL_KEY, {});
  const now = Date.now();
  const rank = m => (cool[m] > now ? 100 + (cool[m] - now) / 1e9 : 0) + (m === best ? -1 : 0);
  return list.map((m, i) => ({ m, r: rank(m) + i / 100 })).sort((a, b) => a.r - b.r).map(x => x.m);
}

async function askMirror(mirror, query, signal, timeout) {
  const data = await fetchLive(mirror, {
    timeout,
    signal,
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: 'data=' + encodeURIComponent(query),
    },
  });
  if (!data || !Array.isArray(data.elements)) throw new Error(`${new URL(mirror).host}: ${data?.error || 'unexpected reply'}`);
  if (data.remark && /runtime error|timed out|out of memory/i.test(data.remark)) throw new Error(`${new URL(mirror).host}: ${data.remark}`);
  return data;
}

/** The reply to exactly this query kept with a trip, however old, or null. */
export const savedOverpass = query => savedJSON(cacheKey(query));

const inflight = new Map();

/**
 * Run an Overpass QL query. Replies are cached in memory and on the device.
 * Otherwise at most two servers are asked at a time: the best one first, and a
 * second one only if the first is slow (after `stagger` ms) or fails. The first
 * good answer wins and the other request is cancelled. `onSlow` is called once
 * when the first server is slow, so the page can say it is still working.
 */
export function overpass(query, opts = {}) {
  const rec = recorderFor(opts.signal);
  if (!rec) return askOverpass(query, opts);
  // Saving a trip: keep the reply with the trip. An update asks the servers again.
  if (rec.fresh && !rec.asked.has(query)) { rec.asked.add(query); opts = { ...opts, fresh: true }; }
  return askOverpass(query, opts).then(async data => { await rec.json(cacheKey(query), data); return data; });
}

function askOverpass(query, { signal, fresh = false, ...opts } = {}) {
  if (signal?.aborted) return Promise.reject(signal.reason);
  if (!fresh && cache.has(query)) return Promise.resolve(cache.get(query));
  // Callers asking the same question at once (an early prefetch, a double click)
  // share one request. It is cancelled only when every caller has given up.
  let job = inflight.get(query);
  if (!job) {
    const ctrl = new AbortController();
    job = { ctrl, users: 0, slow: [] };
    job.promise = (async () => {
      try {
        const stored = fresh ? null : await readStored(query) || (await savedJSON(cacheKey(query), { freshOnly: true }));
        if (stored) { cache.set(query, stored); return stored; }
        try {
          return await askServers(query, ctrl, { ...opts, onSlow: () => job.slow.forEach(f => { try { f(); } catch { /* UI only */ } }) });
        } catch (err) {
          const old = ctrl.signal.aborted ? null : await savedJSON(cacheKey(query));
          if (old) return old;
          throw err;
        }
      } finally {
        inflight.delete(query);
        ctrl.abort(new Error('done'));
      }
    })();
    inflight.set(query, job);
  }
  job.users++;
  if (opts.onSlow) job.slow.push(opts.onSlow);
  if (!signal) return job.promise;
  return new Promise((resolve, reject) => {
    const leave = () => {
      reject(signal.reason);
      if (--job.users <= 0) job.ctrl.abort(signal.reason);
    };
    signal.addEventListener('abort', leave, { once: true });
    job.promise.then(v => { signal.removeEventListener('abort', leave); resolve(v); },
      e => { signal.removeEventListener('abort', leave); reject(e); });
  });
}

function askServers(query, ctrl, { timeout = 30000, stagger = 7000, near = null, onSlow = null, maxParallel = 2, store = true } = {}) {
  if (ctrl.signal.aborted) return Promise.reject(ctrl.signal.reason);
  const order = mirrorOrder(near);
  const errors = [];
  return new Promise((resolve, reject) => {
    let next = 0, running = 0, done = false, timer = null, slowSaid = false;
    const finish = () => { done = true; clearTimeout(timer); };
    const launch = () => {
      clearTimeout(timer);
      if (done || next >= order.length || running >= maxParallel) return;
      const mirror = order[next++];
      running++;
      askMirror(mirror, query, ctrl.signal, timeout).then(data => {
        running--;
        if (done) return;
        finish();
        if (store) { cache.set(query, data); writeStored(query, data); }
        try { localStorage.setItem(MIRROR_KEY, mirror); } catch { /* no storage */ }
        resolve(data);
      }, err => {
        running--;
        if (done) return;
        if (ctrl.signal.aborted) { finish(); reject(err); return; }
        const rest = refusal(err);
        if (rest) coolDown(mirror, rest);
        errors.push(String(err?.message || err));
        if (next < order.length) launch();
        else if (!running) { finish(); reject(new Error(errors.join(' | '))); }
      });
      if (next < order.length) timer = setTimeout(() => {
        if (!slowSaid && onSlow) { slowSaid = true; try { onSlow(); } catch { /* UI only */ } }
        launch();
      }, stagger);
    };
    launch();
  });
}

/** Place search (Photon, a free OSM geocoder that allows browser use). */
export async function searchPlaces(q, { signal } = {}) {
  return orSaved(searchPhoton(q, { signal }), async () => { const r = await savedSearch(q); return r.length ? r : null; }, { signal });
}

async function searchPhoton(q, { signal } = {}) {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=7`;
  const data = await fetchJSON(url, { signal, timeout: 10000 });
  return (data.features || []).map(f => {
    const p = f.properties || {};
    const [lng, lat] = f.geometry.coordinates;
    const context = [p.city && p.city !== p.name ? p.city : null, p.state, p.country].filter(Boolean).join(', ');
    return { name: p.name || p.street || 'Unnamed place', context, lat, lng, type: p.osm_value || p.type || '' };
  });
}

/** Name of the place at a point (town or village). */
export async function reverseGeocode(p, { signal } = {}) {
  const url = `https://photon.komoot.io/reverse?lat=${p.lat}&lon=${p.lng}&limit=1`;
  try {
    const data = await fetchJSON(url, { signal, timeout: 8000 });
    const f = (data.features || [])[0];
    if (!f) return null;
    const pr = f.properties || {};
    const town = pr.city || pr.town || pr.village || pr.district || pr.county || pr.name;
    return { town, country: pr.country || '', label: [town, pr.country].filter(Boolean).join(', ') };
  } catch {
    return signal?.aborted ? null : savedPlaceName(p);
  }
}

/** Terrain elevations (Copernicus 90 m DEM via Open-Meteo), up to 100 points a request. */
export async function elevations(points, { signal } = {}) {
  const out = [];
  for (let i = 0; i < points.length; i += 100) {
    const chunk = points.slice(i, i + 100);
    const lat = chunk.map(p => p.lat.toFixed(5)).join(',');
    const lng = chunk.map(p => p.lng.toFixed(5)).join(',');
    const data = await fetchJSON(`https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lng}`, { signal, timeout: 12000 });
    out.push(...(data.elevation || []));
  }
  return out;
}

/** Hourly cloud, rain and wind for a date, plus the place's UTC offset. */
export async function forecast(p, isoDate, { signal } = {}) {
  return orSaved(liveForecast(p, isoDate, { signal }).then(f => { if (!f) throw new Error('no forecast'); return f; }), () => savedForecast(p), { signal }).catch(() => null);
}

/** Every hour of the next 16 days, for keeping with a trip. */
export async function forecastAhead(p, { signal } = {}) {
  const f = await fetchLive(`https://api.open-meteo.com/v1/forecast?latitude=${p.lat.toFixed(4)}&longitude=${p.lng.toFixed(4)}&timezone=auto&hourly=cloud_cover,precipitation_probability,wind_speed_10m&forecast_days=16`, { signal, timeout: 15000 });
  return { utc_offset_seconds: f.utc_offset_seconds, timezone: f.timezone, hourly: f.hourly, savedAt: Date.now() };
}

async function liveForecast(p, isoDate, { signal } = {}) {
  const base = `https://api.open-meteo.com/v1/forecast?latitude=${p.lat.toFixed(4)}&longitude=${p.lng.toFixed(4)}&timezone=auto`;
  try {
    return await fetchJSON(`${base}&hourly=cloud_cover,precipitation_probability,wind_speed_10m&start_date=${isoDate}&end_date=${isoDate}`, { signal, timeout: 10000 });
  } catch {
    // Dates outside the forecast window: still learn the time zone.
    try {
      const data = await fetchJSON(`${base}&forecast_days=1`, { signal, timeout: 10000 });
      return { utc_offset_seconds: data.utc_offset_seconds, timezone: data.timezone, hourly: null };
    } catch {
      return null;
    }
  }
}

const LIGHT_VARS = 'cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,precipitation,precipitation_probability,'
  + 'wind_speed_10m,wind_gusts_10m,wind_speed_850hPa,relative_humidity_2m,temperature_2m,dew_point_2m,visibility';
const lightCache = new Map();

/**
 * Hourly cloud by layer, rain, wind and humidity for several points in one
 * request (times are Unix seconds). Resolves with one forecast per point, or
 * null when there is none for these dates. Kept for 20 minutes.
 */
export function lightForecast(points, from, to, { signal } = {}) {
  const live = liveLight(points, from, to, { signal });
  return orSaved(live.then(l => { if (!l) throw new Error('no forecast'); return l; }), () => savedLight(points), { signal }).catch(() => null);
}

async function liveLight(points, from, to, { signal } = {}) {
  const day = d => d.toISOString().slice(0, 10);
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${points.map(p => p.lat.toFixed(3)).join(',')}&longitude=${points.map(p => p.lng.toFixed(3)).join(',')}`
    + `&hourly=${LIGHT_VARS}&timeformat=unixtime&timezone=GMT&start_date=${day(from)}&end_date=${day(to)}`;
  const hit = lightCache.get(url);
  if (!recorderFor(signal) && hit && Date.now() - hit.t < 20 * 60000) return hit.d;
  try {
    const data = await fetchJSON(url, { signal, timeout: 12000 });
    const list = Array.isArray(data) ? data : [data];
    if (list.length !== points.length || !list[0].hourly?.time) return null;
    lightCache.set(url, { t: Date.now(), d: list });
    return list;
  } catch {
    return null;
  }
}

/** Wikipedia summary from an OSM wikipedia tag ("en:Title") or a Wikidata id. */
export async function wikiSummary(tags, { signal, lang = 'en' } = {}) {
  let site = null, title = null;
  if (tags.wikipedia && tags.wikipedia.includes(':')) {
    [site, title] = [tags.wikipedia.split(':')[0], tags.wikipedia.split(':').slice(1).join(':')];
  }
  if (tags.wikidata) {
    try {
      const wd = await fetchJSON(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(tags.wikidata)}&props=sitelinks&format=json&origin=*`, { signal, timeout: 8000 });
      const links = wd.entities?.[tags.wikidata]?.sitelinks || {};
      const preferred = links[`${lang}wiki`];
      if (preferred) [site, title] = [lang, preferred.title];
      else if (!title) {
        const any = Object.entries(links).find(([k]) => /^[a-z]{2,3}wiki$/.test(k));
        if (any) [site, title] = [any[0].replace(/wiki$/, ''), any[1].title];
      }
    } catch { /* fall back to the wikipedia tag */ }
  }
  if (!site || !title) return null;
  const s = await fetchJSON(`https://${site}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`, { signal, timeout: 8000 });
  return {
    title: s.title,
    extract: s.extract || '',
    thumbnail: s.thumbnail?.source || null,
    url: s.content_urls?.desktop?.page || `https://${site}.wikipedia.org/wiki/${encodeURIComponent(title)}`,
    lang: site,
  };
}

/** How far around a subject its photos are looked for. */
export const photoRadius = kind => ['peak', 'castle', 'viewpoint'].includes(kind) ? 500 : 150;

/** Geotagged photos on Wikimedia Commons taken near a point. */
export async function commonsNearby(p, radius = 250, { signal, limit = 12 } = {}) {
  const r = Math.max(10, Math.min(10000, Math.round(radius)));
  const url = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*'
    + `&generator=geosearch&ggsnamespace=6&ggsprimary=all&ggscoord=${p.lat}|${p.lng}&ggsradius=${r}&ggslimit=${limit}`
    + '&prop=imageinfo|coordinates&iiprop=url|extmetadata&iiurlwidth=480';
  const data = await fetchJSON(url, { signal, timeout: 10000 });
  return Object.values(data.query?.pages || {})
    .filter(pg => pg.imageinfo?.[0]?.thumburl && /\.(jpe?g|png|webp)$/i.test(pg.title))
    .map(pg => {
      const ii = pg.imageinfo[0];
      const meta = ii.extmetadata || {};
      const strip = s => String(s || '').replace(/<[^>]*>/g, '').trim();
      return {
        title: pg.title.replace(/^File:/, '').replace(/\.[a-z]+$/i, ''),
        thumb: ii.thumburl,
        page: ii.descriptionurl,
        author: strip(meta.Artist?.value).slice(0, 60),
        licence: strip(meta.LicenseShortName?.value),
        lat: pg.coordinates?.[0]?.lat,
        lng: pg.coordinates?.[0]?.lon,
      };
    });
}
