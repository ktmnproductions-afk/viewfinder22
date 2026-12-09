// Finding and ranking things worth photographing, and parking, from OpenStreetMap.
import { overpass } from './api.js';
import { distance, bearing } from './geo.js';

/** Overpass global bounding box for a circle: much faster than around() on big areas. */
export function bboxHeader(p, radius) {
  const dLat = radius / 111320;
  const dLng = radius / (111320 * Math.cos(p.lat * Math.PI / 180));
  const f = n => n.toFixed(6);
  return `[out:json][timeout:25][bbox:${f(p.lat - dLat)},${f(p.lng - dLng)},${f(p.lat + dLat)},${f(p.lng + dLng)}]`;
}

export function subjectsQuery(p, radius) {
  const a = '';
  return `${bboxHeader(p, radius)};
(
  nwr${a}[tourism~"^(attraction|viewpoint|artwork|museum)$"];
  nwr${a}[historic~"^(castle|fort|monument|memorial|ruins|archaeological_site|church|city_gate|tower|manor|palace|building|fountain|lighthouse|bridge|aqueduct|citywalls|ship|wayside_shrine|tomb)$"];
  nwr${a}[amenity=place_of_worship][name];
  nwr${a}[building~"^(cathedral|church|chapel|castle|palace|temple|mosque|synagogue)$"][name];
  nwr${a}[man_made~"^(lighthouse|tower|windmill|watermill|bridge)$"][name];
  nwr${a}[amenity=fountain][name];
  nwr${a}[heritage][name];
  node${a}[natural~"^(peak|hill|volcano|cave_entrance|arch|rock)$"][name];
  nwr${a}[waterway=waterfall];
  nwr${a}[natural=waterfall];
  nwr${a}[man_made~"^(pier|breakwater)$"][name];
  nwr${a}[natural=beach][name];
  nwr${a}[leisure=marina][name];
);
out center tags qt 500;`;
}

export function parkingQuery(p, radius) {
  return `${bboxHeader(p, radius)};
nwr[amenity=parking];
out center tags qt 300;`;
}

const CATEGORY = {
  history: 'History',
  architecture: 'Architecture',
  art: 'Statues & art',
  nature: 'Views & nature',
};

/** Decide what a mapped feature is, for photography. Returns null to skip it. */
export function classify(tags) {
  const t = tags || {};
  const h = t.historic, tour = t.tourism, mm = t.man_made, nat = t.natural, b = t.building;
  if (t.memorial === 'plaque' || t.memorial === 'stolperstein' || h === 'memorial' && t.memorial === 'stone' && !t.name) return null;
  if (tour === 'viewpoint') return { kind: 'viewpoint', category: 'nature' };
  if (nat === 'peak' || nat === 'hill' || nat === 'volcano') return { kind: 'peak', category: 'nature' };
  if (t.waterway === 'waterfall' || nat === 'waterfall') return { kind: 'waterfall', category: 'nature' };
  if (mm === 'pier' || mm === 'breakwater' || nat === 'beach' || t.leisure === 'marina') return { kind: 'waterfront', category: 'nature' };
  if (nat === 'arch' || nat === 'rock' || nat === 'cave_entrance') return { kind: 'attraction', category: 'nature' };
  if (h === 'castle' || b === 'castle') return { kind: 'castle', category: 'history' };
  if (h === 'fort' || h === 'citywalls') return { kind: 'fort', category: 'history' };
  if (h === 'ruins' || h === 'aqueduct') return { kind: 'ruins', category: 'history' };
  if (h === 'archaeological_site') return { kind: 'archaeological', category: 'history' };
  if (h === 'city_gate') return { kind: 'gate', category: 'history' };
  if (h === 'palace' || h === 'manor' || b === 'palace') return { kind: 'palace', category: 'architecture' };
  if (b === 'cathedral' || /cathedral|katedrala|duomo|kathedrale/i.test(t.name || '')) return { kind: 'cathedral', category: 'architecture' };
  if (b === 'chapel' || /chapel|kapela|cappella|kapelle/i.test(t.name || '')) return { kind: 'chapel', category: 'architecture' };
  if (h === 'church' || b === 'church' || t.amenity === 'place_of_worship' || ['temple', 'mosque', 'synagogue'].includes(b)) return { kind: 'church', category: 'architecture' };
  if (mm === 'lighthouse' || h === 'lighthouse') return { kind: 'lighthouse', category: 'architecture' };
  if (mm === 'tower' || h === 'tower' || mm === 'windmill' || mm === 'watermill') return { kind: 'tower', category: 'architecture' };
  if (mm === 'bridge' || h === 'bridge') return { kind: 'bridge', category: 'architecture' };
  if (tour === 'artwork' && (t.artwork_type === 'statue' || t.artwork_type === 'sculpture' || t.artwork_type === 'bust')) return { kind: 'statue', category: 'art' };
  if (h === 'memorial' && (t.memorial === 'statue' || t.memorial === 'bust')) return { kind: 'statue', category: 'art' };
  if (tour === 'artwork') return { kind: 'artwork', category: 'art' };
  if (h === 'monument') return { kind: 'monument', category: 'art' };
  if (h === 'memorial') return { kind: 'memorial', category: 'art' };
  if (t.amenity === 'fountain' || h === 'fountain') return { kind: 'fountain', category: 'art' };
  if (h === 'wayside_shrine' || h === 'tomb') return { kind: 'wayside', category: 'history' };
  if (tour === 'museum') return { kind: 'museum', category: 'architecture' };
  if (h === 'building' || h === 'ship' || t.heritage) return { kind: 'building', category: 'history' };
  if (tour === 'attraction') return { kind: 'attraction', category: 'architecture' };
  return null;
}

