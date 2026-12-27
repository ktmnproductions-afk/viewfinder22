// Live check of the Buildings tab: real camera spots, footprints and terrain.
//   node scout/tests/buildings-check.mjs
// Fails when the map server sends no buildings or a request takes too long.
import { decodePNG } from './lib/png.mjs';
import { setTileLoader } from '../js/terrain.js';
import { findVantages } from '../js/vantage.js';
import { checkBuildings } from '../js/buildings.js';

setTileLoader(async (url, signal) => {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`tile HTTP ${res.status}`);
  return decodePNG(Buffer.from(await res.arrayBuffer()));
});
globalThis.location ||= { origin: 'https://ktmnproductions-afk.github.io' };

let failed = false;
for (const [target, max] of [
  [{ lat: 45.37433, lng: 14.34787, name: 'Kastav', kind: 'town', tags: {} }, 6],
  [{ lat: 45.32779, lng: 14.44444, name: 'St Vitus, Rijeka', kind: 'church', tags: {} }, 12],
]) {
  const mode = target.kind === 'town' ? 'town' : 'subject';
  const { vantages } = await findVantages(target, { mode, max, date: new Date() });
  const t0 = Date.now();
  const res = await checkBuildings(target, vantages);
  const ms = Date.now() - t0;
  console.log(`${target.name}: ${res.spots.length} spots, ${res.buildings} buildings (${res.mapped} with a mapped height or floors), ${res.tried} street points in ${ms} ms`);
  for (const s of res.spots) {
    const w = s.walls, b = w.blockers[0];
    console.log(`  ${w.status}${w.sure ? '' : ' (unsure)'} ${w.seen == null ? '' : Math.round(w.seen * 100) + '%'} ${s.near || s.spotLabel}${s.found ? ' [found]' : ''} ${Math.round(s.distance)} m, ${s.lat.toFixed(5)},${s.lng.toFixed(5)}${b ? `: ${b.building.tags.building} ${b.building.name} at ${Math.round(b.distance)} m` : ''}`);
  }
  if (!res.buildings || !res.spots.length || ms > 20000 || !res.spots.some(s => s.walls.status === 'clear' || s.walls.status === 'partly')) failed = true;
}
console.log(failed ? 'FAIL buildings check' : 'PASS buildings check');
if (failed) process.exit(1);
