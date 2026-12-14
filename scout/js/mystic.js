// Energy places, ley lines and odd, spiritual places: a layer that loads only
// when the user asks for it, with its own request (never part of the pin scan).
//
// Everything here is folklore or alternative belief. Each item says where the
// claim comes from: "traditional" (folklore, place names, devotion), "claimed"
// (named by believers, such as famous energy lines) or "computed" (lines this
// app works out from mapped sites). Nothing is presented as fact.
//
// Data shapes, kept plain so a later, detailed lines project can build on them:
//   MysticPlace  { id, name, lat, lng, kind, category, claim, label, why, tags, osmUrl, source, distance, bearing, score, lineWeight }
//   MysticLine   { id, type: 'ley'|'synchronic'|'famous', name, claim, path: [{lat,lng}], members: [placeId], stats: {...}, note }
//   FamousLine   { id, name, type, claim, note, source, sites: [{ name, lat, lng }] }
import { overpass, fetchJSON } from './api.js';
import { bboxOf } from './places.js';
import { distance, bearing, destination, EARTH_RADIUS } from './geo.js';
import { snapPoint } from './scan.js';
import { curatedInArea, wikiLegendsInArea } from './lore.js';
import { leySignificance, syncSignificance, bestFromHall, hallMeridian, loadFaults, faultLines, nearestFault, faultProximityTest, FAULTS_SOURCE } from './linescience.js';

// Twice the pin's area (alignments need room), within limits that keep the
// request inside what the free servers answer in time.
export const MYSTIC_MIN_RADIUS = 4000;
export const MYSTIC_MAX_RADIUS = 10000;
export const mysticRadius = r => Math.max(MYSTIC_MIN_RADIUS, Math.min(MYSTIC_MAX_RADIUS, r * 2));

/** Kinds of place, each with its own icon (icons.js uses the same ids). */
export const MYSTIC_KINDS = {
  megalith: { label: 'Standing stones & dolmens', one: 'Megalith', claim: 'traditional', lineWeight: 3 },
  mound: { label: 'Burial mounds & old tombs', one: 'Burial mound', claim: 'traditional', lineWeight: 3 },
  ancient: { label: 'Ancient sites', one: 'Ancient site', claim: 'traditional', lineWeight: 2 },
  holywell: { label: 'Holy wells & springs', one: 'Holy well', claim: 'traditional', lineWeight: 3 },
  shrine: { label: 'Shrines & pilgrimage', one: 'Shrine', claim: 'traditional', lineWeight: 2 },
  sacred: { label: 'Sacred sites, trees & groves', one: 'Sacred site', claim: 'traditional', lineWeight: 3 },
  myth: { label: 'Folklore place names', one: 'Folklore name', claim: 'traditional', lineWeight: 2 },
  energy: { label: 'Claimed energy places', one: 'Energy place', claim: 'claimed', lineWeight: 3 },
  curiosity: { label: 'Odd places & curiosities', one: 'Curiosity', claim: 'traditional', lineWeight: 1 },
  witch: { label: 'Witches, trials & vampires', one: 'Witch lore', claim: 'traditional', lineWeight: 2 },
  legend: { label: 'Legends & folk tales', one: 'Legend', claim: 'traditional', lineWeight: 2 },
};
export const MYSTIC_LINE_TYPES = {
  ley: { label: 'Ley-style alignments', claim: 'computed' },
  synchronic: { label: 'Synchronic line candidates', claim: 'computed' },
  famous: { label: 'Famous claimed lines', claim: 'claimed' },
  fault: { label: 'Active faults (measured)', claim: 'measured' },
};
export const CLAIM_LABEL = { traditional: 'Traditional', claimed: 'Claimed', computed: 'Computed', history: 'History', derived: 'From Damanhur’s words', measured: 'Measured' };

// Old Slavic gods (the Perun–Veles–Mokoš "sacred landscape" studied by Belaj and
// Pleterski), fairies, witches and devils in place names across Europe.
export const FOLKLORE_NAMES = 'Perun|Veles|Volos|Mokoš|Mokos|Svetovid|Svantevit|Triglav|Jarilo|Vilin|Vilenj|Vilinsk|Vile |Vještic|Vjestic|Coprnic|Štrig|Strigon|Hexen|Teufel|Vrag|Vražj|Đavol|Hudič|Fairy|Fairies|Witch|Devil|Druid|Strega|Streghe|Diavol|Zmaj|Dragon';
// Only names that clearly mean an energy place ("Energie" alone is usually a company).
const ENERGY_NAMES = 'kraftort|kraftplatz|vortex|chakra|ley.?line|synchronic|energy (point|spot|place|centre|center|field)|energetsk[a-z]* (točk|tock|mjest|polj|centar)|energijsk[a-z]* (točk|tock|mjest|polj)|(luogo|punto) energetico|lieu énergétique|punkt energetyczny';

/** The layer's Overpass request: one request, only when the user asks. */
export function mysticQuery(p, radius) {
  return `[out:json][timeout:40];
(
  ${mysticFilters(p, radius).join(';\n  ')};
);
out center tags qt 900;`;
}

