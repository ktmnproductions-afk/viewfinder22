// Saved spots (on this device), GPX export and shareable links.

const KEY = 'photo-scout-v2-saved';

export function loadSaved() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveAll(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* storage full or blocked */ }
}

export function addSaved(item) {
  const list = loadSaved().filter(x => x.id !== item.id);
  list.unshift({ ...item, savedAt: new Date().toISOString() });
  saveAll(list);
  return list;
}

export function removeSaved(id) {
  const list = loadSaved().filter(x => x.id !== id);
  saveAll(list);
  return list;
}

const xml = s => String(s ?? '').replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));

export function toGPX(list) {
  const wpts = list.map(x => `  <wpt lat="${x.lat.toFixed(6)}" lon="${x.lng.toFixed(6)}">
    <name>${xml(x.name)}</name>
    <desc>${xml(x.note || '')}</desc>
    <type>${xml(x.type || '')}</type>
  </wpt>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Photo Scout" xmlns="http://www.topografix.com/GPX/1/1">
${wpts}
</gpx>
`;
}

export function download(filename, text, type = 'application/gpx+xml') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** URL hash: #@lat,lng,zoom&r=radius&d=YYYY-MM-DD */
export function readHash() {
  const h = location.hash.replace(/^#/, '');
  const m = h.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?))?/);
  const params = new URLSearchParams(h.replace(/^@[^&]*&?/, ''));
  const out = {};
  if (m) {
    const lat = parseFloat(m[1]), lng = parseFloat(m[2]);
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) Object.assign(out, { lat, lng, zoom: m[3] ? parseFloat(m[3]) : null });
  }
  if (params.get('r')) out.radius = parseInt(params.get('r'), 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(params.get('d') || '')) out.date = params.get('d');
  return out;
}

export function writeHash({ lat, lng, zoom, radius, date }) {
  const parts = [`@${lat.toFixed(5)},${lng.toFixed(5)}${zoom ? ',' + zoom.toFixed(1) : ''}`];
  if (radius) parts.push(`r=${radius}`);
  if (date) parts.push(`d=${date}`);
  history.replaceState(null, '', '#' + parts.join('&'));
}

export const mapsLink = p => `https://www.google.com/maps/dir/?api=1&destination=${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
