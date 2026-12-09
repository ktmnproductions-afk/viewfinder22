// Sun position and light times (after the SunCalc algorithm, Vladimir Agafonkin, BSD-2).

const RAD = Math.PI / 180;
const DAY_MS = 86400000;
const J1970 = 2440588;
const J2000 = 2451545;
const E = RAD * 23.4397; // obliquity of the Earth

const toJulian = date => date.valueOf() / DAY_MS - 0.5 + J1970;
const fromJulian = j => new Date((j + 0.5 - J1970) * DAY_MS);
const toDays = date => toJulian(date) - J2000;

const rightAscension = (l, b) => Math.atan2(Math.sin(l) * Math.cos(E) - Math.tan(b) * Math.sin(E), Math.cos(l));
const declination = (l, b) => Math.asin(Math.sin(b) * Math.cos(E) + Math.cos(b) * Math.sin(E) * Math.sin(l));
const azimuthOf = (H, phi, dec) => Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));
const altitudeOf = (H, phi, dec) => Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
const siderealTime = (d, lw) => RAD * (280.16 + 360.9856235 * d) - lw;
const solarMeanAnomaly = d => RAD * (357.5291 + 0.98560028 * d);
function eclipticLongitude(M) {
  const C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  return M + C + RAD * 102.9372 + Math.PI;
}
function sunCoords(d) {
  const L = eclipticLongitude(solarMeanAnomaly(d));
  return { dec: declination(L, 0), ra: rightAscension(L, 0) };
}

/** Sun azimuth (degrees clockwise from north) and altitude (degrees). */
export function sunPosition(date, lat, lng) {
  const lw = RAD * -lng;
  const phi = RAD * lat;
  const d = toDays(date);
  const c = sunCoords(d);
  const H = siderealTime(d, lw) - c.ra;
  return {
    azimuth: (azimuthOf(H, phi, c.dec) / RAD + 180 + 360) % 360,
    altitude: altitudeOf(H, phi, c.dec) / RAD,
  };
}

const J0 = 0.0009;
const julianCycle = (d, lw) => Math.round(d - J0 - lw / (2 * Math.PI));
const approxTransit = (Ht, lw, n) => J0 + (Ht + lw) / (2 * Math.PI) + n;
const solarTransitJ = (ds, M, L) => J2000 + ds + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
const hourAngle = (h, phi, d) => Math.acos((Math.sin(h) - Math.sin(phi) * Math.sin(d)) / (Math.cos(phi) * Math.cos(d)));

/**
 * Light times for the day containing `date` at lat/lng. `date` should be noon
 * local time at the place. Missing values (polar day/night) are null.
 */
export function sunTimes(date, lat, lng) {
  const lw = RAD * -lng;
  const phi = RAD * lat;
  const d = toDays(date);
  const n = julianCycle(d, lw);
  const ds = approxTransit(0, lw, n);
  const M = solarMeanAnomaly(ds);
  const L = eclipticLongitude(M);
  const dec = declination(L, 0);
  const Jnoon = solarTransitJ(ds, M, L);

  const at = angle => {
    const w = hourAngle(angle * RAD, phi, dec);
    if (Number.isNaN(w)) return [null, null];
    const Jset = solarTransitJ(approxTransit(w, lw, n), M, L);
    const Jrise = Jnoon - (Jset - Jnoon);
    return [fromJulian(Jrise), fromJulian(Jset)];
  };

  const [sunrise, sunset] = at(-0.833);
  const [goldenMorningEnd, goldenEveningStart] = at(6);
  const [blueMorningStart, blueEveningEnd] = at(-6);
  return {
    solarNoon: fromJulian(Jnoon),
    blueMorningStart, // civil dawn; blue hour runs until sunrise
    sunrise,
    goldenMorningEnd,
    goldenEveningStart,
    sunset,
    blueEveningEnd, // civil dusk
  };
}

/** How the sun lights a subject seen on `viewBearing`, given the sun azimuth. */
export function lightingFor(viewBearing, sunAzimuth) {
  const diff = Math.abs(((sunAzimuth - viewBearing + 540) % 360) - 180); // 0 = sun straight ahead
  if (diff < 45) return 'backlit';
  if (diff > 135) return 'front-lit';
  return 'side-lit';
}