/** The layer's filters, each with the area's bbox. */
export function mysticFilters(p, radius) {
  const c = snapPoint(p);
  const b = `(${bboxOf(c, mysticRadius(radius) + 200)})`;
  // Few filters, each starting from an indexed tag: every filter makes the
  // server read the area again, and the fastest public server gives up at 15 s
  // (20 filters took longer than that at Rijeka). The details are sorted out here.
  const f = [
    `nwr[historic~"^(archaeological_site|menhir|standing_stone|stone|megalith|tomb|tumulus|wayside_shrine|holy_well|sacred_site|petroglyph|rune_stone|stone_circle|labyrinth|castle|ruins|fort|church|chapel|monastery)$"]${b}`,
    `nwr[amenity=place_of_worship]${b}`,
    `node[natural~"^(spring|cave_entrance|stone|sinkhole|peak|arch)$"]${b}`,
    `node[natural=tree][name]${b}`,
    `node[place~"^(locality|hamlet|isolated_dwelling)$"][name~"${FOLKLORE_NAMES}",i]${b}`,
    `nwr[tourism][name~"${FOLKLORE_NAMES}|${ENERGY_NAMES}",i]${b}`,
  ];
  return f;
}

const pos = el => Number.isFinite(el.lat) ? { lat: el.lat, lng: el.lon } : el.center ? { lat: el.center.lat, lng: el.center.lon } : null;
const re = s => new RegExp(s, 'i');
const FOLK_RE = re(FOLKLORE_NAMES);
const ENERGY_RE = re(ENERGY_NAMES);
const MEGALITH_TYPE = { menhir: 'Menhir (standing stone)', dolmen: 'Dolmen', stone_circle: 'Stone circle', alignment: 'Stone row', stone_ship: 'Stone ship', cist: 'Stone cist', passage_grave: 'Passage grave', gallery_grave: 'Gallery grave', chamber: 'Chamber tomb', stećak: 'Stećak (medieval tombstone)', nuraghe: 'Nuraghe', tholos: 'Tholos tomb', ring_cairn: 'Ring cairn', long_barrow: 'Long barrow', round_barrow: 'Round barrow', well: 'Sacred well' };

/** Which kind of mystic place an OSM element is, with a short reason. null = marker only or nothing. */
export function classifyMystic(t) {
  const site = t.archaeological_site || t.site_type || '';
  const name = t.name || '';
  if (ENERGY_RE.test(name) && !t.highway && !t.shop && !t.office && !t.craft) return { kind: 'energy', label: 'Claimed energy place', why: 'Named as an energy place by the people who mapped it.' };
  if (site === 'megalith' || t.megalith_type || /^(menhir|standing_stone|megalith|stone_circle)$/.test(t.historic)) {
    return { kind: 'megalith', label: MEGALITH_TYPE[t.megalith_type] || (t.historic === 'stone_circle' ? 'Stone circle' : t.historic === 'menhir' ? 'Menhir (standing stone)' : 'Megalith'), why: 'Prehistoric stones. Dowsers and ley hunters often call megaliths energy places; archaeology sees tombs, markers and ritual sites.' };
  }
  if (site === 'tumulus' || t.tomb === 'tumulus' || t.historic === 'tumulus' || /barrow|cairn|tumul|gomil|gromil/i.test(name)) {
    return { kind: 'mound', label: 'Burial mound', why: 'An ancient burial mound. In folklore such mounds are doors to the otherworld.' };
  }
  if (t.historic === 'tomb' && /^(dolmen|rock-cut|hypogeum|tumulus|mausoleum)$/.test(t.tomb || '')) {
    return { kind: 'mound', label: t.tomb === 'mausoleum' ? 'Mausoleum' : 'Ancient tomb', why: 'An old tomb.' };
  }
  if (t.place_of_worship === 'holy_well' || t.historic === 'holy_well' || (t.natural === 'spring' && (t.religion || /(^| )(sv\.?|sveti|sveta|sveto|holy|saint|st\.?|santa|san|heilig|svet)( |$)/i.test(name)))) {
    return { kind: 'holywell', label: t.natural === 'spring' ? 'Sacred spring' : 'Holy well', why: 'Water believed to heal or bless. Many holy wells were sacred before Christianity.' };
  }
  if (t.historic === 'sacred_site' || t.place_of_worship === 'sacred_site' || t.place_of_worship === 'grove' || /^(pagan|ethnic|druidism|wicca|animism|shinto)$/.test(t.religion || '')) {
    return { kind: 'sacred', label: t.place_of_worship === 'grove' ? 'Sacred grove' : t.religion === 'pagan' ? 'Pagan sacred site' : 'Sacred site', why: 'Mapped as a sacred place.' };
  }
  if (t.natural === 'tree' && (t.denotation || name)) {
    return { kind: 'sacred', label: name ? 'Named old tree' : 'Notable tree', why: 'A named or protected tree. Old trees were often village meeting and sacred places.' };
  }
  if (t.pilgrimage === 'yes' || t.place_of_worship === 'lourdes_grotto' || t.place_of_worship === 'shrine' || t.historic === 'wayside_shrine') {
    return { kind: 'shrine', label: t.pilgrimage === 'yes' ? 'Pilgrimage site' : t.place_of_worship === 'lourdes_grotto' ? 'Lourdes grotto' : 'Wayside shrine', why: t.pilgrimage === 'yes' ? 'A place people travel to for devotion.' : 'A small roadside shrine; many stand on old crossroads and boundaries.' };
  }
  if (t.place_of_worship === 'cave') return { kind: 'sacred', label: 'Sacred cave', why: 'A cave used for worship.' };
  if (FOLK_RE.test(name) && !t.highway) {
    const god = name.match(/Perun|Veles|Volos|Mokoš|Mokos|Svetovid|Svantevit|Triglav|Jarilo/i);
    return { kind: 'myth', label: god ? `Named after ${god[0][0].toUpperCase()}${god[0].slice(1).toLowerCase()}` : 'Folklore place name', why: god ? 'The name keeps an old Slavic god. Belaj and Pleterski read such names as traces of a sacred landscape of Perun (heights), Veles (water, below) and Mokoš.' : 'The name keeps a story of fairies, witches, dragons or the devil.' };
  }
  if (t.historic === 'archaeological_site' || t.historic === 'petroglyph' || t.historic === 'rune_stone' || t.historic === 'labyrinth') {
    const what = { fortification: 'Hillfort', settlement: 'Ancient settlement', petroglyph: 'Rock carving', necropolis: 'Ancient cemetery', temple: 'Ancient temple', sanctuary: 'Ancient sanctuary' }[site] || (t.historic === 'petroglyph' ? 'Rock carving' : t.historic === 'labyrinth' ? 'Labyrinth' : 'Ancient site');
    return { kind: site === 'temple' || site === 'sanctuary' ? 'sacred' : 'ancient', label: what, why: 'An archaeological site. Ley hunters use old sites like this as markers.' };
  }
  if ((/^(cave_entrance|stone|rock|sinkhole)$/.test(t.natural || '') && name) || t.natural === 'arch' || t.historic === 'stone') {
    const what = { cave_entrance: 'Cave', arch: 'Rock arch', stone: 'Odd stone', rock: 'Odd rock', sinkhole: 'Sinkhole' }[t.natural] || 'Notable stone';
    return { kind: 'curiosity', label: what, why: 'An odd natural place. Caves, arches and lone stones often carry legends.' };
  }
  return null;
}

