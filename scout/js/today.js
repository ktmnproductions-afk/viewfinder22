// "Shoot today": which spots around the pin suit the light and weather of the
// next few hours, what to shoot there, and why.
//
// 1. The day is cut into shooting windows: sunrise, daytime, sunset, blue hour.
// 2. The forecast is read per cloud layer, here and along the line toward the
//    sun. Mid and high cloud over the place catches colour; low cloud between
//    you and the sun blocks it. (Rule of thumb published by Alpenglow and
//    Sunsethue: 30–70% mid and high cloud with a clear horizon is best.)
// 3. Each kind of photo (coloured sky, golden light, lights at blue hour, long
//    exposure, reflection, mist…) has its own weather needs, and each kind of
//    spot suits some of them. The best match gives the spot its score.
// The scores are estimates from a forecast, not measurements.
import { destination, bearing, compass, angleDiff } from './geo.js';
import { sunTimes, sunPosition } from './sun.js';

const MIN = 60000;
const HOUR = 3600000;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const known = x => Number.isFinite(x);
const or = (x, fallback) => known(x) ? x : fallback;

/** Straight lines between [x, y] points. */
export function curve(x, points) {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i], [x0, y0] = points[i - 1];
    if (x <= x1) return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
  }
  return points[points.length - 1][1];
}

export const BANDS = [[75, 'Great'], [55, 'Good'], [35, 'Fair'], [0, 'Poor']];
export const bandOf = score => BANDS.find(([min]) => score >= min)[1];

// ---------- Shooting windows ----------

const WINDOW_LABEL = { sunrise: 'Sunrise', day: 'Daytime', sunset: 'Sunset', blue: 'Blue hour' };

/** The shooting windows of one day. `noon` is local noon there. */
export function dayWindows(noon, p) {
  const t = sunTimes(noon, p.lat, p.lng);
  const out = [];
  const add = (id, start, end, key) => { if (start && end && end - start > 5 * MIN) out.push({ id, label: WINDOW_LABEL[id], start, end, key, noon }); };
  add('sunrise', t.blueMorningStart || t.sunrise, t.goldenMorningEnd || (t.sunrise && new Date(+t.sunrise + HOUR)), t.sunrise);
  const dayStart = t.goldenMorningEnd || t.sunrise, dayEnd = t.goldenEveningStart || t.sunset;
  add('day', dayStart, dayEnd, t.solarNoon);
  add('sunset', t.goldenEveningStart || (t.sunset && new Date(t.sunset - HOUR)), t.sunset && new Date(+t.sunset + 10 * MIN), t.sunset);
  add('blue', t.sunset, t.blueEveningEnd, t.sunset && t.blueEveningEnd && new Date((+t.sunset + +t.blueEveningEnd) / 2 + 2 * MIN));
  return out;
}

/**
 * The windows worth showing. For today: what is left of it, then tomorrow's,
 * four in all. For another date: that day's four.
 */
export function upcomingWindows(noon, p, now = new Date()) {
  const isToday = Math.abs(now - noon) < 12 * HOUR;
  if (!isToday) return dayWindows(noon, p).map(w => ({ ...w, day: 'date' }));
  const today = dayWindows(noon, p).filter(w => w.end - now > 10 * MIN)
    .map(w => ({ ...w, day: 'today', start: w.start < now ? now : w.start, key: w.id === 'day' && w.key < now ? now : w.key }));
  const next = dayWindows(new Date(+noon + 24 * HOUR), p).map(w => ({ ...w, day: 'tomorrow' }));
  return [...today, ...next].slice(0, 4);
}

// ---------- Forecast ----------

// Sunlight that colours a cloud at sunset has skimmed the ground up to a few
// hundred km further on, so the cloud there matters as much as the cloud here.
export const PATH_KM = [40, 120, 220];

/** Points to ask the forecast for: the pin, then the way toward sunrise and sunset. */
export function forecastPoints(noon, p) {
  const t = sunTimes(noon, p.lat, p.lng);
  const pts = [{ ...p, role: 'here' }];
  for (const [role, d] of [['sunrise', t.sunrise], ['sunset', t.sunset]]) {
    if (!d) continue;
    const az = sunPosition(d, p.lat, p.lng).azimuth;
    for (const km of PATH_KM) pts.push({ ...destination(p, az, km * 1000), role, km });
  }
  return pts;
}