/** Kinds that suit long exposures (water, clouds over landmarks, crowds to blur). */
export const LONG_EXPOSURE_KINDS = new Set(['waterfall', 'waterfront', 'lighthouse', 'bridge', 'fountain', 'castle', 'cathedral', 'church', 'tower', 'palace', 'monument', 'statue', 'peak', 'viewpoint']);

const KIND_SCORE = {
  castle: 34, fort: 30, waterfront: 20, viewpoint: 30, cathedral: 30, waterfall: 30, lighthouse: 28, ruins: 26, palace: 26,
  archaeological: 24, peak: 24, gate: 22, church: 20, tower: 20, bridge: 18, attraction: 18, statue: 16,
  monument: 16, chapel: 14, artwork: 12, fountain: 12, building: 12, museum: 10, memorial: 8, wayside: 5,
};

export const KIND_LABEL = {
  castle: 'Castle', fort: 'Fortress', viewpoint: 'Viewpoint', cathedral: 'Cathedral', waterfall: 'Waterfall',
  lighthouse: 'Lighthouse', ruins: 'Ruins', palace: 'Palace or manor', archaeological: 'Archaeological site',
  peak: 'Hill or peak', gate: 'City gate', church: 'Church', tower: 'Tower', bridge: 'Bridge',
  attraction: 'Attraction', statue: 'Statue', monument: 'Monument', chapel: 'Chapel', artwork: 'Public art',
  fountain: 'Fountain', building: 'Historic building', museum: 'Museum', memorial: 'Memorial', wayside: 'Shrine',
  waterfront: 'Waterfront', town: 'Town view', water: 'Still water', lines: 'Leading line', rooftop: 'Tower or rooftop',
};

/** 0–100: how likely a place is to be worth a photograph. */
export function photoScore(place) {
  const t = place.tags;
  let s = KIND_SCORE[place.kind] ?? 10;
  if (t.wikipedia || t.wikidata) s += 22;
  if (t.heritage || t['heritage:operator']) s += 10;
  if (t.tourism === 'attraction' && place.kind !== 'attraction') s += 8;
  if (t.image || t.wikimedia_commons) s += 5;
  if (t.name) s += 8; else s -= 18;
  if (t.ele && place.kind === 'peak') s += Math.min(10, parseFloat(t.ele) / 100 || 0);
  if (t.access === 'private' || t.access === 'no') s -= 20;
  return Math.max(0, Math.min(100, Math.round(s)));
}

function centre(el) {
  if (Number.isFinite(el.lat)) return { lat: el.lat, lng: el.lon };
  if (el.center) return { lat: el.center.lat, lng: el.center.lon };
  return null;
}

