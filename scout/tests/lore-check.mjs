// Live check of the Legends & folklore sources, from a real browser page:
//  1. Where OpenStreetMap puts each hand-written story's place (to keep the
//     fallback coordinates in lore.js right).
//  2. What Wikipedia's legend search finds around Kastav and Rijeka.
//   node scout/tests/lore-check.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { LORE } = await import('../js/lore.js');
const { dreselFor } = await import('../js/api.js');
const PORT = 8768;
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, channel: process.env.CHROME_PATH ? undefined : 'chrome', args: ['--no-sandbox'] });
try {
  const page = await browser.newPage();
  page.on('console', m => { if (!/GL Driver|WebGL/.test(m.text())) console.log('page: ' + m.text()); });
  await page.goto(`http://127.0.0.1:${PORT}/scout/tests/`).catch(() => {});
  const host = dreselFor({ lat: 45.33, lng: 14.4 });
  const R = 6371000, rad = d => d * Math.PI / 180;
  const dist = (a, b) => 2 * R * Math.asin(Math.sqrt(Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2));
  // One small request per story, one at a time (a union of all of them timed out).
  const only = process.argv.slice(2);
  for (const l of LORE.filter(l => l.match && (!only.length || only.includes(l.id)))) {
    const rx = l.match.source.replace(/\\\./g, '[.]').replace(/"/g, '');
    const q = `[out:json][timeout:40];nwr(around:${l.within || 500},${l.lat},${l.lng})[name];out center tags qt;`;
    const res = await page.evaluate(async ({ host, q }) => {
      for (const h of [host, 'https://overpass-api.de/api/interpreter']) {
        try {
          const r = await fetch(h, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }, body: 'data=' + encodeURIComponent(q), signal: AbortSignal.timeout(45000) });
          const text = await r.text();
          if (r.ok && text.startsWith('{')) return JSON.parse(text);
          console.log(`${h}: HTTP ${r.status} ${text.replace(/\s+/g, ' ').slice(0, 200)}`);
        } catch (e) { console.log(`${h}: ${e.message}`); }
      }
      return null;
    }, { host, q });
    const hits = (res?.elements || []).map(e => ({ name: e.tags?.name, lat: e.lat ?? e.center?.lat, lng: e.lon ?? e.center?.lon, tags: e.tags, id: `${e.type}/${e.id}` }))
      .filter(e => e.name && l.match.test(e.name)).map(e => ({ ...e, d: Math.round(dist(l, e)) })).sort((a, b) => a.d - b.d);
    console.log(`\n${l.id} (fallback ${l.lat}, ${l.lng})${res ? '' : ' — no answer'}`);
    for (const h of hits.slice(0, 5)) console.log(`   ${h.d} m  ${h.lat?.toFixed(5)}, ${h.lng?.toFixed(5)}  ${h.name}  ${h.id}  ${Object.entries(h.tags).filter(([k]) => /historic|amenity|natural|tourism|man_made|place|building|wikipedia/.test(k)).map(([k, v]) => `${k}=${v}`).join(' ')}`);
    if (res && !hits.length) console.log('   no mapped match');
    await new Promise(r => setTimeout(r, 1200));
  }
  // One raw search, to see what Wikipedia says.
  const raw = await page.evaluate(async () => {
    const q = '(legenda OR vještice OR štrige) nearcoord:6km,45.37244,14.34902';
    const u = `https://hr.wikipedia.org/w/api.php?format=json&origin=*&formatversion=2&action=query&list=search&srnamespace=0&srlimit=10&srprop=&srsearch=${encodeURIComponent(q)}`;
    try { const r = await fetch(u); return `HTTP ${r.status} ${(await r.text()).slice(0, 600)}`; } catch (e) { return 'ERR ' + e.message; }
  });
  console.log('\nRaw hr.wikipedia search: ' + raw);
  const arts = await page.evaluate(async () => {
    const m = await import('/scout/js/lore.js');
    const out = [];
    for (const t of ['Kastav', 'Hotel Kvarner']) {
      try {
        const a = await m.articleText('hr', t);
        const st = m.storyFromArticle('hr', a);
        out.push(`${t}: ${a ? a.text.length : 'null'} chars, coords ${a?.lat},${a?.lng}, story: ${st ? st.text.slice(0, 300) : 'none'}`);
      } catch (e) { out.push(`${t}: ERROR ${e.message}`); }
    }
    return out;
  });
  arts.forEach(x => console.log('   ' + x));
  // Wikipedia legend search around two pins.
  for (const [name, p] of [['Kastav', { lat: 45.37244, lng: 14.34902 }], ['Rijeka', { lat: 45.3271, lng: 14.4422 }]]) {
    const out = await page.evaluate(async p => {
      const m = await import('/scout/js/lore.js');
      for (const l of m.langsFor(p)) console.log(`search ${l}: ${(await m.searchNear(l, p, 6000, { limit: 15 }).catch(e => ['ERROR ' + e.message])).join(' | ')}`);
      const list = await m.wikiLegendsInArea(p, 6000).catch(e => [{ title: 'ERROR ' + e.message, text: '' }]);
      return list.map(s => `${s.kind.padEnd(6)} ${s.title}: ${s.text.slice(0, 160)}`);
    }, p);
    console.log(`\nWikipedia legends within 6 km of ${name}: ${out.length}`);
    out.forEach(x => console.log('   ' + x));
  }
} finally {
  await browser.close();
  server.kill();
}