/** Forecast values at a moment, between the two nearest hours. Null outside the forecast. */
export function valuesAt(place, date) {
  const h = place?.hourly;
  if (!h?.time?.length || !date) return null;
  const t = date / 1000;
  const i = h.time.findIndex((x, k) => x <= t && t < x + 3600 && k < h.time.length);
  if (i < 0) return null;
  const f = (t - h.time[i]) / 3600;
  const at = key => {
    const a = h[key]?.[i], b = h[key]?.[i + 1];
    return known(a) ? (known(b) ? a + (b - a) * f : a) : null;
  };
  // Rain is given for the hour before each time, so this hour's is the next value.
  const ahead = key => h[key]?.[i + 1] ?? h[key]?.[i] ?? null;
  const before = [0, 1, 2].map(k => h.precipitation?.[i - k]).filter(known);
  return {
    low: at('cloud_cover_low'), mid: at('cloud_cover_mid'), high: at('cloud_cover_high'), cloud: at('cloud_cover'),
    rainProb: ahead('precipitation_probability'), rain: ahead('precipitation'),
    rainBefore: before.length ? before.reduce((s, x) => s + x, 0) : null,
    wind: at('wind_speed_10m'), gust: ahead('wind_gusts_10m'), windAloft: at('wind_speed_850hPa'),
    humidity: at('relative_humidity_2m'), temp: at('temperature_2m'), dew: at('dew_point_2m'), visibility: at('visibility'),
  };
}

/** Share of the sun's path that low (and partly mid) cloud blocks, 0–1. Null when unknown. */
export function blockedToward(path) {
  const list = path.filter(v => v && known(v.low));
  if (!list.length) return null;
  return list.reduce((s, v) => s + clamp((v.low + 0.35 * or(v.mid, 0)) / 100), 0) / list.length;
}

/** 0–1: chance of a colourful sky at sunrise or sunset. */
export function skyColour(v, blocked) {
  if (!v || !known(v.low)) return null;
  const canvas = Math.min(100, or(v.high, 0) + 0.85 * or(v.mid, 0));
  const catches = curve(canvas, [[0, 0.3], [15, 0.6], [30, 0.95], [50, 1], [70, 0.95], [100, 0.55]]);
  const thick = curve(or(v.mid, 0), [[75, 1], [100, 0.6]]); // a solid mid-level deck turns grey, not red
  const open = curve(or(blocked, v.low / 100), [[0, 1], [0.2, 0.9], [0.5, 0.5], [0.8, 0.12], [1, 0]]);
  const overhead = curve(v.low, [[0, 1], [25, 0.95], [50, 0.7], [80, 0.25], [100, 0.05]]);
  const haze = curve(or(v.humidity, 60), [[75, 1], [95, 0.85]]);
  return clamp(catches * thick * open * overhead * haze);
}

/** 0–1: how much direct, warm sun reaches the ground with the sun low. */
export function directSun(v, blocked) {
  if (!v || !known(v.low)) return null;
  const open = curve(or(blocked, 0), [[0, 1], [0.3, 0.75], [0.6, 0.3], [1, 0]]);
  return clamp(open * (1 - v.low / 100) * (1 - 0.7 * or(v.mid, 0) / 100) * (1 - 0.3 * or(v.high, 0) / 100));
}

