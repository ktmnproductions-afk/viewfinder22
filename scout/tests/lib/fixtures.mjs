// Stand-ins for every outside service, shared by the browser tests (e2e.mjs and offline.mjs).
import { flatTerrarium } from './png.mjs';

export const PIN = { lat: 45.3271, lng: 14.4422 };
const off = (dLat, dLng) => ({ lat: PIN.lat + dLat, lon: PIN.lng + dLng });

const SUBJECTS = [
  { type: 'way', id: 101, center: off(0.0050, 0.0080), tags: { historic: 'castle', name: 'Trsat Castle', wikidata: 'Q1', tourism: 'attraction' } },
  { type: 'node', id: 102, ...off(0.0005, 0.0002), tags: { amenity: 'place_of_worship', building: 'church', name: 'St Vitus Cathedral', wikipedia: 'en:St. Vitus Cathedral, Rijeka' } },
  { type: 'node', id: 103, ...off(-0.0010, 0.0010), tags: { tourism: 'artwork', artwork_type: 'statue', name: 'Quiet statue' } },
  { type: 'node', id: 104, ...off(0.0020, -0.0020), tags: { man_made: 'lighthouse', name: 'Harbour light' } },
  { type: 'node', id: 105, ...off(0.0001, 0.0001), tags: { historic: 'memorial', memorial: 'plaque', name: 'Plaque' } },
];
const LAYERS = [
  { type: 'way', id: 201, tags: { natural: 'water', water: 'pond', name: 'Mill pond' }, geometry: [off(-0.002, 0), off(-0.002, 0.001), off(-0.0025, 0.001), off(-0.002, 0)] },
  { type: 'way', id: 202, tags: { highway: 'steps', name: 'Trsat stairs' }, geometry: [off(0.001, 0.003), off(0.0025, 0.005)] },
  { type: 'node', id: 203, ...off(0.0003, -0.0004), tags: { man_made: 'tower', 'tower:type': 'bell_tower', name: 'City bell tower', opening_hours: 'Mo-Sa 10:00-17:00', fee: 'yes' } },
];
const PARKING = [
  { type: 'node', id: 301, ...off(0.0003, 0.0003), tags: { amenity: 'parking', fee: 'yes', name: 'Garage Centre', parking: 'multi-storey' } },
  { type: 'node', id: 302, ...off(0.0020, 0.0010), tags: { amenity: 'parking', fee: 'no', name: 'Free lot' } },
  { type: 'node', id: 303, ...off(0.0015, -0.0010), tags: { amenity: 'parking' } },
  { type: 'node', id: 304, ...off(0.0030, 0.0030), tags: { amenity: 'parking', fee: 'no' } },
];

// Energy & myth layer: four sites on one straight line (a ley-style alignment),
// plus places that are not on it.
const along = (i) => off(0.004 * i, 0.003 * i);
const MYSTIC = [
  { type: 'node', id: 401, ...along(-2), tags: { historic: 'archaeological_site', archaeological_site: 'megalith', megalith_type: 'menhir', name: 'Old menhir' } },
  { type: 'node', id: 402, ...along(-1), tags: { natural: 'spring', name: 'Sveti Ivan spring' } },
  { type: 'node', id: 403, ...along(1), tags: { natural: 'peak', name: 'Signal hill' } },
  { type: 'node', id: 404, ...along(3), tags: { historic: 'church', name: 'Old chapel' } },
  { type: 'node', id: 405, ...off(-0.02, 0.03), tags: { natural: 'peak', name: 'Perun' } },
  { type: 'node', id: 406, ...off(0.015, -0.025), tags: { natural: 'cave_entrance', name: 'Vilina špilja' } },
  { type: 'node', id: 407, ...off(-0.01, -0.01), tags: { historic: 'wayside_shrine', name: 'Crossroads shrine' } },
];
const SPARQL = { results: { bindings: [
  { item: { value: 'http://www.wikidata.org/entity/Q999001' }, itemLabel: { value: 'Gradina hillfort' }, loc: { value: `Point(${PIN.lng - 0.03} ${PIN.lat + 0.02})` }, classLabel: { value: 'hillfort' } },
] } };

