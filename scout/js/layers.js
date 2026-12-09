// Extra photo layers: reflections, leading lines, rooftops and towers to climb,
// and hidden gems (photogenic places with few existing photos).
import { overpass, fetchJSON } from './api.js';
import { distance, bearing, compass } from './geo.js';

import { bboxHeader } from './places.js';

export function layersQuery(p, radius) {
  const a = '';
  return `${bboxHeader(p, radius)};
(
  nwr${a}[natural=water][water~"^(pond|lake|reservoir|basin|canal|harbour|lagoon|reflecting_pool|oxbow|moat)$"];
  nwr${a}[natural=water][name];
  nwr${a}[amenity=fountain][name];
  way${a}[highway=steps];
  way${a}[man_made~"^(pier|breakwater)$"];
  way${a}[highway~"^(footway|pedestrian|cycleway)$"][bridge][bridge!=no];
  way${a}[covered=arcade];
  way${a}[highway=pedestrian][name];
  way${a}[tunnel=building_passage];
  nwr${a}[man_made=tower][tower:type~"^(observation|bell_tower)$"];
  nwr${a}["tower:type"=observation];
  nwr${a}[tourism=viewpoint][building];
  nwr${a}[man_made=tower][tourism];
);
out geom qt 600;`;
}

function geomOf(el) {
  if (el.geometry) return el.geometry.map(g => ({ lat: g.lat, lng: g.lon }));
  if (Number.isFinite(el.lat)) return [{ lat: el.lat, lng: el.lon }];
  return [];
}

function centroid(pts) {
  const s = pts.reduce((a, p) => ({ lat: a.lat + p.lat, lng: a.lng + p.lng }), { lat: 0, lng: 0 });
  return { lat: s.lat / pts.length, lng: s.lng / pts.length };
}

function lengthOf(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += distance(pts[i - 1], pts[i]);
  return L;
}

/** Straightness 0–1: 1 is a perfectly straight line. */
export function straightness(pts) {
  const L = lengthOf(pts);
  return L ? distance(pts[0], pts[pts.length - 1]) / L : 0;
}

const WATER_LABEL = { pond: 'Pond', lake: 'Lake', reservoir: 'Reservoir', basin: 'Basin', canal: 'Canal', harbour: 'Harbour', lagoon: 'Lagoon', reflecting_pool: 'Reflecting pool', moat: 'Moat', oxbow: 'Oxbow lake' };

