// Smoke test against the real, live data services (OpenStreetMap/Overpass,
// Photon, Open-Meteo, Wikimedia). Free public services can be slow or busy,
// so CI runs this as a non-blocking check.
//   node scout/tests/live.mjs [lat] [lng]
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env.SHOTS || '/tmp/scout-shots';
mkdirSync(shots, { recursive: true });
const [lat, lng] = [parseFloat(process.argv[2] || '45.3271'), parseFloat(process.argv[3] || '14.4422')];
// Ask each Overpass mirror directly first, so a CI failure shows what they replied.
const { subjectsQuery } = await import('../js/places.js');
const { OVERPASS_MIRRORS } = await import('../js/api.js');
for (const m of OVERPASS_MIRRORS) {
  try {
    const res = await fetch(m, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }, body: 'data=' + encodeURIComponent(subjectsQuery({ lat, lng }, 2000)), signal: AbortSignal.timeout(40000) });
    const text = await res.text();
    console.log(`Overpass ${new URL(m).host}: HTTP ${res.status}, ${res.headers.get('content-type')}, ${text.length} bytes: ${text.replace(/\s+/g, ' ').slice(0, 300)}`);
  } catch (e) {
    console.log(`Overpass ${new URL(m).host}: ${e.message}`);
  }
}

const PORT = 8766;
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  channel: process.env.CHROME_PATH ? undefined : 'chrome',
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});
let ok = true;
const log = (pass, msg) => { console.log(`${pass ? 'PASS' : 'FAIL'} ${msg}`); if (!pass) ok = false; };
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${PORT}/scout/#@${lat},${lng},15&r=2000`);
  await page.waitForFunction(() => window.photoScout?.map?.isStyleLoaded(), null, { timeout: 30000 }).then(() => log(true, 'vector map loaded'), () => log(false, 'vector map did not load'));
  await page.waitForSelector('#shootList .item, #shootList .error, #shootList .empty', { timeout: 90000 });
  if (await page.$('#shootList [data-retry]')) {
    console.log('First scan failed; pressing Try again once, as a user would.');
    await page.waitForTimeout(15000);
    await page.click('#shootList [data-retry]');
    await page.waitForSelector('#shootList .item, #shootList .error, #shootList .empty', { timeout: 90000 });
  }
  const subjects = await page.$$eval('#shootList .item .title', els => els.map(e => e.textContent));
  const shootError = await page.$eval('#shootList', el => el.querySelector('.error')?.textContent || '');
  if (shootError) console.log(`Subjects error shown to the user: ${shootError}`);
  log(subjects.length > 0, `${subjects.length} subjects: ${subjects.slice(0, 8).join(', ')}`);
  await page.click('#tab-park');
  await page.waitForSelector('#parkList .item, #parkList .error, #parkList .empty', { timeout: 90000 });
  const fees = await page.$$eval('#parkList .fee', els => els.map(e => e.textContent));
  const parkNote = await page.$eval('#parkList', el => el.querySelector('.error, .empty')?.textContent || '');
  if (parkNote) console.log(`Parking message shown to the user: ${parkNote}`);
  log(fees.length > 0, `${fees.length} car parks, ${fees.filter(f => f === 'Free').length} free`);
  log(/\d\d:\d\d/.test(await page.textContent('#lightStrip')), 'light times shown');
  await page.screenshot({ path: `${shots}/live-1-results.png` });
  if (subjects.length) {
    await page.click('#tab-shoot');
    await page.click('#shootList .item');
    await page.click('#findSpots');
    await page.waitForSelector('#vantageList .vantage, #vantageList .error, #vantageList .empty', { timeout: 120000 });
    const n = await page.$$eval('#vantageList .vantage', e => e.length);
    const vNote = await page.$eval('#vantageList', el => el.querySelector('.error, .empty')?.textContent || '');
    if (vNote) console.log(`Camera positions message shown to the user: ${vNote}`);
    log(n > 0, `${n} camera positions for ${subjects[0]}`);
    await page.screenshot({ path: `${shots}/live-2-vantages.png` });
  }
  log(errors.length === 0, `script errors: ${errors.join(' | ') || 'none'}`);
} finally {
  await browser.close();
  server.kill();
}
process.exit(ok ? 0 : 1);
