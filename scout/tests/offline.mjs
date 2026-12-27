// Saves a trip, switches everything off, and uses it. Unlike e2e.mjs this runs the
// real service worker, so the outside services are played by a local HTTPS server
// that Chrome is told to find under their names. "Off" means the servers are gone.
//   CHROME_PATH=/usr/bin/google-chrome node scout/tests/offline.mjs
import { chromium } from 'playwright-core';
import http from 'node:http';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { PIN, routeAll } from './lib/fixtures.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env.SHOTS || '/tmp/scout-shots';
mkdirSync(shots, { recursive: true });
const tmp = mkdtempSync(path.join(tmpdir(), 'scout-offline-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${tmp}/k.pem`, '-out', `${tmp}/c.pem`, '-days', '2', '-subj', '/CN=scout-test'], { stdio: 'ignore' });

// Reuse the fixtures written for Playwright's router by giving them the same small interface.
let handler;
await routeAll({ route: (_, fn) => { handler = fn; } });

let mapDate = '20261217_001001_pt';
let build = '';               // set to pretend a new version of the app was deployed
let slowStyle = 0;
const seen = [];
const TILEJSON = () => ({ tilejson: '3.0.0', minzoom: 0, maxzoom: 14, tiles: [`https://tiles.openfreemap.org/planet/${mapDate}/{z}/{x}/{y}.pbf`] });
const STYLE = name => ({
  version: 8, name, sprite: 'https://tiles.openfreemap.org/sprites/ofm/ofm', glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: { openmaptiles: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': '#e9eee6' } },
    { id: 'water', type: 'fill', source: 'openmaptiles', 'source-layer': 'water', paint: { 'fill-color': '#a8d3f0' } },
    { id: 'place', type: 'symbol', source: 'openmaptiles', 'source-layer': 'place', layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'] } },
  ],
});
// A vector tile with one "water" polygon over its lower half, so a drawn tile can be seen.
const varint = n => { const o = []; while (n > 127) { o.push(n & 127 | 128); n >>>= 7; } o.push(n); return o; };
const field = (id, bytes) => [...varint(id << 3 | 2), ...varint(bytes.length), ...bytes];
const zz = n => (n << 1) ^ (n >> 31);
const ring = [9, zz(0), zz(2048), 26, zz(4096), zz(0), zz(0), zz(2048), zz(-4096), zz(0), 15].flatMap(varint);
const TILE = Buffer.from(field(3, [...field(1, [...Buffer.from('water')]), ...field(2, [...varint(3 << 3), 3, ...field(4, ring)]), ...varint(5 << 3), ...varint(4096), ...varint(15 << 3), 2]));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

let inFlight = 0, most = 0;
const services = https.createServer({ key: readFileSync(`${tmp}/k.pem`), cert: readFileSync(`${tmp}/c.pem`) }, (req, res) => {
  const url = `https://${req.headers.host}${req.url}`;
  seen.push(url);
  let body = '';
  req.on('data', d => { body += d; });
  req.on('end', async () => {
    const send = (status, type, data) => { res.writeHead(status, { 'content-type': type, 'access-control-allow-origin': '*', 'cache-control': 'no-store' }); res.end(data); };
    if (req.headers.host === 'tiles.openfreemap.org') {
      inFlight++; most = Math.max(most, inFlight);
      await new Promise(r => setTimeout(r, 3));
      inFlight--;
      if (url.includes('/styles/')) { await new Promise(r => setTimeout(r, slowStyle)); return send(200, 'application/json', JSON.stringify(STYLE(url.split('/').pop()))); }
      if (url.endsWith('/planet')) return send(200, 'application/json', JSON.stringify(TILEJSON()));
      if (url.includes('/sprites/')) return url.includes('.json') ? send(200, 'application/json', '{}') : send(200, 'image/png', PNG);
      if (url.includes('/fonts/')) return send(200, 'application/x-protobuf', '');
      return url.includes(`/planet/${mapDate}/`) ? send(200, 'application/x-protobuf', TILE) : send(404, 'text/plain', '');
    }
    await handler({
      request: () => ({ url: () => url, postData: () => body }),
      fulfill: o => send(o.status, o.contentType || 'text/plain', o.body),
    });
  });
});
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const site = http.createServer((req, res) => {
  let f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (existsSync(f) && statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!f.startsWith(root) || !existsSync(f)) { res.writeHead(404); res.end(); return; }
  let data = readFileSync(f);
  if (build && f.endsWith('scout/index.html')) data = String(data).replace(/(name="scout-build" content=")[^"]*/, `$1${build}`).replace(/\?v=[\w.-]+/g, `?v=${build}`);
  // Like GitHub Pages: browsers may reuse files for ten minutes.
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'max-age=600' });
  res.end(data);
});
const listen = (s, port = 0) => new Promise(r => s.listen(port, '127.0.0.1', () => r(s.address().port)));
const shut = s => new Promise(r => { s.close(r); s.closeAllConnections(); });
const sPort = await listen(services), aPort = await listen(site);
const BASE = `http://127.0.0.1:${aPort}/scout/`;

const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  channel: process.env.CHROME_PATH ? undefined : 'chrome',
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--no-proxy-server', '--ignore-certificate-errors', `--host-resolver-rules=MAP * 127.0.0.1:${sPort}, EXCLUDE 127.0.0.1`],
});
const drawn = p => p.evaluate(() => window.photoScout.map.queryRenderedFeatures({ layers: ['water'] }).length);
try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, ignoreHTTPSErrors: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (process.env.DEBUG) console.log('  console:', m.text().slice(0, 300)); });

  await page.goto(`${BASE}#@${PIN.lat},${PIN.lng},15&r=2000`);
  await page.waitForSelector('#townViews .vantage', { state: 'attached', timeout: 30000 });
  await page.waitForFunction(() => document.querySelector('#lightStrip')?.textContent.includes('Europe/Zagreb'));
  const before = { views: await page.$$eval('#townViews .vantage .title', e => e.map(x => x.textContent)), names: await page.$$eval('#shootList .item .title', e => e.map(x => x.textContent)) };
  check('nothing is saved, and no tiles are fetched ahead, until asked', !(await page.evaluate(() => localStorage.getItem('photo-scout-trips'))));
  await page.screenshot({ path: `${shots}/off-1-before.png` });

  // ---------- Save ----------
  await page.waitForFunction(() => navigator.serviceWorker.controller?.scriptURL.endsWith('/scout/sw.js'));
  most = 0;
  await page.click('#tripBar [data-save]');
  await page.waitForSelector('#tripBar progress');
  await page.screenshot({ path: `${shots}/off-2-saving.png` });
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('photo-scout-trips') || '[]').length === 1 && !document.querySelector('#tripBar progress'), null, { timeout: 90000 }).catch(() => {});
  const trip = await page.evaluate(() => JSON.parse(localStorage.getItem('photo-scout-trips') || '[]')[0]);
  check('trip saved in full', trip?.name === 'Rijeka' && trip.missing.length === 0, JSON.stringify(trip) + (await page.textContent('#tripBar')));
  check('at most 4 map requests at once (OpenFreeMap’s terms)', most <= 4, `${most} at once`);
  check('no satellite tile is stored', !(await page.evaluate(async () => { for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) if (r.url.includes('arcgis')) return true; return false; })));
  check('the bar says it is saved', /Saved for offline/.test(await page.textContent('#tripBar')));
  await page.screenshot({ path: `${shots}/off-3-saved.png` });

  // ---------- Everything off ----------
  await shut(services); await shut(site);
  await context.setOffline(true);
  await page.goto('about:blank');
  await page.goto(BASE, { timeout: 30000 });
  await page.waitForSelector('#introTripList .item', { timeout: 20000 });
  check('the app opens with no connection and lists the trip', /Rijeka/.test(await page.textContent('#introTripList')));
  check('it says there is no signal', await page.isVisible('#netBar'));
  await page.screenshot({ path: `${shots}/off-4-start-offline.png` });
  await page.click('#introTripList .item');
  await page.waitForSelector('#shootList .item', { timeout: 20000 });
  const names = await page.$$eval('#shootList .item .title', e => e.map(x => x.textContent));
  check('the same sights offline', before.names.every(n => names.includes(n)), names.join(', '));
  check('free parking first offline', (await page.$$eval('#parkList .fee', e => e.map(x => x.textContent))).join() === 'Free,Free,Check on site,Paid');
  await page.waitForSelector('#townViews .vantage', { state: 'attached', timeout: 30000 });
  const views = await page.$$eval('#townViews .vantage .title', e => e.map(x => x.textContent));
  check('the same views of here offline', views.join() === before.views.join(), `${before.views.join(' | ')} => ${views.join(' | ')}`);
  check('forecast kept, with its date', /% cloud/.test(await page.textContent('#lightStrip')) && /forecast saved/.test(await page.textContent('#lightStrip')), (await page.textContent('#lightStrip')).slice(-120));
  await page.waitForFunction(() => /^\d+$/.test(document.querySelector('#todayCount').textContent), null, { timeout: 15000 }).catch(() => {});
  check('Shoot today works offline, with the saved cloud forecast', /^[1-9]/.test(await page.textContent('#todayCount')) && /high 35%/.test(await page.textContent('#todayBody')), (await page.textContent('#todayBody')).replace(/\s+/g, ' ').slice(0, 200));
  check('says where the results come from', /saved trip Rijeka/.test(await page.textContent('#savedNote')));
  await page.waitForFunction(() => window.photoScout.map.loaded(), null, { timeout: 20000 }).catch(() => {});
  check('map tiles drawn offline', await drawn(page) > 0);
  await page.screenshot({ path: `${shots}/off-5-trip-offline.png` });

  await page.click('#tab-plan');
  await page.waitForSelector('#planList .lineup', { timeout: 20000 });
  // Every elevation tile the planner asks for must be in the trip, not only the first ones.
  const plan = await page.evaluate(async () => {
    const { shot } = window.photoScout.planner.plan;
    const { loadDEM } = await import('./js/terrain.js');
    const far = await Promise.all([loadDEM(shot.cam, 12000, { z: 11 }), loadDEM(shot.cam, 35000, { z: 9 })]).then(() => true, e => String(e));
    return { terrain: shot.terrain, far, frame: !!document.querySelector('#planFrame svg') };
  });
  check('the shot planner works offline, with the real skyline', plan.terrain && plan.far === true && plan.frame, JSON.stringify(plan));
  await page.screenshot({ path: `${shots}/off-6-planner-offline.png` });
  await page.click('#tab-shoot');

  await page.click('#shootList [data-subject="way/101"]');
  await page.waitForSelector('#wiki .wiki', { timeout: 15000 });
  check('history offline', /13th-century/.test(await page.textContent('#wiki')));
  await page.waitForSelector('#photos img', { timeout: 15000 });
  await page.$eval('#photos', el => el.scrollIntoView());
  await page.waitForFunction(() => document.querySelector('#photos img')?.naturalWidth > 0, null, { timeout: 10000 }).catch(() => {});
  check('nearby photos offline', await page.$eval('#photos img', i => i.naturalWidth > 0));
  await page.click('#findSpots');
  await page.waitForSelector('#vantageList .vantage', { timeout: 30000 });
  check('camera spots for a subject are worked out offline', (await page.$$eval('#vantageList .vantage', e => e.length)) >= 3 && /Clear over the terrain|Terrain may block/.test(await page.textContent('#vantageList')), (await page.textContent('#vantageList')).replace(/\s+/g, ' ').slice(0, 300));

  // A new pin inside the trip, never asked for online.
  await page.click('#backBtn');
  await page.fill('#search', 'viskovo');
  await page.press('#search', 'Enter');
  await page.waitForSelector('#searchResults button', { timeout: 15000 });
  check('search works in the saved area, accents or not', /Viškovo/.test(await page.textContent('#searchResults')));
  await page.click('#searchResults button');
  await page.waitForSelector('#shootList .item', { timeout: 20000 });
  check('a new pin inside the trip works, and says part is missing', /Part of this area is outside/.test(await page.textContent('#savedNote')));
  await page.click('#mapMenuBtn');
  await page.click('.style-grid label:has([value=dark])');
  await page.waitForTimeout(1500);
  check('other map styles work offline', await page.evaluate(() => window.photoScout.map.getStyle().name === 'dark') && await drawn(page) > 0);
  await page.click('.style-grid label:has([value=satellite])');
  check('satellite explains itself offline', /Satellite needs signal/.test(await page.textContent('#toast')) && await page.isChecked('[value=dark]'));
  check('no script errors', errors.length === 0, errors.slice(0, 3).join(' | '));

  // ---------- Back online: never stuck on an old version ----------
  build = 'newbuild1';
  mapDate = '20261224_001001_pt';
  await listen(services, sPort); await listen(site, aPort);
  await context.setOffline(false);
  await page.goto('about:blank');
  await page.goto(BASE);
  check('a new version shows on the first online load', (await page.getAttribute('meta[name=scout-build]', 'content')) === 'newbuild1');
  const shell = () => page.evaluate(async () => { const c = await caches.open('photo-scout-offline-shell-v1'); return (await c.keys()).map(r => r.url).filter(u => u.includes('?v=')).map(u => u.split('?v=')[1]); });
  for (let i = 0; i < 40 && !((await shell()).length > 10 && (await shell()).every(v => v === 'newbuild1')); i++) await page.waitForTimeout(250);
  check('the offline copy moves to the new version, whole', (await shell()).every(v => v === 'newbuild1') && (await shell()).length > 10, [...new Set(await shell())].join());

  // One bar of signal: the server accepts but does not answer.
  slowStyle = 60000;
  await page.goto('about:blank');
  await page.goto(`${BASE}#@${PIN.lat},${PIN.lng},15&r=2000`);
  await page.waitForSelector('#shootList .item', { timeout: 10000 });
  await page.waitForFunction(() => window.photoScout.map.isStyleLoaded(), null, { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(1500);
  check('a map server that hangs does not hold up a saved trip', await drawn(page) > 0 && await page.evaluate(() => window.photoScout.state.styleKey !== 'satellite'));
  slowStyle = 0;

  // The old app at the site root shares this storage and must leave it alone.
  await page.goto(`http://127.0.0.1:${aPort}/README.md`).catch(() => {});
  await page.goto(BASE);
  await page.evaluate(async () => { const r = await navigator.serviceWorker.register('/sw.js', { scope: '/' }); const w = r.installing || r.waiting || r.active; await new Promise(ok => { const go = () => w.state === 'activated' ? ok() : 0; w.addEventListener('statechange', go); go(); }); });
  check('the old app’s worker does not delete trips', (await page.evaluate(() => caches.keys())).some(k => k.startsWith('photo-scout-trip-')));

  // ---------- Update and remove ----------
  await page.click('#savedBtn');
  await page.screenshot({ path: `${shots}/off-6-saved-view.png` });
  const savedAt = trip.savedAt, tilesBefore = seen.length;
  await page.click('#tripList [data-update]');
  await page.waitForFunction(t => JSON.parse(localStorage.getItem('photo-scout-trips'))[0].savedAt > t, savedAt, { timeout: 90000 }).catch(() => {});
  check('update fetches everything again', seen.slice(tilesBefore).some(u => u.includes('20261224_001001_pt/14/')) && seen.slice(tilesBefore).some(u => /interpreter/.test(u)), `${seen.length - tilesBefore} requests; ${await page.textContent('#tripBar')}`);
  await page.waitForFunction(() => !document.querySelector('#tripBar progress'));
  // The browser clearing part of a trip is noticed.
  await page.evaluate(async () => { const c = await caches.open('photo-scout-offline-tiles-v1'); await c.delete((await c.keys())[40]); });
  await page.goto('about:blank');
  await page.goto(BASE);
  await page.waitForTimeout(1500);
  await page.click('#savedBtn');
  check('a trip the browser partly cleared says so', /cleared part of this trip/.test(await page.textContent('#tripList')));
  await page.click('#tripList [data-remove]');
  await page.click('#tripList [data-remove]');
  await page.waitForFunction(() => !document.querySelector('#tripList [data-trip]'));
  await page.waitForTimeout(500);
  const left = await page.evaluate(async () => ({ names: (await caches.keys()).filter(k => k.startsWith('photo-scout-trip-')), tiles: (await (await caches.open('photo-scout-offline-tiles-v1')).keys()).length }));
  check('removing a trip frees its space', !left.names.length && !left.tiles, JSON.stringify(left));

  // ---------- Phone ----------
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true });
  const m = await phone.newPage();
  await m.goto(`${BASE}#@${PIN.lat},${PIN.lng},15&r=2000`);
  await m.waitForSelector('#shootList .item', { timeout: 30000 });
  await m.screenshot({ path: `${shots}/off-7-phone.png` });
  check('phone: Save for offline is on screen without scrolling', await m.$eval('#tripBar [data-save]', e => { const r = e.getBoundingClientRect(), s = document.querySelector('.rail').getBoundingClientRect(); return r.top > 0 && r.bottom <= s.top; }));
  await m.click('#tripBar [data-save]');
  await m.waitForSelector('#tripBar [data-cancel]');
  await m.click('#tripBar [data-cancel]');
  await m.waitForSelector('#tripBar [data-save]:not([disabled])', { timeout: 15000 });
  check('cancelling leaves nothing behind', await m.evaluate(async () => !(await caches.keys()).some(k => k.startsWith('photo-scout-trip-')) && !localStorage.getItem('photo-scout-trips')));
} finally {
  await browser.close();
  services.close(); site.close();
}
const bad = results.filter(ok => !ok).length;
console.log(`\n${results.length - bad}/${results.length} checks passed.`);
process.exit(bad ? 1 : 0);
