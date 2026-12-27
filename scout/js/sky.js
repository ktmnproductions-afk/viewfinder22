// Where the sun, moon and Milky Way are, accurately enough to line them up with a church tower.
//
// The sun and moon discs are only half a degree wide, so the short formulas in sun.js (fine for
// golden hour) are not enough here. These follow Jean Meeus, "Astronomical Algorithms" (chapters
// 12, 13, 21, 25, 47, 48) with the largest terms kept, and are tested against the
// astronomy-engine library: within 0.03° for the sun and moon and 0.1° for the galactic centre.
//
// Every position is what a person at that spot sees: azimuth clockwise from north, and
// altitude with the moon's parallax and the bending of light by the air included.

const RAD = Math.PI / 180;
const sin = d => Math.sin(d * RAD);
const cos = d => Math.cos(d * RAD);
const mod360 = d => ((d % 360) + 360) % 360;
const DELTA_T_DAYS = 70 / 86400; // clock time to dynamical time, good for the 2020s–2030s

/** Days since J2000 (UT). */
const daysOf = t => +t / 86400000 + 2440587.5 - 2451545;

function obliquity(T) { return 23.439291 - 0.0130042 * T; }

function toEquatorial(lon, lat, eps) {
  return {
    ra: mod360(Math.atan2(sin(lon) * cos(eps) - Math.tan(lat * RAD) * sin(eps), cos(lon)) / RAD),
    dec: Math.asin(sin(lat) * cos(eps) + cos(lat) * sin(eps) * sin(lon)) / RAD,
  };
}

const siderealDeg = d => mod360(280.46061837 + 360.98564736629 * d);

/** Bending of light by the air, in degrees, for a true altitude (Saemundsson). */
export function refraction(alt) {
  if (alt < -2) return 0;
  const h = Math.max(alt, -1);
  return 1.02 / 60 / Math.tan((h + 10.3 / (h + 5.11)) * RAD) * (alt < -1 ? 2 + alt : 1);
}

/** Azimuth and altitude from right ascension and declination. `parallax` in degrees. */
function toHorizontal(eq, d, lat, lng, parallax = 0) {
  const H = siderealDeg(d) + lng - eq.ra;
  let alt = Math.asin(Math.max(-1, Math.min(1, sin(lat) * sin(eq.dec) + cos(lat) * cos(eq.dec) * cos(H)))) / RAD;
  const azimuth = mod360(Math.atan2(sin(H), cos(H) * sin(lat) - Math.tan(eq.dec * RAD) * cos(lat)) / RAD + 180);
  if (parallax) alt -= Math.asin(Math.sin(parallax * RAD) * cos(alt)) / RAD;
  return { azimuth, altitude: alt + refraction(alt) };
}

function sunEcliptic(T) {
  const M = 357.52911 + 35999.05029 * T;
  const C = (1.914602 - 0.004817 * T) * sin(M) + (0.019993 - 0.000101 * T) * sin(2 * M) + 0.000289 * sin(3 * M);
  const omega = 125.04 - 1934.136 * T;
  const e = 0.016708634 - 0.000042037 * T;
  return {
    lon: mod360(280.46646 + 36000.76983 * T + C - 0.00569 - 0.00478 * sin(omega)),
    dist: 149597870.7 * 1.000001018 * (1 - e * e) / (1 + e * cos(M + C)),
  };
}

// D, M, M', F, longitude term (1e-6 deg), distance term (1e-3 km)
const MOON_LR = [
  [0, 0, 1, 0, 6288774, -20905355], [2, 0, -1, 0, 1274027, -3699111], [2, 0, 0, 0, 658314, -2955968],
  [0, 0, 2, 0, 213618, -569925], [0, 1, 0, 0, -185116, 48888], [0, 0, 0, 2, -114332, -3149],
  [2, 0, -2, 0, 58793, 246158], [2, -1, -1, 0, 57066, -152138], [2, 0, 1, 0, 53322, -170733],
  [2, -1, 0, 0, 45758, -204586], [0, 1, -1, 0, -40923, -129620], [1, 0, 0, 0, -34720, 108743],
  [0, 1, 1, 0, -30383, 104755], [2, 0, 0, -2, 15327, 10321], [0, 0, 1, 2, -12528, 0],
  [0, 0, 1, -2, 10980, 79661], [4, 0, -1, 0, 10675, -34782], [0, 0, 3, 0, 10034, -23210],
  [4, 0, -2, 0, 8548, -21636], [2, 1, -1, 0, -7888, 24208], [2, 1, 0, 0, -6766, 30824],
  [1, 0, -1, 0, -5163, -8379], [1, 1, 0, 0, 4987, -16675], [2, -1, 1, 0, 4036, -12831],
  [2, 0, 2, 0, 3994, -10445], [4, 0, 0, 0, 3861, -11650], [2, 0, -3, 0, 3665, 14403],
];
const MOON_B = [
  [0, 0, 0, 1, 5128122], [0, 0, 1, 1, 280602], [0, 0, 1, -1, 277693], [2, 0, 0, -1, 173237],
  [2, 0, -1, 1, 55413], [2, 0, -1, -1, 46271], [2, 0, 0, 1, 32573], [0, 0, 2, 1, 17198],
  [2, 0, 1, -1, 9266], [0, 0, 2, -1, 8822], [2, -1, 0, -1, 8216], [2, 0, -2, -1, 4324], [2, 0, 1, 1, 4200],
];

