// Unit tests for the pure modules. Run: node --test scout/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { distance, bearing, destination, compass, closestOnLine } from '../js/geo.js';
import { focalFor, distanceFor, lensAdvice, horizontalFov, subjectSize } from '../js/optics.js';
import { sunTimes, sunPosition, lightingFor } from '../js/sun.js';
import { parseShutter, ndTime, formatSeconds, windAdvice } from '../js/longexposure.js';
import { classify, toSubjects, parkingFee, toParking } from '../js/places.js';
import { distanceBand, candidatesFrom, lineOfSight, findVantages, nearestPlace } from '../js/vantage.js';
import { viewshed, sightline, setTileLoader } from '../js/terrain.js';
import { toLayerItems, straightness, markHiddenGems } from '../js/layers.js';
import { ideasFor } from '../js/ideas.js';
import { uniqueSites, classifyMystic, toMysticPlaces, detectAlignments, chanceAlignments, synchronicCandidates, famousLines, rhumbPath, distanceToRhumb, crossTrack, mysticQuery, toWikidataPlaces, mergePlaces, DAMANHUR } from '../js/mystic.js';
import { areaQuery } from '../js/scan.js';
import { curve, dayWindows, upcomingWindows, forecastPoints, valuesAt, blockedToward, skyColour, conditions, skylineAngle, sunAtSpot, spotsFrom, rankWindow, planToday, openWater, bandOf, SHOTS } from '../js/today.js';
import { heightOf, toBuildings, crossing, checkSpot, openSpots, strips, subjectGrid, othersThan, buildingQuery } from '../js/buildings.js';
import { ICON_NAMES } from '../js/icons.js';

