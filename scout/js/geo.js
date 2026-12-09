// Small geodesy helpers. Points are {lat, lng} in degrees; distances in metres.

export const EARTH_RADIUS = 6371008.8;
const rad = d => d * Math.PI / 180;
const deg = r => r * 180 / Math.PI;

export function distance(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial bearing from a to b, 0–360° clockwise from north. */
export function bearing(a, b) {
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** Point reached from p after travelling dist metres on bearing brg. */
export function destination(p, brg, dist) {
  const d = dist / EARTH_RADIUS;
  const t = rad(brg);
  const lat1 = rad(p.lat);
  const lng1 = rad(p.lng);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(t));
  const lng2 = lng1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: deg(lat2), lng: ((deg(lng2) + 540) % 360) - 180 };
}

/** Linear interpolation; accurate enough for the few-km lines used here. */
export function interpolate(a, b, t) {
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
}

/** Smallest signed difference between two angles, in degrees (-180..180). */
export function angleDiff(a, b) {
  return ((a - b + 540) % 360) - 180;
}

const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export function compass(brg) {
  return POINTS[Math.round(((brg % 360) + 360) % 360 / 22.5) % 16];
}

export function formatDistance(m) {
  if (!Number.isFinite(m)) return '';
  if (m < 950) return `${Math.round(m / 10) * 10 || Math.round(m)} m`;
  return `${(m / 1000).toFixed(m < 9500 ? 1 : 0)} km`;
}

/** Closest point on segment a–b to p, using a local flat projection. */
export function closestOnSegment(p, a, b) {
  const k = Math.cos(rad(p.lat));
  const ax = (a.lng - p.lng) * k, ay = a.lat - p.lat;
  const bx = (b.lng - p.lng) * k, by = b.lat - p.lat;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? -(ax * dx + ay * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const point = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
  return { point, dist: distance(p, point) };
}

/** Closest point on a polyline (array of {lat,lng}). */
export function closestOnLine(p, line) {
  let best = null;
  for (let i = 0; i < line.length - 1; i++) {
    const c = closestOnSegment(p, line[i], line[i + 1]);
    if (!best || c.dist < best.dist) best = c;
  }
  if (!best && line.length === 1) best = { point: line[0], dist: distance(p, line[0]) };
  return best;
}

export function formatCoord(p) {
  return `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`;
}
