// Live check of "Views of here": real terrain tiles and real OpenStreetMap.
// Kastav is famously photographed from across the valley in Viškovo (Val, a
// local photographer), so one of the views must lie within 1.5 km of Viškovo.
//   node scout/tests/views-check.mjs [lat lng name]
import { decodePNG } from './lib/png.mjs';
import { setTileLoader } from '../js/terrain.js';
import { findVantages } from '../js/vantage.js';
import { distance } from '../js/geo.js';

setTileLoader(async (url, signal) => {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`tile HTTP ${res.status}`);
  return decodePNG(Buffer.from(await res.arrayBuffer()));
});
// api.js resolves relative URLs against the page; give Node a stand-in location.
globalThis.location ||= { origin: 'https://ktmnproductions-afk.github.io' };

const [lat, lng, name] = process.argv.length > 3 ? [+process.argv[2], +process.argv[3], process.argv[4] || 'Pin'] : [45.37433, 14.34787, 'Kastav'];
const target = { lat, lng, name, kind: 'town', tags: {} };
const t0 = Date.now();
const res = await findVantages(target, { mode: 'town', date: new Date() });
console.log(`${name}: ${res.vantages.length} views (${res.mappedViews} mapped viewpoints, ${res.hiddenMapped} mapped but hidden) in ${Date.now() - t0} ms; seen from ${res.seenFrom} of ${res.checked} terrain points (${res.terrainSource || 'rings'})`);
for (const v of res.vantages) {
  console.log(`  ${v.score} [${v.source}] ${v.near ? 'from ' + v.near : v.spotLabel}${v.name ? ' (' + v.name + ')' : ''}: ${(v.distance / 1000).toFixed(1)} km, looking ${v.viewCompass}, ${v.lens.focal} mm, ${v.wide || ''}, ${v.los.status} ${v.los.margin ?? ''} m, ${v.lat.toFixed(5)},${v.lng.toFixed(5)}`);
}
if (name === 'Kastav') {
  const viskovo = { lat: 45.37572, lng: 14.384 };
  const best = Math.min(...res.vantages.map(v => distance(v, viskovo)));
  const ok = best < 1500;
  console.log(`${ok ? 'PASS' : 'FAIL'} a view of Kastav from Viškovo (closest ${Math.round(best)} m from the village centre)`);
  if (!ok) process.exit(1);
}