/** Everything the scoring needs about one window. `wx` may be null (no forecast). */
export function conditions(win, points, wx) {
  const place = role => points.map((p, i) => ({ p, f: wx?.[i] })).filter(x => x.p.role === role);
  const here = wx?.[0];
  let when = win.key;
  if (win.id === 'day' && here) {
    // The driest hour of the day, then the calmest.
    let best = null;
    for (let t = +win.start; t <= +win.end; t += HOUR) {
      const v = valuesAt(here, new Date(t));
      if (!v) continue;
      const cost = or(v.rainProb, 0) + or(v.gust, 0) * 0.5 + Math.abs(t - win.key) / HOUR;
      if (!best || cost < best.cost) best = { t, cost };
    }
    if (best) when = new Date(best.t);
  }
  const v = valuesAt(here, when);
  const side = win.id === 'sunrise' ? 'sunrise' : 'sunset';
  const blocked = win.id === 'day' || !v ? null : blockedToward(place(side).map(x => valuesAt(x.f, when)));
  return { win, when, v, blocked, colour: skyColour(v, blocked), direct: directSun(v, blocked) };
}

// ---------- Kinds of photo ----------

const pct = x => `${Math.round(x)}%`;
const kmh = x => `${Math.round(x)} km/h`;
const steady = c => c.v ? curve(or(c.v.gust, or(c.v.wind, 10) * 1.5), [[25, 1], [45, 0.75], [65, 0.4], [90, 0.15]]) : 1; // tripod
const dry = c => c.v ? curve(or(c.v.rainProb, 0), [[30, 1], [60, 0.75], [90, 0.45]]) : 1;
const horizonText = b => b == null ? '' : b < 0.25 ? 'horizon clear toward the sun' : b < 0.55 ? 'some cloud toward the sun' : 'cloud blocks the sun’s path';
const skyText = v => {
  const upper = Math.max(or(v.high, 0), or(v.mid, 0));
  if (v.low > 70) return `low cloud ${pct(v.low)}`;
  if (upper < 12) return v.low < 15 ? 'clear sky' : `few clouds, ${pct(v.low)} low`;
  return or(v.high, 0) >= or(v.mid, 0) ? `high cloud ${pct(v.high)}` : `mid cloud ${pct(v.mid)}`;
};

/**
 * suits: how well each kind of spot works for this photo (0–1).
 * fit(c): how well the weather works for it (0–1); without a forecast, `plain`.
 */
