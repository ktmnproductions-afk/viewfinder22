// Network access to the free open-data services Photo Scout uses.
// Every call has a deadline, and Overpass falls back across public mirrors.

export const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.osm.jp/api/interpreter',
];

const cache = new Map();

export async function fetchJSON(url, { timeout = 15000, init = {}, signal } = {}) {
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

// Session cache: revisiting a place during a session doesn't ask the servers again.
function sessionKey(query) {
  let h = 0;
  for (let i = 0; i < query.length; i++) h = (h * 31 + query.charCodeAt(i)) | 0;
  return `ps-ov-${h}`;
}
function readSession(query) {
  try {
    const v = JSON.parse(sessionStorage.getItem(sessionKey(query)) || 'null');
    return v && v.q === query ? v.d : null;
  } catch { return null; }
}
function writeSession(query, data) {
  try { sessionStorage.setItem(sessionKey(query), JSON.stringify({ q: query, d: data })); } catch { /* full or blocked */ }
}

function mirrorOrder() {
  let best = null;
  try { best = localStorage.getItem(MIRROR_KEY); } catch { /* no storage */ }
  return best && OVERPASS_MIRRORS.includes(best) ? [best, ...OVERPASS_MIRRORS.filter(m => m !== best)] : OVERPASS_MIRRORS.slice();
}

async function askMirror(mirror, query, signal, timeout) {
  const data = await fetchJSON(mirror, {
    timeout,
    signal,
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: 'data=' + encodeURIComponent(query),
    },
  });
  if (!data || !Array.isArray(data.elements)) throw new Error(`${new URL(mirror).host}: ${data?.error || 'unexpected reply'}`);
  if (data.remark && /runtime error|timed out/i.test(data.remark) && !data.elements.length) throw new Error(`${new URL(mirror).host}: ${data.remark}`);
  return data;
}

/**
 * Run an Overpass QL query. Public mirrors come and go, so the request is
 * "hedged": the mirror that answered last time goes first, and if it hasn't
 * answered after a few seconds (or fails) the next one starts too. The first
 * good answer wins and the others are cancelled. Results are cached per query.
 */
export async function overpass(query, { signal, timeout = 30000, stagger = 3000 } = {}) {
  if (cache.has(query)) return cache.get(query);
  const stored = readSession(query);
  if (stored) { cache.set(query, stored); return stored; }
  const order = mirrorOrder();
  const ctrl = new AbortController();
  const stop = () => ctrl.abort(signal.reason);
  signal?.addEventListener('abort', stop, { once: true });
  const errors = [];
  try {
    return await new Promise((resolve, reject) => {
      let next = 0, running = 0, done = false, timer = null;
      const launch = () => {
        clearTimeout(timer);
        if (done || next >= order.length) return;
        const mirror = order[next++];
        running++;
        askMirror(mirror, query, ctrl.signal, timeout).then(data => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          cache.set(query, data);
          writeSession(query, data);
          try { localStorage.setItem(MIRROR_KEY, mirror); } catch { /* no storage */ }
          resolve(data);
        }, err => {
          running--;
          if (done) return;
          if (signal?.aborted) { done = true; reject(err); return; }
          errors.push(String(err?.message || err));
          if (next < order.length) launch();
          else if (!running) { done = true; reject(new Error(errors.join(' | '))); }
        });
        if (next < order.length) timer = setTimeout(launch, stagger);
      };
      launch();
    });
  } finally {
    ctrl.abort(new Error('done'));
    signal?.removeEventListener('abort', stop);
  }
}

/** Place search (Photon, a free OSM geocoder that allows browser use). */
export async function searchPlaces(q, { signal } = {}) {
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
    return null;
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