/** Hilltops, castles and old churches count as alignment markers. */
function markerOf(t) {
  if (t.natural === 'peak') return t.name ? 'Hilltop' : null;
  if (t.historic === 'castle' || t.historic === 'fort') return 'Castle';
  if (t.historic === 'ruins') return 'Ruins';
  if (/^(church|chapel|monastery)$/.test(t.historic || '')) return 'Old church';
  if (t.amenity === 'place_of_worship' && (t.historic || t.heritage || t.wikidata)) return 'Old church';
  return null;
}

/**
 * Turn the reply into places (pins) and markers (alignment points only).
 * Returns { places, markers }; both have { id, name, lat, lng, lineWeight }.
 */
export function toMysticPlaces(elements, origin) {
  const places = [], markers = [], seen = new Set();
  for (const el of elements || []) {
    const id = `${el.type}/${el.id}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const p = pos(el);
    if (!p) continue;
    const t = el.tags || {};
    const c = classifyMystic(t);
    const base = { id, osmUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`, ...p, tags: t, distance: distance(origin, p), bearing: bearing(origin, p), source: 'OpenStreetMap' };
    if (c) {
      const k = MYSTIC_KINDS[c.kind];
      places.push({ ...base, kind: c.kind, category: c.kind, layers: [], claim: k.claim, label: c.label, why: c.why, name: t.name || c.label, lineWeight: k.lineWeight, score: 30 + (t.name ? 15 : 0) + (t.wikidata || t.wikipedia ? 15 : 0) + k.lineWeight * 5 });
      continue;
    }
    const m = markerOf(t);
    if (m) markers.push({ ...base, kind: 'marker', label: m, name: t.name || m, lineWeight: 1 });
  }
  places.sort((a, b) => b.score - a.score || a.distance - b.distance);
  return { places, markers };
}

// ---------- Wikidata (optional extra source) ----------

// Class names (English labels of "instance of") that count, matched as text so
// the list needs no item numbers. Order matters: the first match decides the kind.
const WD_CLASSES = [
  ['megalith', /megalith|menhir|dolmen|stone circle|standing stone|stone row|cromlech|stone alignment|stećak/i],
  ['mound', /tumulus|barrow|burial mound|cairn|kurgan|passage grave/i],
  ['holywell', /holy well|sacred spring|holy spring|hagiasma/i],
  ['sacred', /sacred|holy (mountain|tree|site|place)|sanctuary|pagan|grove|shrine cave/i],
  ['shrine', /pilgrimage|marian shrine|wayside shrine|shrine/i],
  ['ancient', /hillfort|gradina|castelliere|petroglyph|rock art|cup.and.ring|archaeological site|prehistoric/i],
  ['curiosity', /labyrinth|maze|legend|cave/i],
];

export function wikidataQuery(p, radiusKm) {
  const rx = WD_CLASSES.map(([, r]) => r.source).join('|').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `SELECT ?item ?itemLabel ?loc ?classLabel WHERE {
  SERVICE wikibase:around { ?item wdt:P625 ?loc . bd:serviceParam wikibase:center "Point(${p.lng} ${p.lat})"^^geo:wktLiteral ; wikibase:radius "${radiusKm}" . }
  ?item wdt:P31 ?class . ?class rdfs:label ?classLabel . FILTER(LANG(?classLabel) = "en")
  FILTER(REGEX(?classLabel, "${rx}", "i"))
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,hr,sl,it,de,fr" . }
} LIMIT 300`;
}