export const SHOTS = [
  {
    id: 'colour', title: { sunrise: 'Colour in the sunrise sky', sunset: 'Colour in the sunset sky' }, icon: 'colour', windows: ['sunrise', 'sunset'], plain: 0.6, faces: 'sun',
    suits: { viewpoint: 1, waterfront: 1, lighthouse: 1, peak: 0.95, water: 0.95, castle: 0.9, townview: 0.9, rooftop: 0.9, ruins: 0.85, fort: 0.85, bridge: 0.85, lines: 0.6, cathedral: 0.7, church: 0.7, tower: 0.75, chapel: 0.7, monument: 0.6, statue: 0.55, palace: 0.5 },
    fit: c => c.colour,
    why: c => [skyText(c.v), horizonText(c.blocked)],
    how: 'Put the subject against the sky as a dark shape and expose for the sky. Stay 20 minutes after the sun is gone: colour often peaks then.',
  },
  {
    id: 'golden', title: 'Golden light on it', icon: 'golden', windows: ['sunrise', 'sunset'], plain: 0.6, faces: 'side', needsSun: true,
    suits: { castle: 1, fort: 0.95, palace: 1, cathedral: 1, church: 0.95, townview: 1, ruins: 0.95, tower: 0.85, gate: 0.85, chapel: 0.85, building: 0.8, statue: 0.8, monument: 0.8, archaeological: 0.85, viewpoint: 0.75, peak: 0.75, bridge: 0.8, museum: 0.6, attraction: 0.7, lighthouse: 0.9, artwork: 0.6, waterfront: 0.65 },
    fit: c => c.direct == null ? null : 0.95 * c.direct,
    why: c => [c.direct > 0.6 ? 'direct low sun expected' : c.direct > 0.3 ? 'sun likely comes and goes' : 'little direct sun', skyText(c.v)],
    how: 'Stand so the sun comes from your side: low side light brings out stone and texture.',
  },
  {
    id: 'lights', title: 'City lights against a blue sky', icon: 'blue', windows: ['blue'], plain: 0.75, tripod: true,
    suits: { townview: 1, bridge: 1, castle: 0.95, cathedral: 0.95, palace: 0.9, church: 0.85, tower: 0.85, lighthouse: 0.95, rooftop: 0.95, viewpoint: 0.85, fountain: 0.85, gate: 0.8, monument: 0.75, statue: 0.65, lines: 0.65, building: 0.6, fort: 0.75, waterfront: 0.8 },
    fit: c => curve(or(c.v.cloud, 50), [[0, 0.82], [40, 0.86], [80, 0.7], [100, 0.55]]),
    why: c => [c.v.cloud > 85 ? 'overcast, so a flatter blue' : 'enough open sky for deep blue', or(c.v.wind, 0) < 20 ? 'calm enough for a tripod' : `wind ${kmh(c.v.wind)}`],
    how: 'Tripod, f/8, ISO 100, 5–30 s and no ND filter. Best when the sky and the lamps are equally bright.',
  },
  {
    id: 'silk', title: 'Long exposure: smooth water', icon: 'long', windows: ['sunrise', 'day', 'sunset', 'blue'], plain: 0.65, tripod: true,
    suits: { waterfall: 1, waterfront: 1, lighthouse: 0.95, pier: 1 },
    fit: c => {
      const soft = c.win.id === 'day' ? curve(or(c.v.cloud, 50), [[0, 0.5], [60, 0.75], [90, 0.82], [100, 0.78]]) : 0.78;
      return Math.max(soft, c.colour != null && c.win.id !== 'blue' ? 0.45 + 0.5 * c.colour : 0);
    },
    why: c => [c.win.id === 'day' ? (c.v.cloud > 70 ? 'soft cloud keeps highlights in check' : 'bright, so use a strong ND') : 'low light makes long shutter times easy', or(c.v.wind, 0) < 20 ? 'calm enough for a tripod' : `wind ${kmh(c.v.wind)}, shield the tripod`],
    how: '', nd: { day: 'ND1000', sunrise: 'ND64', sunset: 'ND64', blue: 'No ND needed' },
  },
  {
    id: 'streaks', title: 'Long exposure: clouds streaking past', icon: 'long', windows: ['day', 'sunset', 'sunrise'], plain: 0.4, tripod: true,
    suits: { castle: 1, tower: 1, church: 0.95, cathedral: 0.95, lighthouse: 1, fort: 0.9, peak: 0.85, monument: 0.85, ruins: 0.9, bridge: 0.8, chapel: 0.85, palace: 0.75, townview: 0.75, viewpoint: 0.75 },
    fit: c => curve(or(c.v.cloud, 0), [[10, 0.05], [30, 0.7], [50, 1], [70, 0.85], [90, 0.3], [100, 0.1]])
      * curve(or(c.v.windAloft, 20), [[5, 0.35], [20, 0.75], [35, 1], [80, 1]]) * (c.win.id === 'day' ? 0.92 : 0.74 * (1 - 0.35 * or(c.blocked, 0))), // colour or golden light beats it at sunset
    why: c => [`${c.v.cloud > 80 ? 'solid' : c.v.cloud < 20 ? 'little' : 'broken'} cloud, ${pct(or(c.v.cloud, 0))}`, known(c.v.windAloft) ? `clouds move at about ${kmh(c.v.windAloft)}` : ''],
    how: 'Aim so the clouds come toward you or go straight away, 1–4 minutes at f/8–f/11.', nd: { day: 'ND1000', sunrise: 'ND64', sunset: 'ND64' },
  },
  {
    id: 'mirror', title: 'Mirror reflection', icon: 'reflection', windows: ['sunrise', 'day', 'sunset', 'blue'], plain: 0.4,
    suits: { water: 1, fountain: 0.55 },
    fit: c => curve(or(c.v.wind, 15), [[3, 0.95], [8, 0.8], [14, 0.4], [22, 0.1]]) * (c.win.id === 'day' ? 0.75 : 0.85 + 0.15 * or(c.colour, 0.5)),
    why: c => [`wind ${kmh(or(c.v.wind, 0))}${c.v.wind < 8 ? ', so still water' : ', so ripples'}`, skyText(c.v)],
    how: 'Get the camera low, close to the water. If it ripples, an ND64 and 10–30 s smooths it.',
  },
  {
    id: 'mist', title: 'Mist and fog', icon: 'mist', windows: ['sunrise', 'day', 'blue'], plain: 0,
    suits: { viewpoint: 1, peak: 1, townview: 1, bridge: 0.9, church: 0.85, chapel: 0.85, castle: 0.95, ruins: 0.95, water: 0.9, lines: 0.6, tower: 0.7 },
    fit: c => {
      if (known(c.v.visibility) && c.v.visibility < 2000) return 0.9;
      if (!known(c.v.temp) || !known(c.v.dew)) return 0;
      return curve(c.v.temp - c.v.dew, [[0.5, 0.75], [1.5, 0.45], [3, 0]]) * curve(or(c.v.wind, 10), [[6, 1], [14, 0.2], [20, 0]]);
    },
    why: c => [known(c.v.visibility) && c.v.visibility < 2000 ? `visibility down to ${Math.max(0.1, c.v.visibility / 1000).toFixed(1)} km` : 'air close to its dew point', 'little wind'],
    how: 'Layers and lone shapes work best. From high ground you may look down on it. Add +⅔ EV so the mist stays white.',
  },
  {
    id: 'soft', title: 'Soft light for detail', icon: 'soft', windows: ['day'], plain: 0.45,
    suits: { statue: 1, waterfall: 0.8, artwork: 1, fountain: 0.85, gate: 0.8, memorial: 0.75, wayside: 0.8, chapel: 0.75, building: 0.7, monument: 0.75, archaeological: 0.75, museum: 0.6, church: 0.6, palace: 0.6, lines: 0.6, attraction: 0.6 },
    fit: c => curve(or(c.v.cloud, 50), [[20, 0.25], [60, 0.55], [85, 0.72], [100, 0.7]]),
    why: c => [c.v.cloud > 70 ? `overcast ${pct(c.v.cloud)}: no hard shadows` : `cloud ${pct(or(c.v.cloud, 0))}: look for open shade`],
    how: 'Keep the white sky out of the frame and go close: carving, doors and faces look their best in flat light.',
  },
  {
    id: 'wet', title: 'Reflections on wet streets', icon: 'wet', windows: ['blue', 'day'], plain: 0, rainOk: true,
    suits: { lines: 1, cathedral: 0.75, church: 0.7, gate: 0.85, palace: 0.75, monument: 0.75, tower: 0.7, fountain: 0.7, building: 0.7, statue: 0.6 },
    fit: c => clamp(or(c.v.rainBefore, 0) / 1.5) * curve(or(c.v.rainProb, 0), [[30, 0.95], [70, 0.7], [100, 0.4]]) * (c.win.id === 'blue' ? 0.95 : 0.6),
    why: c => [`${or(c.v.rainBefore, 0).toFixed(1)} mm of rain in the 3 hours before`, or(c.v.rainProb, 0) < 40 ? 'drying up by then' : `${pct(c.v.rainProb)} chance of more`],
    how: 'Hold the camera just above a puddle or wet paving and let the lamps mirror in it.',
  },
];

