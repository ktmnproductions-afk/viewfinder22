// Camera maths for the Canon EOS R50 (APS-C) with the RF-S 18–150 mm lens.

export const CAMERA = {
  body: 'Canon EOS R50',
  lens: 'RF-S 18–150mm F3.5–6.3 IS STM',
  sensorW: 22.3, // mm
  sensorH: 14.9, // mm
  crop: 1.6,
  minFocal: 18,
  maxFocal: 150,
};

/**
 * Focal length that makes a subject of `sizeM` metres fill `fill` of the frame
 * at `distM` metres. `axis` is 'height' (tall subjects, measured on the short
 * sensor side in landscape) or 'width' (wide subjects, on the long side).
 */
export function focalFor(sizeM, distM, { fill = 0.6, axis = 'height' } = {}) {
  const dim = axis === 'width' ? CAMERA.sensorW : CAMERA.sensorH;
  return (fill * dim * distM) / sizeM;
}

/** Distance at which focal length `f` makes the subject fill `fill` of the frame. */
export function distanceFor(sizeM, f, { fill = 0.6, axis = 'height' } = {}) {
  const dim = axis === 'width' ? CAMERA.sensorW : CAMERA.sensorH;
  return (f * sizeM) / (fill * dim);
}

/** Horizontal field of view in degrees at focal length f (landscape). */
export function horizontalFov(f) {
  return 2 * Math.atan(CAMERA.sensorW / (2 * f)) * 180 / Math.PI;
}

/** Lens advice for a subject at a distance: focal length clamped to the zoom. */
export function lensAdvice(sizeM, distM, opts = {}) {
  const ideal = focalFor(sizeM, distM, opts);
  const focal = Math.round(Math.min(CAMERA.maxFocal, Math.max(CAMERA.minFocal, ideal)));
  let note = '';
  if (ideal < CAMERA.minFocal * 0.85) note = 'Very close for 18 mm: shoot vertical, step back, or stitch a panorama.';
  else if (ideal > CAMERA.maxFocal * 1.15) note = 'Subject will be small even at 150 mm: include foreground or crop.';
  return { focal, ideal, equivalent: Math.round(focal * CAMERA.crop), fov: horizontalFov(focal), note };
}

/** Rough size of a subject, from OSM tags and its kind. */
export function subjectSize(place) {
  const t = place.tags || {};
  const num = v => {
    const n = parseFloat(String(v || '').replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const height = num(t.height) || (num(t['building:levels']) ? num(t['building:levels']) * 3.2 + 3 : null);
  const kind = place.kind;
  const defaults = {
    statue: { size: 4, axis: 'height' },
    artwork: { size: 4, axis: 'height' },
    memorial: { size: 5, axis: 'height' },
    fountain: { size: 5, axis: 'width' },
    monument: { size: 12, axis: 'height' },
    wayside: { size: 3, axis: 'height' },
    chapel: { size: 12, axis: 'height' },
    church: { size: 30, axis: 'height' },
    cathedral: { size: 50, axis: 'height' },
    tower: { size: 30, axis: 'height' },
    lighthouse: { size: 25, axis: 'height' },
    castle: { size: 80, axis: 'width' },
    fort: { size: 80, axis: 'width' },
    palace: { size: 60, axis: 'width' },
    ruins: { size: 40, axis: 'width' },
    archaeological: { size: 60, axis: 'width' },
    gate: { size: 12, axis: 'height' },
    bridge: { size: 80, axis: 'width' },
    waterfall: { size: 20, axis: 'height' },
    waterfront: { size: 120, axis: 'width' },
    water: { size: 100, axis: 'width' },
    rooftop: { size: 30, axis: 'height' },
    lines: { size: 40, axis: 'width' },
    peak: { size: 500, axis: 'width' },
    viewpoint: { size: 200, axis: 'width' },
    museum: { size: 40, axis: 'width' },
    building: { size: 25, axis: 'width' },
    attraction: { size: 25, axis: 'width' },
    town: { size: 600, axis: 'width' },
    megalith: { size: 3, axis: 'height' },
    mound: { size: 25, axis: 'width' },
    ancient: { size: 60, axis: 'width' },
    holywell: { size: 4, axis: 'width' },
    shrine: { size: 3, axis: 'height' },
    sacred: { size: 15, axis: 'height' },
    myth: { size: 40, axis: 'width' },
    energy: { size: 30, axis: 'width' },
    curiosity: { size: 10, axis: 'width' },
  };
  const d = defaults[kind] || defaults.attraction;
  if (height && d.axis === 'height') return { size: height, axis: 'height', source: 'mapped height' };
  return { ...d, source: 'typical size' };
}