/** Parse a SPARQL reply into MysticPlaces. */
export function toWikidataPlaces(bindings, origin) {
  const out = new Map();
  for (const b of bindings || []) {
    const m = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(b.loc?.value || '');
    if (!m) continue;
    const p = { lat: +m[2], lng: +m[1] };
    const qid = (b.item?.value || '').split('/').pop();
    if (!qid || out.has(qid)) continue;
    const cls = b.classLabel?.value || '';
    const hit = WD_CLASSES.find(([, r]) => r.test(cls));
    if (!hit) continue;
    const kind = hit[0], k = MYSTIC_KINDS[kind];
    const name = b.itemLabel?.value && !/^Q\d+$/.test(b.itemLabel.value) ? b.itemLabel.value : cls;
    out.set(qid, {
      id: `wd/${qid}`, osmUrl: `https://www.wikidata.org/wiki/${qid}`, ...p, tags: { wikidata: qid, name },
      distance: distance(origin, p), bearing: bearing(origin, p), source: 'Wikidata',
      kind, category: kind, layers: [], claim: k.claim, label: cls[0].toUpperCase() + cls.slice(1), why: `Listed on Wikidata as a ${cls}.`,
      name, lineWeight: k.lineWeight, score: 45 + k.lineWeight * 5,
    });
  }
  return [...out.values()];
}