function moonEcliptic(T) {
  const L = 218.3164477 + 481267.88123421 * T;
  const D = (297.8501921 + 445267.1114034 * T) * RAD;
  const M = (357.5291092 + 35999.0502909 * T) * RAD;
  const N = (134.9633964 + 477198.8675055 * T) * RAD;
  const F = (93.272095 + 483202.0175233 * T) * RAD;
  let l = 0, r = 0, b = 0;
  for (const [d, m, n, f, cl, cr] of MOON_LR) {
    const a = d * D + m * M + n * N + f * F;
    l += cl * Math.sin(a);
    r += cr * Math.cos(a);
  }
  for (const [d, m, n, f, cb] of MOON_B) b += cb * Math.sin(d * D + m * M + n * N + f * F);
  // Venus, Jupiter and flattening terms, plus nutation in longitude.
  l += 3958 * sin(119.75 + 131.849 * T) + 1962 * Math.sin(L * RAD - F);
  b += -2235 * sin(L);
  return { lon: mod360(L + l / 1e6 - 0.00478 * sin(125.04 - 1934.136 * T)), lat: b / 1e6, dist: 385000.56 + r / 1000 };
}

/** Sun: { azimuth, altitude, radius } in degrees. */
export function sunAt(t, lat, lng) {
  const d = daysOf(t), T = (d + DELTA_T_DAYS) / 36525;
  const s = sunEcliptic(T);
  return { ...toHorizontal(toEquatorial(s.lon, 0, obliquity(T)), d, lat, lng), radius: Math.asin(696000 / s.dist) / RAD };
}

/** Moon: { azimuth, altitude, radius, fraction (0–1 lit), waxing, distance (km) }. */
export function moonAt(t, lat, lng) {
  const d = daysOf(t), T = (d + DELTA_T_DAYS) / 36525;
  const m = moonEcliptic(T), s = sunEcliptic(T);
  const elong = Math.acos(cos(m.lat) * cos(m.lon - s.lon));
  const phase = Math.atan2(s.dist * Math.sin(elong), m.dist - s.dist * Math.cos(elong));
  return {
    ...toHorizontal(toEquatorial(m.lon, m.lat, obliquity(T)), d, lat, lng, Math.asin(6378.14 / m.dist) / RAD),
    radius: Math.asin(1737.4 / m.dist) / RAD,
    fraction: (1 + Math.cos(phase)) / 2,
    waxing: mod360(m.lon - s.lon) < 180,
    distance: m.dist,
  };
}

/** Star position for the date from its J2000 position (precession, Meeus 21, short form). */
function precess(ra, dec, d) {
  const years = d / 365.25;
  return {
    ra: ra + years * (3.075 + 1.336 * sin(ra) * Math.tan(dec * RAD)) * 15 / 3600,
    dec: dec + years * 20.043 * cos(ra) / 3600,
  };
}

/** A point of the Milky Way by galactic longitude and latitude; (0, 0) is its core. */
export function galacticAt(t, lat, lng, l = 0, b = 0) {
  const d = daysOf(t);
  const dl = 122.93192 - l;
  const dec = Math.asin(sin(b) * sin(27.12825) + cos(b) * cos(27.12825) * cos(dl)) / RAD;
  const ra = mod360(192.85948 + Math.atan2(cos(b) * sin(dl), sin(b) * cos(27.12825) - cos(b) * sin(27.12825) * cos(dl)) / RAD);
  return toHorizontal(precess(ra, dec, d), d, lat, lng);
}

/** The bright core (galactic centre, in Sagittarius). */
export const coreAt = (t, lat, lng) => galacticAt(t, lat, lng, 0, 0);

/** "Full moon", "Waxing crescent"… */
export function phaseName(fraction, waxing) {
  if (fraction > 0.97) return 'Full moon';
  if (fraction < 0.02) return 'New moon';
  if (fraction > 0.56) return waxing ? 'Waxing gibbous' : 'Waning gibbous';
  if (fraction >= 0.44) return waxing ? 'First quarter' : 'Last quarter';
  return waxing ? 'Waxing crescent' : 'Waning crescent';
}

/** Light in the sky by the sun's altitude. */
export function skyLight(sunAlt) {
  if (sunAlt > 6) return { id: 'day', label: 'daylight' };
  if (sunAlt > -0.8) return { id: 'gold', label: 'golden light' };
  if (sunAlt > -7) return { id: 'blue', label: 'blue hour' };
  if (sunAlt > -15) return { id: 'dusk', label: 'late twilight' };
  return { id: 'night', label: 'dark sky' };
}