function displayName(t, kind) {
  return t['name:en'] && t.name && t['name:en'] !== t.name ? `${t.name} (${t['name:en']})` : (t.name || t['name:en'] || `Unnamed ${KIND_LABEL[kind]?.toLowerCase() || 'place'}`);
}

/** Turn Overpass elements into ranked, de-duplicated subjects. */
export function toSubjects(elements, origin) {
  const out = [];
  for (const el of elements) {
    const pos = centre(el);
    const c = classify(el.tags);
    if (!pos || !c) continue;
    const place = {
      id: `${el.type}/${el.id}`,
      osmUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`,
      ...pos, ...c, tags: el.tags || {},
      name: displayName(el.tags || {}, c.kind),
    };
    place.score = photoScore(place);
    place.longExposure = LONG_EXPOSURE_KINDS.has(c.kind);
    place.layers = place.longExposure ? ['long'] : [];
    place.distance = distance(origin, pos);
    place.bearing = bearing(origin, pos);
    out.push(place);
  }
  // Merge the same place mapped twice (a node and its building, for example).
  out.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const p of out) {
    const dup = kept.find(k => distance(k, p) < 90 && k.tags.name && k.tags.name === p.tags.name);
    if (!dup) kept.push(p);
  }
  return kept;
}

export async function findSubjects(origin, radius, { signal } = {}) {
  const data = await overpass(subjectsQuery(origin, radius), { signal });
  return toSubjects(data.elements, origin).filter(s => s.distance <= radius * 1.05);
}

/** Free / paid / check-on-site, from OSM fee and access tags. */
export function parkingFee(tags) {
  const t = tags || {};
  const fee = String(t.fee || t['parking:fee'] || '').toLowerCase();
  if (['private', 'no'].includes(t.access)) return 'private';
  if (fee === 'no' || fee === 'free') return 'free';
  if (fee === 'yes' || fee.startsWith('yes') || t.charge) return 'paid';
  if (fee.includes('@') || fee.includes('(')) return 'paid'; // time-limited charges
  return 'unknown';
}

export const FEE_LABEL = { free: 'Free', unknown: 'Check on site', paid: 'Paid' };

export function toParking(elements, origin) {
  const out = [];
  for (const el of elements) {
    const pos = centre(el);
    if (!pos) continue;
    const t = el.tags || {};
    const fee = parkingFee(t);
    if (fee === 'private') continue;
    const customers = t.access === 'customers' || t.access === 'permissive' && /customer/i.test(t.description || '');
    const kind = { underground: 'Underground', 'multi-storey': 'Multi-storey', street_side: 'Street-side', lane: 'Street-side', surface: 'Car park' }[t.parking] || 'Car park';
    const notes = [];
    if (customers) notes.push('customers only');
    if (t.maxstay) notes.push(`max stay ${t.maxstay}`);
    if (t.capacity) notes.push(`${t.capacity} spaces`);
    if (t.opening_hours) notes.push(`open ${t.opening_hours}`);
    if (fee === 'unknown' && (t.parking === 'underground' || t.parking === 'multi-storey')) notes.push('garages are usually paid');
    if (t.fee && fee === 'paid' && t.fee !== 'yes') notes.push(`fee: ${t.fee}`);
    out.push({
      id: `${el.type}/${el.id}`,
      osmUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`,
      ...pos, tags: t, fee, kind, customers, notes,
      name: t.name || kind,
      distance: distance(origin, pos),
    });
  }
  const rank = { free: 0, unknown: 1, paid: 2 };
  out.sort((a, b) => a.distance - b.distance);
  // Nearest free first, then check-on-site, then paid; each group by distance.
  return out.sort((a, b) => (rank[a.fee] - rank[b.fee]) || ((a.customers ? 1 : 0) - (b.customers ? 1 : 0)) || (a.distance - b.distance));
}

export async function findParking(origin, { signal } = {}) {
  let data = await overpass(parkingQuery(origin, 1500), { signal });
  let list = toParking(data.elements, origin).filter(p => p.distance <= 1500);
  if (list.filter(p => p.fee !== 'paid').length < 3) {
    data = await overpass(parkingQuery(origin, 4000), { signal });
    list = toParking(data.elements, origin).filter(p => p.distance <= 4000);
  }
  return list;
}

export const CATEGORY_LABEL = CATEGORY;