export async function wikidataSacred(p, radius, { signal } = {}) {
  const km = Math.round(mysticRadius(radius) / 100) / 10;
  const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(wikidataQuery(p, km))}`;
  const data = await fetchJSON(url, { signal, timeout: 20000, init: { headers: { Accept: 'application/sparql-results+json' } } });
  return toWikidataPlaces(data?.results?.bindings, p);
}

/** Merge Wikidata places into the OSM list, skipping ones OSM already has. */
export function mergePlaces(osm, wd) {
  const byQ = new Set(osm.map(x => x.tags?.wikidata).filter(Boolean));
  const extra = wd.filter(w => !byQ.has(w.tags.wikidata) && !osm.some(o => distance(o, w) < 60 && o.kind === w.kind));
  return [...osm, ...extra].sort((a, b) => b.score - a.score || a.distance - b.distance);
}

// ---------- Ley-style alignments ----------

/** Seeded random numbers, so the chance baseline is the same every time. */
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const toXY = (o, k) => p => ({ x: (p.lng - o.lng) * k * 111320, y: (p.lat - o.lat) * 111320 });

/**
 * Find straight alignments of at least `minPoints` sites, the way ley hunters
 * do it (Alfred Watkins, 1921): two sites define a line, and any other site
 * within `tolerance` metres of it counts. Works on a flat local projection,
 * which is accurate to a few metres over the 30 km this layer covers.
 * `pts` items need {lat, lng, lineWeight}. Returns lines with member indexes.
 */
export function detectAlignments(pts, origin, { minPoints = 4, minLength = 1500, tolerance = 60, maxLines = 6, minWeight = 7, minSacred = 2 } = {}) {
  const k = Math.cos(origin.lat * Math.PI / 180);
  const xy = pts.map(toXY(origin, k));
  const n = xy.length;
  const found = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dx = xy[j].x - xy[i].x, dy = xy[j].y - xy[i].y;
      const L = Math.hypot(dx, dy);
      if (L < minLength) continue;
      const ux = dx / L, uy = dy / L;
      const members = [];
      let err = 0;
      for (let m = 0; m < n; m++) {
        const ax = xy[m].x - xy[i].x, ay = xy[m].y - xy[i].y;
        const cross = Math.abs(ax * uy - ay * ux);
        if (cross <= tolerance) { members.push(m); err += cross; }
      }
      if (members.length < minPoints) continue;
      // Pieces of one feature (a Roman wall mapped in sections, all called the
      // same, or all unnamed with the same label) count once.
      const distinct = new Set(members.map(m => pts[m].sig ?? m)).size;
      if (distinct < minPoints) continue;
      const weight = members.reduce((s, m) => s + (pts[m].lineWeight || 1), 0);
      const sacred = new Set(members.filter(m => (pts[m].lineWeight || 1) >= 2).map(m => pts[m].sig ?? m)).size;
      if (weight < minWeight || sacred < minSacred) continue;
      // Ends of the line: the two members furthest apart along it.
      let lo = Infinity, hi = -Infinity, a = i, b = j;
      for (const m of members) {
        const t = (xy[m].x - xy[i].x) * ux + (xy[m].y - xy[i].y) * uy;
        if (t < lo) { lo = t; a = m; }
        if (t > hi) { hi = t; b = m; }
      }
      found.push({ members, distinct, a, b, length: hi - lo, weight, sacred, meanError: err / members.length, angle: (Math.atan2(ux, uy) * 180 / Math.PI + 360) % 180 });
    }
  }
  // Best first: more sites, more weight, tighter fit. Then drop near-duplicates.
  found.sort((p, q) => q.distinct - p.distinct || q.sacred - p.sacred || q.members.length - p.members.length || q.weight - p.weight || p.meanError - q.meanError);
  const out = [];
  for (const f of found) {
    const dup = out.some(o => {
      const shared = f.members.filter(m => o.members.includes(m)).length;
      const dAng = Math.abs(((f.angle - o.angle) + 270) % 180 - 90);
      return shared >= 3 || (shared >= 2 && dAng < 4);
    });
    if (!dup) out.push(f);
    if (out.length >= maxLines) break;
  }
  return out;
}

/** How many lines the same test finds in random points of the same area: the chance baseline. */
export function chanceAlignments(pts, origin, radius, opts = {}, trials = 3) {
  const r = rng(pts.length * 7919 + Math.round(radius));
  let total = 0;
  const dLat = radius / 111320, dLng = radius / (111320 * Math.cos(origin.lat * Math.PI / 180));
  for (let t = 0; t < trials; t++) {
    const fake = pts.map(p => ({ lat: origin.lat + (r() * 2 - 1) * dLat, lng: origin.lng + (r() * 2 - 1) * dLng, lineWeight: p.lineWeight }));
    total += detectAlignments(fake, origin, { ...opts, maxLines: 50 }).length;
  }
  return total / trials;
}

/**
 * One site per named place: a Roman wall or a long ridge mapped in many
 * pieces with the same name would otherwise line up with itself.
 */
export const siteSig = p => !p.tags ? p.id : p.tags.wikidata || (p.tags?.name ? p.tags.name.trim().toLowerCase() : `${p.kind}:${p.label}:${p.tags?.archaeological_site || p.tags?.historic || ''}`);

export function uniqueSites(list, within = 2000) {
  const out = [];
  for (const p of list) {
    const n = p.tags?.name?.trim().toLowerCase();
    if (n && out.some(q => q.tags?.name?.trim().toLowerCase() === n && distance(p, q) < within)) continue;
    out.push({ ...p, sig: siteSig(p) });
  }
  return out;
}

/** Ley-style lines through the area's sites, as MysticLines. */
export function leyLines(places, markers, origin, radius) {
  // Keep the work bounded (the test is n³): sacred places first, then markers.
  const pool = uniqueSites([...places.filter(p => p.kind !== 'curiosity' && p.lineWeight > 0), ...markers]).slice(0, 220);
  const opts = { minPoints: 4, minLength: Math.min(3000, radius / 3), tolerance: Math.max(40, Math.min(90, radius / 150)) };
  // Every line counts for the chance test (with the same cap as the random sets); the list shows the best 6.
  const all = detectAlignments(pool, origin, { ...opts, maxLines: 150 });
  const lines = all.slice(0, 6);
  return {
    total: all.length,
    best: all.reduce((m, l) => Math.max(m, l.distinct), 0),
    opts, sites: pool,
    pool: pool.length,
    tolerance: opts.tolerance,
    lines: lines.map((l, i) => {
      const A = pool[l.a], B = pool[l.b];
      const ext = l.length * 0.12;
      const brg = bearing(A, B);
      return {
        id: `ley-${i + 1}`, type: 'ley', claim: 'computed', name: `Alignment ${i + 1}: ${l.distinct} sites`,
        path: [destination(A, brg + 180, ext), destination(B, brg, ext)],
        members: l.members.map(m => pool[m].id),
        sites: l.members.map(m => ({ id: pool[m].id, name: pool[m].name, label: pool[m].label, marker: pool[m].kind === 'marker' })),
        stats: { sites: l.distinct, points: l.members.length, sacred: l.sacred, length: Math.round(l.length), bearing: Math.round(brg), meanError: Math.round(l.meanError), tolerance: Math.round(opts.tolerance) },
      };
    }),
  };
}

// ---------- Great circles (famous lines, synchronic candidates) ----------

const rad = d => d * Math.PI / 180;

/** Signed distance (m) from p to the great circle through a with initial bearing brg. */
export function crossTrack(p, a, brg) {
  const d13 = distance(a, p) / EARTH_RADIUS;
  const t13 = rad(bearing(a, p)), t12 = rad(brg);
  return Math.asin(Math.sin(d13) * Math.sin(t13 - t12)) * EARTH_RADIUS;
}

/** Distance (m) from p to a path of great-circle segments, and the nearest segment. */
export function distanceToPath(p, sites) {
  let best = { dist: Infinity, seg: -1 };
  for (let i = 0; i < sites.length - 1; i++) {
    const a = sites[i], b = sites[i + 1];
    const brg = bearing(a, b);
    const along = Math.acos(Math.max(-1, Math.min(1, Math.cos(distance(a, p) / EARTH_RADIUS) / Math.cos(crossTrack(p, a, brg) / EARTH_RADIUS)))) * EARTH_RADIUS;
    const dAB = distance(a, b);
    const ahead = Math.cos(rad(bearing(a, p) - brg)) >= 0;
    const d = ahead && along <= dAB ? Math.abs(crossTrack(p, a, brg)) : Math.min(distance(p, a), distance(p, b));
    if (d < best.dist) best = { dist: d, seg: i };
  }
  return best;
}

/** Points along the great circle a→b, for drawing (MapLibre draws straight in Mercator). */
export function greatCirclePath(a, b, step = 20000) {
  const d = distance(a, b);
  const n = Math.max(1, Math.ceil(d / step));
  const out = [a];
  // Re-aim from each new point so the path stays on the great circle.
  let cur = a;
  for (let i = 1; i < n; i++) {
    const next = destination(cur, bearing(cur, b), d / n);
    out.push(next);
    cur = next;
  }
  out.push(b);
  return out;
}

/**
 * Damanhur's Hall of Spheres (Temples of Humankind, Valchiusella, Italy).
 * Damanhur's own account: the Hall "is placed at the intersection of four
 * Synchronic Lines", out of eighteen major lines that join at the poles
 * (thetemples.org; Falco Tarassaco = Oberto Airaudi, The Book of Synchronicity).
 * Wikipedia says three. Route maps appear only in Tarassaco's book
 * "The Synchronic Lines" (Devodama 2016, ISBN 9788899652302), not online.
 */
export const DAMANHUR = {
  name: 'Damanhur, Hall of Spheres', lat: 45.417859, lng: 7.747246,
  linesMeeting: 4, majorLines: 18,
  sources: [
    { label: 'Damanhur: Hall of Spheres', url: 'https://thetemples.org/hall-of-spheres/' },
    { label: 'Tarassaco, The Synchronic Lines (2016)', url: 'https://books.google.com/books/about/The_Synchronic_Lines.html?id=S9pNvgAACAAJ' },
  ],
};

/**
 * Famous claimed lines, drawn the way their authors define them, from the
 * first site to the last: `geometry` 'rhumb' is a constant compass bearing
 * (a straight line on a Mercator map), 'great-circle' a true straight line on
 * the globe. Each site is listed with how far it lies off that line.
 * Site coordinates are the sites themselves (to about 100 m).
 */
export const FAMOUS_LINES = [
  {
    id: 'st-michael', type: 'famous', claim: 'claimed', geometry: 'rhumb',
    name: 'Saint Michael’s line (the “Sword of St Michael”)',
    note: 'Seven sanctuaries of the Archangel Michael said to lie on one line from Skellig Michael to Mount Carmel, linked by Lucien Richer (1977) to the Apollo axis of Jean Richer’s “Géographie sacrée du monde grec” (1967). It only works as a constant compass bearing (straight on a Mercator map): sites sit 7 to 36 km off it. As a true straight line on the globe it would miss the Sacra di San Michele by about 270 km. No evidence shows it was planned.',
    source: 'https://en.wikipedia.org/wiki/Saint_Michael%27s_line',
    sources: [
      { label: 'Wikipedia: Saint Michael’s line', url: 'https://en.wikipedia.org/wiki/Saint_Michael%27s_line' },
      { label: 'Bob Forrest: Richer’s line analysed', url: 'https://www.bobforrestweb.co.uk/Pyramids_and_Ley_Lines/Richers_Line/Index_to_Richers_Alignment.htm' },
    ],
    sites: [
      { name: 'Skellig Michael', lat: 51.7720, lng: -10.5390 },
      { name: 'St Michael’s Mount', lat: 50.1169, lng: -5.4777 },
      { name: 'Mont-Saint-Michel', lat: 48.6361, lng: -1.5115 },
      { name: 'Sacra di San Michele', lat: 45.0978, lng: 7.3434 },
      { name: 'Monte Sant’Angelo', lat: 41.7077, lng: 15.9549 },
      { name: 'Panormitis Monastery, Symi', lat: 36.5506, lng: 27.8420 },
      { name: 'Stella Maris Monastery, Haifa', lat: 32.8270, lng: 34.9706 },
    ],
  },
  {
    id: 'michael-mary', type: 'famous', claim: 'claimed', geometry: 'great-circle',
    name: 'St Michael ley line, England',
    note: 'John Michell’s straight line in “The View Over Atlantis” (1969), from St Michael’s Mount to Hopton-on-Sea on the Norfolk coast, aligned on the Glastonbury Tor and Burrow Mump axis (“27 degrees north of east”, a May sunrise). Miller and Broadhurst’s “The Sun and the Serpent” (1989) dowsed two winding currents, “Michael” and “Mary”, around it; their routes are only in the book, so only Michell’s straight line is drawn. Critics (Williamson and Bellamy, “Ley Lines in Question”, 1983) note that Britain has so many old sites that almost any long line clips several.',
    source: 'https://www.megalithic.co.uk/ley_line_finder.php?line=3',
    sources: [
      { label: 'Megalithic Portal: St Michael Line', url: 'https://www.megalithic.co.uk/ley_line_finder.php?line=3' },
      { label: 'Big Think: a straight story', url: 'https://bigthink.com/strange-maps/527-the-st-michael-line-a-straight-story' },
    ],
    sites: [
      { name: 'St Michael’s Mount', lat: 50.1169, lng: -5.4777 },
      { name: 'Brentor, St Michael de Rupe', lat: 50.6011, lng: -4.1650 },
      { name: 'Burrow Mump', lat: 51.0608, lng: -2.9181 },
      { name: 'Glastonbury Tor', lat: 51.1441, lng: -2.6986 },
      { name: 'Avebury', lat: 51.4286, lng: -1.8544 },
      { name: 'Bury St Edmunds Abbey', lat: 52.2440, lng: 0.7177 },
      { name: 'Hopton-on-Sea', lat: 52.5390, lng: 1.7290 },
    ],
  },
];

// ---------- Rhumb lines (constant compass bearing) ----------

const deg = r => r * 180 / Math.PI;
const mercY = lat => Math.log(Math.tan(Math.PI / 4 + rad(lat) / 2));
const mercLat = y => deg(2 * Math.atan(Math.exp(y)) - Math.PI / 2);

/** Points along the rhumb line a→b (straight on a Mercator map). */
export function rhumbPath(a, b, step = 20000) {
  const n = Math.max(1, Math.ceil(distance(a, b) / step));
  const ya = mercY(a.lat), yb = mercY(b.lat);
  return Array.from({ length: n + 1 }, (_, i) => ({ lat: mercLat(ya + (yb - ya) * i / n), lng: a.lng + (b.lng - a.lng) * i / n }));
}

/** Distance (m) from p to the rhumb segment a→b (nearest point found in Mercator space). */
export function distanceToRhumb(p, a, b) {
  const A = { x: rad(a.lng), y: mercY(a.lat) }, B = { x: rad(b.lng), y: mercY(b.lat) }, P = { x: rad(p.lng), y: mercY(p.lat) };
  const dx = B.x - A.x, dy = B.y - A.y;
  // Weight x by cos(lat) so "nearest" is measured in ground metres, not Mercator units.
  const k = Math.cos(rad(p.lat)) ** 2;
  const t = Math.max(0, Math.min(1, ((P.x - A.x) * dx * k + (P.y - A.y) * dy * k) / (dx * dx * k + dy * dy * k)));
  // Refine on the ground with a short search around the projected point.
  let best = Infinity;
  for (let i = -20; i <= 20; i++) {
    const u = Math.max(0, Math.min(1, t + i * 0.0025));
    best = Math.min(best, distance(p, { lat: mercLat(A.y + dy * u), lng: deg(A.x + dx * u) }));
  }
  return best;
}

/** How far p lies from a famous line (its first-to-last-site line). */
function offFamous(f, p) {
  const a = f.sites[0], b = f.sites[f.sites.length - 1];
  return f.geometry === 'rhumb' ? distanceToRhumb(p, a, b) : distanceToPath(p, [a, b]).dist;
}

const kmOff = m => m < 500 ? 'on the line' : `${m < 10000 ? (Math.round(m / 100) / 10) : Math.round(m / 1000)} km off the line`;

/** Famous lines as MysticLines, with how far each is from the pin. */
export function famousLines(origin) {
  return FAMOUS_LINES.map(f => {
    const a = f.sites[0], b = f.sites[f.sites.length - 1];
    const path = f.geometry === 'rhumb' ? rhumbPath(a, b) : greatCirclePath(a, b);
    const sites = f.sites.map(s => {
      const off = offFamous(f, s);
      return { ...s, offset: Math.round(off), label: kmOff(off) };
    });
    const offs = sites.slice(1, -1).map(s => s.offset);
    return {
      ...f, sites, path, members: [], distanceFromPin: Math.round(offFamous(f, origin)),
      stats: { sites: f.sites.length, meanOffset: Math.round(offs.reduce((x, y) => x + y, 0) / offs.length), maxOffset: Math.max(...offs) },
    };
  }).sort((a, b) => a.distanceFromPin - b.distanceFromPin);
}

/**
 * Candidate synchronic lines. Damanhur says four of its eighteen synchronic
 * lines meet under the Hall of Spheres, but it publishes no routes online. As a first, plainly computed guess, take great circles leaving the
 * Hall and keep those that pass within `tolerance` metres of the most sacred
 * sites near the pin. linescience.js tests how often random sites do as well. At most `max` candidates, at least `minSites` sites each.
 */
export function synchronicCandidates(places, origin, radius, { tolerance = 150, minSites = 3, max = 3 } = {}) {
  const pts = uniqueSites(places.filter(p => p.lineWeight >= 2));
  const dPin = distance(DAMANHUR, origin);
  if (dPin < 2000) return { lines: [], dPin, note: 'You are at Damanhur itself: every line from the Hall passes here.' };
  const cands = pts.map(p => {
    const brg = bearing(DAMANHUR, p);
    const members = pts.filter(q => Math.abs(crossTrack(q, DAMANHUR, brg)) <= tolerance);
    return { brg, members, distinct: new Set(members.map(m => m.sig ?? m.id)).size };
  }).filter(c => c.distinct >= minSites);
  cands.sort((a, b) => b.distinct - a.distinct);
  const chosen = [];
  for (const c of cands) {
    if (chosen.some(o => c.members.some(m => o.members.includes(m)))) continue;
    // Refine the bearing to the members' mean.
    const brg = c.members.reduce((s, m) => s + bearing(DAMANHUR, m), 0) / c.members.length;
    chosen.push({ ...c, brg });
    if (chosen.length >= max) break;
  }
  const best = cands.length ? cands[0].distinct : 0;
  const lines = chosen.map((c, i) => {
    // Draw the line from the Hall to just past the far side of the area.
    const end = destination(DAMANHUR, c.brg, dPin + radius * 1.2);
    return {
      id: `sync-${i + 1}`, type: 'synchronic', claim: 'computed',
      name: `Synchronic line candidate ${i + 1}: ${c.distinct} sites`,
      path: greatCirclePath(DAMANHUR, end, 25000),
      members: c.members.map(m => m.id),
      sites: c.members.map(m => ({ id: m.id, name: m.name, label: m.label })),
      stats: { sites: c.distinct, bearing: Math.round(c.brg * 10) / 10, fromDamanhur: Math.round(dPin), tolerance },
    };
  });
  return { lines, dPin, best, pts, tolerance };
}

/**
 * Add the area's stories: hand-written local legends and Wikipedia articles
 * that tell one. A story about a place already on the list is attached to it;
 * otherwise it becomes a place of its own (kind 'witch' or 'legend').
 * Returns { places, areaStories } (areaStories: ones about the whole area).
 */
export function addStories(places, markers, stories, origin) {
  const out = places.map(p => ({ ...p, stories: [...(p.stories || [])] }));
  const areaStories = [];
  const all = [...out, ...markers];
  const wpTitle = t => (t.wikipedia || '').split(':').slice(1).join(':');
  for (const s of stories) {
    if (s.areaWide) { areaStories.push(s); continue; }
    if (!Number.isFinite(s.lat)) continue;
    const target = (s.mappedId && all.find(p => p.id === s.mappedId))
      || (s.origin === 'wikipedia' && all.find(p => p.tags && wpTitle(p.tags) === s.title))
      || (s.origin === 'curated' && s.match && all.find(p => p.name && s.match.test(p.name) && distance(p, s) <= (s.within || 500)));
    if (target) {
      let place = out.find(p => p.id === target.id);
      if (!place) {
        // A church or castle that was only an alignment marker: it has a story, so it gets a pin.
        const k = MYSTIC_KINDS[s.kind];
        place = { ...target, kind: s.kind, category: s.kind, layers: [], claim: s.claim === 'history' ? 'traditional' : s.claim, label: k.one, why: '', lineWeight: Math.max(target.lineWeight || 1, k.lineWeight), score: 60, stories: [] };
        out.push(place);
      }
      if (!place.stories.some(x => x.id === s.id)) place.stories.push(s);
      continue;
    }
    // Same story twice (curated and a Wikipedia article on the same spot): keep the curated one.
    const dupe = out.find(p => p.stories?.length && distance(p, s) < 80 && p.stories.some(x => x.origin === 'curated') && s.origin === 'wikipedia');
    if (dupe) { dupe.stories.push(s); continue; }
    const k = MYSTIC_KINDS[s.kind];
    out.push({
      id: s.origin === 'curated' ? `lore/${s.id}` : s.id, osmUrl: s.sources?.[0]?.url || '', lat: s.lat, lng: s.lng,
      tags: { name: s.place || s.title }, distance: distance(origin, s), bearing: bearing(origin, s), source: s.origin === 'curated' ? 'Local sources' : 'Wikipedia',
      kind: s.kind, category: s.kind, layers: [], claim: s.claim === 'history' ? 'traditional' : s.claim, label: s.title, why: '',
      name: s.place || s.title, lineWeight: s.origin === 'curated' ? k.lineWeight : 0, score: s.origin === 'curated' ? 90 : 55, stories: [s],
    });
  }
  // Places with stories first: they are what a local would point to.
  for (const p of out) if (p.stories.length) p.score = Math.max(p.score, p.stories.some(x => x.origin === 'curated') ? 90 : 60);
  out.sort((a, b) => b.score - a.score || a.distance - b.distance);
  return { places: out, areaStories };
}

/** The whole layer for a pin: places plus all three kinds of line. */
export async function loadMystic(origin, radius, { signal, onSlow } = {}) {
  const r = mysticRadius(radius);
  const wd = wikidataSacred(origin, r, { signal }).catch(() => null);
  const wp = wikiLegendsInArea(origin, r, { signal }).catch(() => null);
  const faultsP = loadFaults(origin, r, { signal }).catch(() => null);
  // Asked for on purpose, so it may take longer than the pin scan's 30 s.
  const data = await overpass(mysticQuery(origin, r), { signal, onSlow, near: origin, timeout: 45000, stagger: 10000 });
  const { places: osm, markers } = toMysticPlaces(data.elements, origin);
  const wdPlaces = await wd;
  const merged = mergePlaces(osm.filter(p => p.distance <= r * 1.05), wdPlaces || []).filter(p => p.distance <= r * 1.05);
  const near = markers.filter(m => m.distance <= r * 1.05);
  const wpStories = await wp;
  const stories = [...curatedInArea(origin, r, [...merged, ...near]), ...(wpStories || [])];
  const { places, areaStories } = addStories(merged, near, stories, origin);
  const ley = leyLines(places, near, origin, r);
  const sync = synchronicCandidates(places, origin, r);
  // The measured side (linescience.js): chance tests and active faults.
  const faults = await faultsP;
  ley.test = await leySignificance(ley.sites, origin, r, ley.opts, ley.total, ley.best);
  ley.chance = ley.test.uniform.mean;
  delete ley.sites;
  sync.test = sync.best ? syncSignificance(sync.pts, origin, r, sync.best, { tolerance: sync.tolerance }) : null;
  delete sync.pts;
  sync.meridian = hallMeridian(origin);
  const geology = faults ? {
    source: FAULTS_SOURCE,
    lines: faultLines(faults, origin),
    nearest: nearestFault(origin, faults),
    test: faultProximityTest(uniqueSites(places.filter(p => p.lineWeight >= 2)), faults, origin, r),
  } : null;
  return { radius: r, places, markers: near, ley, synchronic: sync, famous: famousLines(origin), geology, wikidata: wdPlaces != null, wikipedia: wpStories != null, areaStories };
}