// Paths for a saved trip: a street grid around the pin, and a village.
const WALK = { elements: [
  ...Array.from({ length: 41 }, (_, i) => ({ type: 'way', id: 5000 + i, tags: { highway: 'footway', name: `Path ${i}` }, geometry: [off(-0.02 + i * 0.001, -0.03), off(-0.02 + i * 0.001, 0.03)] })),
  { type: 'node', id: 5100, ...off(0.012, -0.012), tags: { place: 'village', name: 'Viškovo' } },
  { type: 'node', id: 5101, ...off(0.004, 0.004), tags: { tourism: 'viewpoint', name: 'Belvedere' } },
] };

function vantageReply(body) {
  // Put a short footpath through every sample point, and one viewpoint.
  const els = [];
  const re = /way(?:\.w)?\(around:(\d+),(-?[\d.]+),(-?[\d.]+)\)/g;
  let m, i = 0;
  while ((m = re.exec(body))) {
    const lat = +m[2], lng = +m[3];
    els.push({ type: 'way', id: 900 + i++, tags: { highway: i % 3 ? 'footway' : 'residential', name: i % 4 ? '' : 'Korzo' }, geometry: [{ lat, lon: lng - 0.0002 }, { lat, lon: lng + 0.0002 }] });
  }
  const c = body.match(/nwr\(around:(\d+),(-?[\d.]+),(-?[\d.]+)\)\[tourism=viewpoint\]/);
  if (c) els.push({ type: 'node', id: 999, lat: +c[2] - (+c[1] * 0.5) / 111000, lon: +c[3], tags: { tourism: 'viewpoint', name: 'Belvedere' } });
  return { elements: els };
}

// A ten-floor block 40 m in front of the first camera spot asked about, on the way to the subject.
function buildingsReply(body) {
  stats.buildings++;
  const m = body.match(/wr(?:\.b)?\(around:\d+,(-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)\)/);
  if (!m) return { elements: [] };
  const [lat, lng, lat2, lng2] = m.slice(1).map(Number);
  const kx = 111195 * Math.cos(lat * Math.PI / 180), ky = 111195;
  const dx = (lng2 - lng) * kx, dy = (lat2 - lat) * ky, len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len;
  const at = (along, side) => ({ lat: lat + (uy * along + ux * side) / ky, lon: lng + (ux * along - uy * side) / kx });
  return { elements: [{ type: 'way', id: 7001, tags: { building: 'apartments', 'building:levels': '10' }, geometry: [at(40, -60), at(60, -60), at(60, 60), at(40, 60), at(40, -60)] }] };
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const json = (route, data) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(data) });

const forecastHours = () => {
  const time = [], cloud = [], rain = [], wind = [];
  const day = new Date().toISOString().slice(0, 10);
  for (let h = 0; h < 24; h++) { time.push(`${day}T${String(h).padStart(2, '0')}:00`); cloud.push(30); rain.push(0); wind.push(8); }
  return { utc_offset_seconds: 3600, timezone: 'Europe/Zagreb', hourly: { time, cloud_cover: cloud, precipitation_probability: rain, wind_speed_10m: wind } };
};

// The layered forecast for "Shoot today": a colourful sky, calm and dry, at every point asked for.
const lightReply = url => {
  const q = new URL(url).searchParams;
  const start = Date.parse(q.get('start_date')) / 1000, end = Date.parse(q.get('end_date')) / 1000 + 86400;
  const time = [];
  for (let t = start; t < end; t += 3600) time.push(t);
  const vals = { cloud_cover: 45, cloud_cover_low: 5, cloud_cover_mid: 15, cloud_cover_high: 35, precipitation: 0, precipitation_probability: 0, wind_speed_10m: 6, wind_gusts_10m: 12, wind_speed_850hPa: 25, relative_humidity_2m: 60, temperature_2m: 10, dew_point_2m: 3, visibility: 24000 };
  const one = { hourly: { time, ...Object.fromEntries(q.get('hourly').split(',').map(k => [k, time.map(() => vals[k])])) } };
  return q.get('latitude').split(',').map(() => one);
};