const rijeka = { lat: 45.3271, lng: 14.4422 };
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} not within ${tol} of ${b}`);

test('geo: distance, bearing and destination agree', () => {
  const p = destination(rijeka, 90, 1000);
  near(distance(rijeka, p), 1000, 0.5);
  near(bearing(rijeka, p), 90, 0.1);
  assert.equal(compass(44), 'NE');
  const c = closestOnLine({ lat: 45.001, lng: 14.0005 }, [{ lat: 45, lng: 14 }, { lat: 45, lng: 14.001 }]);
  near(c.dist, 111, 2);
});

test('optics: R50 focal length maths', () => {
  // 30 m church, 60% of the 14.9 mm frame height, from 200 m: f = 0.6*14.9*200/30 ≈ 59.6 mm
  near(focalFor(30, 200), 59.6, 0.1);
  near(distanceFor(30, focalFor(30, 200)), 200, 1e-6);
  near(horizontalFov(18), 63.6, 0.3);
  const a = lensAdvice(4, 500);
  assert.equal(a.focal, 150);
  assert.match(a.note, /small even at 150/);
  assert.equal(lensAdvice(30, 200).equivalent, Math.round(60 * 1.6));
  assert.equal(subjectSize({ kind: 'church', tags: { height: '42' } }).size, 42);
});

test('sun: London equinox times are right within 5 minutes', () => {
  const t = sunTimes(new Date(Date.UTC(2024, 2, 20, 12)), 51.5, -0.13);
  const mins = d => d.getUTCHours() * 60 + d.getUTCMinutes();
  near(mins(t.sunrise), 6 * 60 + 3, 5);
  near(mins(t.sunset), 18 * 60 + 13, 5);
  assert.ok(t.blueMorningStart < t.sunrise && t.sunrise < t.goldenMorningEnd && t.goldenEveningStart < t.sunset && t.sunset < t.blueEveningEnd);
  const noon = sunPosition(t.solarNoon, 51.5, -0.13);
  near(noon.azimuth, 180, 2);
  assert.equal(lightingFor(90, 270), 'front-lit');
  assert.equal(lightingFor(90, 100), 'backlit');
  assert.equal(lightingFor(90, 180), 'side-lit');
});

test('long exposure: ND maths and wind advice', () => {
  assert.equal(parseShutter('1/125'), 1 / 125);
  assert.equal(parseShutter('2s'), 2);
  near(ndTime(1 / 125, 10), 8.19, 0.01);
  assert.equal(formatSeconds(ndTime(1 / 60, 15)), '9 min 6 s');
  assert.equal(formatSeconds(1 / 250), '1/250 s');
  assert.equal(windAdvice(45).level, 'bad');
  assert.equal(windAdvice(5).level, 'ok');
});

test('places: classify, rank and skip plaques', () => {
  assert.equal(classify({ historic: 'castle', name: 'Trsat' }).kind, 'castle');
  assert.equal(classify({ tourism: 'artwork', artwork_type: 'statue' }).kind, 'statue');
  assert.equal(classify({ historic: 'memorial', memorial: 'plaque' }), null);
  assert.equal(classify({ man_made: 'pier', name: 'Molo longo' }).kind, 'waterfront');
  const els = [
    { type: 'node', id: 1, lat: 45.33, lon: 14.44, tags: { historic: 'castle', name: 'Castle', wikidata: 'Q1' } },
    { type: 'way', id: 2, center: { lat: 45.33, lon: 14.4401 }, tags: { historic: 'castle', name: 'Castle' } },
    { type: 'node', id: 3, lat: 45.331, lon: 14.441, tags: { historic: 'memorial' } },
  ];
  const s = toSubjects(els, rijeka);
  assert.equal(s.length, 2, 'castle mapped twice is merged');
  assert.equal(s[0].id, 'node/1');
  assert.ok(s[0].score > s[1].score);
  assert.deepEqual(s[0].layers, ['long']);
});

test('parking: free first, then check on site, then paid; private dropped', () => {
  assert.equal(parkingFee({ fee: 'no' }), 'free');
  assert.equal(parkingFee({ fee: 'yes' }), 'paid');
  assert.equal(parkingFee({ fee: 'yes @ (Mo-Sa 08:00-20:00)' }), 'paid');
  assert.equal(parkingFee({}), 'unknown');
  const p = toParking([
    { type: 'node', id: 1, lat: 45.3272, lon: 14.4423, tags: { amenity: 'parking', fee: 'yes' } },
    { type: 'node', id: 2, lat: 45.3300, lon: 14.4500, tags: { amenity: 'parking' } },
    { type: 'node', id: 3, lat: 45.3400, lon: 14.4600, tags: { amenity: 'parking', fee: 'no' } },
    { type: 'node', id: 4, lat: 45.3271, lon: 14.4422, tags: { amenity: 'parking', access: 'private' } },
  ], rijeka);
  assert.deepEqual(p.map(x => x.fee), ['free', 'unknown', 'paid']);
});

test('vantage: distance band and candidates snap to walkable ways', () => {
  const church = { ...rijeka, kind: 'church', tags: {} };
  const band = distanceBand(church, 'subject');
  assert.ok(band.near > 60 && band.near < 100, `near ${band.near}`);
  assert.ok(band.far > 400 && band.far <= 900, `far ${band.far}`);
  const sample = { ...destination(church, 0, 200), snap: 40 };
  const w1 = destination(church, 0, 205);
  const elements = [
    { type: 'way', id: 9, tags: { highway: 'footway' }, geometry: [{ lat: w1.lat, lon: w1.lng - 0.001 }, { lat: w1.lat, lon: w1.lng + 0.001 }] },
    { type: 'node', id: 10, lat: destination(church, 180, 300).lat, lon: destination(church, 180, 300).lng, tags: { tourism: 'viewpoint', name: 'Belvedere' } },
  ];
  const c = candidatesFrom(elements, church, band, [sample]);
  assert.equal(c.length, 2);
  assert.equal(c[0].spot, 'viewpoint');
  assert.equal(c[1].spot, 'footway');
  near(distance(c[1], w1), 0, 2);
});

test('vantage: terrain line of sight', () => {
  const flat = [0.1, 0.5, 0.9].map(t => ({ t, elev: 0 }));
  assert.equal(lineOfSight(1.6, 20, flat, 500).status, 'clear');
  const ridge = [{ t: 0.5, elev: 80 }];
  const r = lineOfSight(1.6, 20, ridge, 500);
  assert.equal(r.status, 'blocked');
  assert.ok(r.margin < -50);
});

test('layers: reflections, straight leading lines and rooftops', () => {
  const a = destination(rijeka, 45, 100);
  const b = destination(a, 45, 120);
  const bent = destination(a, 135, 60);
  const items = toLayerItems([
    { type: 'way', id: 1, tags: { highway: 'steps', name: 'Trsat stairs' }, geometry: [a, b].map(p => ({ lat: p.lat, lon: p.lng })) },
    { type: 'way', id: 2, tags: { highway: 'steps' }, geometry: [a, bent, b].map(p => ({ lat: p.lat, lon: p.lng })) },
    { type: 'way', id: 3, tags: { natural: 'water', water: 'pond', name: 'Lake' }, geometry: [a, b, bent, a].map(p => ({ lat: p.lat, lon: p.lng })) },
    { type: 'node', id: 4, lat: 45.33, lon: 14.44, tags: { man_made: 'tower', 'tower:type': 'bell_tower', name: 'Bell', opening_hours: 'Mo-Su 09:00-18:00', fee: 'yes' } },
  ], rijeka);
  const kinds = items.map(i => i.kind).sort();
  assert.deepEqual(kinds, ['lines', 'rooftop', 'water'], 'the bent steps are dropped');
  const line = items.find(i => i.kind === 'lines');
  near(line.length, 120, 1);
  near(straightness([a, b]), 1, 1e-9);
  assert.match(items.find(i => i.kind === 'rooftop').notes.join(' '), /entry fee/);
});

test('hidden gems: named, photogenic, few photos, no Wikipedia', () => {
  const items = [
    { kind: 'chapel', score: 30, tags: { name: 'Little chapel' }, ...rijeka, layers: [] },
    { kind: 'chapel', score: 30, tags: { name: 'Famous chapel', wikidata: 'Q2' }, ...rijeka, layers: [] },
    { kind: 'statue', score: 30, tags: { name: 'Busy statue' }, ...destination(rijeka, 0, 500), layers: [] },
  ];
  const photos = [destination(rijeka, 0, 500), destination(rijeka, 0, 510), destination(rijeka, 0, 520)];
  assert.equal(markHiddenGems(items, photos), 1);
  assert.ok(items[0].layers.includes('gem'));
});

test('ideas: long exposure idea is always kept', () => {
  const ideas = ideasFor({ kind: 'lighthouse', name: 'Light' }, { times: sunTimes(new Date(), 45, 14) });
  assert.ok(ideas.some(i => i.longExposure));
  assert.ok(ideas.length <= 5);
});

test('overpass: hedges across mirrors and remembers the one that answered', async () => {
  const { overpass, OVERPASS_MIRRORS } = await import('../js/api.js');
  const store = {};
  globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = (url, init) => new Promise((res, rej) => {
    calls.push(url);
    const i = OVERPASS_MIRRORS.indexOf(url);
    init.signal.addEventListener('abort', () => rej(init.signal.reason));
    if (i === 0) setTimeout(() => res(new Response('<html>banned</html>')), 5); // non-JSON
    else if (i === 1) { /* never answers */ }
    else setTimeout(() => res(new Response(JSON.stringify({ elements: [{ id: i }] }))), 10);
  });
  try {
    const d = await overpass('unit-test-query', { stagger: 50, timeout: 1000 });
    assert.equal(d.elements[0].id, 2);
    assert.equal(store['photo-scout-overpass-mirror'], OVERPASS_MIRRORS[2]);
    globalThis.fetch = () => Promise.resolve(new Response('busy', { status: 429 }));
    await assert.rejects(overpass('unit-test-query-2', { stagger: 20 }), /429/);
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.localStorage;
  }
});

test('scan: one request holds subjects, layers and parking, split by markers', async () => {
  const { areaQuery, splitParts, snapPoint } = await import('../js/scan.js');
  const q = areaQuery({ lat: 45.37302, lng: 14.34902 }, 2000);
  assert.equal((q.match(/make photoscout/g) || []).length, 2);
  assert.ok(q.includes('amenity=parking') && q.includes('tower:type') && q.includes('historic~'));
  assert.ok(!q.includes('[bbox:'), 'each part carries its own bounding box');
  // Nearby pins share one query (and so one cached reply).
  assert.equal(areaQuery({ lat: 45.37302, lng: 14.34902 }, 2000), areaQuery({ lat: 45.3734, lng: 14.3494 }, 2000));
  assert.deepEqual(snapPoint({ lat: 45.37302, lng: 14.34902 }), { lat: 45.374, lng: 14.35 });
  const parts = splitParts([
    { type: 'node', id: 1 }, { type: 'photoscout', id: 1, tags: { part: 'layers' } },
    { type: 'way', id: 2 }, { type: 'photoscout', id: 2, tags: { part: 'parking' } }, { type: 'node', id: 3 },
  ]);
  assert.deepEqual([parts.subjects.length, parts.layers.length, parts.parking.length, parts.complete], [1, 1, 1, true]);
  assert.equal(splitParts([{ type: 'node', id: 1 }]).complete, false);
});

test('overpass: picks the continent server, rests refusing servers, asks at most two at once', async () => {
  const { overpass, mirrorOrder, dreselFor, OVERPASS_MIRRORS } = await import('../js/api.js');
  assert.match(dreselFor({ lat: 45.37, lng: 14.35 }), /\/api\/interpreter$/);
  assert.match(dreselFor({ lat: 40.7, lng: -74 }), /api-na/);
  assert.match(dreselFor({ lat: 35.7, lng: 139.7 }), /api-as/);
  assert.match(dreselFor({ lat: -33.9, lng: 151.2 }), /api-oc/);
  assert.match(dreselFor({ lat: -1.3, lng: 36.8 }), /api-af/);
  const store = {};
  globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
  const realFetch = globalThis.fetch;
  let open = 0, peak = 0;
  const first = mirrorOrder()[0];
  globalThis.fetch = (url, init) => new Promise((res, rej) => {
    open++; peak = Math.max(peak, open);
    const end = f => { open--; f(); };
    init.signal.addEventListener('abort', () => end(() => rej(init.signal.reason)));
    if (url === first) setTimeout(() => end(() => res(new Response('busy', { status: 429 }))), 5);
    else setTimeout(() => end(() => res(new Response(JSON.stringify({ elements: [{ id: 7 }] })))), 60);
  });
  try {
    const d = await overpass('unit-test-query-3', { stagger: 10, timeout: 1000 });
    assert.equal(d.elements[0].id, 7);
    assert.ok(peak <= 2, `asked ${peak} servers at once`);
    assert.notEqual(mirrorOrder()[0], first, 'the server that refused is asked last for a while');
    assert.equal(mirrorOrder().at(-1), first);
    assert.equal(OVERPASS_MIRRORS.length, 4);
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.localStorage;
  }
});

test('overpass: callers asking the same thing share one request; it stops only when all give up', async () => {
  const { overpass } = await import('../js/api.js');
  const store = {};
  globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
  const realFetch = globalThis.fetch;
  let calls = 0, aborted = 0;
  globalThis.fetch = (url, init) => new Promise((res, rej) => {
    calls++;
    init.signal.addEventListener('abort', () => { aborted++; rej(init.signal.reason); });
    setTimeout(() => res(new Response(JSON.stringify({ elements: [{ id: 1 }] }))), 40);
  });
  try {
    const prefetch = overpass('unit-shared');
    const a = new AbortController();
    const joined = overpass('unit-shared', { signal: a.signal });
    const [x, y] = await Promise.all([prefetch, joined]);
    assert.equal(calls, 1);
    assert.equal(x, y);
    // One caller giving up leaves the request running for the other.
    calls = 0;
    const b = new AbortController();
    const keep = overpass('unit-shared-2', { signal: new AbortController().signal });
    const quit = overpass('unit-shared-2', { signal: b.signal });
    b.abort(new Error('moved'));
    await assert.rejects(quit, /moved/);
    assert.equal((await keep).elements[0].id, 1);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.localStorage;
  }
});

test('mystic: classification says what each place is', () => {
  assert.equal(classifyMystic({ historic: 'archaeological_site', archaeological_site: 'megalith', megalith_type: 'dolmen' }).kind, 'megalith');
  assert.equal(classifyMystic({ historic: 'archaeological_site', site_type: 'tumulus' }).kind, 'mound');
  assert.equal(classifyMystic({ natural: 'spring', name: 'Sveta Ana' }).kind, 'holywell');
  assert.equal(classifyMystic({ natural: 'spring', name: 'Mlinica' }), null);
  assert.equal(classifyMystic({ place_of_worship: 'holy_well' }).kind, 'holywell');
  assert.equal(classifyMystic({ historic: 'wayside_shrine' }).kind, 'shrine');
  assert.equal(classifyMystic({ natural: 'peak', name: 'Perun' }).label, 'Named after Perun');
  assert.equal(classifyMystic({ natural: 'cave_entrance', name: 'Pećina' }).kind, 'curiosity');
  assert.equal(classifyMystic({ tourism: 'attraction', name: 'Energy point' }).kind, 'energy');
  assert.equal(classifyMystic({ tourism: 'attraction', name: 'Kraftort am See' }).kind, 'energy');
  assert.equal(classifyMystic({ name: 'Azzalini Energie' }), null);
  assert.equal(classifyMystic({ historic: 'archaeological_site', archaeological_site: 'fortification' }).label, 'Hillfort');
  const { places, markers } = toMysticPlaces([
    { type: 'node', id: 1, lat: 45.33, lon: 14.44, tags: { historic: 'wayside_shrine' } },
    { type: 'node', id: 2, lat: 45.34, lon: 14.45, tags: { natural: 'peak', name: 'Hill' } },
  ], rijeka);
  assert.equal(places.length, 1);
  assert.equal(places[0].claim, 'traditional');
  assert.equal(markers[0].label, 'Hilltop');
});

test('mystic: its request is separate from the pin scan', () => {
  assert.ok(!areaQuery(rijeka, 2000).includes('pilgrimage'));
  const q = mysticQuery(rijeka, 2000);
  assert.ok(q.includes('place_of_worship') && q.includes('Perun'));
});

test('mystic: ley-style alignments are found, and random points give a chance baseline', () => {
  const line = [0, 1, 2, 3, 4].map(i => ({ ...destination(rijeka, 40, i * 1500), lineWeight: 3 }));
  const noise = [{ ...destination(rijeka, 130, 2000), lineWeight: 3 }, { ...destination(rijeka, 250, 3000), lineWeight: 1 }];
  const found = detectAlignments([...line, ...noise], rijeka, { minPoints: 4, tolerance: 50 });
  assert.equal(found.length, 1);
  assert.equal(found[0].members.length, 5);
  near(found[0].length, 6000, 15);
  // One sacred site among markers is not enough for a line.
  const markersOnly = line.map((p, i) => ({ ...p, lineWeight: i ? 1 : 3 }));
  assert.equal(detectAlignments(markersOnly, rijeka, { minPoints: 4, tolerance: 50 }).length, 0);
  const c = chanceAlignments(line, rijeka, 5000, { minPoints: 4, tolerance: 50 });
  assert.ok(c >= 0 && c < 1, `chance ${c}`);
});

test('mystic: great circles, synchronic candidates and famous lines', () => {
  // A point 1 km off the great circle Damanhur→Rijeka.
  const b = bearing(DAMANHUR, rijeka);
  const off = destination(rijeka, b + 90, 1000);
  near(Math.abs(crossTrack(off, DAMANHUR, b)), 1000, 5);
  const d = distance(DAMANHUR, rijeka);
  const sites = [-2000, 0, 1500].map((x, i) => ({ id: `s${i}`, name: `s${i}`, lineWeight: 3, ...destination(DAMANHUR, b, d + x) }));
  const sync = synchronicCandidates([...sites, { id: 'x', lineWeight: 3, ...off }], rijeka, 5000);
  assert.equal(sync.lines.length, 1);
  assert.deepEqual(sync.lines[0].members.sort(), ['s0', 's1', 's2']);
  near(sync.dPin, 522900, 500);
  const fam = famousLines(rijeka);
  assert.equal(fam[0].id, 'st-michael');
  // Rijeka is roughly 310 km from the rhumb line Skellig Michael – Mount Carmel.
  assert.ok(fam[0].distanceFromPin > 250000 && fam[0].distanceFromPin < 350000, String(fam[0].distanceFromPin));
  // At an end site the distance is near zero; Mont-Saint-Michel sits about 15 km off.
  assert.ok(famousLines({ lat: 51.7720, lng: -10.5390 })[0].distanceFromPin < 100);
  const eu = fam.find(f => f.id === 'st-michael');
  near(eu.sites.find(s => s.name === 'Mont-Saint-Michel').offset, 15000, 2000);
  near(eu.sites.find(s => s.name === 'Sacra di San Michele').offset, 7500, 1500);
  // Michell's English line is straight on the globe; Glastonbury Tor is within ~1 km.
  const en = fam.find(f => f.id === 'michael-mary');
  assert.ok(en.sites.every(s => s.offset < 1500), JSON.stringify(en.sites.map(s => s.offset)));
  // A rhumb path keeps one compass bearing: every step heads the same way on a Mercator map.
  const rp = rhumbPath({ lat: 50, lng: 0 }, { lat: 40, lng: 20 }, 50000);
  assert.ok(rp.length > 10);
  near(distanceToRhumb(rp[5], rp[0], rp.at(-1)), 0, 200);
  assert.equal(DAMANHUR.linesMeeting, 4);
});

test('mystic: Wikidata places merge without duplicates', () => {
  const wd = toWikidataPlaces([
    { item: { value: 'http://www.wikidata.org/entity/Q5' }, itemLabel: { value: 'Big dolmen' }, loc: { value: 'Point(14.45 45.33)' }, classLabel: { value: 'dolmen' } },
    { item: { value: 'http://www.wikidata.org/entity/Q6' }, itemLabel: { value: 'Q6' }, loc: { value: 'Point(14.46 45.33)' }, classLabel: { value: 'holy well' } },
    { item: { value: 'http://www.wikidata.org/entity/Q7' }, itemLabel: { value: 'Bank' }, loc: { value: 'Point(14.46 45.33)' }, classLabel: { value: 'bank' } },
  ], rijeka);
  assert.deepEqual(wd.map(w => w.kind), ['megalith', 'holywell']);
  assert.equal(wd[1].name, 'holy well');
  const osm = [{ id: 'node/1', kind: 'megalith', lat: 45.33, lng: 14.45, tags: { wikidata: 'Q5' }, score: 50, distance: 1 }];
  assert.equal(mergePlaces(osm, wd).length, 2);
});

test('mystic: a feature mapped in many pieces counts as one site', () => {
  const wall = [0, 1, 2, 3, 4].map(i => ({ ...destination(rijeka, 90, i * 300), tags: { name: 'Rimski zid' }, lineWeight: 2 }));
  const other = { ...destination(rijeka, 90, 5000), tags: { name: 'Rimski zid' }, lineWeight: 2 };
  assert.equal(uniqueSites([...wall, other]).length, 2);
  assert.equal(detectAlignments(uniqueSites(wall), rijeka, { minPoints: 4 }).length, 0);
});

test('mystic: unnamed pieces of one feature count once on a line', () => {
  const pieces = [0, 1, 2, 3, 4, 5].map(i => ({ ...destination(rijeka, 60, i * 800), kind: 'ancient', label: 'Hillfort', tags: { historic: 'archaeological_site', archaeological_site: 'fortification' }, lineWeight: 2 }));
  assert.equal(detectAlignments(uniqueSites(pieces), rijeka, { minPoints: 4 }).length, 0);
  const mixed = pieces.map((p, i) => ({ ...p, tags: { ...p.tags, name: `Fort ${i}` } }));
  assert.equal(detectAlignments(uniqueSites(mixed), rijeka, { minPoints: 4 })[0].distinct, 6);
});

test('every file the page loads carries the same build version, and every module is in the import map', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const dir = new URL('..', import.meta.url);
  const html = readFileSync(new URL('index.html', dir), 'utf8');
  const build = html.match(/<meta name="scout-build" content="([^"]+)">/)?.[1];
  assert.ok(build, 'scout-build meta tag');
  const versions = new Set([...html.matchAll(/\?v=([\w.-]+)/g)].map(m => m[1]));
  assert.deepEqual([...versions], [build]);
  for (const ref of ['styles.css', 'js/main.js', 'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css']) assert.ok(html.includes(`${ref}?v=${build}`), ref);
  const map = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
  for (const f of readdirSync(new URL('js/', dir)).filter(f => f.endsWith('.js'))) {
    assert.equal(map[`./js/${f}`], `./js/${f}?v=${build}`, `${f} missing from the import map: run node scout/tools/bump-build.mjs`);
  }
});
// ---------- Legends & folklore ----------
import { curatedFor, curatedInArea, loreSentences, storyFromArticle, langsFor, nearQuery, LORE } from '../js/lore.js';
import { addStories } from '../js/mystic.js';

test('legends: every hand-written story has text and a source', () => {
  for (const l of LORE) {
    assert.ok(l.text.length > 150, l.id);
    assert.ok(l.sources.length >= 1 && l.sources.every(s => /^https:\/\//.test(s.url)), l.id);
    assert.ok(['witch', 'legend'].includes(l.kind) && ['history', 'traditional'].includes(l.claim), l.id);
  }
});

test('legends: Kastav witch places get their stories by name or position', () => {
  const zudika = curatedFor({ name: 'Žudika', lat: 45.3726, lng: 14.3480 });
  assert.ok(zudika.some(s => s.id === 'kastav-zudika' && /1716/.test(s.text)));
  const lokvina = curatedFor({ name: 'Lokvina', lat: 45.3727, lng: 14.3486 });
  assert.ok(lokvina.some(s => s.id === 'kastav-lokvina'));
  assert.equal(curatedFor({ name: 'Žudika', lat: 45.0, lng: 14.0 }).length, 0, 'a same-named place far away gets nothing');
  const area = curatedInArea({ lat: 45.37244, lng: 14.34902 }, 4000).map(s => s.id);
  for (const id of ['kastav-zudika', 'kastav-lokvina', 'kastav-crekvina', 'kastav-sparozna', 'kastav-zvoncari']) assert.ok(area.includes(id), id);
  assert.ok(!area.includes('rijeka-stara-vrata'), 'Rijeka stories stay in Rijeka');
});

test('legends: story sentences are pulled from article text', () => {
  const text = 'Kastav is a town.\n\n== Povijest ==\nGrad je star.\nPrema legendi, štrige su se sastajale na raskrižju. Krsnik ih je tjerao.\nŠkola je otvorena 1900. godine.';
  const lines = loreSentences(text, 'hr');
  assert.deepEqual(lines.slice(0, 2), ['Prema legendi, štrige su se sastajale na raskrižju.', 'Krsnik ih je tjerao.']);
  assert.ok(!lines.some(l => /Grad je star|Kastav is a town|Povijest/.test(l)), 'no unrelated sentences or headings');
  const s = storyFromArticle('hr', { title: 'Kastav', text, lat: 45.37, lng: 14.35 });
  assert.equal(s.kind, 'witch');
  assert.match(s.sources[0].url, /^https:\/\/hr\.wikipedia\.org\/wiki\/Kastav/);
  assert.equal(storyFromArticle('en', { title: 'Bank', text: 'A bank opened in 1900. It closed in 1950.' }), null);
  assert.deepEqual(langsFor({ lat: 45.37, lng: 14.35 }), ['en', 'hr']);
  // A decimal radius ("6.00km") makes Wikipedia ignore the area and search the world.
  assert.match(nearQuery('hr', { lat: 45.37, lng: 14.35 }, 6000), /^\(legenda OR .*\) nearcoord:6000m,45\.37000,14\.35000$/);
});

test('legends: stories attach to mapped places or become places of their own', () => {
  const origin = { lat: 45.3727, lng: 14.3486 };
  const church = { id: 'node/1', name: 'Crekvina', lat: 45.37236, lng: 14.35025, kind: 'marker', label: 'Ruins', lineWeight: 1, tags: { name: 'Crekvina' } };
  const stories = curatedInArea(origin, 4000, [church]);
  const { places, areaStories } = addStories([], [church], stories, origin);
  const crek = places.find(p => p.id === 'node/1');
  assert.ok(crek && crek.stories.some(s => s.id === 'kastav-crekvina'), 'the marker becomes a pin with its story');
  assert.ok(places.some(p => p.id === 'lore/kastav-zudika' && p.kind === 'witch'));
  assert.ok(areaStories.some(s => s.id === 'kastav-zvoncari'));
  assert.equal(places[0].stories.length > 0, true, 'places with stories come first');
});

import { leySignificance, syncSignificance, hallMeridian, distanceToPolyline, nearestFault, faultProximityTest, faultTiles, faultLines, verdict } from '../js/linescience.js';
import { readFileSync } from 'node:fs';

test('line science: ley alignments are tested against random sets, reproducibly', async () => {
  const o = { lat: 45.33, lng: 14.44 };
  // A real 6-site line plus scattered sites: the line stands out from chance.
  const line = [0, 1, 2, 3, 4, 5].map(i => ({ ...destination(o, 60, -3000 + i * 1200), lineWeight: 3, sig: `l${i}` }));
  const scatter = Array.from({ length: 14 }, (_, i) => ({ ...destination(o, i * 47 % 360, 800 + (i * 337) % 3500), lineWeight: 3, sig: `s${i}` }));
  const pool = [...line, ...scatter];
  const opts = { minPoints: 4, minLength: 1500, tolerance: 50 };
  const found = detectAlignments(pool, o, { ...opts, maxLines: 150 });
  const best = Math.max(...found.map(l => l.distinct));
  assert.ok(best >= 6);
  const t1 = await leySignificance(pool, o, 4500, opts, found.length, best, { trials: 10 });
  const t2 = await leySignificance(pool, o, 4500, opts, found.length, best, { trials: 10 });
  assert.deepEqual(t1, t2, 'same seed, same answer');
  assert.ok(t1.uniform.bestP < 0.2, JSON.stringify(t1.uniform));
  assert.ok(t1.p > 0 && t1.p <= 1);
  assert.match(verdict(0.005), /very unlikely/);
  assert.match(verdict(0.5), /chance alone/);
});

test('line science: synchronic candidates are tested against chance', () => {
  const pts = Array.from({ length: 12 }, (_, i) => destination(rijeka, i * 30, 1000 + i * 200));
  const t = syncSignificance(pts, rijeka, 5000, 3, { trials: 50 });
  assert.equal(t.trials, 50);
  assert.ok(t.mean >= 1 && t.p > 0 && t.p <= 1);
});

test('line science: Damanhur\'s pole-to-pole line is the Hall\'s meridian', () => {
  const m = hallMeridian(rijeka);
  assert.equal(m.claim, 'derived');
  assert.ok(m.path.every(p => p.lng === DAMANHUR.lng));
  // Rijeka (14.44° E, 45.33° N) is about 6.69° of longitude east: ~523 km at that latitude.
  near(m.distanceFromPin, 6371008.8 * Math.asin(Math.sin((rijeka.lng - DAMANHUR.lng) * Math.PI / 180) * Math.cos(rijeka.lat * Math.PI / 180)), 1);
  assert.ok(m.distanceFromPin > 500000 && m.distanceFromPin < 540000);
  assert.ok(hallMeridian(DAMANHUR).distanceFromPin < 1);
});

test('line science: active faults (GEM tiles) and the proximity test', () => {
  const idx = JSON.parse(readFileSync(new URL('../data/faults/index.json', import.meta.url)));
  assert.ok(idx.tiles.includes('45_10'), 'Rijeka tile exists');
  assert.deepEqual(faultTiles(rijeka, 5000), ['45_10']);
  const faults = JSON.parse(readFileSync(new URL('../data/faults/45_10.json', import.meta.url)));
  assert.ok(faults.length > 20 && faults.every(f => f.c.length >= 2));
  const nf = nearestFault(rijeka, faults);
  assert.ok(nf.dist < 30000, `nearest fault to Rijeka ${nf.dist}`);
  // Distance to a polyline: a point 1 km north of a west–east segment.
  const seg = [[14.0, 45.0], [14.2, 45.0]];
  near(distanceToPolyline({ lat: 45.0 + 1000 / 111320, lng: 14.1 }, seg), 1000, 2);
  // Sites sitting on a fault are closer than random points: low p.
  const fault = { c: [[14.40, 45.30], [14.48, 45.36]], n: 'Test' };
  const on = Array.from({ length: 10 }, (_, i) => ({ lat: 45.30 + i * 0.006, lng: 14.40 + i * 0.008 }));
  const t = faultProximityTest(on, [fault], rijeka, 6000, { trials: 100 });
  assert.ok(t.observed < 50 && t.p < 0.05, JSON.stringify(t));
  const fl = faultLines([fault], rijeka);
  assert.equal(fl[0].claim, 'measured');
  assert.equal(fl[0].name, 'Test fault');
});

// A synthetic landscape: the town on a 100 m hill, a 250 m ridge 2 km to its
// west, and a village on a gentle slope 3 km to its east.
function hillsDEM(town) {
  const east = (p) => (p.lng - town.lng) * 111320 * Math.cos(town.lat * Math.PI / 180);
  const north = (p) => (p.lat - town.lat) * 111320;
  return {
    pixel: 30,
    elevation(p) {
      const x = east(p), y = north(p);
      const hill = 100 * Math.exp(-(x * x + y * y) / (2 * 400 * 400));
      const ridge = 250 * Math.exp(-((x + 2000) ** 2) / (2 * 150 * 150));
      const slope = x > 0 ? x * 0.01 : 0;
      return 50 + hill + ridge + slope;
    },
  };
}

test('terrain: viewshed sees the town across the valley, not behind the ridge', () => {
  const town = { lat: 45.37, lng: 14.35 };
  const dem = hillsDEM(town);
  const vs = viewshed(dem, town, { aimH: 10, minDist: 500, maxDist: 5000, bearingStep: 10, skipNear: 200 });
  const at = (brg, d) => vs.samples.find(s => s.bearing === brg && Math.abs(s.d - d) < 20);
  assert.equal(at(90, 3000).visible, true, 'village to the east sees the town');
  assert.equal(at(270, 1990).visible, true, 'top of the ridge sees the town');
  assert.equal(at(270, 3500).visible, false, 'behind the ridge it is hidden');
  assert.equal(sightline(dem, destination(town, 270, 3500), town).status, 'blocked');
  assert.equal(sightline(dem, destination(town, 90, 3000), town).status, 'clear');
});

test('terrain: nearest named place labels a spot', () => {
  const p = { lat: 45.37, lng: 14.38 };
  const places = [
    { ...destination(p, 0, 300), name: 'Hamlet', kind: 'hamlet' },
    { ...destination(p, 90, 200), name: 'Viškovo', kind: 'village' },
    { ...destination(p, 180, 5000), name: 'Far town', kind: 'town' },
  ];
  assert.equal(nearestPlace(p, places).name, 'Viškovo');
  assert.equal(nearestPlace(destination(p, 180, 12000), places), null);
});

test('vantage: town views come from the terrain and avoid the hidden side', async () => {
  const town = { lat: 45.37, lng: 14.35, name: 'Hilltown', kind: 'town', tags: {} };
  const dem = hillsDEM(town);
  // Feed the synthetic landscape through real Terrarium-encoded pixels.
  setTileLoader(async url => {
    const [z, x, y] = url.match(/(\d+)\/(\d+)\/(\d+)\.png/).slice(1).map(Number);
    const px = new Uint8Array(256 * 256 * 3);
    for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
      const n = 2 ** z, lng = (x + (i + 0.5) / 256) / n * 360 - 180;
      const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + (j + 0.5) / 256) / n))) * 180 / Math.PI;
      const v = dem.elevation({ lat, lng }) + 32768, o = (j * 256 + i) * 3;
      px[o] = Math.floor(v / 256); px[o + 1] = Math.floor(v % 256); px[o + 2] = Math.round((v % 1) * 256) & 255;
    }
    return px;
  });
  const village = destination(town, 90, 3000);
  const belvedere = destination(town, 200, 1200);
  const hiddenVp = destination(town, 270, 3500);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ elements: [
    { type: 'node', id: 1, lat: village.lat, lon: village.lng, tags: { place: 'village', name: 'Eastvillage' } },
    { type: 'node', id: 2, lat: belvedere.lat, lon: belvedere.lng, tags: { tourism: 'viewpoint', name: 'Belvedere' } },
    { type: 'node', id: 3, lat: hiddenVp.lat, lon: hiddenVp.lng, tags: { tourism: 'viewpoint', name: 'Behind the ridge' } },
  ] }), { headers: { 'content-type': 'application/json' } });
  try {
    const res = await findVantages(town, { mode: 'town' });
    assert.equal(res.terrainSource, 'terrain');
    assert.ok(res.vantages.length >= 3, `${res.vantages.length} views`);
    for (const v of res.vantages) {
      const east = distance(v, town) * Math.sin(bearing(town, v) * Math.PI / 180);
      assert.ok(!(east < -2300), `view at ${Math.round(east)} m east is behind the ridge`);
      assert.equal(v.los.status, 'clear');
    }
    assert.ok(res.vantages.some(v => v.near === 'Eastvillage'), 'a view is labelled from the village');
    assert.ok(res.vantages.some(v => v.name === 'Belvedere' && v.source === 'mapped'), 'mapped viewpoint that sees the town is kept');
    assert.ok(!res.vantages.some(v => v.name === 'Behind the ridge'), 'mapped viewpoint behind the ridge is left out');
    assert.equal(res.hiddenMapped, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});

// ---------- Shoot today ----------
const T_NOON = new Date('2026-12-27T11:00:00Z');
/** The same weather at every hour of three days, with overrides. */
function steadyWeather(over = {}, n = 7, path = {}) {
  const base = { cloud_cover: 50, cloud_cover_low: 5, cloud_cover_mid: 20, cloud_cover_high: 30, precipitation: 0, precipitation_probability: 0, wind_speed_10m: 8, wind_gusts_10m: 14, wind_speed_850hPa: 30, relative_humidity_2m: 60, temperature_2m: 10, dew_point_2m: 3, visibility: 24000 };
  const start = Date.UTC(2026, 11, 26) / 1000;
  const make = vals => ({ hourly: { time: Array.from({ length: 96 }, (_, i) => start + i * 3600), ...Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, Array(96).fill(v)])) } });
  return Array.from({ length: n }, (_, i) => make(i ? { ...base, ...over, ...path } : { ...base, ...over }));
}
const tSubject = (id, kind, extra = {}) => ({ id, kind, category: 'history', name: id, ...destination(rijeka, 90, 500), distance: 500, bearing: 90, score: 60, layers: [], tags: { name: id }, ...extra });

test('today: windows are in order, and past ones give way to tomorrow', () => {
  assert.deepEqual(dayWindows(T_NOON, rijeka).map(w => w.id), ['sunrise', 'day', 'sunset', 'blue']);
  const evening = upcomingWindows(T_NOON, rijeka, new Date('2026-12-27T14:30:00Z'));
  assert.deepEqual(evening.map(w => `${w.id} ${w.day}`), ['sunset today', 'blue today', 'sunrise tomorrow', 'day tomorrow']);
  const midday = upcomingWindows(T_NOON, rijeka, new Date('2026-12-27T12:30:00Z'))[0];
  assert.equal(midday.id, 'day');
  assert.ok(midday.start >= new Date('2026-12-27T12:30:00Z') && midday.key >= midday.start);
  assert.deepEqual(upcomingWindows(T_NOON, rijeka, new Date('2026-12-20T12:00:00Z')).map(w => w.day), ['date', 'date', 'date', 'date']);
  // Polar night: no sunrise and no sunset, and nothing breaks.
  const north = { lat: 78.2, lng: 15.6 };
  assert.equal(planToday({ spots: [], pin: north, noon: T_NOON, points: forecastPoints(T_NOON, north), wx: null, now: T_NOON }).windows.length, 0);
});

test('today: forecast points run toward the sun', () => {
  const pts = forecastPoints(T_NOON, rijeka);
  assert.equal(pts.length, 7);
  near(bearing(rijeka, pts.find(p => p.role === 'sunset')), 236, 4);
  near(bearing(rijeka, pts.find(p => p.role === 'sunrise')), 124, 4);
});

test('today: forecast values are read between hours, and rain from the hour ahead', () => {
  const place = { hourly: { time: [0, 3600, 7200], cloud_cover_low: [0, 100, 100], precipitation: [0, 2, 0], precipitation_probability: [0, 80, 10] } };
  const v = valuesAt(place, new Date(1800 * 1000));
  assert.equal(v.low, 50);
  assert.equal(v.rainProb, 80);
  assert.equal(v.high, null);
  assert.equal(valuesAt(place, new Date(9e9)), null);
});

test('today: sky colour follows the cloud-layer rule', () => {
  const v = (low, mid, high) => ({ low, mid, high, humidity: 60 });
  const ideal = skyColour(v(5, 20, 35), 0.05), clear = skyColour(v(0, 0, 0), 0), grey = skyColour(v(95, 60, 50), 0.9);
  const shut = skyColour(v(5, 20, 35), 0.95);
  assert.ok(ideal > 0.85, `ideal ${ideal}`);
  assert.ok(clear > 0.2 && clear < 0.5, `clear ${clear}`);
  assert.ok(grey < 0.05, `grey ${grey}`);
  assert.ok(shut < 0.1, `good sky, blocked horizon ${shut}`);
  assert.ok(skyColour(v(5, 100, 100), 0.05) < 0.45, 'solid deck');
  assert.equal(skyColour(null, null), null);
  assert.equal(blockedToward([null, null]), null);
  assert.equal(curve(5, [[0, 0], [10, 1]]), 0.5);
  assert.equal(bandOf(80), 'Great'); assert.equal(bandOf(10), 'Poor');
});

test('today: the weather decides what comes first', () => {
  const pts = forecastPoints(T_NOON, rijeka);
  const spots = spotsFrom([tSubject('pond', 'water'), tSubject('view', 'viewpoint'), tSubject('statue', 'statue'), tSubject('street', 'lines'), tSubject('fall', 'waterfall'), tSubject('castle', 'castle'), tSubject('locked', 'castle', { tags: { access: 'private' } })], [], rijeka, 'Rijeka');
  assert.equal(spots.length, 6, 'private places are left out');
  const rank = (id, over, path) => rankWindow(spots, conditions(dayWindows(T_NOON, rijeka).find(w => w.id === id), pts, steadyWeather(over, 7, path)));
  const find = (r, id) => r.list.find(x => x.spot.id === id);

  const good = rank('sunset'), blocked = rank('sunset', {}, { cloud_cover_low: 100 });
  assert.equal(good.list[0].spot.id, 'view');
  assert.equal(good.list[0].shotId, 'colour');
  assert.ok(good.score >= 75 && blocked.score < good.score - 10, `${good.score} vs ${blocked.score}`);
  assert.match(good.list[0].stand, /Look (SW|WSW)/);

  assert.equal(find(rank('day', { wind_speed_10m: 2 }), 'pond').shotId, 'mirror');
  assert.ok(find(rank('day', { wind_speed_10m: 2 }), 'pond').score > (find(rank('day', { wind_speed_10m: 25 }), 'pond')?.score ?? 0) + 30);
  assert.equal(find(rank('day', { cloud_cover: 100, cloud_cover_low: 90, wind_speed_850hPa: 10 }), 'statue').shotId, 'soft');
  assert.equal(find(rank('day', { wind_speed_850hPa: 45 }), 'castle').shotId, 'streaks');
  assert.equal(find(rank('day', { wind_speed_850hPa: 45 }), 'castle').nd, 'ND1000');
  assert.equal(find(rank('blue', { precipitation: 1 }), 'street').shotId, 'wet');
  assert.equal(find(rank('sunrise', { visibility: 400, cloud_cover_low: 100, cloud_cover: 100 }), 'view').shotId, 'mist');

  const storm = rank('blue', { precipitation_probability: 95, wind_gusts_10m: 80 });
  assert.ok(storm.score < rank('blue').score - 30);
  assert.ok(storm.list.some(x => x.notes.some(n => n.type === 'rain')));
  assert.ok(!find(storm, 'castle') || find(storm, 'castle').notes.some(n => n.type === 'gust'));
  for (const r of [good, blocked, storm]) for (const x of r.list) assert.ok(x.score >= 0 && x.score <= 100 && x.why.every(w => !/NaN|null|undefined/.test(w)));
});

test('today: cisterns and tanks do not count as open water', () => {
  const w = (tags, size = 60) => openWater({ kind: 'water', tags, size });
  assert.equal(w({ name: 'Mill pond', water: 'pond' }), 1);
  assert.equal(w({ name: 'Šterna' }), 0.4);
  assert.equal(w({ water: 'reservoir' }), 0.4);
  assert.equal(w({ name: 'Lokvarsko jezero', water: 'reservoir' }), 1);
  assert.equal(w({ name: 'Lokva' }, 12), 0.5);
  assert.equal(openWater({ kind: 'castle', tags: {} }), 1);
});

test('today: missing forecast fields and no forecast at all still rank', () => {
  const spots = spotsFrom([tSubject('view', 'viewpoint'), tSubject('castle', 'castle')], [], rijeka, 'Rijeka');
  const pts = forecastPoints(T_NOON, rijeka);
  const none = planToday({ spots, pin: rijeka, noon: T_NOON, points: pts, wx: null, now: new Date('2026-12-20T12:00:00Z') });
  assert.equal(none.hasForecast, false);
  assert.ok(none.windows.every(w => w.list.length && w.list.every(x => Number.isFinite(x.score) && !x.why.length)));
  const gaps = steadyWeather({ visibility: null, wind_speed_850hPa: null, wind_gusts_10m: null, dew_point_2m: null, precipitation_probability: null, relative_humidity_2m: null });
  const plan = planToday({ spots, pin: rijeka, noon: T_NOON, points: pts, wx: gaps, now: new Date('2026-12-20T12:00:00Z') });
  assert.ok(plan.windows.every(w => w.list.every(x => Number.isFinite(x.score) && x.why.every(s => !/NaN|null|undefined/.test(s)))));
});

test('today: hills take the low sun away early', () => {
  const sunset = dayWindows(T_NOON, rijeka).find(w => w.id === 'sunset');
  const flat = { elevation: () => 10 };
  assert.equal(sunAtSpot(flat, rijeka, sunset).minutes <= 3, true);
  // A 1000 m ridge 10 km to the west, about 5.6 degrees high.
  const ridge = { elevation: p => { const d = distance(rijeka, p), b = bearing(rijeka, p); return d > 9000 && d < 11500 && b > 180 ? 1000 : 10; } };
  near(skylineAngle(ridge, rijeka, 236), 6, 0.7);
  const s = sunAtSpot(ridge, rijeka, sunset);
  assert.ok(s.minutes >= 30 && s.minutes <= 70, `${s.minutes} min`);
  const pts = forecastPoints(T_NOON, rijeka);
  const spots = spotsFrom([tSubject('palace', 'palace', { ...rijeka })], [], rijeka, 'Rijeka');
  const c = conditions(sunset, pts, steadyWeather({ cloud_cover: 0, cloud_cover_mid: 0, cloud_cover_high: 0, cloud_cover_low: 0 }));
  const open = rankWindow(spots, c, { dem: flat }).list[0], shut = rankWindow(spots, c, { dem: ridge }).list[0];
  assert.equal(open.shotId, 'golden');
  assert.ok(open.score > shut.score && shut.at < open.at && shut.notes.some(n => n.type === 'sunGone'));
});

test('today: a view must look the right way, and every photo has an icon', () => {
  const pts = forecastPoints(T_NOON, rijeka);
  const view = (viewBearing, near) => ({ ...destination(rijeka, viewBearing + 180, 2000), near, spotLabel: 'Path', distance: 2000, fromTarget: (viewBearing + 180) % 360, viewBearing, wide: 'whole', los: { status: 'clear' }, lens: { focal: 70 } });
  const spots = spotsFrom([], [view(236, 'East'), view(56, 'West')], rijeka, 'Kastav');
  const r = rankWindow(spots, conditions(dayWindows(T_NOON, rijeka).find(w => w.id === 'sunset'), pts, steadyWeather()));
  assert.equal(r.list[0].spot.name, 'Kastav seen from East');
  assert.equal(r.list[0].shotId, 'colour');
  assert.equal(r.list.find(x => x.spot.name.endsWith('West')).shotId, 'golden');
  for (const s of SHOTS) assert.ok(ICON_NAMES.includes(s.icon), s.icon);
});

// ---------- Offline trips ----------
import { mapTiles, glyphRanges, boxes, tileKey, fontStacks, shellFiles, MAX_TILES } from '../js/trips.js';
import { packWalk, unpackWalk } from '../js/offline.js';
import { readFileSync as readOffline } from 'node:fs';

test('offline: a 10 km trip stays far below OpenFreeMap’s 3,000-tile limit, even far north', () => {
  for (const p of [rijeka, { lat: 69.6, lng: 18.9 }, { lat: 0, lng: 179.99 }]) {
    const tiles = mapTiles(p, 10000);
    assert.ok(tiles.length < MAX_TILES * 0.8, `${tiles.length} tiles`);
    assert.equal(new Set(tiles.map(t => t.join('/'))).size, tiles.length, 'no tile twice');
    for (const [z, x, y] of tiles) assert.ok(x >= 0 && y >= 0 && x < 2 ** z && y < 2 ** z);
  }
  assert.deepEqual(mapTiles(rijeka, 2000)[0], [0, 0, 0]);
  assert.ok(mapTiles(rijeka, 2000).some(t => t.join('/') === '14/8849/5872'), 'the pin’s own street-level tile');
});

test('offline: the worker and the page agree on where a tile is kept', () => {
  const src = readOffline(new URL('../sw.js', import.meta.url), 'utf8').match(/function tileKey[^\n]+/)[0];
  const swKey = new Function(`${src}; return tileKey;`)();
  for (const u of ['https://tiles.openfreemap.org/planet/20261217_001001_pt/14/8849/5856.pbf', 'https://tiles.openfreemap.org/planet', 'https://tiles.openfreemap.org/natural_earth/ne2sr/3/4/2.png']) assert.equal(swKey(u), tileKey(u));
  assert.equal(tileKey('https://tiles.openfreemap.org/planet/20261217_001001_pt/14/8849/5856.pbf'), tileKey('https://tiles.openfreemap.org/planet/20270101_001001_pt/14/8849/5856.pbf'));
});

test('offline: letters for local names, fonts in styles, boxes and compact paths', () => {
  const r = glyphRanges(['Žudika', 'مسجد', '東京']);
  assert.ok(r.includes('256-511') && r.includes('1536-1791') && !r.some(x => x.startsWith('26368')));
  assert.deepEqual(fontStacks(['Noto Sans Regular']), ['Noto Sans Regular']);
  assert.deepEqual(fontStacks(['case', ['==', 1, 1], ['literal', ['Noto Sans Bold']], ['literal', ['Noto Sans Italic']]]), ['Noto Sans Bold', 'Noto Sans Italic']);
  assert.equal(boxes(rijeka, 3000).length, 4);
  const way = { type: 'way', id: 1, tags: { highway: 'path', name: 'Put', surface: 'gravel' }, geometry: [{ lat: 45.327123, lon: 14.442212 }, { lat: 45.32801, lon: 14.44199 }] };
  const [back, node, ...none] = unpackWalk(packWalk([way, way, { type: 'node', id: 1, lat: -33.5, lon: -70.25, tags: { place: 'village', name: 'X' } }]));
  assert.equal(none.length, 0);
  assert.deepEqual(back.tags, { highway: 'path', name: 'Put' });
  near(back.geometry[1].lat, 45.32801, 1e-9);
  near(node.lon, -70.25, 1e-9);
});

test('offline: the saved app is one complete build', () => {
  const html = readOffline(new URL('../index.html', import.meta.url), 'utf8');
  const files = shellFiles(html);
  for (const f of ['styles.css', 'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css', 'js/main.js', 'js/trips.js', 'js/offline.js']) assert.ok(files.some(x => x.startsWith(`${f}?v=`)), f);
  assert.equal(new Set(files.map(f => f.split('?v=')[1])).size, 1);
});

// ---------- Shot planner ----------
import { sunAt, moonAt, coreAt, phaseName } from '../js/sky.js';
import { zonedTime, zonedParts, addDays, buildShot, buildSkyline, skylineAt, skyTrack, findLineups, dayEvents, standSpot, frame, discShare, toICS, reach, describePosition } from '../js/planner.js';

const angle = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

test('sky: sun, moon and galactic centre match the astronomy-engine library', () => {
  // [body, time, azimuth, altitude with refraction] for Kastav, from astronomy-engine 2.1.
  const ref = [
    ['sun', '2026-01-01T11:14:39.480Z', 182.106, 21.66], ['sun', '2026-07-11T07:25:21.000Z', 98.001, 39.402], ['sun', '2027-04-23T13:41:23.280Z', 238.966, 42.807],
    ['moon', '2026-07-11T07:25:21.000Z', 159.953, 69.606], ['moon', '2026-10-14T17:30:41.760Z', 226.799, 1.962], ['moon', '2027-07-27T23:46:44.040Z', 73.299, 15.088],
    ['core', '2026-01-01T11:14:39.480Z', 195.554, 14.024], ['core', '2026-10-14T17:30:41.760Z', 209.275, 9.72], ['core', '2027-07-27T23:46:44.040Z', 221.826, 3.258],
  ];
  const at = { sun: sunAt, moon: moonAt, core: coreAt };
  for (const [body, time, az, alt] of ref) {
    const p = at[body](new Date(time), 45.374, 14.35), tol = body === 'core' ? 0.1 : 0.04;
    assert.ok(angle(p.azimuth, az) * Math.cos(alt * Math.PI / 180) < tol, `${body} ${time} azimuth ${p.azimuth} vs ${az}`);
    assert.ok(Math.abs(p.altitude - alt) < tol, `${body} ${time} altitude ${p.altitude} vs ${alt}`);
  }
  // Total solar eclipse of 12 Aug 2026 (17:46 UTC greatest): a new moon.
  const m = moonAt(new Date('2026-08-12T17:46:00Z'), 45.374, 14.35);
  assert.ok(m.fraction < 0.005);
  assert.equal(phaseName(m.fraction, m.waxing), 'New moon');
});

test('planner: wall-clock times in the place zone, across summer time', () => {
  assert.equal(zonedTime('2027-01-22', 17 * 60, 'Europe/Zagreb').toISOString(), '2027-01-22T16:00:00.000Z');
  assert.equal(zonedTime('2027-07-01', 0, 'Europe/Zagreb').toISOString(), '2027-06-30T22:00:00.000Z');
  assert.equal(zonedTime('2027-03-29', 0, 'Europe/Zagreb') - zonedTime('2027-03-28', 0, 'Europe/Zagreb'), 23 * 3600000);
  assert.deepEqual(zonedParts(new Date('2027-06-30T22:30:00Z'), 'Europe/Zagreb'), { date: '2027-07-01', minutes: 30 });
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

const flatTiles = metres => async () => {
  const v = metres + 32768, px = new Uint8Array(256 * 256 * 3);
  for (let i = 0; i < px.length; i += 3) { px[i] = Math.floor(v / 256); px[i + 1] = v % 256; }
  return px;
};

test('planner: line-ups put the body behind the subject, clear of the skyline', async () => {
  setTileLoader(flatTiles(10));
  const church = { lat: 45.374, lng: 14.35, kind: 'church', name: 'Church', tags: {} };
  const start = Date.UTC(2026, 11, 27);
  const track = await skyTrack(church, start, 365, { pause: async () => {} });
  const west = await buildShot(destination(church, 270, 700), church); // looking east
  assert.ok(west.terrain && !west.hidden);
  assert.ok(Math.abs(west.top - 2.3) < 0.15, `30 m church at 700 m stands ${west.top}° high`);
  const list = findLineups(track, west, { focal: 100 });
  assert.ok(list.some(l => l.body === 'sun') && list.some(l => l.body === 'moon'));
  for (const l of list) {
    const p = { sun: sunAt, moon: moonAt, core: coreAt }[l.body](l.time, west.cam.lat, west.cam.lng);
    assert.ok(angle(p.azimuth, west.bearing) < 4, `${l.body} at ${p.azimuth}`);
    assert.ok(p.altitude > skylineAt(west.far, p.azimuth));
    assert.ok(l.rising, 'looking east everything rises');
  }
  // Due east, the sun rises behind it around both equinoxes.
  const months = list.filter(l => l.body === 'sun').map(l => l.time.getUTCMonth());
  assert.ok(months.every(m => [2, 3, 8, 9].includes(m)) && months.length === 2, months.join());
  assert.ok(!list.some(l => l.body === 'core'), 'the core never stands due east at 45° north');
  const r = reach(track, west, 'core');
  assert.ok(r.from > 130 && r.to < 230, JSON.stringify(r));
  const north = await buildShot(destination(church, 0, 700), church); // looking south
  const cores = findLineups(track, north, { focal: 18, bodies: ['core'] });
  assert.ok(cores.length >= 3);
  for (const c of cores) assert.ok(c.sunAltitude < -15);
});

test('planner: hills make the skyline and delay the moonrise', () => {
  const cam = { lat: 45.37, lng: 14.35 };
  const hill = { elevation: p => { const d = distance(cam, p), b = bearing(cam, p); return b > 45 && b < 135 && d > 2000 && d < 2600 ? 210 : 10; } };
  const flat = { elevation: () => 10 };
  const open = { cam, near: null, ...buildSkyline(cam, 11.6, flat, flat) };
  const shut = { cam, near: null, ...buildSkyline(cam, 11.6, hill, flat) };
  assert.ok(Math.abs(skylineAt(shut.far, 90) - 5.6) < 0.3, `${skylineAt(shut.far, 90)}`);
  assert.ok(skylineAt(open.far, 90) <= 0);
  const from = Date.UTC(2027, 2, 21), to = from + 86400000;
  const up = s => dayEvents(s, from, to).find(e => e.body === 'sun' && e.type === 'rise').time;
  const late = (up(shut) - up(open)) / 60000;
  assert.ok(late > 25 && late < 45, `sunrise ${late} min later behind a 5.6° hill`);
});

test('planner: where to stand puts the moon on the subject', async () => {
  setTileLoader(flatTiles(10));
  const church = { lat: 45.374, lng: 14.35, kind: 'church', name: 'Church', tags: {} };
  const t = new Date('2027-01-22T16:20:00Z');
  const moon = moonAt(t, church.lat, church.lng);
  const spot = await standSpot(church, 'moon', t);
  assert.ok(spot, `moon ${moon.altitude}° high`);
  const shot = await buildShot(spot, church);
  const seen = moonAt(t, spot.lat, spot.lng);
  assert.ok(angle(seen.azimuth, shot.bearing) < 0.3);
  assert.ok(Math.abs(seen.altitude - shot.top) < 0.6, `${seen.altitude} vs ${shot.top}`);
  assert.match(describePosition(shot, 'moon', seen.azimuth, seen.altitude, seen.radius), /top/);
  assert.equal(await standSpot(church, 'moon', new Date('2027-01-22T10:00:00Z')), null, 'moon below the horizon');
});

test('planner: viewfinder projection and calendar file', () => {
  const f = frame(90, 5, 50, 600);
  assert.ok(Math.abs(f.hfov - horizontalFov(50)) < 1e-9);
  const c = f.project(90, 5);
  assert.ok(Math.abs(c.x - 300) < 1e-6 && Math.abs(c.y - f.H / 2) < 1e-6);
  assert.ok(f.project(92, 5).x > 300 && f.project(90, 7).y < f.H / 2);
  assert.equal(f.project(270, 0), null);
  assert.ok(Math.abs(discShare(0.26, 150) - 0.091) < 0.002);
  const ics = toICS({ title: 'Full moon, Kastav', time: new Date('2027-01-22T16:18:00Z'), note: 'a\nb', lat: 45.1, lng: 14.2 });
  assert.match(ics, /DTSTART:20270122T153300Z/);
  assert.match(ics, /SUMMARY:Full moon\\, Kastav/);
  assert.ok(ics.split('\r\n').every(l => l.length <= 75));
});

// ---------- Buildings in the way ----------
const flat = () => 10;
const plane = p => [(p.lng - rijeka.lng) * 111195 * Math.cos(rijeka.lat * Math.PI / 180), (p.lat - rijeka.lat) * 111195];
// A box `along` metres north of the camera, which looks north at the subject.
function boxAt(from, along, { half = 60, deep = 10, ...tags } = {}, id = 1) {
  const c = (d, e) => { const p = destination(destination(from, 0, d), 90, e); return { lat: p.lat, lon: p.lng }; };
  return { type: 'way', id, tags: { building: 'yes', ...tags }, geometry: [c(along, -half), c(along + deep, -half), c(along + deep, half), c(along, half), c(along, -half)] };
}
const tower = { ...rijeka, kind: 'tower', tags: { height: '20' }, id: 'node/1' };
const towerGrid = subjectGrid(tower, distanceBand(tower, 'subject'));
const cam = destination(rijeka, 180, 500);
const look = (...els) => checkSpot(cam, tower, towerGrid, toBuildings(els, rijeka), flat, plane);

test('building heights: mapped height, floors, and an honest range when neither is mapped', () => {
  assert.deepEqual([heightOf({ height: '12,5 m' }).low, heightOf({ height: '12,5 m' }).high], [12.5, 12.5]);
  near(heightOf({ height: "40'" }).likely, 12.2, 0.1);
  const f = heightOf({ building: 'yes', 'building:levels': '3' });
  assert.ok(f.low < f.likely && f.likely < f.high && f.source === 'levels');
  const g = heightOf({ building: 'garage' }), h = heightOf({ building: 'house' });
  assert.ok(g.high < h.likely && h.source === 'estimate');
});

test('a 10 m house 50 m away hides a 20 m tower 500 m away', () => {
  const r = look(boxAt(cam, 50, { height: '10' }));
  assert.equal(r.status, 'blocked');
  assert.ok(r.sure && r.seen === 0);
  near(r.blockers[0].distance, 50, 1);
});

test('low walls, buildings beside or behind the subject, and roofs on posts do not block', () => {
  assert.equal(look(boxAt(cam, 50, { height: '1.2' })).seen, 1);
  assert.equal(look(boxAt(cam, 520, { height: '40' })).status, 'clear');
  assert.equal(look(boxAt(destination(cam, 90, 200), 50, { height: '40' })).status, 'clear');
  assert.equal(look(boxAt(cam, 50, { building: 'roof', height: '10' })).status, 'clear');
  assert.equal(look(boxAt(cam, 50, { 'building:min_level': '1', height: '10' })).status, 'clear');
});

test('a building near the tower hides only its foot', () => {
  const r = look(boxAt(cam, 440, { height: '9' }));
  assert.equal(r.status, 'partly');
  assert.ok(r.from > 5 && r.from < 15, `${r.from}`);
});

test('an unmapped height that decides the answer is marked as unsure', () => {
  assert.equal(look(boxAt(cam, 440, { building: 'house' })).sure, false);
  assert.equal(look(boxAt(cam, 30, { building: 'house' })).sure, true);
});

test('the subject itself, and the building you stand in, are not in the way', () => {
  const band = distanceBand(tower, 'subject');
  const own = toBuildings([boxAt(cam, 495, { height: '20' }), boxAt(cam, 60, {}, 2)], rijeka);
  assert.deepEqual(othersThan(tower, band, own, plane).map(b => b.id), ['way/2']);
  assert.equal(look(boxAt(cam, -5, { height: '10' })).status, 'clear');
});

test('multipolygon buildings count, and the request stays small near the subject', () => {
  const el = boxAt(cam, 50, { height: '10' });
  const half = [el.geometry.slice(0, 3), el.geometry.slice(2)];
  const rel = { type: 'relation', id: 9, tags: { building: 'yes', height: '10' }, members: half.map(geometry => ({ type: 'way', role: 'outer', geometry })) };
  assert.equal(look(rel).status, 'blocked');
  assert.ok(crossing(toBuildings([rel], rijeka)[0], plane(cam), plane(rijeka)));
  assert.equal((buildingQuery(tower, [destination(rijeka, 0, 200)], towerGrid).match(/around/g) || []).length, 1);
});

test('buildings are only asked for where the view passes low', () => {
  // A valley 100 m deep between the camera and the tower.
  const spot = destination(rijeka, 180, 3000);
  const valley = p => { const d = distance(p, spot); return d > 400 && d < 2600 ? 0 : 100; };
  const s = strips([spot], tower, towerGrid, 0, valley);
  const covered = s.reduce((sum, x) => sum + distance(x.a, x.b), 0);
  assert.ok(covered > 700 && covered < 1100, `${Math.round(covered)} m`);
  near(strips([spot], tower, towerGrid, 0, flat).reduce((sum, x) => sum + distance(x.a, x.b), 0), 3000, 60);
});

test('open views are found on nearby streets, and only where no house is in the way', () => {
  const band = distanceBand(tower, 'subject');
  const street = (id, d) => ({ type: 'way', id, tags: { highway: 'footway' }, geometry: [-80, 80].map(e => { const p = destination(destination(rijeka, d > 0 ? 0 : 180, Math.abs(d)), 90, e); return { lat: p.lat, lon: p.lng }; }) });
  const buildings = toBuildings([boxAt(destination(rijeka, 180, 100), 10, { height: '15', half: 200 })], rijeka);
  const r = openSpots(tower, [street(1, 100), street(2, -100)], { band, grid: towerGrid, buildings, dem: { elevation: flat }, xy: plane, reach: 300 });
  assert.ok(r.spots.length >= 1 && r.tried > 15);
  assert.ok(r.spots.every(s => s.lat > rijeka.lat && s.walls.status === 'clear'));
});
