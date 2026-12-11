// Times each public Overpass server from a real browser page (so CORS and the
// browser's own headers apply), one request at a time, for the one-request area
// scan Photo Scout sends when a pin is dropped.
//   node scout/tests/bench-overpass.mjs [lat] [lng] [radius]
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const [lat, lng, radius] = [parseFloat(process.argv[2] || '45.37302'), parseFloat(process.argv[3] || '14.34902'), parseInt(process.argv[4] || '2000', 10)];
const { areaQuery, splitParts } = await import('../js/scan.js');
const { OVERPASS_MIRRORS, dreselFor } = await import('../js/api.js');
const mirrors = OVERPASS_MIRRORS.map(m => m.includes('dresel') ? dreselFor({ lat, lng }) : m);
const query = areaQuery({ lat, lng }, radius);

const PORT = 8767;
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  channel: process.env.CHROME_PATH ? undefined : 'chrome',
  args: ['--no-sandbox'],
});
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${PORT}/scout/tests/`).catch(() => {});
  console.log(`Area scan for ${lat},${lng} r=${radius} m: one query, ${query.length} characters`);
  for (const m of mirrors) {
    const r = await page.evaluate(async ({ m, query }) => {
      const t = performance.now();
      try {
        const res = await fetch(m, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }, body: 'data=' + encodeURIComponent(query), signal: AbortSignal.timeout(40000) });
        const text = await res.text();
        return { status: res.status, ms: Math.round(performance.now() - t), bytes: text.length, text: text.length < 400000 ? text : text.slice(0, 400000) };
      } catch (e) {
        return { status: 0, ms: Math.round(performance.now() - t), error: String(e.message || e) };
      }
    }, { m, query });
    let detail = r.error || '';
    if (r.text) {
      try {
        const d = JSON.parse(r.text);
        const p = splitParts(d.elements);
        detail = `${p.subjects.length} subjects, ${p.layers.length} layer items, ${p.parking.length} car parks, markers ${p.complete ? 'ok' : 'MISSING'}${d.remark ? `, remark: ${d.remark}` : ''}${d.error ? `, error: ${d.error}` : ''}`;
      } catch {
        detail = `non-JSON: ${r.text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').slice(0, 200)}`;
      }
    }
    console.log(`${new URL(m).host}${new URL(m).pathname}: HTTP ${r.status} in ${r.ms} ms, ${r.bytes ?? 0} bytes — ${detail}`);
    await new Promise(r => setTimeout(r, 2000));
  }
} finally {
  await browser.close();
  server.kill();
}