const TERRAIN = flatTerrarium(10);
export const stats = { terrain: 0, overpass: 0, area: 0, mystic: 0, sparql: 0, light: 0, wpArea: 0, wpText: 0, buildings: 0 };
export async function routeAll(context) {
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, async route => {
    const url = route.request().url();
    if (url.includes('openfreemap.org/styles')) {
      return json(route, { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#e9eee6' } }] });
    }
    if (/overpass|ovp\.dresel/.test(url)) {
      stats.overpass++;
      const body = decodeURIComponent((route.request().postData() || '').replace(/^data=/, '').replace(/\+/g, ' '));
      if (body.includes('make photoscout')) {
        stats.area++;
        const mark = part => ({ type: 'photoscout', id: 1, tags: { part } });
        return json(route, { elements: [...SUBJECTS, mark('layers'), ...LAYERS, mark('parking'), ...PARKING] });
      }
      if (body.includes('node[natural~')) { stats.mystic++; return json(route, { elements: MYSTIC }); }
      if (body.includes('[place~') && body.includes('[highway~') && !body.includes('around:')) return json(route, WALK);
      if (body.includes('[building]')) return json(route, buildingsReply(body));
      if (body.includes('amenity=parking')) return json(route, { elements: PARKING });
      if (body.includes('tower:type')) return json(route, { elements: LAYERS });
      if (body.includes('out geom')) return json(route, vantageReply(body));
      return json(route, { elements: SUBJECTS });
    }
    if (url.includes('photon.komoot.io/api')) return json(route, { features: [{ geometry: { coordinates: [PIN.lng, PIN.lat] }, properties: { name: 'Rijeka', country: 'Croatia', state: 'Primorje-Gorski Kotar' } }] });
    if (url.includes('photon.komoot.io/reverse')) return json(route, { features: [{ properties: { city: 'Rijeka', country: 'Croatia' } }] });
    if (url.includes('open-meteo.com/v1/elevation')) {
      const n = new URL(url).searchParams.get('latitude').split(',').length;
      return json(route, { elevation: Array.from({ length: n }, () => 10) });
    }
    if (url.includes('cloud_cover_low')) { stats.light++; return json(route, lightReply(url)); }
    if (url.includes('open-meteo.com/v1/forecast')) return json(route, forecastHours());
    if (url.includes('query.wikidata.org/sparql')) { stats.sparql++; return json(route, SPARQL); }
    if (url.includes('wikidata.org')) return json(route, { entities: { Q1: { sitelinks: { enwiki: { title: 'Trsat Castle' } } } } });
    if (url.includes('wikipedia.org/w/api.php')) {
      const u = new URL(url);
      if (u.searchParams.get('list') === 'search') {
        if (+u.searchParams.get('srlimit') > 5) stats.wpArea++;
        return json(route, { query: { search: u.hostname.startsWith('en.') ? [{ title: 'Witch Hill' }] : [] } });
      }
      stats.wpText++;
      const title = u.searchParams.get('titles');
      const text = title === 'Witch Hill'
        ? 'Witch Hill is a small hill above the old town.\n\n== Folklore ==\nThe local legend says the witches of the town danced here on moonless nights. A white dog fought them at the crossroads below.\nA quarry opened in 1900.'
        : `${title} stands on a hill. According to legend, a dragon guarded its gate. The walls were rebuilt in 1826.`;
      return json(route, { query: { pages: [{ title, extract: text, coordinates: [{ lat: PIN.lat + 0.004, lon: PIN.lng - 0.006 }] }] } });
    }
    if (url.includes('wikipedia.org/api/rest_v1')) return json(route, { title: 'Trsat Castle', extract: 'A 13th-century castle above Rijeka, rebuilt by Laval Nugent in the 19th century.', content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Trsat_Castle' } } });
    if (url.includes('commons.wikimedia.org') && url.includes('list=geosearch')) {
      // Many photos around the cathedral, none at the statue: the statue is a hidden gem.
      const g = Array.from({ length: 6 }, () => ({ lat: PIN.lat + 0.0005, lon: PIN.lng + 0.0002 }));
      return json(route, { query: { geosearch: g } });
    }
    if (url.includes('commons.wikimedia.org')) {
      return json(route, { query: { pages: { 1: { title: 'File:Trsat.jpg', coordinates: [{ lat: 45.33, lon: 14.45 }], imageinfo: [{ thumburl: 'https://thumb.wikimedia.org/x.jpg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:Trsat.jpg', extmetadata: { Artist: { value: 'Someone' }, LicenseShortName: { value: 'CC BY-SA 4.0' } } }] } } } });
    }
    if (url.includes('elevation-tiles-prod/terrarium')) { stats.terrain++; return route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: TERRAIN }); }
    if (/\.(png|jpe?g|webp)(\?|$)/.test(url) || url.includes('arcgisonline')) return route.fulfill({ status: 200, contentType: 'image/png', body: PNG });
    return route.fulfill({ status: 404, body: '' });
  });
}
