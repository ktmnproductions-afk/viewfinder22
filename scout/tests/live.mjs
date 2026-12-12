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
// Server-by-server timings are printed by bench-overpass.mjs, which runs first in CI.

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
  // Energy & myth loads only on request: press it like a user.
  await page.click('#backBtn').catch(() => {});
  await page.click('#tab-mystic');
  await page.click('#mysticBtn');
  await page.waitForSelector('#mysticBody [data-mystic], #mysticBody .error, #mysticBody .empty', { timeout: 120000 });
  if (await page.$('#mysticBody [data-retry]')) {
    console.log('Energy & myth failed once; pressing Try again, as a user would.');
    await page.waitForTimeout(15000);
    await page.click('#mysticBody [data-retry]');
    await page.waitForSelector('#mysticBody [data-mystic], #mysticBody .error, #mysticBody .empty', { timeout: 120000 });
  }
  const mystic = await page.$$eval('#mysticBody [data-mystic] .title', els => els.map(e => e.textContent));
  const lines = await page.$$eval('#mysticBody .line-item .title', els => els.map(e => e.textContent));
  if (!mystic.length) console.log(`Energy & myth panel shows: ${(await page.textContent('#mysticBody')).replace(/\s+/g, ' ').slice(0, 400)}`);
  log(mystic.length > 0, `${mystic.length} energy & myth places: ${mystic.slice(0, 8).join(', ')}; lines: ${lines.join(' | ')}`);
  const firstLine = await page.$eval('#mysticBody .line-item .sites', el => [...el.querySelectorAll('li')].map(li => li.textContent).join('; ')).catch(() => '');
  if (firstLine) console.log(`Sites on the first line: ${firstLine.slice(0, 600)}`);
  await page.screenshot({ path: `${shots}/live-3-energy-myth.png` });
  log(errors.length === 0, `script errors: ${errors.join(' | ') || 'none'}`);
} finally {
  await browser.close();
  server.kill();
}
process.exit(ok ? 0 : 1);
