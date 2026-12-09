// Long exposure with ND filters: which scenes suit it, and the exposure maths.

/** Parse a shutter speed like "1/125", "0.5", "2s", "2\"" into seconds. */
export function parseShutter(text) {
  const s = String(text || '').trim().replace(/["s″]$/i, '').trim();
  const frac = s.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (frac) return parseFloat(frac[1]) / parseFloat(frac[2]);
  const n = parseFloat(s.replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Exposure time with an ND filter of `stops` stops. */
export function ndTime(baseSeconds, stops) {
  return baseSeconds * 2 ** stops;
}

export function formatSeconds(t) {
  if (!Number.isFinite(t)) return '—';
  if (t < 1) return `1/${Math.round(1 / t)} s`;
  if (t < 60) return `${t < 10 ? t.toFixed(1).replace(/\.0$/, '') : Math.round(t)} s`;
  const m = Math.floor(t / 60), s = Math.round(t % 60);
  if (t < 3600) return s ? `${m} min ${s} s` : `${m} min`;
  return `${Math.floor(t / 3600)} h ${Math.round((t % 3600) / 60)} min`;
}

/** Common filters by their stop count. */
export const ND_FILTERS = [
  { stops: 3, name: 'ND8 (0.9)' },
  { stops: 6, name: 'ND64 (1.8)' },
  { stops: 10, name: 'ND1000 (3.0)' },
  { stops: 13, name: 'ND8000' },
  { stops: 15, name: 'ND32000' },
];

/** Shutter the R50 can set directly; longer needs Bulb with a remote or the bulb timer. */
export const R50_MAX_TIMED = 30;

/** Long-exposure scene ideas, by subject kind. Each: what, target time, ND, base hint. */
export const LONG_EXPOSURE = {
  waterfall: { scene: 'Silky waterfall', target: '0.5–2 s', stops: 3, tip: 'Shade or overcast light; ND8 is usually enough. Try ND64 in sun.' },
  waterfront: { scene: 'Glassy sea or lake', target: '30 s–2 min', stops: 10, tip: 'ND1000 flattens waves; include a rock, pier or boat as a sharp anchor.' },
  lighthouse: { scene: 'Lighthouse over smooth sea', target: '30 s–2 min', stops: 10, tip: 'ND1000 for a milky sea; at blue hour no ND is needed for 10–30 s.' },
  bridge: { scene: 'Flowing water under the bridge, or light trails on it', target: '2–30 s', stops: 6, tip: 'ND64 in daylight for water; no ND after sunset for car light trails.' },
  fountain: { scene: 'Soft fountain water', target: '1/4–2 s', stops: 3, tip: 'ND8; too long and the water turns into fog.' },
  castle: { scene: 'Clouds streaking over the walls', target: '1–4 min', stops: 10, tip: 'Needs moving clouds; point so they move toward or away from you.' },
  cathedral: { scene: 'Empty square: people vanish', target: '1–3 min', stops: 13, tip: 'Walkers blur out at 1 min+; people standing still stay.' },
  church: { scene: 'Clouds over the tower, people blurred', target: '30 s–2 min', stops: 10, tip: 'ND1000 at f/8–f/11 in daylight.' },
  tower: { scene: 'Clouds streaking past the tower', target: '1–4 min', stops: 10, tip: 'Works best with broken, fast clouds.' },
  palace: { scene: 'Ghosted visitors in front of the facade', target: '10–60 s', stops: 10, tip: 'ND1000; keep some walkers as soft trails for life.' },
  monument: { scene: 'Busy square blurred around the monument', target: '5–30 s', stops: 6, tip: 'ND64 at f/11; the still monument stays sharp.' },
  statue: { scene: 'Crowd flowing past the statue', target: '1–4 s', stops: 6, tip: 'ND64; 1–2 s keeps people as recognisable motion.' },
  peak: { scene: 'Clouds over the summit', target: '1–4 min', stops: 10, tip: 'Watch the forecast for moving cloud; avoid wind at the top.' },
  viewpoint: { scene: 'Moving clouds or traffic trails below', target: '30 s–4 min', stops: 10, tip: 'ND1000 by day; at blue hour, no ND for 15–30 s light trails.' },
  water: { scene: 'Glass-smooth water mirror', target: '10–60 s', stops: 6, tip: 'An ND64 smooths ripples so the reflection reads cleanly.' },
  lines: { scene: 'Pier or steps with water or people moving around them', target: '30 s–2 min', stops: 10, tip: 'The line stays sharp while everything around it softens.' },
  rooftop: { scene: 'Traffic trails and clouds from the top', target: '15–60 s', stops: 0, tip: 'At blue hour no ND is needed; check that tripods are allowed.' },
  town: { scene: 'Town lights and traffic trails at blue hour', target: '10–30 s', stops: 0, tip: 'No ND needed after sunset; f/8–f/11, ISO 100.' },
};

export function longExposureFor(kind) {
  return LONG_EXPOSURE[kind] || null;
}

/** Tripod advice from wind speed in km/h at 10 m. */
export function windAdvice(kmh) {
  if (!Number.isFinite(kmh)) return null;
  if (kmh < 12) return { level: 'ok', text: 'Calm: any tripod is fine.' };
  if (kmh < 25) return { level: 'ok', text: 'Light wind: keep the centre column down.' };
  if (kmh < 40) return { level: 'warn', text: 'Windy: hang your bag from the tripod, lower the legs, shield it with your body. Keep exposures short.' };
  return { level: 'bad', text: 'Strong wind: long exposures will likely blur. Shoot from a sheltered spot or use faster settings.' };
}
