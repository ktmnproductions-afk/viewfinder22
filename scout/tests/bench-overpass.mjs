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
const { areaQuery, splitParts, snapPoint } = await import('../js/scan.js');
const { SUBJECT_FILTERS, bboxOf } = await import('../js/places.js');
const { LAYER_FILTERS } = await import('../js/layers.js');
const parts = process.argv.includes('--parts');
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
  const ask = (m, query) => page.evaluate(async ({ m, query }) => {
    const t = performance.now();
    try {
      const res = await fetch(m, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }, body: 'data=' + encodeURIComponent(query), signal: AbortSignal.timeout(60000) });
      const text = await res.text();
      return { status: res.status, ms: Math.round(performance.now() - t), text: text.slice(0, 300) };
    } catch (e) { return { status: 0, ms: Math.round(performance.now() - t), text: String(e.message || e) }; }
  }, { m, query });
  if (process.argv.includes('--mystic')) {
    // The Energy & myth request: the whole query, then each filter alone.
    const { mysticQuery, mysticFilters } = await import('../js/mystic.js');
    const host = dreselFor({ lat, lng });
    const show = (label, res) => console.log(`${label.slice(0, 90).padEnd(90)} HTTP ${res.status} ${String(res.ms).padStart(6)} ms  ${res.status === 200 && res.text.startsWith('{') ? '' : res.text.replace(/\s+/g, ' ').slice(0, 120)}`);
    show('mystic: whole query', await ask(host, mysticQuery({ lat, lng }, radius)));
    for (const f of mysticFilters({ lat, lng }, radius)) {
      await new Promise(r => setTimeout(r, 1500));
      show(f.replace(/\(-?[\d.,]+\)$/, ''), await ask(host, `[out:json][timeout:40];\n${f};\nout center tags qt 900;`));
    }
    process.exitCode = 0;
  } else if (parts) {
    // Compare the two ways of asking, at each area size, one request at a time.
    for (const host of [dreselFor({ lat, lng })]) {
      for (const r of [1000, 2000, 5000, 10000]) {
        for (const strategy of ['set', 'filters']) {
          const q = areaQuery({ lat, lng }, r, { strategy });
          const res = await ask(host, q);
          let info = res.text.replace(/\s+/g, ' ').slice(0, 100);
          console.log(`${new URL(host).host} r=${r} ${strategy.padEnd(7)} HTTP ${res.status} ${String(res.ms).padStart(6)} ms  ${res.status === 200 && res.text.startsWith('{') ? '' : info}`);
          await new Promise(r => setTimeout(r, 1500));
        }
      }
      // Camera positions for a castle-sized subject and for a view of the town.
      const { vantageQuery, distanceBand, samplePoints } = await import('../js/vantage.js');
      for (const mode of ['subject', 'town']) {
        const t = { lat, lng, kind: 'castle', tags: {} };
        const band = distanceBand(t, mode);
        for (const strategy of ['set', 'filters']) {
          const res = await ask(host, vantageQuery(t, band, samplePoints(t, band), { strategy }));
          console.log(`${new URL(host).host} vantage ${mode} far=${Math.round(band.far)} ${strategy.padEnd(7)} HTTP ${res.status} ${String(res.ms).padStart(6)} ms  ${res.status === 200 && res.text.startsWith('{') ? '' : res.text.replace(/\s+/g, ' ').slice(0, 100)}`);
          await new Promise(r => setTimeout(r, 1500));
        }
      }
    }
  }
  for (const m of process.argv.includes('--mystic') ? [] : mirrors) {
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
