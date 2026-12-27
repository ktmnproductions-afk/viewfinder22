// Saves a trip with the real services, goes offline and uses it. Prints its real size.
//   node scout/tests/offline-live.mjs <lat> <lng> [radius]
// Not blocking in CI: free public servers have bad days.
import { chromium } from 'playwright-core';
import http from 'node:http';
import { mkdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const [lat = '45.37302', lng = '14.34902', radius = '2000'] = process.argv.slice(2);
const shots = process.env.SHOTS || '/tmp/scout-shots';
mkdirSync(shots, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const site = http.createServer((req, res) => {
  let f = path.join(root, new URL(req.url, 'http://x').pathname);
  if (existsSync(f) && statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise(r => site.listen(0, '127.0.0.1', r));
const BASE = process.env.LIVE || `http://127.0.0.1:${site.address().port}/scout/`;

let bad = 0;
const check = (name, ok, detail = '') => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, channel: process.env.CHROME_PATH ? undefined : 'chrome', args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  page.on('console', m => { if (m.type() === 'warning' && /trip/i.test(m.text())) console.log('  page:', m.text().slice(0, 500)); });
  await page.goto(`${BASE}#@${lat},${lng},14&r=${radius}`);
  await page.waitForFunction(() => /^\d+$/.test(document.querySelector('#viewsCount').textContent), null, { timeout: 120000 }).catch(() => {});
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 20000 });
  const t0 = Date.now();
  await page.click('#tripBar [data-save]');
  await page.waitForTimeout(500);
  await page.waitForFunction(() => !document.querySelector('#tripBar progress'), null, { timeout: 300000 });
  const trip = await page.evaluate(() => JSON.parse(localStorage.getItem('photo-scout-trips') || '[]')[0]);
  check('saved with the real services', !!trip, trip ? `${(trip.bytes / 1e6).toFixed(1)} MB, ${trip.tiles} map and terrain files, ${Math.round((Date.now() - t0) / 1000)} s, missing: ${trip.missing.join(', ') || 'nothing'}` : await page.textContent('#tripBar'));
  if (trip) {
    const sizes = await page.evaluate(async () => {
      const out = {};
      for (const n of (await caches.keys()).filter(k => /offline|trip/.test(k))) { const c = await caches.open(n); for (const r of await c.keys()) { const h = new URL(r.url).host.startsWith('127.') ? new URL(r.url).pathname.split('/')[1] : new URL(r.url).host; const s = (await (await c.match(r)).blob()).size; (out[h] ||= [0, 0])[0]++; out[h][1] += s; } }
      return out;
    });
    for (const [h, [n, s]] of Object.entries(sizes)) console.log(`  ${h}: ${n} files, ${(s / 1e6).toFixed(2)} MB`);
    const names = await page.$$eval('#shootList .item .title', e => e.map(x => x.textContent));
    await context.setOffline(true);
    if (process.env.LIVE) (await import('node:child_process')).execSync('sudo iptables -I OUTPUT -d 185.199.108.0/22 -j REJECT'); site.closeAllConnections(); await new Promise(r => site.close(r));
    await page.goto('about:blank');
    await page.goto(BASE);
    await page.click('#introTripList .item');
    await page.waitForSelector('#shootList .item', { timeout: 20000 });
    const off = await page.$$eval('#shootList .item .title', e => e.map(x => x.textContent));
    check('same sights offline', off.length === names.length, `${off.length} of ${names.length}`);
    await page.waitForFunction(() => /^\d+$/.test(document.querySelector('#viewsCount').textContent), null, { timeout: 60000 }).catch(() => {});
    check('views of here offline', +(await page.textContent('#viewsCount')) > 0, (await page.$$eval('#townViews .vantage .title', e => e.map(x => x.textContent))).join(', '));
    await page.waitForFunction(() => window.photoScout.map.loaded(), null, { timeout: 30000 }).catch(() => {});
    for (const style of ['positron', 'liberty', 'dark']) {
      await page.evaluate(s => { const r = document.querySelector(`[value=${s}]`); r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }, style);
      await page.waitForTimeout(3500);
      const n = await page.evaluate(() => ({ all: window.photoScout.map.queryRenderedFeatures().length, words: window.photoScout.map.queryRenderedFeatures().filter(f => f.layer.type === 'symbol').length, key: window.photoScout.state.styleKey }));
      check(`${style} map drawn offline, with names`, n.all > 100 && n.words > 0, JSON.stringify(n));
      await page.screenshot({ path: `${shots}/offline-${style}.png` });
    }
    await page.click('#shootList .item');
    await page.click('#findSpots');
    await page.waitForSelector('#vantageList .vantage, #vantageList .empty, #vantageList .error', { timeout: 60000 });
    check('camera spots for the top subject offline', (await page.$$eval('#vantageList .vantage', e => e.length)) > 0, (await page.textContent('#vantageList')).replace(/\s+/g, ' ').slice(0, 200));
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${shots}/offline-subject.png` });
    // Photos: open subjects until one has pictures.
    let pics = null;
    for (let i = 0; i < 12 && !pics?.shown; i++) {
      await page.click('#backBtn');
      await page.click(`#shootList .item >> nth=${i}`);
      await page.waitForSelector('#photos .photos, #photos .empty', { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(600);
      pics = await page.$$eval('#photos img', l => ({ of: l.length, shown: l.filter(x => x.naturalWidth > 0).length }));
    }
    check('nearby photos offline', pics.shown > 0, JSON.stringify(pics));
  }
} finally { await browser.close(); site.close(); }
process.exit(bad ? 1 : 0);