function base(el, origin, pos) {
  return {
    id: `${el.type}/${el.id}`,
    osmUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`,
    ...pos,
    tags: el.tags || {},
    distance: distance(origin, pos),
    bearing: bearing(origin, pos),
  };
}

/** Parse the layers reply into reflection, leading-line and rooftop items. */
export function toLayerItems(elements, origin) {
  const out = [];
  for (const el of elements) {
    const t = el.tags || {};
    const pts = geomOf(el);
    if (!pts.length) continue;

    if (t.natural === 'water' || t.amenity === 'fountain') {
      const pos = centroid(pts);
      const kind = t.amenity === 'fountain' ? 'fountain' : 'water';
      const label = t.amenity === 'fountain' ? 'Fountain' : WATER_LABEL[t.water] || 'Water';
      // Small, sheltered water reflects best; skip unnamed tiny basins.
      const size = pts.length > 2 ? Math.max(...pts.map(p => distance(pos, p))) * 2 : 10;
      if (!t.name && size < 25) continue;
      out.push({ ...base(el, origin, pos), kind, category: 'reflection', layers: ['reflection'], name: t.name || label, label, size, score: 20 + (t.name ? 10 : 0) + (size > 40 && size < 600 ? 8 : 0) });
      continue;
    }

    if (t['tower:type'] || t.man_made === 'tower' || (t.tourism === 'viewpoint' && t.building)) {
      const pos = centroid(pts);
      const notes = [];
      if (t.opening_hours) notes.push(`open ${t.opening_hours}`);
      if (t.fee === 'yes' || t.charge) notes.push(t.charge ? `fee ${t.charge}` : 'entry fee');
      if (t.fee === 'no') notes.push('free');
      if (t.access === 'no' || t.access === 'private') notes.push('not open to the public');
      const label = t['tower:type'] === 'bell_tower' ? 'Bell tower' : t['tower:type'] === 'observation' ? 'Observation tower' : 'Rooftop viewpoint';
      out.push({ ...base(el, origin, pos), kind: 'rooftop', category: 'rooftop', layers: ['rooftop'], name: t.name || label, label, notes, climbable: !(t.access === 'no' || t.access === 'private'), score: 22 + (t.name ? 8 : 0) + (t.tourism ? 8 : 0) });
      continue;
    }

    if (el.type === 'way' && pts.length >= 2) {
      const L = lengthOf(pts);
      const st = straightness(pts);
      const what = t.highway === 'steps' ? 'Steps' : t.man_made === 'pier' ? 'Pier' : t.man_made === 'breakwater' ? 'Breakwater'
        : t.covered === 'arcade' ? 'Arcade' : t.tunnel === 'building_passage' ? 'Passage' : t.bridge ? 'Footbridge' : 'Pedestrian street';
      const minLen = { Steps: 12, Passage: 8, Arcade: 15 }[what] || 40;
      if (L < minLen || st < 0.88) continue; // only long-enough, straight lines lead the eye
      const a = pts[0], b = pts[pts.length - 1];
      const dir = bearing(a, b);
      out.push({
        ...base(el, origin, a), kind: 'lines', category: 'lines', layers: what === 'Pier' || what === 'Breakwater' ? ['lines', 'long'] : ['lines'],
        name: t.name ? `${t.name} (${what.toLowerCase()})` : what, label: what, length: L, straightness: st,
        ends: [a, b], lineBearing: dir,
        standNote: `Stand at one end and look along it: ${compass(dir)} from this end, ${compass((dir + 180) % 360)} from the other.`,
        score: 14 + Math.min(16, L / 15) + Math.round((st - 0.88) * 80) + (t.name ? 5 : 0),
      });
    }
  }
  out.forEach(x => { x.score = Math.round(Math.max(0, Math.min(100, x.score))); });
  return out;
}

export async function findLayerItems(origin, radius, { signal } = {}) {
  const data = await overpass(layersQuery(origin, Math.min(radius, 5000)), { signal });
  const r = Math.min(radius, 5000);
  return toLayerItems(data.elements, origin).filter(x => x.distance <= r * 1.05);
}

/** Positions of geotagged Commons photos in the area, for the hidden-gem test. */
export async function photoDensity(origin, radius, { signal } = {}) {
  const r = Math.max(10, Math.min(10000, Math.round(radius)));
  const url = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*'
    + `&list=geosearch&gsnamespace=6&gscoord=${origin.lat}|${origin.lng}&gsradius=${r}&gslimit=500`;
  const data = await fetchJSON(url, { signal, timeout: 12000 });
  return (data.query?.geosearch || []).map(g => ({ lat: g.lat, lng: g.lon }));
}

const GEM_KINDS = new Set(['statue', 'chapel', 'ruins', 'fountain', 'wayside', 'building', 'viewpoint', 'waterfall', 'gate', 'tower', 'archaeological', 'monument', 'church', 'bridge', 'waterfront', 'water', 'rooftop', 'lines']);

/**
 * Mark hidden gems: places that look photogenic from their mapped data but have
 * at most one geotagged Commons photo within 80 m and no Wikipedia article.
 * Returns how many were marked.
 */
export function markHiddenGems(items, photos) {
  let n = 0;
  for (const it of items) {
    if (!GEM_KINDS.has(it.kind) || it.tags?.wikipedia || it.tags?.wikidata || !it.tags?.name) continue;
    if (it.score < 18) continue;
    const near = photos.filter(p => distance(p, it) < 80).length;
    it.photoCount = near;
    if (near <= 1) {
      it.layers = [...new Set([...(it.layers || []), 'gem'])];
      n++;
    }
  }
  return n;
}
