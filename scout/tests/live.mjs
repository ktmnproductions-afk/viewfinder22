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
  const subjects = await page.$$eval('#shootList .item .title', els => els.map(e => e.textContent));
  log(subjects.length > 0, `${subjects.length} subjects: ${subjects.slice(0, 8).join(', ')}`);
  await page.waitForSelector('#parkList .item, #parkList .error, #parkList .empty', { timeout: 90000 });
  const fees = await page.$$eval('#parkList .fee', els => els.map(e => e.textContent));
  log(fees.length > 0, `${fees.length} car parks, ${fees.filter(f => f === 'Free').length} free`);
  log(/\d\d:\d\d/.test(await page.textContent('#lightStrip')), 'light times shown');
  await page.screenshot({ path: `${shots}/live-1-results.png` });
  if (subjects.length) {
    await page.click('#shootList .item');
    await page.click('#findSpots');
    await page.waitForSelector('#vantageList .vantage, #vantageList .error, #vantageList .empty', { timeout: 120000 });
    const n = await page.$$eval('#vantageList .vantage', e => e.length);
    log(n > 0, `${n} camera positions for ${subjects[0]}`);
    await page.screenshot({ path: `${shots}/live-2-vantages.png` });
  }
  log(errors.length === 0, `script errors: ${errors.join(' | ') || 'none'}`);
} finally {
  await browser.close();
  server.kill();
}
process.exit(ok ? 0 : 1);