/** The spot type used for matching: a pier is a leading line and a water spot. */
const suitOf = (shot, spot) => Math.max(shot.suits[spot.kind] || 0, spot.water ? shot.suits.pier || 0 : 0) * (spot.open ?? 1);

// Cisterns, tanks and reservoirs are mapped as water, but are often covered,
// fenced or tiny: they must not win a mirror reflection from a real pond.
const CISTERN = /\b(cistern|cisterna|citerne|zisterne|sterna|gusterna|gustirna|reservoir|vodosprema)\b/i;
export function openWater(s) {
  if (s.kind !== 'water') return 1;
  const t = s.tags || {};
  if (CISTERN.test(` ${t.name || ''} `.replace(/š/gi, 's')) || t.covered === 'yes' || t.water === 'basin' || (t.water === 'reservoir' && !t.name)) return 0.4;
  return known(s.size) && s.size < 20 ? 0.5 : 1;
}

// ---------- Hills between the spot and the sun ----------

/** Angle (degrees) of the skyline above level, seen from `p` toward `azimuth`. */
export function skylineAngle(dem, p, azimuth, maxDist = 25000) {
  const eye = dem.elevation(p) + 2;
  if (!known(eye)) return null;
  let worst = 0;
  for (let d = 250; d <= maxDist; d *= 1.045) {
    const e = dem.elevation(destination(p, azimuth, d));
    if (!known(e)) continue;
    const drop = d * d / (2 * 6371008.8 * 4 / 3);
    worst = Math.max(worst, Math.atan2(e - drop - eye, d) * 180 / Math.PI);
  }
  return worst;
}

