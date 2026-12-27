// Browser test with every external service replaced by fixtures, so it runs
// offline and gives the same result every time.
//   node scout/tests/e2e.mjs            (serves the repo on port 8765)
// Env: CHROME_PATH (browser binary), SHOTS (folder for screenshots), BASE_URL.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { flatTerrarium } from './lib/png.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env.SHOTS || '/tmp/scout-shots';
mkdirSync(shots, { recursive: true });

const PORT = 8765;
let server = null;
const BASE = process.env.BASE_URL || `http://127.0.0.1:${PORT}`;
if (!process.env.BASE_URL) {
  server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 800));
}

const PIN = { lat: 45.3271, lng: 14.4422 };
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
const stats = { terrain: 0, overpass: 0, area: 0, mystic: 0, sparql: 0, light: 0, wpArea: 0, wpText: 0, buildings: 0 };
async function routeAll(context) {
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, async route => {
    const url = route.request().url();
    if (url.includes('openfreemap.org/styles')) {
      return json(route, { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#e9eee6' } }] });
    }
    if (/overpass/.test(url)) {
      stats.overpass++;
      const body = decodeURIComponent((route.request().postData() || '').replace(/^data=/, '').replace(/\+/g, ' '));
      if (body.includes('make photoscout')) {
        stats.area++;
        const mark = part => ({ type: 'photoscout', id: 1, tags: { part } });
        return json(route, { elements: [...SUBJECTS, mark('layers'), ...LAYERS, mark('parking'), ...PARKING] });
      }
      if (body.includes('node[natural~')) { stats.mystic++; return json(route, { elements: MYSTIC }); }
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
      return json(route, { query: { pages: { 1: { title: 'File:Trsat.jpg', coordinates: [{ lat: 45.33, lon: 14.45 }], imageinfo: [{ thumburl: 'https://upload.wikimedia.org/x.jpg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:Trsat.jpg', extmetadata: { Artist: { value: 'Someone' }, LicenseShortName: { value: 'CC BY-SA 4.0' } } }] } } } });
    }
    if (url.includes('elevation-tiles-prod/terrarium')) { stats.terrain++; return route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: TERRAIN }); }
    if (/\.(png|jpe?g|webp)(\?|$)/.test(url) || url.includes('arcgisonline')) return route.fulfill({ status: 200, contentType: 'image/png', body: PNG });
    return route.fulfill({ status: 404, body: '' });
  });
}

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  channel: process.env.CHROME_PATH ? undefined : 'chrome',
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});
try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  await routeAll(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });

  await page.goto(`${BASE}/scout/#@${PIN.lat},${PIN.lng},15&r=2000`);
  await page.waitForSelector('#shootList .item', { timeout: 20000 });
  const names = await page.$$eval('#shootList .item .title', els => els.map(e => e.textContent));
  check('subjects listed and ranked', names[0] === 'Trsat Castle' && names.includes('Quiet statue'), names.join(', '));
  check('plaques are skipped', !names.includes('Plaque'));
  check('layer items merged in', ['Mill pond', 'Trsat stairs (steps)', 'City bell tower'].every(n => names.includes(n)));
  check('one map data request for sights and parking', stats.area === 1, `${stats.area} area requests`);
  // Views onto the place come straight after, with no button press.
  await page.waitForSelector('#townViews .vantage', { state: 'attached', timeout: 20000 });
  const autoViews = await page.$$eval('#townViews .vantage', e => e.length);
  const cameraPins = await page.$$eval('.mk.camera', e => e.length);
  check('views of the place load on their own', autoViews >= 3 && cameraPins === autoViews && (await page.textContent('#viewsCount')) === String(autoViews), `${autoViews} views, ${cameraPins} camera pins`);
  check('views ask for focal lengths', /\d+ mm/.test(await page.textContent('#townViews')));
  check('views of the place come from the terrain', stats.terrain > 0 && (await page.textContent('#townViews')).includes('Searched the hills and valleys'), `${stats.terrain} terrain tiles`);
  check('two map data requests in all', stats.overpass === 2, `${stats.overpass} requests`);
  await page.waitForFunction(() => !window.photoScout.map.isMoving());
  check('place name from reverse geocoding', (await page.textContent('#placeName')) === 'Rijeka');
  await page.waitForFunction(() => document.querySelector('#lightStrip')?.textContent.includes('Europe/Zagreb'));
  check('light times shown in the place time zone', true);
  await page.waitForSelector('.layer-tag.gem', { timeout: 10000 });
  const gemNames = await page.$$eval('.item', els => els.filter(e => e.querySelector('.layer-tag.gem')).map(e => e.querySelector('.title').textContent));
  check('hidden gem found where there are no photos', gemNames.includes('Quiet statue') && !gemNames.includes('St Vitus Cathedral'), gemNames.join(', '));
  const markerCount = await page.$$eval('.mk', els => els.length);
  check('map markers drawn', markerCount >= 10, `${markerCount} markers`);
  // Every subject pin must sit on its own coordinates, not be pushed out of place.
  const offsets = await page.evaluate(() => {
    const { map, state } = window.photoScout;
    const box = map.getContainer().getBoundingClientRect();
    return state.markers.subjects.concat(state.markers.parking).map(m => {
      const r = m.getElement().getBoundingClientRect();
      const p = map.project(m.getLngLat());
      return Math.hypot(r.left + r.width / 2 - box.left - p.x, r.top + r.height / 2 - box.top - p.y);
    });
  });
  const worst = Math.max(...offsets);
  check('every subject and parking pin sits on its location', worst < 3, `worst offset ${Math.round(worst)} px over ${offsets.length} pins`);
  const subjectPins = await page.$$eval('.mk.history, .mk.architecture, .mk.art, .mk.nature, .mk.reflection, .mk.lines, .mk.rooftop', els => els.filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.top >= 0 && r.top < innerHeight && r.left >= 0 && r.left < innerWidth; }).length);
  check('subject pins visible on screen', subjectPins >= 7, `${subjectPins} visible`);
  await page.screenshot({ path: `${shots}/1-results.png` });

  // Shoot today: ranked on its own, one forecast request, no extra map data.
  check('shoot today: the best light shows without a press', await page.isVisible('#todayTeaser') && /Best light/.test(await page.textContent('#todayTeaser')), (await page.textContent('#todayTeaser')).replace(/\s+/g, ' '));
  await page.click('#todayTeaser');
  check('shoot today: tab opens from the summary', (await page.getAttribute('#tab-today', 'aria-selected')) === 'true' && !(await page.isVisible('#todayTeaser')));
  const wins = await page.$$eval('.today-win', e => e.length);
  const tScores = await page.$$eval('#todayBody .item .score b', els => els.map(e => +e.textContent));
  check('shoot today: four times of day, spots ranked by score', wins === 4 && tScores.length >= 4 && tScores.every((x, i) => !i || x <= tScores[i - 1]), `${wins} windows, scores ${tScores}`);
  check('shoot today: one forecast request, no extra map data', stats.light === 1 && stats.overpass === 2, `${stats.light} forecast, ${stats.overpass} Overpass`);
  await page.click('.today-win[data-win^=sunset]');
  const todayText = await page.textContent('#todayBody');
  check('shoot today: says why and when', /Sky colour: great/.test(todayText) && /Toward the sunClear/.test(todayText) && /(Be there by \d\d:\d\d|Go now)/.test(todayText) && !/NaN|undefined|null/.test(todayText), todayText.replace(/\s+/g, ' ').slice(0, 300));
  check('shoot today: includes views of the place', /Rijeka seen from/.test(todayText));
  const topPins = await page.$$eval('.mk.top', e => e.length);
  check('shoot today: listed spots stand out on the map', topPins >= 2, `${topPins} pins`);
  await page.screenshot({ path: `${shots}/8-today.png` });
  await page.click('#todayBody [data-spot="0"]');
  check('shoot today: a spot opens its card or its view', await page.isVisible('#subjectView') || await page.isVisible('#panel-views .vantage.active'));
  if (await page.isVisible('#backBtn')) await page.click('#backBtn');
  const lightBefore = stats.light;
  await page.$eval('#date', el => { el.value = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10); el.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.click('#tab-today');
  await page.waitForFunction(() => /^Shoot on /.test(document.querySelector('#todayTitle').textContent) && document.querySelectorAll('.today-win').length === 4);
  check('shoot today: follows the chosen date', stats.light === lightBefore + 1, await page.textContent('#todayTitle'));
  await page.$eval('#date', el => { el.value = new Date().toISOString().slice(0, 10); el.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.click('#tab-shoot');
  check('shoot today: map pins go back to normal', (await page.$$eval('.mk.top', e => e.length)) === 0);

  await page.click('#chips [data-cat=reflection]');
  const refl = await page.$$eval('#shootList .item .title', els => els.map(e => e.textContent));
  check('reflections filter', refl.length >= 1 && refl.includes('Mill pond') && !refl.includes('Trsat Castle'), refl.join(', '));
  await page.click('#chips [data-cat=all]');

  await page.click('#tab-park');
  const fees = await page.$$eval('#parkList .fee', els => els.map(e => e.textContent));
  check('parking: free first, check on site, paid last', fees.join(',') === 'Free,Free,Check on site,Paid', fees.join(','));
  await page.screenshot({ path: `${shots}/2-parking.png` });

  await page.click('#tab-shoot');
  await page.click('#shootList [data-subject="way/101"]');
  await page.waitForSelector('#wiki .wiki', { timeout: 10000 });
  check('history from Wikipedia', (await page.textContent('#wiki')).includes('13th-century'));
  await page.waitForSelector('#lore .story', { timeout: 10000 });
  const loreText = await page.textContent('#lore');
  check('legends: hand-written local story on the card', /basilisk/i.test(loreText) && /Source:/.test(loreText), loreText.slice(0, 160));
  check('legends: the story in the place’s own Wikipedia article', /dragon guarded its gate/.test(loreText));
  await page.click('#lore .add-story summary');
  await page.fill('#mineText', 'Old people say a štriga lived in the tower.');
  await page.click('#mineSave');
  await page.waitForSelector('#lore .claim.mine');
  await page.$eval('#lore', el => el.scrollIntoView());
  await page.screenshot({ path: `${shots}/2b-legends.png` });
  check('legends: my own story is kept on this device', /štriga lived in the tower/.test(await page.textContent('#lore')) && (await page.evaluate(() => localStorage.getItem('photo-scout-my-stories') || '')).includes('štriga'));
  await page.waitForSelector('#photos img', { timeout: 10000 });
  check('nearby Commons photos', true);
  await page.click('#findSpots');
  await page.waitForSelector('#vantageList .vantage', { timeout: 20000 });
  const vText = await page.textContent('#vantageList');
  const nV = await page.$$eval('#vantageList .vantage', els => els.length);
  check('camera positions found for the castle', nV >= 3 && /\d+ mm/.test(vText) && /full-frame/.test(vText), `${nV} positions`);
  check('viewpoints rank first', (await page.textContent('#vantageList .vantage .title')).includes('viewpoint'));
  check('sightline checked', /Clear over the terrain|Terrain may block/.test(vText));
  await page.click('#vantageList [data-show="0"]');
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${shots}/3-vantages.png` });

  check('long-exposure calculator on the castle', await page.isVisible('#ndCalc'));
  await page.fill('#ndBase', '1/125');
  await page.selectOption('#ndStops', '10');
  check('ND1000 at 1/125 gives 8.2 s', (await page.textContent('#ndResult')).includes('8.2 s'));
  await page.fill('#ndBase', '1/2');
  await page.selectOption('#ndStops', '15');
  check('long ND times suggest Bulb', (await page.textContent('#ndResult')).includes('Bulb'));

  await page.click('#vantageList [data-save-v="0"]');
  check('saving a camera position', (await page.textContent('#savedCount')) === '1');

  await page.click('#backBtn');
  await page.click('#shootList [data-subject="way/202"]');
  await page.click('#findSpots');
  await page.waitForSelector('#vantageList .vantage');
  check('leading line: stand at either end', (await page.$$eval('#vantageList .vantage', e => e.length)) === 2 && (await page.textContent('#vantageList')).includes('18–24 mm'));
  await page.click('#backBtn');
  await page.click('#shootList [data-subject="node/203"]');
  check('rooftop shows hours and fee', /Mo-Sa 10:00-17:00.*entry fee/.test(await page.textContent('.layer-notes')));
  await page.click('#backBtn');

  await page.click('#tab-views');
  check('views of the place still listed', (await page.$$eval('#townViews .vantage', e => e.length)) >= 3);
  check('camera pins back on the map', (await page.$$eval('.mk.camera', e => e.length)) >= 3);
  await page.screenshot({ path: `${shots}/4-views-of-here.png` });

  // Shot planner: dates and preview without a button press.
  await page.waitForFunction(() => +document.querySelector('#planCount').textContent > 0, null, { timeout: 20000 });
  await page.click('#tab-plan');
  await page.waitForSelector('#planList .lineup');
  const plan = () => page.evaluate(() => { const p = window.photoScout.planner.plan; return { t: p.t, cam: p.shot.cam, index: p.index, n: p.lineups.length, focal: p.focal }; });
  const nLine = (await plan()).n;
  check('planner: dates that line up are ready', nLine > 0 && (await page.textContent('#planCount')) === String(nLine), `${nLine} dates`);
  check('planner: sun, moon and Milky Way rows, preview and one draggable camera', (await page.$$eval('.sky-row', e => e.length)) === 3 && (await page.isVisible('#planFrame svg')) && (await page.$$eval('.mk.plan-cam.current', e => e.length)) === 1);
  const day0 = await page.inputValue('#date');
  await page.click('#planList .lineup:last-child'); // the first one can be today
  await page.waitForTimeout(700);
  const picked = await page.evaluate(() => { const p = window.photoScout.planner.plan; return p.chosen && +p.chosen.time === p.t; });
  const [day1, clock1, title1] = [await page.inputValue('#date'), await page.textContent('#planClock'), await page.textContent('#planList .lineup[aria-pressed=true] .title')];
  check('planner: picking a date sets the day and time', picked && day1 !== day0 && title1.includes(clock1), `${day0} to ${day1}, ${clock1}, ${title1}`);
  check('planner: lines on the map', await page.evaluate(() => window.photoScout.map.getSource('plan-lines').serialize().data.features.length >= 2));
  await page.screenshot({ path: `${shots}/8-planner.png` });
  await page.$eval('#planTimeline', el => el.scrollIntoView({ block: 'center' }));
  const tl = await page.$eval('#planTimeline', el => el.getBoundingClientRect().toJSON());
  await page.mouse.move(tl.left + 20, tl.top + 30);
  await page.mouse.down();
  await page.mouse.move(tl.left + tl.width / 2, tl.top + 30, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(100);
  check('planner: dragging the time line to the middle gives noon', /^1[12]:/.test(await page.textContent('#planClock')), await page.textContent('#planClock'));
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(100);
  check('planner: arrow keys move the time', /^12:0[01]$/.test(await page.textContent('#planClock')), await page.textContent('#planClock'));
  const cam0 = (await plan()).cam;
  const pin = await page.$eval('.mk.plan-cam.current', el => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.mouse.move(pin.x, pin.y);
  await page.mouse.down();
  await page.mouse.move(pin.x + 60, pin.y + 40, { steps: 5 });
  await page.mouse.up();
  await page.waitForFunction(() => window.photoScout.planner.plan.custom, null, { timeout: 10000 });
  const cam1 = (await plan()).cam;
  check('planner: dragging the camera plans from the new spot', cam1.lng > cam0.lng && cam1.lat < cam0.lat && (await page.$eval('#planSpot', e => e.selectedOptions[0].textContent)) === 'Your own spot');
  const [ics] = await Promise.all([page.waitForEvent('download'), page.click('#planCal')]);
  check('planner: calendar file', ics.suggestedFilename() === 'photo-scout-plan.ics');
  await page.evaluate(d => { const i = document.querySelector('#date'); i.value = d; i.dispatchEvent(new Event('change')); }, day0);
  await page.click('#tab-shoot');
  check('planner: its lines and camera leave the map with the tab', (await page.$$eval('.mk.plan-cam, .mk.sky', e => e.length)) === 0 && await page.evaluate(() => window.photoScout.map.getSource('plan-lines').serialize().data.features.length === 0));
  await page.click('#shootList [data-subject="way/101"]');
  await page.click('#findSpots');
  await page.waitForSelector('#vantageList [data-plan-v="1"]');
  await page.click('#vantageList [data-plan-v="1"]');
  await page.waitForSelector('#planList .lineup, #planList .empty', { timeout: 20000 });
  check('planner: opens for one subject from a camera card', (await page.$eval('#planSubject', e => e.selectedOptions[0].textContent)) === 'Trsat Castle' && (await plan()).index === 1);
  await page.click('#planBack');
  check('planner: back to the subject and its camera spots', await page.isVisible('#vantageList .vantage') && (await page.$$eval('.mk.camera', e => e.length)) >= 3);
  await page.click('#backBtn');

  // Buildings tab: checked on opening, no button; the blocked spot is dropped and says why.
  check('buildings: nothing is asked for before the tab is opened', stats.buildings === 0);
  const viewsBefore = await page.textContent('#townViews');
  await page.click('#tab-build');
  await page.waitForSelector('#buildBody [data-b]', { timeout: 20000 });
  const bld = await page.evaluate(() => { const r = window.photoScout.buildings.data.result; return { n: r.spots.length, status: r.spots.map(s => s.walls.status) }; });
  check('buildings: one spot dropped, the rest kept', bld.status.filter(s => s === 'blocked').length === 1 && (await page.textContent('#buildCount')) === String(bld.n - 1) && (await page.textContent('.build-dropped summary')) === '1 dropped spot', JSON.stringify(bld));
  await page.click('.build-dropped summary');
  await page.click('.build-dropped [data-show]');
  check('buildings: says which building is in the way', /Blocked by buildings A block of flats 40 m in front of you hides all of the view/.test((await page.textContent('.build-dropped .build-verdict'))), await page.textContent('.build-dropped .build-verdict'));
  const src = id => page.evaluate(i => window.photoScout.map.getSource(i).serialize().data.features.length, id);
  check('buildings: the building and the sightlines are on the map', (await src('build-walls')) === 1 && (await src('build-lines')) === bld.n && (await page.$$eval('.mk.build-cam', e => e.length)) === bld.n);
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${shots}/10-buildings.png` });
  await page.selectOption('#buildTarget', 'way/101');
  await page.waitForFunction(() => window.photoScout.buildings.data.result?.target.id === 'way/101', null, { timeout: 20000 });
  check('buildings: checks one subject too', /11 camera spots see Trsat Castle past the buildings/.test(await page.textContent('.build-sum')), await page.textContent('.build-sum'));
  await page.click('#tab-views');
  check('buildings: the Views list is unchanged', (await page.textContent('#townViews')) === viewsBefore && (await src('build-lines')) === 0 && (await page.$$eval('.mk.build-cam', e => e.length)) === 0);
  await page.click('#tab-shoot');

  // Energy & myth: nothing loads until asked, then one request finds places and lines.
  check('energy & myth does not load on its own', stats.mystic === 0 && stats.sparql === 0 && stats.wpArea === 0 && (await page.$$eval('.mk.mystic', e => e.length)) === 0, `${stats.mystic} requests`);
  await page.click('#tab-mystic');
  await page.click('#mysticBtn');
  await page.waitForSelector('#mysticBody [data-mystic]', { timeout: 20000 });
  check('energy & myth: one map data request on request', stats.mystic === 1 && stats.sparql === 1, `${stats.mystic} Overpass, ${stats.sparql} Wikidata`);
  const mNames = await page.$$eval('#mysticBody .mystic-places [data-mystic] .title', els => els.map(e => e.textContent));
  check('energy & myth places listed', ['Old menhir', 'Sveti Ivan spring', 'Perun', 'Vilina špilja', 'Crossroads shrine', 'Gradina hillfort'].every(n => mNames.includes(n)) && !mNames.includes('Signal hill'), mNames.join(', '));
  check('every place is labelled traditional or claimed', (await page.$$eval('#mysticBody .mystic-places [data-mystic] .claim', e => e.length)) === mNames.length);
  const storyText = await page.textContent('#mysticBody .mystic-stories');
  await page.screenshot({ path: `${shots}/5a-legends-area.png` });
  check('legends & witch lore: local stories in the area', /Stara vrata: an arch the witches built/.test(storyText) && /crucifix that bled/.test(storyText), storyText.slice(0, 200));
  check('legends & witch lore: Wikipedia legends become places', stats.wpArea >= 1 && mNames.includes('Witch Hill'), `${stats.wpArea} area searches`);
  const lineText = await page.textContent('#mysticBody .mystic-lines');
  check('ley-style alignment found through the four sites', /Alignment 1: [4-7] sites/.test(lineText), lineText.replace(/\s+/g, ' ').slice(0, 600));
  check('famous claimed line with distance', /Saint Michael’s line/.test(lineText) && /\d+ km from your pin/.test(lineText));
  check('synchronic lines explained', /Damanhur/.test(lineText));
  check('chance tests shown with p values', /Ley lines vs\. chance/.test(lineText) && /p ≈ /.test(lineText), lineText.replace(/\s+/g, ' ').slice(0, 400));
  check('Damanhur pole-to-pole line worked out from its own words', /Pole-to-pole line through the Hall/.test(lineText) && /From Damanhur’s words/i.test(lineText));
  check('active faults measured near the pin (GEM data)', /Active faults/.test(lineText) && /nearest mapped active fault is/.test(lineText) && /Measured/i.test(lineText), lineText.replace(/\s+/g, ' ').slice(-500));
  await page.$eval('.line-science', el => el.scrollIntoView());
  await page.screenshot({ path: `${shots}/5b-line-science.png` });
  const mPins = await page.$$eval('.mk.mystic', e => e.length);
  check('energy & myth pins on the map, each with its icon', mPins === mNames.length && (await page.$$eval('.mk.mystic svg', e => e.length)) === mPins, `${mPins} pins`);
  check('lines drawn on the map', await page.evaluate(() => window.photoScout.map.getSource('mystic-lines').serialize().data.features.length >= 3));
  await page.click('#mysticBody [data-show-line="ley-1"]');
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${shots}/5-energy-myth.png` });
  await page.click('#mysticBody [data-mystic="node/401"]');
  { const ln = await page.textContent('.layer-notes'); check('energy place detail says where the claim comes from', /Traditional/.test(ln) && /Alignment \d/.test(ln), ln.slice(0, 200)); }
  await page.click('#backBtn');
  check('energy & myth pins stay after going back', (await page.$$eval('.mk.mystic', e => e.length)) === mPins);

  await page.click('#savedBtn');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#exportGpx')]);
  check('GPX export', download.suggestedFilename() === 'photo-scout-spots.gpx');
  await page.click('#savedBack');

  await page.fill('#search', 'Rijeka');
  await page.click('#searchForm button[type=submit]');
  await page.waitForSelector('#searchResults button');
  await page.click('#searchResults button');
  await page.waitForSelector('#shootList .item');
  check('search and pick a place', (await page.textContent('#placeName')) === 'Rijeka');

  // Map menu: style and layer switches.
  await page.click('#mapMenuBtn');
  check('map menu opens', await page.isVisible('#mapMenu'));
  const parkingShown = () => page.$$eval('.mk.parking', els => els.filter(e => getComputedStyle(e).display !== 'none').length);
  const before = await parkingShown();
  await page.click('[data-maplayer=parking]');
  check('parking can be hidden on the map', before > 0 && (await parkingShown()) === 0, `${before} shown before`);
  await page.screenshot({ path: `${shots}/6-map-menu.png` });
  await page.click('[data-maplayer=parking]');
  check('parking comes back', (await parkingShown()) === before);
  await page.keyboard.press('Escape');
  check('map menu closes with Escape', !(await page.isVisible('#mapMenu')));

  check('no script errors', errors.length === 0, errors.slice(0, 3).join(' | '));

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await routeAll(phone);
  const m = await phone.newPage();
  await m.goto(`${BASE}/scout/#@${PIN.lat},${PIN.lng},15`);
  await m.waitForSelector('#shootList .item', { timeout: 20000 });
  const box = await m.$eval('#panel', el => el.getBoundingClientRect().toJSON());
  check('phone: panel is a bottom sheet', box.bottom >= 840 && box.top > 300, JSON.stringify(box));
  await m.screenshot({ path: `${shots}/4-phone.png` });
  const tabsFit = await m.$$eval('[role=tab], #savedBtn', els => els.every(e => { const r = e.getBoundingClientRect(); return r.width > 40 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }));
  check('phone: all result tabs and Saved fit in the bottom bar', tabsFit);
  await m.waitForSelector('#todayTeaser:not([hidden])');
  await m.click('#tab-today');
  await m.click('#sheetHandle');
  await m.waitForSelector('.today-win');
  await m.waitForTimeout(400);
  check('phone: shoot today fits the width', await m.$eval('#scroll', e => e.scrollWidth <= e.clientWidth));
  await m.screenshot({ path: `${shots}/9-today-phone.png` });
  const searchBox = await m.$eval('#search', el => el.getBoundingClientRect().toJSON());
  check('phone: search floats at the top of the map', searchBox.top < 80, JSON.stringify(searchBox));
  await m.waitForFunction(() => +document.querySelector('#planCount').textContent > 0, null, { timeout: 20000 });
  await m.click('#sheetHandle'); // back to the normal sheet height
  await m.click('#sheetHandle');
  await m.click('#tab-plan');
  await m.waitForSelector('#planList .lineup');
  await m.$eval('#planList .lineup', el => el.click());
  await m.waitForTimeout(1200);
  const inView = await m.$$eval('#planTimeline, #planFrame', els => els.map(e => e.getBoundingClientRect().top));
  check('phone: time line and preview are on screen together', inView.every(t => t > 300 && t < 700), inView.map(Math.round).join(', '));
  await m.screenshot({ path: `${shots}/9-phone-planner.png` });
  await m.click('#tab-build');
  await m.waitForSelector('#buildBody [data-b]');
  await m.waitForTimeout(800);
  check('phone: buildings list fits the width', await m.$eval('#scroll', e => e.scrollWidth <= e.clientWidth));
  await m.screenshot({ path: `${shots}/11-phone-buildings.png` });
  await m.goto(`${BASE}/scout/`);
  await m.waitForSelector('#introView .feature');
  await m.click('#sheetHandle');
  await m.screenshot({ path: `${shots}/7-phone-start.png` });
} finally {
  await browser.close();
  server?.kill();
}

const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
process.exit(failed.length ? 1 : 0);
