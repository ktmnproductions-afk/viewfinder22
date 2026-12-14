// Cut the GEM Global Active Faults database into small 5°×5° tiles that the
// Energy layer loads only for the pin's area.
//
//   curl -LO https://raw.githubusercontent.com/GEMScienceTools/gem-global-active-faults/master/geojson/gem_active_faults_harmonized.geojson
//   node scout/tools/build-faults.mjs gem_active_faults_harmonized.geojson
//
// Source: Styron, R. and Pagani, M. (2020), "The GEM Global Active Faults
// Database", Earthquake Spectra 36(1_suppl), 160–180. Licence CC BY-SA 4.0, so the
// tiles carry the same licence (see scout/data/faults/README.md).
// Coordinates are rounded to 0.001° (about 100 m), plenty for "how far is the
// nearest fault" over a 4–10 km area.
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const TILE = 5;
const src = process.argv[2];
if (!src) { console.error('usage: node scout/tools/build-faults.mjs <gem_active_faults_harmonized.geojson>'); process.exit(1); }
const out = fileURLToPath(new URL('../data/faults/', import.meta.url));
const gj = JSON.parse(readFileSync(src, 'utf8'));

const r3 = v => Math.round(v * 1000) / 1000;
const tiles = new Map();
const first = s => (s || '').replace(/^\(|\)$/g, '').split(',')[0] || '';
for (const f of gj.features) {
  if (f.geometry?.type !== 'LineString') continue;
  const pts = [];
  for (const [lng, lat] of f.geometry.coordinates) {
    const p = [r3(lng), r3(lat)];
    const q = pts[pts.length - 1];
    if (!q || q[0] !== p[0] || q[1] !== p[1]) pts.push(p);
  }
  if (pts.length < 2) continue;
  const P = f.properties || {};
  const rec = { c: pts };
  if (P.name) rec.n = P.name;
  if (P.slip_type) rec.t = P.slip_type;
  const rate = first(P.net_slip_rate);
  if (rate) rec.r = +rate;
  if (P.catalog_name) rec.k = P.catalog_name;
  const lats = pts.map(p => p[1]), lngs = pts.map(p => p[0]);
  const y0 = Math.floor(Math.min(...lats) / TILE), y1 = Math.floor(Math.max(...lats) / TILE);
  const x0 = Math.floor(Math.min(...lngs) / TILE), x1 = Math.floor(Math.max(...lngs) / TILE);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const key = `${y * TILE}_${x * TILE}`;
    if (!tiles.has(key)) tiles.set(key, []);
    tiles.get(key).push(rec);
  }
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
let bytes = 0;
for (const [key, list] of tiles) {
  const s = JSON.stringify(list);
  bytes += s.length;
  writeFileSync(`${out}${key}.json`, s);
}
writeFileSync(`${out}index.json`, JSON.stringify({ tile: TILE, tiles: [...tiles.keys()].sort() }));
writeFileSync(`${out}README.md`, `# Active fault tiles

Cut from the **GEM Global Active Faults Database** by \`scout/tools/build-faults.mjs\`.

Styron, R. and Pagani, M. (2020). The GEM Global Active Faults Database. *Earthquake Spectra* 36(1_suppl), 160–180. https://doi.org/10.1177/8755293020944182
Data: https://github.com/GEMScienceTools/gem-global-active-faults

Licence: Creative Commons Attribution-ShareAlike 4.0 (CC BY-SA 4.0), the same as the source.
Changes: coordinates rounded to 0.001°, fields shortened (n name, t slip type, r net slip rate mm/yr, k source catalogue, c coordinates [lng, lat]), split into ${TILE}°×${TILE}° tiles named by their south-west corner.
`);
console.log(`${gj.features.length} faults → ${tiles.size} tiles, ${(bytes / 1e6).toFixed(2)} MB`);