/** When the sun really leaves (sunset) or reaches (sunrise) a spot, with the hills in the way. */
export function sunAtSpot(dem, p, win) {
  if (!dem || !['sunrise', 'sunset'].includes(win.id)) return null;
  const dir = win.id === 'sunset' ? -1 : 1;
  for (let m = 0; m <= 180; m += 3) {
    const t = new Date(+win.key + dir * m * MIN);
    const s = sunPosition(t, p.lat, p.lng);
    const sky = skylineAngle(dem, p, s.azimuth);
    if (sky == null) return null;
    if (s.altitude + 0.85 > sky) return { time: t, minutes: m, angle: sky };
  }
  return { time: null, minutes: 180, angle: null };
}

// ---------- Putting it together ----------

/** Spots worth ranking: the subjects found, plus the camera positions with a view onto the place. */
export function spotsFrom(subjects, views, pin, placeName) {
  const out = [];
  for (const s of subjects) {
    if (s.tags?.access === 'private' || s.tags?.access === 'no' || s.climbable === false) continue;
    out.push({ id: s.id, type: 'subject', kind: s.kind, category: s.category, name: s.name, lat: s.lat, lng: s.lng, distance: s.distance, bearing: s.bearing, quality: clamp(s.score / 75) * (s.tags?.name ? 1 : 0.4), gem: !!s.layers?.includes('gem'), open: openWater(s), water: s.kind === 'lines' && !!s.layers?.includes('long'), lineBearing: s.lineBearing, ref: s });
  }
  views.forEach((v, i) => {
    if (v.los?.status === 'blocked') return;
    out.push({ id: `view-${i}`, type: 'view', index: i, kind: 'townview', category: 'camera', name: `${placeName || 'The place'} seen from ${v.near || v.name || v.spotLabel.toLowerCase()}`, lat: v.lat, lng: v.lng, distance: v.distance, bearing: v.fromTarget, quality: v.wide === 'whole' ? 0.95 : 0.8, viewBearing: v.viewBearing, lightAt: pin, focal: v.lens?.focal, ref: v });
  });
  return out;
}

function stance(shot, spot, az) {
  if (az == null || !shot.faces) return { text: '', factor: 1 };
  if (known(spot.viewBearing)) {
    // A fixed camera position: does it look the right way for this light?
    const off = Math.abs(angleDiff(spot.viewBearing, az));
    if (shot.faces === 'sun') return { text: `Looking ${compass(spot.viewBearing)}`, factor: curve(off, [[30, 1], [60, 0.8], [100, 0.45], [180, 0.4]]) };
    return { text: `Looking ${compass(spot.viewBearing)}`, factor: curve(off, [[30, 0.3], [70, 0.9], [100, 1], [180, 0.9]]) };
  }
  if (shot.faces === 'sun') {
    if (['viewpoint', 'peak', 'rooftop', 'waterfront', 'water'].includes(spot.kind)) return { text: `Look ${compass(az)}`, factor: 1 };
    if (known(spot.lineBearing)) {
      const off = Math.min(Math.abs(angleDiff(spot.lineBearing, az)), Math.abs(angleDiff(spot.lineBearing + 180, az)));
      return { text: off < 35 ? `It points toward the sun (${compass(az)})` : `Look ${compass(az)}`, factor: off < 35 ? 1.25 : 0.9 };
    }
    return { text: `Stand ${compass(az + 180)} of it, look ${compass(az)}`, factor: 1 };
  }
  return { text: `Stand ${compass(az + 90)} or ${compass(az - 90)} of it`, factor: 1 };
}

