// Shot planner: when do the sun, the moon or the Milky Way line up with a subject,
// seen from a camera spot? No user interface here (that is planui.js), so it can be tested.
//
// 1. From the camera spot, work out how high the subject's top stands in the view and where the
//    real skyline runs (terrain tiles, with the Earth's curve), so "moonrise" means the moon
//    clearing the hills, not the sea-level horizon.
// 2. Follow the sun, moon and galactic core for a year in 10-minute steps, once per place.
// 3. Keep the moments when one of them passes behind or just above the subject, refine them to
//    the half minute, score them by fit and light, and keep the best night of each run.
import { EARTH_RADIUS, distance, bearing, destination, angleDiff } from './geo.js';
import { subjectSize, CAMERA } from './optics.js';
import { loadDEM, sightline } from './terrain.js';
import { sunAt, moonAt, coreAt, phaseName, skyLight } from './sky.js';

const RAD = Math.PI / 180;
const EFFECTIVE_RADIUS = EARTH_RADIUS * 4 / 3;
const EYE = 1.6;
const MIN = 60000;

// ---------- Time in the place's own zone ----------
/** The instant of a wall-clock time (minutes after midnight on YYYY-MM-DD) in a time zone. */
export function zonedTime(isoDate, minutes, tz) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const want = Date.UTC(y, m - 1, d, 0, minutes);
  let t = want;
  for (let i = 0; i < 2; i++) t = want - zoneOffset(t, tz);
  return new Date(t);
}
const zoneFormats = new Map();
function zoneOffset(t, tz) {
  const key = tz || '';
  if (!zoneFormats.has(key)) {
    zoneFormats.set(key, new Intl.DateTimeFormat('en-CA', { timeZone: tz || undefined, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
  }
  const p = Object.fromEntries(zoneFormats.get(key).formatToParts(new Date(t)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(+t / 1000) * 1000;
}
/** YYYY-MM-DD and minutes after midnight of an instant, in a time zone. */
export function zonedParts(t, tz) {
  const iso = new Date(+t + zoneOffset(+t, tz)).toISOString();
  return { date: iso.slice(0, 10), minutes: +iso.slice(11, 13) * 60 + +iso.slice(14, 16) };
}
export function addDays(isoDate, n) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

// ---------- The view from the camera ----------
const WIDE_HEIGHTS = { town: 20, castle: 20, fort: 12, palace: 18, ruins: 8, archaeological: 4, bridge: 15, waterfront: 12, water: 1, lines: 1, peak: 0, viewpoint: 2, museum: 14, building: 12, attraction: 12, fountain: 4, mound: 5, ancient: 5 };

/** Height above ground and width of a subject in metres: mapped height first, else typical. */
export function subjectShape(target) {
  const sz = subjectSize(target);
  const mapped = parseFloat(String(target.tags?.height || '').replace(',', '.'));
  const height = mapped > 0 ? mapped : sz.axis === 'height' ? sz.size : WIDE_HEIGHTS[target.kind] ?? 10;
  const width = sz.axis === 'width' ? sz.size : Math.max(2, sz.size * 0.4);
  return { height, width, mapped: mapped > 0 || sz.source === 'mapped height' };
}

/** Apparent altitude in degrees of something `rise` metres above the eye at distance d. */
export const apparentAltitude = (rise, d) => Math.atan2(rise - (d * d) / (2 * EFFECTIVE_RADIUS), d) / RAD;

const SKY_STEP = 0.5; // degrees between skyline samples
/**
 * Skyline all around the camera from two terrain maps (close and fine, far and coarse).
 * Returns { near, far }: near = ground up to `split` metres (the subject's own hill), far = everything.
 */
export function buildSkyline(cam, eyeElev, demNear, demFar, { split = 3000, nearReach = 6000, farReach = 35000 } = {}) {
  const n = 360 / SKY_STEP;
  // The sea or a flat plain is never lower than this.
  const floor = -Math.sqrt(2 * Math.max(0, eyeElev) / EFFECTIVE_RADIUS) / RAD;
  const near = new Float32Array(n).fill(floor), far = new Float32Array(n).fill(floor);
  const steps = [];
  for (let d = 120; d < farReach; d += Math.max(d < nearReach ? 45 : 150, d * 0.012)) steps.push(d);
  for (let i = 0; i < n; i++) {
    for (const d of steps) {
      const dem = d < nearReach ? demNear : demFar;
      const e = dem?.elevation(destination(cam, i * SKY_STEP, d));
      if (!Number.isFinite(e)) continue;
      const a = apparentAltitude(Math.max(0, e) - eyeElev, d); // tiles hold the sea bed: use sea level
      if (a > far[i]) far[i] = a;
      if (d <= split && a > near[i]) near[i] = a;
    }
  }
  return { near, far };
}
export function skylineAt(profile, az) {
  if (!profile) return 0;
  const x = (((az % 360) + 360) % 360) / SKY_STEP, i = Math.floor(x), f = x - i;
  return profile[i % profile.length] * (1 - f) + profile[(i + 1) % profile.length] * f;
}

/**
 * Everything the planner needs to know about one camera spot and its subject.
 * Works without terrain too (flat horizon), and says so with terrain: false.
 */
export async function buildShot(cam, target, { signal, height = null } = {}) {
  const d = Math.max(3, distance(cam, target));
  const shape = subjectShape(target);
  if (height != null) shape.height = height;
  const shot = { cam: { lat: cam.lat, lng: cam.lng }, target, distance: d, bearing: bearing(cam, target), shape, terrain: false, hidden: false, near: null, far: null };
  let ground = 0; // subject's ground relative to the camera's
  try {
    const reach = Math.max(6500, Math.min(12000, d + 1200));
    const [demNear, demFar] = await Promise.all([
      loadDEM(cam, reach, { signal, z: 11 }),
      loadDEM(cam, 35000, { signal, z: 9 }).catch(err => { if (signal?.aborted) throw err; return null; }),
    ]);
    const camE = Math.max(0, demNear.elevation(cam)), tE = Math.max(0, demNear.elevation(target));
    if (Number.isFinite(camE) && Number.isFinite(tE)) {
      // Terrain data is too coarse to tell two close points apart: call them level.
      ground = d < 150 ? 0 : tE - camE;
      if (target.kind === 'peak' && parseFloat(target.tags?.ele) > 0) ground = parseFloat(target.tags.ele) - camE;
      const sky = buildSkyline(cam, camE + EYE, demNear, demFar, { split: d + 350, nearReach: reach - 200 });
      Object.assign(shot, sky, { terrain: true, elev: Math.round(camE) });
      if (d > 300) shot.hidden = sightline(demNear, cam, target, { eye: EYE, aimH: Math.max(4, shape.height), skipNear: Math.min(200, d * 0.2) }).status === 'blocked';
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }
  shot.ground = ground;
  shot.base = apparentAltitude(ground - EYE, d);
  shot.top = apparentAltitude(ground + shape.height - EYE, d);
  shot.halfWidth = Math.atan2(shape.width / 2, d) / RAD;
  return shot;
}

// ---------- Following the sky for a year ----------
export const BODIES = {
  sun: { label: 'Sun', at: sunAt },
  moon: { label: 'Moon', at: moonAt },
  core: { label: 'Milky Way', at: coreAt },
};
const STEP = 10 * MIN;

/** Positions every 10 minutes for `days` days; one track serves every camera spot of a place. */
export async function skyTrack(place, start, days = 365, { signal, pause = () => new Promise(r => setTimeout(r)) } = {}) {
  const n = Math.round(days * 1440 * MIN / STEP);
  const track = { start: +start, n, frac: new Float32Array(n) };
  for (const b of Object.keys(BODIES)) track[b] = { az: new Float32Array(n), alt: new Float32Array(n) };
  for (let i = 0; i < n; i++) {
    const t = track.start + i * STEP;
    for (const b of Object.keys(BODIES)) {
      const p = BODIES[b].at(t, place.lat, place.lng);
      track[b].az[i] = p.azimuth;
      track[b].alt[i] = p.altitude;
      if (b === 'moon') track.frac[i] = p.fraction;
    }
    if (i % 2000 === 1999) { await pause(); signal?.throwIfAborted(); }
  }
  return track;
}

const vfov = focal => 2 * Math.atan(CAMERA.sensorH / (2 * focal)) / RAD;

/** How far (degrees) a body is from the ideal place: behind the subject's top or just above it. */
function misfit(shot, body, az, alt, radius) {
  const dx = Math.max(0, Math.abs(angleDiff(az, shot.bearing)) * Math.cos(alt * RAD) - shot.halfWidth * 0.5);
  if (body === 'core') return dx;
  const high = shot.top + radius * 2;
  const dy = alt > high ? alt - high : alt < shot.top ? (shot.top - alt) * 0.5 : 0;
  return Math.hypot(dx, dy);
}

/** How far a line-up may be off and still count, by how wide the lens sees. */
export const toleranceFor = (body, focal) => body === 'core' ? 4 : Math.min(2.5, Math.max(0.7, vfov(focal) * 0.2));

const CORE_MIN = 6; // degrees: lower than this the core drowns in haze

/** Most of the disc must be clear of the skyline, so the picture has a whole sun or moon. */
function visible(shot, body, az, alt, radius = 0) {
  const sky = shot.far ? skylineAt(shot.far, az) : 0;
  return body === 'core' ? alt > Math.max(CORE_MIN, sky + 2) : alt > sky + radius * 0.8;
}

function score(body, fit, limit, light, frac, alt, sunAlt) {
  let s = 100 - 35 * fit / limit;
  if (body === 'moon') {
    if (light.id === 'day') s -= sunAlt > 12 ? 55 : 28; // pale moon in a bright sky
    else if (light.id === 'night') s -= 18;
    else if (light.id === 'dusk') s -= 8;
    if (frac > 0.95) s += 6; else if (frac > 0.12 && frac < 0.85) s -= 8;
    // A thin crescent only shows once the sun is well down.
    if (frac < 0.1 && sunAlt > -4) s -= 40;
    if (frac < 0.035) s -= 25;
  }
  if (body === 'core') s += Math.min(0, (alt - 12) * 1.5) - frac * 25;
  return Math.max(0, Math.min(100, Math.round(s)));
}
export const qualityOf = s => s >= 85 ? 'Excellent' : s >= 68 ? 'Good' : 'Fair';

/** Moments in the track when a body lines up with the subject of this shot. */
export function findLineups(track, shot, { focal = 70, bodies = Object.keys(BODIES), min = 50 } = {}) {
  const out = [];
  const { lat, lng } = shot.cam;
  for (const body of bodies) {
    const { az, alt } = track[body];
    const limit = toleranceFor(body, focal);
    const lo = shot.base - 2, hi = body === 'core' ? 90 : shot.top + limit + 4;
    const found = [];
    let run = null;
    for (let i = 0; i <= track.n; i++) {
      const close = i < track.n && alt[i] > lo && alt[i] < hi && Math.abs(angleDiff(az[i], shot.bearing)) * Math.cos(alt[i] * RAD) < limit + shot.halfWidth + 4
        && (body !== 'core' || (track.sun.alt[i] < -13 && (track.frac[i] < 0.15 || track.moon.alt[i] < 1)));
      if (close) { run ||= { from: i, to: i }; run.to = i; continue; }
      if (!run) continue;
      // Refine to 30 seconds between the neighbouring steps.
      let best = null;
      for (let t = track.start + (run.from - 1) * STEP; t <= track.start + (run.to + 1) * STEP; t += 30000) {
        const p = BODIES[body].at(t, lat, lng);
        if (!visible(shot, body, p.azimuth, p.altitude, p.radius)) continue;
        const fit = misfit(shot, body, p.azimuth, p.altitude, p.radius || 0);
        if (fit <= limit && (!best || fit < best.fit - 1e-6)) best = { t, fit, ...p };
      }
      run = null;
      if (!best) continue;
      const sun = sunAt(best.t, lat, lng), moon = moonAt(best.t, lat, lng);
      if (body === 'moon' && best.fraction < 0.02) continue;
      if (body === 'core' && (sun.altitude > -15 || (moon.altitude > 0 && moon.fraction > 0.15))) continue;
      const light = skyLight(sun.altitude);
      const frac = body === 'core' ? (moon.altitude > 0 ? moon.fraction : 0) : body === 'moon' ? best.fraction : 0;
      const later = BODIES[body].at(best.t + 5 * MIN, lat, lng);
      found.push({
        body, time: new Date(best.t), azimuth: best.azimuth, altitude: best.altitude, radius: best.radius || 0, fit: best.fit,
        side: angleDiff(best.azimuth, shot.bearing), above: best.altitude - shot.top, rising: later.altitude > best.altitude,
        fraction: best.fraction ?? null, waxing: best.waxing ?? null, light, sunAltitude: sun.altitude,
        score: score(body, best.fit, limit, light, frac, best.altitude, sun.altitude),
      });
    }
    out.push(...bestOfRuns(found, body));
  }
  return out.filter(l => l.score >= min).sort((a, b) => a.time - b.time);
}

/** Neighbouring days give almost the same picture: keep the best and remember the span. */
function bestOfRuns(found, body) {
  const gap = (body === 'core' ? 8 : 2.6) * 86400000;
  const out = [];
  // Rising and setting line-ups are separate pictures, hours apart.
  for (const rising of [true, false]) {
    let group = [];
    const flush = () => {
      if (!group.length) return;
      const best = group.reduce((a, b) => b.score > a.score || (b.score === a.score && b.fit < a.fit) ? b : a);
      out.push({ ...best, nights: group.length, from: group[0].time, to: group[group.length - 1].time });
      group = [];
    };
    for (const f of found.filter(x => x.rising === rising)) {
      if (group.length && f.time - group[group.length - 1].time > gap) flush();
      group.push(f);
    }
    flush();
  }
  return out;
}

/** Compass range a body can ever have near this skyline, to explain why a list is empty. */
export function reach(track, shot, body) {
  let min = Infinity, max = -Infinity;
  const { az, alt } = track[body];
  for (let i = 0; i < track.n; i++) {
    const high = alt[i] - shot.top;
    if (body === 'core' ? alt[i] < CORE_MIN : high < -0.3 || high > 1.5) continue;
    // Measure around south (north in the southern half), where the ranges are unbroken.
    const x = angleDiff(az[i], shot.cam.lat >= 0 ? 180 : 0);
    if (x < min) min = x;
    if (x > max) max = x;
  }
  if (!Number.isFinite(min)) return null;
  const c = shot.cam.lat >= 0 ? 180 : 360;
  return { from: Math.round(min + c) % 360, to: Math.round(max + c) % 360 };
}

/** Sun and moon clearing the real skyline and dropping behind it, for one day. */
export function dayEvents(shot, from, to) {
  const out = [];
  const { lat, lng } = shot.cam;
  for (const body of ['sun', 'moon']) {
    const gap = t => {
      const p = BODIES[body].at(t, lat, lng);
      return p.altitude + p.radius - (shot.far ? skylineAt(shot.far, p.azimuth) : 0);
    };
    let last = gap(+from);
    for (let t = +from + 5 * MIN; t <= +to; t += 5 * MIN) {
      const now = gap(t);
      if ((last > 0) !== (now > 0)) {
        let a = t - 5 * MIN, b = t;
        while (b - a > 15000) { const m = (a + b) / 2; if ((gap(m) > 0) === (last > 0)) a = m; else b = m; }
        const p = BODIES[body].at(b, lat, lng);
        out.push({ body, type: now > 0 ? 'rise' : 'set', time: new Date(b), azimuth: p.azimuth });
      }
      last = now;
    }
  }
  // A ragged ridge can hide the disc twice within minutes: keep the first rise and the last set.
  const kept = out.filter((e, i) => !out.some((o, j) => o.body === e.body && o.type === e.type && Math.abs(o.time - e.time) < 45 * MIN && (e.type === 'rise' ? j < i : j > i)));
  return kept.sort((a, b) => a.time - b.time);
}

/**
 * The other way round: where to stand so that the body sits on the subject's top right now.
 * Walks away from the subject, opposite the body, and returns the spot whose view of the top
 * is as high as the body, or null.
 */
export async function standSpot(target, body, time, { height = null, signal, min = 60, max = 6000 } = {}) {
  const p = BODIES[body].at(+time, target.lat, target.lng);
  if (p.altitude < -0.5) return null;
  const dem = await loadDEM(target, max + 300, { signal, z: 11 });
  const h = height ?? subjectShape(target).height;
  const tE = Math.max(0, dem.elevation(target));
  const back = (p.azimuth + 180) % 360;
  const aim = p.altitude - (p.radius || 0) * 0.5;
  let best = null;
  for (let d = min; d <= max; d += Math.max(10, d * 0.01)) {
    const cam = destination(target, back, d);
    const e = Math.max(0, dem.elevation(cam));
    if (!Number.isFinite(e)) continue;
    const off = Math.abs(apparentAltitude((d < 150 ? 0 : tE - e) + h - EYE, d) - aim);
    if (off > 0.35 || (best && off >= best.off)) continue;
    if (d > 300 && sightline(dem, cam, target, { eye: EYE, aimH: Math.max(4, h), skipNear: Math.min(200, d * 0.2) }).status === 'blocked') continue;
    best = { ...cam, distance: d, off };
  }
  return best;
}

// ---------- Words ----------
const fix1 = x => (Math.round(Math.abs(x) * 10) / 10).toFixed(1).replace(/\.0$/, '');

/** "just above the top", "1.2° to the right of it"… */
export function describePosition(shot, body, az, alt, radius = 0) {
  const side = angleDiff(az, shot.bearing), up = alt - shot.top;
  if (Math.abs(side) > 90) return 'behind you';
  if (alt < (shot.far ? skylineAt(shot.far, az) : 0) - radius) return alt < 0 ? 'below the horizon' : 'behind the hills';
  const vert = body === 'core' ? `${fix1(up)}° ${up >= 0 ? 'above' : 'below'} the top`
    : up < -radius ? 'lower than the top' : up < radius ? 'right at the top' : up < radius * 4 ? 'just above the top' : `${fix1(up)}° above the top`;
  const horiz = Math.abs(side) <= Math.max(shot.halfWidth, 0.3) ? '' : `${fix1(side)}° to the ${side > 0 ? 'right' : 'left'}`;
  return [horiz, vert].filter(Boolean).join(', ');
}

export function lineupTitle(l, name) {
  if (l.body === 'core') return `Milky Way core above ${name}`;
  const who = l.body === 'sun' ? 'Sun' : phaseName(l.fraction, l.waxing);
  if (l.above > 6 || l.altitude > 12) return `${who} right above ${name}`;
  return `${who} ${l.rising ? 'rising' : 'setting'} ${l.above > 1.2 ? 'over' : 'behind'} ${name}`;
}

/** Starting settings for the Canon R50 at this focal length. */
export function settingsFor(body, light, focal) {
  const f = Math.round(focal);
  if (body === 'core') return `Tripod, ${f} mm, widest aperture, ISO 3200–6400, ${Math.max(5, Math.round(400 / (f * CAMERA.crop)))} s or shorter so stars stay points, focus on a bright star.`;
  if (body === 'sun') return `${f} mm, f/11–f/16, ISO 100, expose for the sky and bracket ±2 stops. Compose on the screen, and don’t point the lens at a high sun for long.`;
  const slow = Math.max(1, Math.round(f / 25));
  const base = light.id === 'night' ? 'the moon will be much brighter than the subject: blend a short frame for the moon with a long one' : light.id === 'day' ? 'f/8, ISO 100, expose for the moon' : 'f/8, ISO 200–800, moon and subject still fit in one exposure';
  return `Tripod, ${f} mm, ${base}. 1/${slow} s or faster keeps the moon sharp.`;
}

/** Share of the picture's height that a disc of this angular radius takes. */
export const discShare = (radius, focal) => 2 * Math.tan(radius * RAD) * focal / CAMERA.sensorH;

// ---------- Viewfinder ----------
/** Projects sky directions into an R50 frame of width W (3:2) aimed at (az0, alt0). */
export function frame(az0, alt0, focal, W) {
  const k = focal / CAMERA.sensorW * W, H = W * CAMERA.sensorH / CAMERA.sensorW;
  const s0 = Math.sin(alt0 * RAD), c0 = Math.cos(alt0 * RAD);
  return {
    W, H, k, hfov: 2 * Math.atan(W / 2 / k) / RAD, vfov: 2 * Math.atan(H / 2 / k) / RAD,
    project(az, alt) {
      const da = (az - az0) * RAD, a = alt * RAD;
      const y = Math.cos(a) * Math.cos(da), z = Math.sin(a);
      const fwd = y * c0 + z * s0;
      if (fwd < 0.05) return null;
      return { x: W / 2 + Math.cos(a) * Math.sin(da) / fwd * k, y: H / 2 - (z * c0 - y * s0) / fwd * k };
    },
  };
}

/** Angle (degrees clockwise from up) of the moon's bright edge, towards the sun. */
export function brightEdge(moon, sun) {
  const da = (sun.azimuth - moon.azimuth) * RAD, a = sun.altitude * RAD, m = moon.altitude * RAD;
  return Math.atan2(Math.cos(a) * Math.sin(da), Math.sin(a) * Math.cos(m) - Math.cos(a) * Math.sin(m) * Math.cos(da)) / RAD;
}

/** SVG path of the lit part of a moon of radius r, bright edge towards +x. */
export function litPath(r, fraction) {
  const rx = Math.abs(2 * fraction - 1) * r;
  return `M0 ${-r}A${r} ${r} 0 0 1 0 ${r}A${rx} ${r} 0 0 ${fraction > 0.5 ? 1 : 0} 0 ${-r}Z`;
}

/** Calendar file for one planned shot. */
export function toICS({ title, time, note, lat, lng }) {
  const stamp = t => new Date(t).toISOString().replace(/[-:]|\.\d{3}/g, '');
  const text = s => String(s).replace(/[\\;,]/g, c => '\\' + c).replace(/\n/g, '\\n');
  const fold = s => { const out = []; let line = ''; for (const ch of s) { if (new TextEncoder().encode(line + ch).length > 73) { out.push(line); line = ' '; } line += ch; } return [...out, line].join('\r\n'); };
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Photo Scout//Shot planner//EN', 'BEGIN:VEVENT',
    `UID:${+time}-${lat.toFixed(5)}-${lng.toFixed(5)}@photo-scout`, `DTSTAMP:${stamp(Date.now())}`,
    `DTSTART:${stamp(+time - 45 * MIN)}`, `DTEND:${stamp(+time + 30 * MIN)}`,
    fold(`SUMMARY:${text(title)}`), fold(`DESCRIPTION:${text(note)}`), `LOCATION:${lat.toFixed(5)}\\, ${lng.toFixed(5)}`, `GEO:${lat.toFixed(5)};${lng.toFixed(5)}`,
    'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}