/** The best photo at one spot in one window, or null when nothing fits. */
export function bestShot(spot, c, { dem = null, radius = 2000 } = {}) {
  const { win } = c;
  const lowSun = win.id === 'sunrise' || win.id === 'sunset';
  const az = lowSun ? sunPosition(win.key, spot.lat, spot.lng).azimuth : null;
  const sun = lowSun ? sunAtSpot(dem, spot.lightAt || spot, win) : null;
  let best = null;
  for (const shot of SHOTS) {
    if (!shot.windows.includes(win.id)) continue;
    const suit = suitOf(shot, spot);
    if (!suit) continue;
    const st = stance(shot, spot, az);
    let fit = c.v ? shot.fit(c) : shot.plain;
    if (fit == null) fit = shot.plain;
    fit *= st.factor;
    if (!shot.rainOk) fit *= dry(c);
    if (shot.tripod) fit *= steady(c);
    if (sun && shot.needsSun) fit *= curve(sun.minutes, [[20, 1], [60, 0.7], [120, 0.2]]);
    if (sun && shot.id === 'colour' && spot.type === 'subject') fit *= curve(or(sun.angle, 15), [[2, 1], [8, 0.8], [15, 0.55]]);
    fit = clamp(fit);
    const score = 100 * clamp(fit * suit * (0.72 + 0.28 * spot.quality) + (spot.gem ? 0.02 : 0) - 0.04 * clamp(spot.distance / Math.max(radius, 1)));
    if (!best || score > best.score) best = { shot, score, st, sun };
  }
  if (!best) return null;
  const { shot, st, sun: s } = best;
  // When to press the shutter: golden light ends when the hills take the sun.
  let at = win.id === 'day' ? c.when : win.key;
  if (shot.needsSun) at = new Date(+(s?.time || win.key) + (win.id === 'sunset' ? -20 : 15) * MIN);
  const notes = [];
  if (s?.minutes >= 9) notes.push(s.time
    ? { type: win.id === 'sunset' ? 'sunGone' : 'sunLate', time: s.time }
    : { type: 'noSun' });
  if (c.v) {
    if (!shot.rainOk && c.v.rainProb >= 40) notes.push({ type: 'rain', value: Math.round(c.v.rainProb) });
    if (shot.tripod && c.v.gust >= 40) notes.push({ type: 'gust', value: Math.round(c.v.gust) });
  }
  return {
    spot, score: Math.round(best.score), shotId: shot.id, icon: shot.icon,
    title: typeof shot.title === 'string' ? shot.title : shot.title[win.id],
    stand: st.text, how: shot.how, nd: shot.nd?.[win.id] || '',
    why: c.v ? shot.why(c).filter(Boolean) : [], notes, at,
    arrive: new Date(+at - 25 * MIN),
  };
}

/** Rank the spots for one window. No more than `same` of one kind of spot with the same photo. */
export function rankWindow(spots, c, opts = {}) {
  const { max = 12, same = 3, min = 20 } = opts; // below `min` it is not worth the trip
  const all = spots.map(s => bestShot(s, c, opts)).filter(Boolean).sort((a, b) => b.score - a.score);
  const seen = {};
  const list = all.filter(r => r.score >= min).filter(r => {
    const k = `${r.spot.kind}/${r.shotId}`;
    seen[k] = (seen[k] || 0) + 1;
    return seen[k] <= same;
  }).slice(0, max);
  return { ...c, list, score: all[0]?.score ?? null };
}

/** Rank every window. `best` is the index of the strongest one still to come. */
export function planToday({ spots, pin, noon, points, wx, now = new Date(), dem = null, radius = 2000 }) {
  const windows = upcomingWindows(noon, pin, now).map(w => rankWindow(spots, conditions(w, points, wx), { dem, radius }));
  let best = 0;
  windows.forEach((w, i) => { if ((w.score ?? -1) > (windows[best].score ?? -1)) best = i; });
  return { windows, best, hasForecast: windows.some(w => w.v) };
}
