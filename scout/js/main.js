// Photo Scout: user interface and map.
import { searchPlaces, reverseGeocode, forecast, lightForecast, wikiSummary, commonsNearby, photoRadius } from './api.js';
import { KIND_LABEL, FEE_LABEL } from './places.js';
import { scanArea, farParking, needsFarParking } from './scan.js';
import { findVantages, fovWedge } from './vantage.js';
import { ideasFor } from './ideas.js';
import { sunTimes, sunPosition } from './sun.js';
import { destination, formatDistance, formatCoord, compass } from './geo.js';
import { CAMERA } from './optics.js';
import { parseShutter, ndTime, formatSeconds, ND_FILTERS, R50_MAX_TIMED, longExposureFor, windAdvice } from './longexposure.js';
import { photoDensity, markHiddenGems } from './layers.js';
import { icon, LAYERS, LAYER_GROUPS } from './icons.js';
import { lightPlan } from './vantage.js';
import { horizontalFov } from './optics.js';
import { distance, bearing } from './geo.js';
import { loadMystic, mysticRadius, MYSTIC_KINDS, MYSTIC_LINE_TYPES, CLAIM_LABEL } from './mystic.js';
import { verdict } from './linescience.js';
import { storiesFor, addMine, removeMine } from './lore.js';
import { planToday, spotsFrom, forecastPoints, bandOf } from './today.js';
import { loadDEM } from './terrain.js';
import { initTrips, savedOn } from './tripsui.js';
import { createPlanner } from './planui.js';
import { createBuildings } from './buildui.js';
import { loadSaved, addSaved, removeSaved, toGPX, download, readHash, writeHash, mapsLink } from './store.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LAYER_LABEL = Object.fromEntries(LAYERS.map(l => [l.id, l.label]));
const hasLayer = (s, id) => (s.layers || []).includes(id);

// ---------- Map ----------
const STYLES = {
  liberty: 'https://tiles.openfreemap.org/styles/liberty',
  positron: 'https://tiles.openfreemap.org/styles/positron',
  dark: 'https://tiles.openfreemap.org/styles/dark',
  satellite: {
    version: 8,
    sources: {
      imagery: {
        type: 'raster', tileSize: 256, maxzoom: 19,
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
        attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
      },
    },
    layers: [{ id: 'imagery', type: 'raster', source: 'imagery' }],
  },
};

const state = {
  pin: null,
  place: null,
  subjects: [],
  parking: [],
  filter: 'all',
  tz: null,
  hourly: null,
  times: null,
  subject: null,
  vantages: [],
  townVantages: [],
  mapMovedByUser: false,
  saved: loadSaved(),
  markers: { pin: null, subjects: [], parking: [], cameras: [], mystic: [] },
  today: null,           // the "Shoot today" plan: forecast, terrain and ranked windows
  mystic: null,          // the Energy & myth layer for the current pin, once asked for
  mysticOn: false,       // asked for once: keep loading it for later pins
  mysticFilter: 'all',
  mysticCtrl: null,
  ctrl: null,
  subjectCtrl: null,
  view: 'intro',
  styleKey: 'positron',
};

const hash = readHash();
const today = new Date();
$('date').value = hash.date || new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
if (hash.radius && [...$('radius').options].some(o => +o.value === hash.radius)) $('radius').value = String(hash.radius);

const map = new maplibregl.Map({
  container: 'map',
  style: STYLES.positron,
  center: hash.lat != null ? [hash.lng, hash.lat] : [14.4422, 45.3271],
  zoom: hash.zoom || (hash.lat != null ? 14 : 4.5),
  attributionControl: { compact: true },
});
map.addControl(new maplibregl.NavigationControl({ visualizePitch: false }), 'top-right');
map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true, showUserHeading: true }), 'top-right');
map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');
window.photoScout = { map, state }; // handy for debugging and tests

let styleLoaded = false;
const styleTimer = setTimeout(() => { if (!styleLoaded) useFallbackStyle('The map server is slow'); }, 12000);
map.on('error', e => {
  const msg = String(e?.error?.message || '');
  if (!styleLoaded && /style|Failed to fetch|NetworkError|404|tiles\.openfreemap/i.test(msg)) useFallbackStyle('The map server could not be reached');
});
map.on('style.load', () => {
  styleLoaded = true;
  clearTimeout(styleTimer);
  addOverlayLayers();
  applyMapLayers();
  redrawOverlays();
});
function useFallbackStyle(reason) {
  if (state.styleKey === 'satellite') return;
  if (navigator.onLine === false) { toast('No signal, and the map is not saved on this device yet.'); return; }
  state.styleKey = 'satellite';
  setStyleRadio('satellite');
  map.setStyle(STYLES.satellite);
  toast(`${reason}, so the satellite map is shown instead.`);
}
function setStyleRadio(key) {
  const r = document.querySelector(`input[name=mapStyle][value="${key}"]`);
  if (r) r.checked = true;
}
$('mapStyle').addEventListener('change', e => {
  if (e.target.name !== 'mapStyle') return;
  if (e.target.value === 'satellite' && navigator.onLine === false) {
    setStyleRadio(state.styleKey);
    toast('Satellite needs signal: its provider does not allow saving it.');
    return;
  }
  state.styleKey = e.target.value;
  map.setStyle(STYLES[state.styleKey]);
});

// ---------- Map menu: style and which layers show ----------
const MAP_LAYERS_KEY = 'scout-map-layers';
const mapLayersOff = new Set((() => { try { return JSON.parse(localStorage.getItem(MAP_LAYERS_KEY)) || []; } catch { return []; } })());
const GL_LAYERS = { sun: ['sun-line'], area: ['area-line'], mystic: ['mystic-line'], cameras: ['wedge-fill', 'wedge-line', 'sightline'], plan: ['plan-fill', 'plan-line', 'plan-line-low'] };
function applyMapLayers() {
  for (const box of document.querySelectorAll('[data-maplayer]')) {
    const id = box.dataset.maplayer;
    const on = !mapLayersOff.has(id);
    box.checked = on;
    document.body.classList.toggle(`hide-${id}`, !on);
    for (const l of GL_LAYERS[id] || []) if (styleLoaded && map.getLayer(l)) map.setLayoutProperty(l, 'visibility', on ? 'visible' : 'none');
  }
}
applyMapLayers();
$('mapLayers').addEventListener('change', e => {
  const id = e.target.dataset.maplayer;
  if (!id) return;
  if (e.target.checked) mapLayersOff.delete(id); else mapLayersOff.add(id);
  try { localStorage.setItem(MAP_LAYERS_KEY, JSON.stringify([...mapLayersOff])); } catch { /* private mode */ }
  applyMapLayers();
});
function setMapMenu(open) {
  $('mapMenu').hidden = !open;
  $('mapMenuBtn').setAttribute('aria-expanded', String(open));
}
$('mapMenuBtn').addEventListener('click', e => { e.stopPropagation(); setMapMenu($('mapMenu').hidden); });
document.addEventListener('click', e => { if (!$('mapMenu').hidden && !e.target.closest('.map-tools')) setMapMenu(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('mapMenu').hidden) { setMapMenu(false); $('mapMenuBtn').focus(); } });

function addOverlayLayers() {
  const empty = { type: 'FeatureCollection', features: [] };
  for (const id of ['area', 'sun', 'wedges', 'sightlines', 'mystic-lines']) {
    if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: empty });
  }
  const add = layer => { if (!map.getLayer(layer.id)) map.addLayer(layer); };
  add({ id: 'area-line', type: 'line', source: 'area', paint: { 'line-color': '#e2572b', 'line-width': 2, 'line-dasharray': [2, 2], 'line-opacity': .8 } });
  add({ id: 'sun-line', type: 'line', source: 'sun', paint: { 'line-color': ['get', 'color'], 'line-width': 3, 'line-opacity': .85 } });
  add({ id: 'wedge-fill', type: 'fill', source: 'wedges', paint: { 'fill-color': '#5fb8ff', 'fill-opacity': ['case', ['get', 'active'], .28, .1] } });
  add({ id: 'wedge-line', type: 'line', source: 'wedges', paint: { 'line-color': '#5fb8ff', 'line-width': ['case', ['get', 'active'], 2, 1], 'line-opacity': .8 } });
  add({ id: 'mystic-line', type: 'line', source: 'mystic-lines', layout: { 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['case', ['get', 'active'], 4, 2.2], 'line-opacity': ['case', ['get', 'active'], .95, .7], 'line-dasharray': [3, 1.5] } });
  add({ id: 'sightline', type: 'line', source: 'sightlines', paint: { 'line-color': ['get', 'color'], 'line-width': 2, 'line-dasharray': [1, 1.5] } });
  buildings.addLayers(add);
  planner.addLayers(add);
}

function setData(id, features) {
  const src = map.getSource(id);
  if (src) src.setData({ type: 'FeatureCollection', features });
}

function circle(center, radius) {
  const ring = [];
  for (let b = 0; b <= 360; b += 6) { const p = destination(center, b, radius); ring.push([p.lng, p.lat]); }
  return { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: ring } };
}

function redrawOverlays() {
  if (!styleLoaded) return;
  setData('area', state.pin ? [circle(state.pin, +$('radius').value)] : []);
  const sunF = [];
  if (state.pin && state.times && !planner.active() && !buildings.active()) { // the planner draws its own sun and moon lines
    const len = Math.min(+$('radius').value, 3000);
    const add = (d, color, label) => {
      if (!d) return;
      const az = sunPosition(d, state.pin.lat, state.pin.lng).azimuth;
      const end = destination(state.pin, az, len);
      sunF.push({ type: 'Feature', properties: { color, label }, geometry: { type: 'LineString', coordinates: [[state.pin.lng, state.pin.lat], [end.lng, end.lat]] } });
    };
    add(state.times.sunrise, '#ffb347', 'Sunrise');
    add(state.times.sunset, '#ff6f61', 'Sunset');
  }
  setData('sun', sunF);
  drawMysticLines();
  drawVantageOverlays();
  planner.draw();
  buildings.draw();
}

let activeVantage = 0;
function drawVantageOverlays(activeIndex = activeVantage) {
  activeVantage = activeIndex;
  if (!styleLoaded) return;
  const ownLines = ['mystic', 'plan', 'build'].some(t => $(`tab-${t}`)?.getAttribute('aria-selected') === 'true');
  const list = state.view === 'subject' ? state.vantages : state.view === 'place' && !ownLines ? state.townVantages : [];
  const target = state.view === 'subject' ? state.subject : state.pin;
  const wedges = [], lines = [];
  list.forEach((v, i) => {
    const active = activeIndex === i;
    if (active) wedges.push({ type: 'Feature', properties: { active }, geometry: { type: 'Polygon', coordinates: [fovWedge(v, v.distance * 1.15)] } });
    const color = v.los.status === 'clear' ? '#74d8a0' : v.los.status === 'blocked' ? '#ff8a7a' : '#ffc86e';
    if (target) lines.push({ type: 'Feature', properties: { color }, geometry: { type: 'LineString', coordinates: [[v.lng, v.lat], [target.lng, target.lat]] } });
  });
  setData('wedges', wedges);
  setData('sightlines', lines);
}

// ---------- Shot planner (its own files: planui.js draws it, planner.js does the maths) ----------
const planner = createPlanner({
  map, state, esc, toast, setData, mapPadding,
  mapReady: () => styleLoaded,
  weatherAt: hourlyAt,
  redraw: () => redrawOverlays(),
  setDate: iso => { $('date').value = iso; dateChanged(); },
  showPlan: () => { selectTab('plan'); show('place'); },
  backToSubject: () => {
    const list = state.vantages, s = state.subject;
    show('subject');
    if (s) list.forEach((v, i) => state.markers.cameras.push(marker(markerButton('camera', String(i + 1), cameraTitle(v, i)), v, () => focusVantage(i, list, s))));
  },
  savedChanged: list => { state.saved = list; renderSavedCount(); },
});
window.photoScout.planner = planner;

// ---------- Buildings in the way (buildui.js draws the tab, buildings.js does the maths) ----------
const buildings = createBuildings({
  map, state, esc, setData, marker, markerButton, friendlyError,
  mapReady: () => styleLoaded,
  noon: placeNoon,
  redraw: () => redrawOverlays(),
  fit: fitToViews,
  savedChanged: list => { state.saved = list; renderSavedCount(); },
});
window.photoScout.buildings = buildings;

function marker(el, p, onClick) {
  if (onClick) el.addEventListener('click', ev => { ev.stopPropagation(); onClick(); });
  return new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([p.lng, p.lat]).addTo(map);
}
function clearMarkers(key) {
  state.markers[key].forEach(m => m.remove());
  state.markers[key] = [];
}
function markerButton(cls, text, title) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = `mk ${cls}`;
  el.textContent = text;
  el.title = title;
  el.setAttribute('aria-label', title);
  return el;
}

// ---------- Views ----------
function show(view) {
  state.view = view;
  $('panel').dataset.view = view;
  for (const v of ['intro', 'place', 'subject', 'saved']) $(`${v}View`).hidden = v !== view;
  $('scroll').scrollTop = 0;
  if (view !== 'subject') clearMarkers('cameras');
  if (view === 'place') renderTownVantageMarkers();
  markTodaySpots();
  drawVantageOverlays();
  planner.sync();
  buildings.sync();
}

let toastTimer;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4500);
}

function friendlyError(err) {
  const m = String(err?.message || err);
  if (/429|rate|banned|too many/i.test(m)) return 'The free map data servers are busy right now. Try again in a minute.';
  if (/timeout|abort|timed out/i.test(m)) return 'The map data servers took too long to answer. Try again in a minute.';
  return `Could not load map data (${esc(m)}). Check your connection and try again.`;
}

// ---------- Time and light ----------
function placeNoon() {
  const [y, m, d] = $('date').value.split('-').map(Number);
  const offset = state.hourly?.utc_offset_seconds ?? Math.round(-state.pin.lng / 15) * -3600 * -1 * -1;
  return new Date(Date.UTC(y, m - 1, d, 12) - (Number.isFinite(offset) ? offset * 1000 : 0));
}
const fmtTime = d => d ? new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: state.tz || undefined }).format(d) : '—';

function hourlyAt(d) {
  const h = state.hourly?.hourly;
  if (!h || !d) return null;
  const local = new Date(d.getTime() + (state.hourly.utc_offset_seconds || 0) * 1000);
  const key = local.toISOString().slice(0, 13) + ':00';
  const i = h.time.indexOf(key);
  if (i < 0) return null;
  return { cloud: h.cloud_cover?.[i], rain: h.precipitation_probability?.[i], wind: h.wind_speed_10m?.[i] };
}

function renderLight() {
  if (!state.pin) return;
  state.times = sunTimes(placeNoon(), state.pin.lat, state.pin.lng);
  const t = state.times;
  const slot = (label, a, b) => `<div class="slot"><span>${label}</span><b>${fmtTime(a)}${b ? '–' + fmtTime(b) : ''}</b></div>`;
  let html = slot('Morning gold', t.sunrise, t.goldenMorningEnd)
    + slot('Evening gold', t.goldenEveningStart, t.sunset)
    + slot('Blue hour', t.sunset, t.blueEveningEnd);
  const am = hourlyAt(t.sunrise), pm = hourlyAt(t.sunset);
  const wx = (w, label) => w ? `${label} ${w.cloud ?? '?'}% cloud, ${Math.round(w.wind ?? 0)} km/h${w.rain ? `, ${w.rain}% rain` : ''}` : '';
  const weather = [wx(am, 'Sunrise'), wx(pm, 'Sunset'), state.hourly?.savedAt && (am || pm) ? `forecast saved ${savedOn(state.hourly.savedAt)}` : ''].filter(Boolean).join(' · ');
  const windMax = Math.max(am?.wind ?? -1, pm?.wind ?? -1);
  const wind = windMax >= 0 ? windAdvice(windMax) : null;
  html += `<div class="weather" title="Orange lines on the map show where the sun rises and sets. Times in ${esc(state.tz || 'your time zone')}.">${weather ? esc(weather) : 'Forecast shows for the next 2 weeks.'}`
    + `${wind && wind.level !== 'ok' ? ` <span class="${wind.level === 'warn' ? 'warn' : 'bad'}">${esc(wind.text)}</span>` : ''}`
    + `<span class="tz"> · ${esc(state.tz || 'local time')}</span></div>`;
  $('lightStrip').innerHTML = html;
  planner.timeChanged();
  redrawOverlays();
}

// ---------- Pin and area scan ----------
async function setPin(p, { name = null, zoom = true } = {}) {
  state.ctrl?.abort();
  const ctrl = state.ctrl = new AbortController();
  const signal = ctrl.signal;
  state.pin = { lat: p.lat, lng: p.lng };
  state.subjects = []; state.parking = []; state.townVantages = []; state.vantages = []; state.subject = null;
  state.hourly = null; state.tz = null;

  if (state.markers.pin) state.markers.pin.remove();
  const pinEl = document.createElement('div');
  pinEl.className = 'mk pin';
  pinEl.title = 'Your pin';
  state.markers.pin = new maplibregl.Marker({ element: pinEl, anchor: 'bottom' }).setLngLat([p.lng, p.lat]).addTo(map);
  clearMarkers('subjects'); clearMarkers('parking'); clearMarkers('cameras');
  resetMystic();
  resetToday();
  planner.reset();
  buildings.reset();

  const radius = +$('radius').value;
  if (zoom) map.easeTo({ center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), radius <= 1000 ? 15 : radius <= 2000 ? 14 : radius <= 5000 ? 12.5 : 11.5), duration: 600 });
  writeHash({ ...state.pin, zoom: null, radius, date: $('date').value });

  $('placeName').textContent = name || 'Dropped pin';
  $('placeCoords').textContent = formatCoord(state.pin);
  $('townViews').innerHTML = '<div class="loading">Views onto this place load after the sights and parking…</div>';
  $('viewsCount').textContent = '…';
  state.mapMovedByUser = false;
  $('shootCount').textContent = '…';
  $('parkCount').textContent = '…';
  $('shootList').innerHTML = '<div class="loading">Looking for things worth photographing…</div>';
  $('parkList').innerHTML = '<div class="loading">Looking for parking…</div>';
  $('savedNote').hidden = true;
  selectTab('shoot');
  show('place');
  renderLight();
  trips.renderBar();

  reverseGeocode(state.pin, { signal }).then(r => {
    if (signal.aborted || !r) return;
    state.place = r;
    if (!name) $('placeName').textContent = r.town || r.label || 'Dropped pin';
    trips.renderBar();
    planner.renamed();
    buildings.renamed();
  });
  forecast(state.pin, $('date').value, { signal }).then(f => {
    if (signal.aborted || !f) return;
    state.hourly = f;
    state.tz = f.timezone || null;
    renderLight();
    renderToday();
  });

  let extraItems = null;
  const mergeExtra = () => {
    if (!extraItems) return;
    for (const x of extraItems) {
      // A fountain or tower can come from both queries: keep one, merge its layers.
      const same = state.subjects.find(s => s.id === x.id || (s.tags.name && s.tags.name === x.tags.name && distance(s, x) < 90));
      if (same) same.layers = [...new Set([...(same.layers || []), ...x.layers])];
      else state.subjects.push(x);
    }
    extraItems = null;
    state.subjects.sort((p, q) => q.score - p.score);
  };
  const slowNote = () => {
    const msg = 'The first map data server is slow. Asking another one…';
    for (const id of ['shootList', 'parkList']) {
      const el = $(id).querySelector('.loading');
      if (el) el.textContent = msg;
    }
  };
  const t0 = performance.now();
  scanArea(state.pin, radius, { signal, onSlow: slowNote }).then(({ subjects, layerItems, parking, saved }) => {
    if (signal.aborted) return;
    if (saved) {
      $('savedNote').hidden = false;
      $('savedNote').textContent = `Sights and parking are from your saved trip ${saved.trip.name}, ${savedOn(saved.trip.savedAt)}.${saved.full ? '' : ' Part of this area is outside it, so some are missing.'}`;
    }
    state.lastScanMs = Math.round(performance.now() - t0);
    state.subjects = subjects;
    extraItems = layerItems;
    mergeExtra();
    renderSubjects();
    state.parking = parking;
    renderParking();
    state.today.ready = true;
    loadToday(signal);
    Promise.resolve(runTownViews(signal)).finally(() => { if (state.mysticOn && !signal.aborted) runMystic(); });
    photoDensity(state.pin, radius, { signal }).then(photos => {
      if (!signal.aborted && markHiddenGems(state.subjects, photos)) { renderSubjects(); renderToday(); }
    }).catch(() => {});
    if (!saved && needsFarParking(parking)) {
      farParking(state.pin, { signal }).then(list => {
        if (signal.aborted || !list.length) return;
        state.parking = list;
        renderParking();
      }).catch(() => { /* keep the near list */ });
    }
  }).catch(err => {
    if (signal.aborted) return;
    const retry = '<button class="ghost small" data-retry>Try again</button>';
    $('shootCount').textContent = '!';
    $('parkCount').textContent = '!';
    $('shootList').innerHTML = `<div class="error">${friendlyError(err)} ${retry}</div>`;
    $('parkList').innerHTML = `<div class="error">${friendlyError(err)} ${retry}</div>`;
    document.querySelectorAll('#shootList [data-retry], #parkList [data-retry]').forEach(b => { b.onclick = () => setPin(state.pin, { name, zoom: false }); });
    $('todayCount').textContent = '!';
    $('todayBody').innerHTML = `<div class="error">${friendlyError(err)} ${retry}</div>`;
    $('todayBody').querySelector('[data-retry]').onclick = () => setPin(state.pin, { name, zoom: false });
    $('viewsCount').textContent = '!';
    planner.setPlace(placeTarget(), []);
    buildings.setPlace(placeTarget(), []);
    $('townViews').innerHTML = `<div class="error">${friendlyError(err)} <button class="ghost small" data-retry>Try again</button></div>`;
    $('townViews').querySelector('[data-retry]').onclick = () => runTownViews(signal);
  });
}

function subjectMeta(s) {
  return `${s.label || KIND_LABEL[s.kind] || s.kind} · ${formatDistance(s.distance)} ${compass(s.bearing)} of the pin`;
}
function layerTags(s) {
  const extra = (s.layers || []).filter(l => l !== s.category);
  return extra.length ? `<span class="layer-tags">${extra.map(l => `<span class="layer-tag ${l}">${icon(l, 12)} ${esc(LAYER_LABEL[l])}</span>`).join('')}</span>` : '';
}
const badge = (s, extra = '') => `<span class="badge ${s.category}${extra}" aria-hidden="true">${icon(s.category, 18)}</span>`;

function renderSubjects() {
  const f = state.filter;
  const list = state.subjects.filter(s => f === 'all' || s.category === f || hasLayer(s, f));
  $('shootCount').textContent = state.subjects.length;
  if (!state.subjects.length) {
    $('shootList').innerHTML = '<div class="empty">Nothing photogenic is mapped here yet. Try a bigger area, or open “Views” for spots with a view onto this place.</div>';
  } else if (!list.length) {
    $('shootList').innerHTML = '<div class="empty">Nothing in this group. Try another filter.</div>';
  } else {
    $('shootList').innerHTML = list.slice(0, 80).map(s => `
      <button class="item" type="button" data-subject="${esc(s.id)}">
        ${badge(s)}
        <span class="body"><span class="title">${esc(s.name)}</span><span class="meta">${esc(subjectMeta(s))}</span>${layerTags(s)}</span>
        <span class="score"><b>${s.score}</b>score</span>
      </button>`).join('');
  }
  $('shootList').querySelectorAll('[data-subject]').forEach(b => b.addEventListener('click', () => openSubject(state.subjects.find(s => s.id === b.dataset.subject))));

  clearMarkers('subjects');
  fitToResults(list);
  for (const s of list.slice(0, 120)) {
    const el = markerButton(`subject ${s.category}`, '', `${s.name} (${s.label || KIND_LABEL[s.kind]})`);
    el.innerHTML = icon(s.category, 15) + (hasLayer(s, 'gem') ? `<span class="mk-flag gem">${icon('gem', 10)}</span>` : hasLayer(s, 'long') && s.category !== 'long' ? `<span class="mk-flag long">${icon('long', 10)}</span>` : '');
    el.dataset.id = s.id;
    state.markers.subjects.push(marker(el, s, () => openSubject(s)));
  }
  markTodaySpots();
}

/** Once per pin, zoom out just enough that every pin on the list is on screen. */
function fitToResults(list) {
  if (!list.length || state.fittedFor === state.pin) return;
  state.fittedFor = state.pin;
  const bounds = new maplibregl.LngLatBounds([state.pin.lng, state.pin.lat], [state.pin.lng, state.pin.lat]);
  list.slice(0, 60).forEach(s => bounds.extend([s.lng, s.lat]));
  const view = map.getBounds();
  if (view.contains(bounds.getNorthEast()) && view.contains(bounds.getSouthWest())) return;
  map.fitBounds(bounds, { padding: mapPadding(), maxZoom: 16, duration: 700 });
}

function renderParking() {
  const list = state.parking;
  $('parkCount').textContent = list.filter(p => p.fee === 'free').length || list.length;
  if (!list.length) {
    $('parkList').innerHTML = '<div class="empty">No car parks are mapped within 4 km. Street parking may still exist: check signs on site.</div>';
  } else {
    $('parkList').innerHTML = list.slice(0, 30).map(p => `
      <div class="item">
        <span class="badge ${p.fee}" aria-hidden="true">${icon('parking', 18)}</span>
        <span class="body">
          <span class="fee ${p.fee}">${FEE_LABEL[p.fee]}</span>
          <span class="title">${esc(p.name)}</span>
          <span class="meta">${formatDistance(p.distance)} from the pin · ${esc(p.kind)}</span>
          ${p.notes.length ? `<span class="notes">${esc(p.notes.join(' · '))}</span>` : ''}
          <span class="links"><a href="${mapsLink(p)}" target="_blank" rel="noopener">Directions</a><button class="ghost small" type="button" data-zoom="${p.lat},${p.lng}">Show on map</button><a href="${p.osmUrl}" target="_blank" rel="noopener">Map data</a></span>
        </span>
      </div>`).join('');
    $('parkList').querySelectorAll('[data-zoom]').forEach(b => b.addEventListener('click', () => {
      const [lat, lng] = b.dataset.zoom.split(',').map(Number);
      map.easeTo({ center: [lng, lat], zoom: 17 });
    }));
  }
  clearMarkers('parking');
  for (const p of list.slice(0, 60)) {
    state.markers.parking.push(marker(markerButton(`parking ${p.fee}`, 'P', `${FEE_LABEL[p.fee]} parking: ${p.name}, ${formatDistance(p.distance)}`), p, () => {
      selectTab('park');
      show('place');
    }));
  }
}

// ---------- Subject detail ----------
function vantageCard(v, i, target) {
  const los = v.los.status === 'clear'
    ? `<span class="ok">Clear over the terrain${v.los.margin > 0 ? ` by ${v.los.margin} m` : ''}</span>`
    : v.los.status === 'blocked'
      ? `<span class="bad">Terrain may block the view (${Math.abs(v.los.margin)} m)</span>`
      : v.los.status === 'onsite' ? '<span class="ok">You stand on the line itself</span>'
      : `<span class="warn">Not checked</span>`;
  const height = v.elevDiff == null ? '' : v.elevDiff > 3 ? `${v.elevDiff} m above the subject` : v.elevDiff < -3 ? `${-v.elevDiff} m below the subject` : 'About level with the subject';
  const light = v.light?.best ? `${v.light.best.label}, ${v.light.best.light} (about ${fmtTime(v.light.best.time)})` : '';
  const ideas = ideasFor(target, { vantage: v, tz: state.tz, times: state.times });
  const spotLE = ['pier', 'bridge'].includes(v.spot) ? ' · good for long exposures over water' : '';
  return `
    <article class="vantage" data-v="${i}">
      <div class="vantage-head">
        <span class="badge camera" aria-hidden="true">${i + 1}</span>
        <div class="body">
          <span class="title">${v.near ? `From ${esc(v.near)}` : `${esc(v.spotLabel)}${v.name ? `: ${esc(v.name)}` : ''}`}</span>
          <span class="meta">${v.source === 'mapped' ? '<b>Mapped in OpenStreetMap</b> · ' : v.source === 'computed' ? 'Worked out from the terrain · ' : ''}${v.near ? `${esc(v.spotLabel)}${v.name ? `: ${esc(v.name)}` : ''} · ` : ''}${formatDistance(v.distance)} away, looking ${v.viewCompass} (${Math.round(v.viewBearing)}°)${spotLE}</span>
        </div>
      </div>
      <dl class="facts">
        <dt>Lens</dt><dd><b>${v.lens.focal} mm</b> (≈${v.lens.equivalent} mm full-frame, ${Math.round(v.lens.fov)}° wide)${v.lens.note ? `<br><span class="warn">${esc(v.lens.note)}</span>` : ''}</dd>
        <dt>Sightline</dt><dd>${los}</dd>
        ${v.wide ? `<dt>In view</dt><dd>${v.wide === 'whole' ? '<span class="ok">The whole place, end to end</span>' : v.wide === 'part' ? 'Most of the place; one end hides behind the terrain' : 'The centre; both ends hide behind the terrain'}</dd>` : ''}
        ${height ? `<dt>Height</dt><dd>${height}</dd>` : ''}
        ${light ? `<dt>Light</dt><dd>${esc(light)}</dd>` : ''}
      </dl>
      <div class="links">
        <button class="ghost small" type="button" data-show="${i}">Show on map</button>
        <button class="ghost small" type="button" data-plan-v="${i}">Sun &amp; moon plan</button>
        <a href="${mapsLink(v)}" target="_blank" rel="noopener">Directions</a>
        <button class="ghost small" type="button" data-save-v="${i}">Save spot</button>
      </div>
      <details class="more"><summary>Photo ideas from here</summary>${ideasHTML(ideas)}</details>
    </article>`;
}

function ideasHTML(ideas) {
  return `<ul class="ideas">${ideas.map(i => `<li><b>${esc(i.title)}</b>${esc(i.how)}<span class="settings">${esc(i.settings)}</span></li>`).join('')}</ul>`;
}

function ndCalculatorHTML(kind) {
  const le = longExposureFor(kind);
  const stops = le?.stops || 10;
  return `
    <div class="section" id="ndCalc">
      <h3>Long exposure calculator</h3>
      ${le ? `<p class="muted">${esc(le.scene)}: aim for ${esc(le.target)}. ${esc(le.tip)}</p>` : ''}
      <div class="controls">
        <label>Metered shutter <input id="ndBase" value="1/125" size="6" inputmode="decimal" aria-describedby="ndHelp"></label>
        <label>ND filter <select id="ndStops">${ND_FILTERS.map(f => `<option value="${f.stops}" ${f.stops === stops ? 'selected' : ''}>${f.name}, ${f.stops} stops</option>`).join('')}</select></label>
      </div>
      <p id="ndHelp" class="small-print muted">Meter without the filter at f/8–f/11, ISO 100, then put the filter on.</p>
      <p id="ndResult" aria-live="polite"></p>
    </div>`;
}

function wireNdCalculator() {
  const update = () => {
    const base = parseShutter($('ndBase').value);
    const stops = +$('ndStops').value;
    if (!base) { $('ndResult').innerHTML = '<span class="warn">Type a shutter speed like 1/125 or 0.5.</span>'; return; }
    const t = ndTime(base, stops);
    const bulb = t > R50_MAX_TIMED ? ' Use Bulb with a remote or the R50’s bulb timer.' : '';
    $('ndResult').innerHTML = `With the filter: <b>${formatSeconds(t)}</b>.${esc(bulb)}`;
  };
  $('ndBase').addEventListener('input', update);
  $('ndStops').addEventListener('change', update);
  update();
}

async function openSubject(s) {
  if (!s) return;
  state.subjectCtrl?.abort();
  const ctrl = state.subjectCtrl = new AbortController();
  const signal = ctrl.signal;
  state.subject = s;
  state.vantages = [];
  show('subject');
  document.querySelectorAll('.mk.selected').forEach(e => e.classList.remove('selected'));
  document.querySelector(`.mk[data-id="${CSS.escape(s.id)}"]`)?.classList.add('selected');
  map.easeTo({ center: [s.lng, s.lat], zoom: Math.max(map.getZoom(), 15), duration: 500 });

  const isSaved = state.saved.some(x => x.id === s.id);
  $('subjectBody').innerHTML = `
    <div class="subject-head">
      ${badge(s)}
      <div><h2>${esc(s.name)}</h2><p class="eyebrow">${esc(subjectMeta(s))} · photo score ${s.score}</p>${layerTags(s)}</div>
    </div>
    ${layerNotes(s)}
    <div class="row">
      <button class="primary" type="button" id="findSpots">${s.kind === 'lines' ? 'Where to stand' : 'Where to shoot it from'}</button>
      <a class="btn ghost" href="${mapsLink(s)}" target="_blank" rel="noopener">Directions</a>
      <button class="ghost" type="button" id="saveSubject">${isSaved ? 'Saved' : 'Save'}</button>
    </div>
    <div id="vantageList" class="list" aria-live="polite"></div>
    <div class="section"><h3>History</h3><p class="small-print"><a href="${s.osmUrl}" target="_blank" rel="noopener">Map data for this place</a></p><div id="wiki"><div class="loading">Looking up history…</div></div></div>
    <div class="section"><h3>${icon('legend', 14)} Legends &amp; folklore</h3><div id="lore" aria-live="polite"><div class="loading">Looking for legends, witch lore and old stories…</div></div></div>
    <div class="section"><h3>Photos taken nearby</h3><div id="photos"><div class="loading">Looking for photos…</div></div></div>
    <div class="section"><h3>Photo ideas</h3>${ideasHTML(ideasFor(s, { tz: state.tz, times: state.times }))}</div>
    ${hasLayer(s, 'long') ? ndCalculatorHTML(s.kind) : ''}`;
  $('findSpots').addEventListener('click', () => s.kind === 'lines' ? showLineEnds(s) : runVantages(s, 'subject', $('vantageList'), signal));
  $('saveSubject').addEventListener('click', () => {
    state.saved = addSaved({ id: s.id, name: s.name, lat: s.lat, lng: s.lng, type: KIND_LABEL[s.kind], note: subjectMeta(s) });
    $('saveSubject').textContent = 'Saved';
    renderSavedCount();
  });
  if (hasLayer(s, 'long')) wireNdCalculator();

  if (s.tags.wikipedia || s.tags.wikidata) {
    wikiSummary(s.tags, { signal }).then(w => {
      if (signal.aborted) return;
      $('wiki').innerHTML = w
        ? `<div class="wiki">${w.thumbnail ? `<img src="${esc(w.thumbnail)}" alt="">` : ''}<div><p>${esc(w.extract)}</p><a href="${esc(w.url)}" target="_blank" rel="noopener">Read more on Wikipedia (${esc(w.lang)})</a></div></div>`
        : noHistory(s);
    }).catch(() => { if (!signal.aborted) $('wiki').innerHTML = noHistory(s); });
  } else {
    $('wiki').innerHTML = noHistory(s);
  }

  loadLore(s, signal);

  commonsNearby(s, photoRadius(s.kind), { signal }).then(list => {
    if (signal.aborted) return;
    $('photos').innerHTML = list.length
      ? `<div class="photos">${list.slice(0, 9).map(p => `<a href="${esc(p.page)}" target="_blank" rel="noopener" title="${esc(p.title)}${p.author ? ' by ' + esc(p.author) : ''}${p.licence ? ' (' + esc(p.licence) + ')' : ''}"><img src="${esc(p.thumb)}" alt="${esc(p.title)}" loading="lazy"></a>`).join('')}</div><p class="small-print muted">Geotagged photos from Wikimedia Commons. Tap one for its author and licence.</p>`
      : '<div class="empty">No geotagged photos found right here.</div>';
  }).catch(() => { if (!signal.aborted) $('photos').innerHTML = '<div class="empty">Photos could not be loaded.</div>'; });
}

/** One story: title, when, the full text, and where it comes from. */
function storyHTML(st, { short = false } = {}) {
  const text = short && st.text.length > 260 ? st.text.slice(0, st.text.lastIndexOf(' ', 250)) + '…' : st.text;
  const src = (st.sources || []).map(x => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title)}</a>`).join(' · ');
  const tag = st.origin === 'mine' ? '<span class="claim mine">Your note</span>' : claimTag(st.claim);
  return `<div class="story ${esc(st.kind)}">
    <p class="story-title">${icon(st.kind, 14)} <b>${esc(st.title)}</b> ${tag}${st.when ? ` <span class="muted">${esc(st.when)}</span>` : ''}</p>
    <p>${esc(text)}</p>
    ${src && !short ? `<p class="small-print muted">Source: ${src}</p>` : ''}
  </div>`;
}

/** The subject card's legends: local stories, Wikipedia, and the user's own notes. */
function loadLore(s, signal) {
  const box = $('lore');
  const draw = stories => {
    if (signal.aborted) return;
    const mine = stories.filter(x => x.origin === 'mine');
    const rest = stories.filter(x => x.origin !== 'mine');
    box.innerHTML = `${rest.length ? rest.map(st => storyHTML(st)).join('') : `<div class="empty">No legend found for this spot in local sources or Wikipedia${langsNote(s)}. If you know one, add it below: it stays on this device.</div>`}
      ${mine.map((st, i) => storyHTML(st).replace('</div>', `<p><button class="ghost small" type="button" data-unmine="${i}">Remove my note</button></p></div>`)).join('')}
      <details class="more add-story"><summary>Add a story you know</summary>
        <textarea id="mineText" rows="4" placeholder="A legend, a witch story, what the old people say about this place…"></textarea>
        <button class="ghost small" type="button" id="mineSave">Save on this device</button>
      </details>`;
    box.querySelector('#mineSave').addEventListener('click', () => {
      const t = box.querySelector('#mineText').value.trim();
      if (!t) return;
      addMine(s.id, t);
      run();
    });
    box.querySelectorAll('[data-unmine]').forEach(b => b.addEventListener('click', () => { removeMine(s.id, +b.dataset.unmine); run(); }));
  };
  // Stories the Energy & myth layer already found show at once; the rest follow.
  if (s.stories?.length) draw(s.stories);
  const run = () => storiesFor(s, { signal }).then(list => {
    const seen = new Set(list.map(x => x.id));
    draw([...(s.stories || []).filter(x => !seen.has(x.id)), ...list]);
  }).catch(() => { if (!signal.aborted) draw(s.stories || []); });
  run();
}
const langsNote = s => s.tags?.wikipedia || s.tags?.wikidata ? '' : ' (this place has no Wikipedia article)';

function layerNotes(s) {
  const notes = [];
  if (s.claim) {
    const on = allMysticLines().filter(l => l.members?.includes(s.id)).map(l => l.name);
    notes.push(`${icon(s.kind, 14)} ${claimTag(s.claim)} <b>${esc(s.label)}.</b> ${esc(s.why || '')}${on.length ? ` On ${esc(on.join('; '))}.` : ''}${s.source === 'Wikidata' ? ' Location from Wikidata.' : ''}`);
  }
  if (hasLayer(s, 'gem')) notes.push(`${icon('gem', 14)} <b>Hidden gem:</b> ${s.photoCount ? 'only one geotagged photo' : 'no geotagged photos'} on Wikimedia Commons within 80 m, and no Wikipedia article. Few people shoot it.`);
  if (s.kind === 'rooftop') notes.push(`${icon('rooftop', 14)} <b>${s.climbable ? 'Climb it for a view over the rooftops.' : 'Not open to the public according to the map.'}</b> ${esc((s.notes || []).join(' · ') || 'Opening hours and fees are not mapped: check before you go.')}`);
  if (s.kind === 'lines') notes.push(`${icon('lines', 14)} <b>${Math.round(s.length)} m, ${Math.round(s.straightness * 100)}% straight.</b> ${esc(s.standNote)}`);
  if (hasLayer(s, 'reflection')) {
    const am = hourlyAt(state.times?.sunrise), pm = hourlyAt(state.times?.sunset);
    const calm = [am && `${Math.round(am.wind)} km/h at sunrise`, pm && `${Math.round(pm.wind)} km/h at sunset`].filter(Boolean).join(', ');
    notes.push(`${icon('reflection', 14)} <b>Reflections need still air.</b> Best around sunrise (${fmtTime(state.times?.sunrise)}) when wind is usually lowest${calm ? `. Forecast wind: ${esc(calm)}` : ''}.`);
  }
  return notes.length ? `<div class="layer-notes">${notes.map(n => `<p>${n}</p>`).join('')}</div>` : '';
}

/** For a leading line, the camera positions are its two ends, looking along it. */
function showLineEnds(s) {
  const [a, b] = s.ends;
  const make = (from, to, which) => {
    const view = bearing(from, to);
    return {
      lat: from.lat, lng: from.lng, name: '', spot: 'line', spotLabel: `${which} end of the ${s.label.toLowerCase()}`,
      distance: distance(from, to), viewBearing: view, viewCompass: compass(view), fromTarget: 0,
      lens: { focal: 18, ideal: 18, equivalent: 29, fov: horizontalFov(18), note: '' },
      los: { status: 'onsite', margin: null }, elevDiff: null,
      light: lightPlan(to, from, placeNoon()), score: 0,
    };
  };
  state.vantages = [make(a, b, 'This'), make(b, a, 'Far')];
  renderVantages({ vantages: state.vantages, checked: 2, band: { near: 0, far: s.length, size: s.length, axis: 'width', sizeSource: 'mapped length' }, terrainChecked: false, lineMode: true }, { ...s, lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 }, 'subject', $('vantageList'));
}

function noHistory(s) {
  const q = encodeURIComponent(`${s.tags.name || s.name} ${state.place?.town || ''}`.trim());
  return `<div class="empty">No history article is linked to this place in OpenStreetMap. <a href="https://www.google.com/search?q=${q}+history" target="_blank" rel="noopener">Search the web</a></div>`;
}

async function runVantages(target, mode, container, signal) {
  const btn = mode === 'subject' ? $('findSpots') : null;
  if (btn) btn.disabled = true;
  container.innerHTML = `<div class="loading">Checking spots around ${esc(target.name || 'this place')} for a clear view and the right focal length…</div>`;
  try {
    const res = await findVantages(target, { mode, date: placeNoon(), signal });
    if (signal.aborted) return;
    if (mode === 'subject') state.vantages = res.vantages;
    else { state.townVantages = res.vantages; $('viewsCount').textContent = res.vantages.length; planner.setPlace(target, res.vantages); buildings.setPlace(target, res.vantages); renderToday(); }
    renderVantages(res, target, mode, container);
  } catch (err) {
    if (signal.aborted) return;
    if (mode === 'town') {
      planner.setPlace(target, []);
      buildings.setPlace(target, []);
      $('viewsCount').textContent = '!';
      container.innerHTML = `<div class="error">${friendlyError(err)} <button class="ghost small" data-retry>Try again</button></div>`;
      container.querySelector('[data-retry]').onclick = () => runTownViews(signal);
    } else container.innerHTML = `<div class="error">${friendlyError(err)}</div>`;
  } finally {
    if (btn) btn.disabled = false;
  }
}

// Views onto the pinned place are worked out as soon as the area scan is done
// (one request after the other, so the two never compete for the free map
// servers' few query slots) and shown on the map as numbered camera pins.
const placeTarget = () => ({ ...state.pin, name: $('placeName').textContent, kind: 'town', tags: {} });
function runTownViews(signal) {
  if (!state.pin || signal.aborted) return;
  return runVantages(placeTarget(), 'town', $('townViews'), signal);
}

function renderVantages(res, target, mode, container) {
  const list = res.vantages;
  const head = res.lineMode ? '<p class="small-print muted">Stand at either end, camera low, and look along the line. 18–24 mm makes it stretch into the frame.</p>'
    : res.terrainSource === 'terrain' ? `<p class="small-print muted">Searched the hills and valleys all around, ${formatDistance(res.band.near)}–${formatDistance(res.band.far)} away: ${esc(target.name || 'this place')} can be seen from about ${Math.round(100 * res.seenFrom / Math.max(1, res.checked))}% of them. These are the best spots on a path or street, with a clear sightline over the terrain (30 m terrain data, so trees and buildings are not included: the Buildings tab checks the buildings), sized for the ${CAMERA.minFocal}–${CAMERA.maxFocal} mm. ${res.mappedViews ? `${res.mappedViews} ${res.mappedViews === 1 ? 'is a viewpoint' : 'are viewpoints'} mapped in OpenStreetMap; the rest are worked out from the terrain, not known photo spots.` : 'None of the mapped viewpoints nearby can see it, so all of these are worked out from the terrain, not known photo spots.'}${res.hiddenMapped ? ` ${res.hiddenMapped} mapped ${res.hiddenMapped === 1 ? 'viewpoint is' : 'viewpoints are'} left out because hills block the view onto it.` : ''}</p>`
    : `<p class="small-print muted">Checked ${res.checked} spots ${formatDistance(res.band.near)}–${formatDistance(res.band.far)} away, sized for a ${Math.round(res.band.size)} m ${res.band.axis === 'height' ? 'tall' : 'wide'} subject (${esc(res.band.sizeSource)}) on the ${CAMERA.minFocal}–${CAMERA.maxFocal} mm.${res.terrainChecked ? ` Sightlines use 90 m terrain data, so buildings and trees are not included.` : ' Terrain data was unavailable, so sightlines are not checked.'}</p>`;
  if (!list.length) {
    container.innerHTML = head + '<div class="empty">No mapped paths or viewpoints at the right distance. Try the satellite map to look for open ground.</div>';
    return;
  }
  container.innerHTML = head + list.map((v, i) => vantageCard(v, i, mode === 'town' ? { ...target, kind: 'town' } : target)).join('');
  if (res.lineMode) container.querySelectorAll('.vantage .facts dd b').forEach(b => { b.textContent = '18–24 mm'; });
  container.querySelectorAll('[data-show]').forEach(b => b.addEventListener('click', () => focusVantage(+b.dataset.show, list, target)));
  container.querySelectorAll('[data-save-v]').forEach(b => b.addEventListener('click', () => {
    const v = list[+b.dataset.saveV];
    state.saved = addSaved({ id: `v-${v.lat.toFixed(5)},${v.lng.toFixed(5)}`, name: `Shoot ${target.name || 'view'} from here`, lat: v.lat, lng: v.lng, type: 'Camera position', note: `${v.lens.focal} mm, looking ${v.viewCompass}, ${formatDistance(v.distance)} away` });
    b.textContent = 'Saved';
    renderSavedCount();
  }));

  container.querySelectorAll('[data-plan-v]').forEach(b => b.addEventListener('click', () => planner.open(target, list, +b.dataset.planV, { back: mode === 'subject' })));

  container.querySelector('.vantage')?.classList.add('active');
  if (mode === 'town') {
    // Arrives on its own after the pin: draw the pins only while the place is
    // on screen, and zoom out to them unless the user has moved the map since.
    if (state.view !== 'place') return;
    renderTownVantageMarkers();
    drawVantageOverlays(0);
    if (!state.mapMovedByUser) fitToViews(list, target);
    return;
  }
  const key = 'cameras';
  clearMarkers(key);
  list.forEach((v, i) => {
    state.markers[key].push(marker(markerButton('camera', String(i + 1), cameraTitle(v, i)), v, () => focusVantage(i, list, target)));
  });
  drawVantageOverlays(0);
  fitToViews(list, target);
}

const cameraTitle = (v, i) => `Camera position ${i + 1}: ${v.lens.focal} mm, ${formatDistance(v.distance)}`;

function fitToViews(list, target) {
  const bounds = new maplibregl.LngLatBounds([target.lng, target.lat], [target.lng, target.lat]);
  list.forEach(v => bounds.extend([v.lng, v.lat]));
  map.fitBounds(bounds, { padding: mapPadding(), maxZoom: 17, duration: 600 });
}

function renderTownVantageMarkers() {
  if (!state.townVantages.length) return;
  clearMarkers('cameras');
  state.townVantages.forEach((v, i) => state.markers.cameras.push(marker(markerButton('camera', String(i + 1), cameraTitle(v, i)), v, () => { selectTab('views'); focusVantage(i, state.townVantages, state.pin); })));
}

function focusVantage(i, list, target) {
  const v = list[i];
  document.querySelectorAll('.vantage').forEach(el => el.classList.toggle('active', +el.dataset.v === i));
  document.querySelector(`.vantage[data-v="${i}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  drawVantageOverlays(i);
  const bounds = new maplibregl.LngLatBounds([v.lng, v.lat], [v.lng, v.lat]).extend([target.lng, target.lat]);
  map.fitBounds(bounds, { padding: mapPadding(), maxZoom: 18, duration: 500 });
}

function mapPadding() {
  const mobile = matchMedia('(max-width: 720px)').matches;
  return mobile ? { top: 150, bottom: window.innerHeight * 0.55, left: 30, right: 30 } : { top: 60, bottom: 60, left: 520, right: 70 };
}

// ---------- Saved ----------
function renderSavedCount() { $('savedCount').textContent = state.saved.length; }
function renderSaved() {
  $('savedList').innerHTML = state.saved.length
    ? state.saved.map(x => `
      <div class="item"><span class="body"><span class="title">${esc(x.name)}</span><span class="meta">${esc(x.type || '')}${x.note ? ' · ' + esc(x.note) : ''}</span>
        <span class="links"><button class="ghost small" type="button" data-go="${esc(x.id)}">Show</button><a href="${mapsLink(x)}" target="_blank" rel="noopener">Directions</a><button class="ghost small" type="button" data-del="${esc(x.id)}">Remove</button></span></span></div>`).join('')
    : '<div class="empty">Nothing saved yet. Use Save on a place, subject or camera position.</div>';
  $('savedList').querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => { state.saved = removeSaved(b.dataset.del); renderSaved(); renderSavedCount(); }));
  $('savedList').querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => {
    const x = state.saved.find(s => s.id === b.dataset.go);
    if (x) map.easeTo({ center: [x.lng, x.lat], zoom: 16 });
  }));
  $('exportGpx').disabled = !state.saved.length;
}
let viewBeforeSaved = 'intro';
$('savedBtn').addEventListener('click', () => { if (state.view !== 'saved') viewBeforeSaved = state.view; renderSaved(); trips.renderList(); show('saved'); });
$('savedBack').addEventListener('click', () => show(viewBeforeSaved));
$('exportGpx').addEventListener('click', () => download('photo-scout-spots.gpx', toGPX(state.saved)));
$('savePlace').addEventListener('click', () => {
  if (!state.pin) return;
  const name = $('placeName').textContent;
  state.saved = addSaved({ id: `p-${state.pin.lat.toFixed(5)},${state.pin.lng.toFixed(5)}`, name, lat: state.pin.lat, lng: state.pin.lng, type: 'Place' });
  renderSavedCount();
  toast(`Saved ${name}.`);
});
$('sharePlace').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(location.href); toast('Link copied.'); } catch { toast(location.href); }
});

// ---------- Offline trips ----------
const trips = initTrips({
  map, state, toast,
  openTrip: t => {
    if (!t) return;
    $('radius').value = String(t.radius);
    setPin({ lat: t.lat, lng: t.lng }, { name: t.name });
  },
});

// ---------- Tabs, filters, search ----------
const tabs = ['shoot', 'today', 'park', 'views', 'build', 'plan', 'mystic'];
function selectTab(name) {
  for (const t of tabs) {
    const on = t === name;
    $(`tab-${t}`).setAttribute('aria-selected', String(on));
    $(`tab-${t}`).tabIndex = on ? 0 : -1;
    $(`panel-${t}`).hidden = !on;
  }
  if (name === 'today') renderToday();
  markTodaySpots();
  drawVantageOverlays();
  planner.sync();
  buildings.sync();
}
tabs.forEach((t, i) => {
  $(`tab-${t}`).addEventListener('click', () => {
    if (!state.pin) { toast('Drop a pin on the map or search a place first.'); return; }
    if (t === 'build') buildings.home(state.view === 'subject' ? state.subject : null);
    if (state.view !== 'place') { state.subjectCtrl?.abort(); state.vantages = []; show('place'); }
    $('panel').classList.remove('collapsed');
    if (t === 'plan') planner.home();
    selectTab(t);
    if (t === 'views' && state.townVantages.length) fitToViews(state.townVantages, state.pin);
    if (t === 'mystic' && state.mystic) fitToMystic();
  });
  $(`tab-${t}`).addEventListener('keydown', e => {
    const fwd = e.key === 'ArrowRight' || e.key === 'ArrowDown', back = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
    if (!fwd && !back) return;
    e.preventDefault();
    const next = tabs[(i + (fwd ? 1 : tabs.length - 1)) % tabs.length];
    $(`tab-${next}`).click();
    $(`tab-${next}`).focus();
  });
});
document.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon, el.classList.contains('rail-ic') ? 20 : 18); });
const chip = l => `<button class="chip" type="button" aria-pressed="${l.id === 'all'}" data-cat="${l.id}">${l.id === 'all' ? '' : icon(l.id, 12) + ' '}${esc(l.label)}</button>`;
$('chips').innerHTML = LAYER_GROUPS.map(g => `
  <div class="filter-row"><span class="filter-label">${esc(g.label)}</span><div class="chips">${(g.id === 'subject' ? [LAYERS[0]] : []).concat(LAYERS.filter(l => l.group === g.id)).map(chip).join('')}</div></div>`).join('');
$('chips').addEventListener('click', e => {
  let chip = e.target.closest('[data-cat]');
  if (!chip) return;
  // Tapping the active filter again goes back to everything.
  if (chip.getAttribute('aria-pressed') === 'true' && chip.dataset.cat !== 'all') chip = $('chips').querySelector('[data-cat=all]');
  state.filter = chip.dataset.cat;
  $('chips').querySelectorAll('[data-cat]').forEach(c => c.setAttribute('aria-pressed', String(c === chip)));
  renderSubjects();
});
$('backBtn').addEventListener('click', () => {
  state.subjectCtrl?.abort();
  state.vantages = [];
  show('place');
});

let searchCtrl;
$('searchForm').addEventListener('submit', async e => {
  e.preventDefault();
  const q = $('search').value.trim();
  if (!q) return;
  const coords = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (coords) { $('searchResults').hidden = true; setPin({ lat: +coords[1], lng: +coords[2] }); return; }
  searchCtrl?.abort();
  searchCtrl = new AbortController();
  const ul = $('searchResults');
  ul.hidden = false;
  ul.innerHTML = '<li class="loading">Searching…</li>';
  try {
    const results = await searchPlaces(q, { signal: searchCtrl.signal });
    ul.innerHTML = results.length
      ? results.map((r, i) => `<li><button type="button" data-i="${i}">${esc(r.name)}<small>${esc(r.context)}</small></button></li>`).join('')
      : '<li class="empty">No places found. Try another spelling, or click the map.</li>';
    ul.querySelectorAll('[data-i]').forEach(b => b.addEventListener('click', () => {
      const r = results[+b.dataset.i];
      ul.hidden = true;
      setPin(r, { name: r.name });
    }));
  } catch (err) {
    if (!searchCtrl.signal.aborted) ul.innerHTML = '<li class="error">Search is not responding. Click the map instead, or try again.</li>';
  }
});

function locate({ today = false } = {}) {
  if (!navigator.geolocation) { toast('Location is not available in this browser.'); return; }
  navigator.geolocation.getCurrentPosition(
    pos => {
      setPin({ lat: pos.coords.latitude, lng: pos.coords.longitude }, { name: 'Your location' });
      if (today) selectTab('today');
    },
    () => toast('Could not get your location. Allow location access, or click the map.'),
    { enableHighAccuracy: true, timeout: 10000 },
  );
}
$('locateBtn').addEventListener('click', () => locate());
$('todayNearMe').addEventListener('click', () => {
  // A trip for tonight can start a little further away than a walk around a pin.
  $('radius').value = '5000';
  locate({ today: true });
});

$('radius').addEventListener('change', () => { if (state.pin) setPin(state.pin, { name: $('placeName').textContent, zoom: true }); });
$('date').addEventListener('change', dateChanged);
function dateChanged() {
  if (!state.pin || !$('date').value) return;
  writeHash({ ...state.pin, radius: +$('radius').value, date: $('date').value });
  forecast(state.pin, $('date').value).then(f => { if (f) { state.hourly = f; state.tz = f.timezone || state.tz; } renderLight(); renderToday(); });
  renderLight();
  if (state.today) {
    Object.assign(state.today, { wx: undefined, chosen: null });
    if (state.today.ready) loadToday(state.ctrl.signal);
    renderToday();
  }
}

// Only moves the user makes (drag, wheel, pinch) carry an originalEvent.
map.on('movestart', e => { if (e.originalEvent) state.mapMovedByUser = true; });
map.on('click', e => setPin({ lat: e.lngLat.lat, lng: e.lngLat.lng }, { zoom: false }));

// Bottom sheet on phones: tap the handle to cycle sizes.
$('sheetHandle').addEventListener('click', () => {
  const p = $('panel');
  if (p.classList.contains('expanded')) { p.classList.remove('expanded'); p.classList.add('collapsed'); }
  else if (p.classList.contains('collapsed')) p.classList.remove('collapsed');
  else p.classList.add('expanded');
});

const legendItem = (cls, ic, label) => `<span class="legend-item"><span class="mk-dot ${cls}">${icon(ic, 11)}</span>${esc(label)}</span>`;
$('legend').innerHTML = [
  ...LAYER_GROUPS.map(g => [g.label, LAYERS.filter(l => l.group === g.id).map(l => legendItem(l.id, l.id, l.label))]),
  ['Getting there', [legendItem('free', 'parking', 'Free parking'), legendItem('unknown', 'parking', 'Check on site'), legendItem('camera', 'camera', 'Camera position')]],
  ['Energy & myth (on request)', [...Object.entries(MYSTIC_KINDS).map(([id, k]) => legendItem(id, id, k.label)), ...Object.entries(MYSTIC_LINE_TYPES).map(([id, k]) => legendItem(`line-${id}`, id, k.label))]],
].map(([title, items]) => `<div class="legend-group"><span class="legend-title">${esc(title)}</span><div class="legend-items">${items.join('')}</div></div>`).join('');
// ---------- Shoot today ----------
// Ranked again whenever something new arrives: the forecast, the terrain, the
// views onto the place, hidden gems. `today.wx` is undefined while loading and
// null when there is no forecast.
function resetToday() {
  state.today = { ready: false, wx: undefined, points: [], dem: null, chosen: null, plan: null, run: 0 };
  $('todayCount').textContent = '…';
  $('todayTeaser').hidden = true;
  $('todayTitle').textContent = todayTitle();
  $('todayBody').innerHTML = '<div class="loading">Matching the spots here with the light and weather…</div>';
}

const isTodayPicked = () => Math.abs(Date.now() - placeNoon()) < 12 * 3600000;
function todayTitle() {
  if (isTodayPicked()) return 'Shoot today';
  return `Shoot on ${new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date($('date').value))}`;
}

function loadToday(signal) {
  const t = state.today, run = ++t.run, pin = state.pin, noon = placeNoon();
  const stale = () => signal.aborted || t !== state.today || run !== t.run;
  const points = forecastPoints(noon, pin);
  lightForecast(points, new Date(+noon - 24 * 3600000), new Date(+noon + 48 * 3600000), { signal }).then(async wx => {
    // Near the end of the forecast the extra days do not exist: ask for the day itself.
    if (!wx && !stale()) wx = await lightForecast(points, new Date(+noon - 12 * 3600000), new Date(+noon + 12 * 3600000), { signal });
    if (stale()) return;
    t.points = points;
    t.wx = wx;
    renderToday();
  });
  if (!t.dem) {
    // Coarse terrain (about 110 m) out to the hills that can hide a low sun.
    loadDEM(pin, 27000, { signal, z: 10 }).then(dem => {
      if (signal.aborted || t !== state.today) return;
      t.dem = dem;
      renderToday();
    }).catch(() => { /* without terrain, hills are not taken into account */ });
  }
}

const TODAY_DAY = { tomorrow: ' tomorrow', today: '', date: '' };
const winTime = w => w.id === 'day' ? `${fmtTime(w.start)}–${fmtTime(w.end)}` : fmtTime(w.key);
const TODAY_NOTE = {
  sunGone: n => `Hills hide the sun here from about ${fmtTime(n.time)}`,
  sunLate: n => `The sun clears the hills here at about ${fmtTime(n.time)}`,
  noSun: () => 'Hills keep the low sun off this spot',
  rain: n => `${n.value}% chance of rain`,
  gust: n => `Gusts to ${n.value} km/h: weigh the tripod down`,
};

function renderToday() {
  const t = state.today;
  if (!t?.ready || !state.pin) return;
  $('todayTitle').textContent = todayTitle();
  if (t.wx === undefined) {
    $('todayCount').textContent = '…';
    $('todayTeaser').hidden = true;
    $('todayBody').innerHTML = '<div class="loading">Reading the cloud, wind and rain forecast…</div>';
    return;
  }
  const spots = spotsFrom(state.subjects, state.townVantages, state.pin, $('placeName').textContent);
  const plan = t.plan = planToday({ spots, pin: state.pin, noon: placeNoon(), points: t.points, wx: t.wx, dem: t.dem, radius: +$('radius').value });
  const { windows } = plan;
  if (!windows.length || !spots.length) {
    $('todayCount').textContent = '0';
    $('todayTeaser').hidden = true;
    $('todayBody').innerHTML = `<div class="empty">${windows.length ? 'No mapped spots to rank here. Try a bigger area.' : 'The sun does not rise or set here on this date, so there are no light windows to rank.'}</div>`;
    return markTodaySpots();
  }
  const keyOf = w => `${w.win.id}/${w.win.day}`;
  const pick = windows.find(w => keyOf(w) === t.chosen) || windows[plan.best];
  const focused = document.activeElement?.dataset?.win;
  const best = windows[plan.best];
  $('todayCount').textContent = pick.list.length;

  const top = best.list[0];
  if (top) $('todayTeaser').innerHTML = `
    <span class="badge today" aria-hidden="true">${icon('today', 18)}</span>
    <span class="body"><span class="title">Best light: ${esc(best.win.label.toLowerCase())}${TODAY_DAY[best.win.day]}, ${winTime(best.win)}</span><span class="meta">${esc(top.title)} · ${esc(top.spot.name)}</span></span>
    ${todayScore(best.score)}`;

  $('todayBody').innerHTML = `
    <div class="today-windows" role="group" aria-label="Time of day">${windows.map(w => `
      <button class="today-win" type="button" aria-pressed="${w === pick}" data-win="${keyOf(w)}">
        <span><span>${esc(w.win.label)}${TODAY_DAY[w.win.day]}</span><b>${winTime(w.win)}</b></span>
        ${w.score == null ? '' : todayScore(w.score)}
      </button>`).join('')}</div>
    ${todaySky(pick)}
    <div class="list">${pick.list.map(todayItem).join('') || '<div class="empty">Nothing here suits this time of day. Try another one.</div>'}</div>`;
  $('todayBody').querySelectorAll('[data-win]').forEach(b => {
    b.addEventListener('click', () => { t.chosen = b.dataset.win; renderToday(); });
    if (b.dataset.win === focused) b.focus({ preventScroll: true });
  });
  $('todayBody').querySelectorAll('[data-spot]').forEach(b => b.addEventListener('click', () => {
    const { spot } = pick.list[+b.dataset.spot];
    if (spot.type === 'subject') return openSubject(spot.ref);
    selectTab('views');
    focusVantage(spot.index, state.townVantages, state.pin);
  }));
  t.top = new Set(pick.list.map(r => r.spot.id));
  markTodaySpots();
}

const todayScore = s => `<span class="score"><b>${s}</b>${bandOf(s)}</span>`;

function todaySky(w) {
  const v = w.v;
  if (!v) return '<div class="callout today-sky"><p>There is no forecast for this time, so the spots are ranked by the light alone.</p></div>';
  const n = x => Number.isFinite(x) ? Math.round(x) : '?';
  const lowSun = w.win.id === 'sunrise' || w.win.id === 'sunset';
  const colour = lowSun && w.colour != null ? Math.round(w.colour * 100) : null;
  const toward = w.blocked == null ? null : w.blocked < 0.25 ? ['ok', 'Clear'] : w.blocked < 0.55 ? ['warn', 'Some cloud in the way'] : ['bad', 'Blocked by cloud'];
  const wind = windAdvice(v.wind);
  return `<div class="callout today-sky">
    <p><b>${colour != null ? `Sky colour: ${bandOf(colour).toLowerCase()} (${colour} of 100)` : w.win.id === 'day' ? `Best hour: around ${fmtTime(w.when)}` : 'Weather at blue hour'}</b></p>
    <dl class="facts">
      <dt>Cloud</dt><dd>high ${n(v.high)}%, mid ${n(v.mid)}%, low ${n(v.low)}%</dd>
      ${toward && lowSun ? `<dt>Toward the sun</dt><dd class="${toward[0]}">${toward[1]}</dd>` : ''}
      <dt>Rain</dt><dd>${n(v.rainProb)}% chance</dd>
      <dt>Wind</dt><dd class="${wind && wind.level !== 'ok' ? wind.level : ''}">${n(v.wind)} km/h, gusts ${n(v.gust)}</dd>
    </dl>
    <details class="more"><summary>How the scores work</summary><ul>
      <li>High and mid cloud over 30–70% of the sky catches the most colour. Low cloud blocks it, both here and up to 220 km toward the sun.</li>
      <li>Each spot gets the photo that suits it and the weather best. The score combines that match, the light direction${state.today.dem ? ', hills that hide the low sun' : ''} and how photogenic the spot is.</li>
      <li>It is an estimate from the forecast, so check again shortly before you leave. Trees and buildings are not included.</li>
    </ul></details>
  </div>`;
}

function todayItem(r, i) {
  const { spot } = r;
  const meta = [r.arrive < Date.now() && r.at > Date.now() - 1800000 ? 'Go now' : `Be there by ${fmtTime(r.arrive)}`, `${formatDistance(spot.distance)} ${compass(spot.bearing)} of the pin`, r.stand, spot.focal ? `${spot.focal} mm` : '', r.nd].filter(Boolean).join(' · ');
  const why = r.why.join(', ');
  return `
    <button class="item" type="button" data-spot="${i}">
      <span class="badge ${spot.category}" aria-hidden="true">${icon(spot.category, 18)}</span>
      <span class="body">
        <span class="title">${esc(spot.name)}</span>
        <span class="today-shot">${icon(r.icon, 13)} ${esc(r.title)}</span>
        <span class="meta">${esc(meta)}</span>
        ${why ? `<span class="notes">${esc(why[0].toUpperCase() + why.slice(1))}.</span>` : ''}
        ${r.notes.map(n => `<span class="notes warn">${esc(TODAY_NOTE[n.type](n))}.</span>`).join('')}
        ${i < 3 && r.how ? `<span class="notes">${esc(r.how)}</span>` : ''}
      </span>
      ${todayScore(r.score)}
    </button>`;
}

/** While the Today tab is open, the listed spots stand out on the map. */
function markTodaySpots() {
  const open = state.view === 'place' && $('tab-today').getAttribute('aria-selected') === 'true' && !!state.today?.top?.size;
  document.body.classList.toggle('today-open', open);
  for (const m of state.markers.subjects) m.getElement().classList.toggle('top', open && state.today.top.has(m.getElement().dataset.id));
  if (state.today?.plan) $('todayTeaser').hidden = !state.today.plan.windows.some(w => w.list.length) || $('tab-today').getAttribute('aria-selected') === 'true';
}
$('todayTeaser').addEventListener('click', () => $('tab-today').click());

// ---------- Energy & myth (loads only on request) ----------
const LINE_COLOR = { ley: '#e58cff', synchronic: '#5fe0d0', famous: '#ffd76e', fault: '#e0533a' };
const claimTag = c => `<span class="claim ${c}">${esc(CLAIM_LABEL[c] || c)}</span>`;
const nearFaults = m => (m.geology?.lines || []).filter(l => l.distanceFromPin <= m.radius * 2).slice(0, 12);
const allMysticLines = () => state.mystic ? [...state.mystic.ley.lines, ...state.mystic.synchronic.lines, state.mystic.synchronic.meridian, ...state.mystic.famous, ...nearFaults(state.mystic)].filter(Boolean) : [];
const pTxt = p => `p ≈ ${p < 0.01 ? '< 0.01' : (Math.round(p * 100) / 100).toFixed(2)}`;
const fmt1 = x => String(Math.round(x * 10) / 10);

function resetMystic() {
  state.mysticCtrl?.abort();
  state.mystic = null;
  state.mysticActiveLine = null;
  clearMarkers('mystic');
  drawMysticLines();
  $('mysticCount').hidden = !state.mysticOn;
  $('mysticCount').textContent = '…';
  $('mysticChips').hidden = true;
  $('mysticBtn').hidden = state.mysticOn;
  $('mysticBody').innerHTML = state.mysticOn ? '<div class="loading">Energy places and lines load after the sights, parking and views…</div>' : '';
}

function runMystic() {
  if (!state.pin) return;
  state.mysticOn = true;
  state.mysticCtrl?.abort();
  const ctrl = state.mysticCtrl = new AbortController();
  const { signal } = ctrl;
  const radius = +$('radius').value;
  $('mysticBtn').hidden = true;
  $('mysticCount').hidden = false;
  $('mysticCount').textContent = '…';
  $('mysticBody').innerHTML = `<div class="loading">Looking for sacred, odd and energy places within ${formatDistance(mysticRadius(radius))} and working out the lines…</div>`;
  const onSlow = () => { const el = $('mysticBody').querySelector('.loading'); if (el) el.textContent = 'The first map data server is slow. Asking another one…'; };
  loadMystic(state.pin, radius, { signal, onSlow }).then(res => {
    if (signal.aborted) return;
    state.mystic = res;
    state.mysticFilter = 'all';
    $('mysticCount').textContent = res.places.length;
    renderMystic();
    if (state.view === 'place' && $('tab-mystic').getAttribute('aria-selected') === 'true') fitToMystic();
  }).catch(err => {
    if (signal.aborted) return;
    $('mysticCount').textContent = '!';
    $('mysticBody').innerHTML = `<div class="error">${friendlyError(err)} <button class="ghost small" data-retry>Try again</button></div>`;
    $('mysticBody').querySelector('[data-retry]').onclick = runMystic;
  });
}

function lineCard(l) {
  const s = l.stats || {};
  const meta = l.type === 'ley'
    ? `${s.sites} sites in a ${formatDistance(s.length)} line, bearing ${s.bearing}°, on average ${s.meanError} m off the line`
    : l.id === 'sync-meridian'
      ? `Meridian ${s.meridian.toFixed(3)}° E, ${formatDistance(l.distanceFromPin)} from your pin`
    : l.type === 'synchronic'
      ? `Great circle from Damanhur at ${s.bearing}°, through ${s.sites} sacred sites here, within ${s.tolerance} m`
    : l.type === 'fault'
      ? `${l.distanceFromPin < 100 ? 'Under your pin' : `${formatDistance(l.distanceFromPin)} from your pin`} · ${formatDistance(s.length)} long${s.slip ? ` · ${s.slip.toLowerCase()}` : ''}${s.rate != null ? ` · moves about ${s.rate} mm a year` : ''}${s.catalog ? ` · ${s.catalog} catalogue` : ''}`
      : `${formatDistance(l.distanceFromPin)} from your pin · ${s.sites} sites, on average ${formatDistance(s.meanOffset)} off the line (${l.geometry === 'rhumb' ? 'constant compass bearing' : 'straight on the globe'})`;
  const sites = l.sites?.length ? `<details class="more"><summary>${l.type === 'famous' ? 'Sites on the line' : 'Sites on this line'}</summary><ul class="sites">${l.sites.map(x => `<li>${esc(x.name)}${x.label && x.label !== x.name ? ` <span class="muted">(${esc(x.label)}${x.marker ? ', marker' : ''})</span>` : ''}</li>`).join('')}</ul></details>` : '';
  return `
    <div class="item line-item${state.mysticActiveLine === l.id ? ' active' : ''}" data-line="${esc(l.id)}">
      <span class="badge line-${l.type}" aria-hidden="true">${icon(l.type, 18)}</span>
      <span class="body">
        <span class="title">${esc(l.name)} ${claimTag(l.claim)}</span>
        <span class="meta">${esc(meta)}</span>
        ${l.note ? `<span class="notes">${esc(l.note)}</span>` : ''}
        <span class="links"><button class="ghost small" type="button" data-show-line="${esc(l.id)}">Show on map</button>${(l.sources || (l.source ? [{ label: 'Source', url: l.source }] : [])).map(x => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.label)}</a>`).join('')}</span>
        ${sites}
      </span>
    </div>`;
}

function renderMystic() {
  const m = state.mystic;
  if (!m) return;
  const kinds = Object.keys(MYSTIC_KINDS).filter(k => m.places.some(p => p.kind === k));
  $('mysticChips').hidden = !kinds.length;
  $('mysticChips').innerHTML = [['all', 'All'], ...kinds.map(k => [k, MYSTIC_KINDS[k].label])].map(([id, label]) =>
    `<button class="chip" type="button" aria-pressed="${state.mysticFilter === id}" data-mk="${id}">${id === 'all' ? '' : icon(id, 12) + ' '}${esc(label)}</button>`).join('');
  $('mysticChips').querySelectorAll('[data-mk]').forEach(c => c.addEventListener('click', () => { state.mysticFilter = c.dataset.mk; renderMystic(); }));

  const ley = m.ley, sync = m.synchronic, geo = m.geology, lt = ley.test;
  const leyNote = ley.lines.length
    ? `${ley.total} straight line${ley.total === 1 ? '' : 's'} through 4 or more sites (at least 2 of them sacred), each site within ${ley.tolerance} m${ley.total > ley.lines.length ? `; the ${ley.lines.length} best are listed` : ''}.`
    : `No straight line passes through 4 or more of the ${ley.pool} sites here.`;
  const syncNote = sync.note || `Damanhur says four of its eighteen synchronic lines, the Earth's “energy rivers”, meet under its Hall of Spheres, ${formatDistance(sync.dPin)} from here. Their routes are drawn only in Falco Tarassaco's book “The Synchronic Lines” (2016), not published online. ${sync.lines.length ? 'The candidates are great circles from the Hall that pass through the most sacred sites here: a computed guess.' : 'No great circle from the Hall passes through 3 or more sacred sites here.'}`;
  const tests = [];
  if (lt) tests.push(`<li><b>Ley lines vs. chance.</b> Here: ${ley.total} line${ley.total === 1 ? '' : 's'}${ley.best ? `, the best through ${ley.best} sites` : ''}. ${lt.trials} random sets of the same ${ley.pool} sites spread evenly over the area gave ${fmt1(lt.uniform.mean)} lines on average; ${lt.trials} sets with each real site moved up to ${formatDistance(lt.shift)} (keeping villages and ridges clumped) gave ${fmt1(lt.clustered.mean)}. <span class="p">${pTxt(lt.p)}</span> (the stricter of the two): ${verdict(lt.p)}.${ley.best ? ` The best line: <span class="p">${pTxt(lt.bestP)}</span>, ${verdict(lt.bestP)}.` : ''}</li>`);
  if (sync.test) tests.push(`<li><b>Synchronic candidates vs. chance.</b> The fullest great circle from the Hall passes ${sync.test.best} sacred sites here. Random sites in the same area give ${fmt1(sync.test.mean)} on average (${sync.test.trials} trials). <span class="p">${pTxt(sync.test.p)}</span>: ${verdict(sync.test.p)}.</li>`);
  if (geo?.test) tests.push(`<li><b>Sacred places and active faults.</b> Half of the ${geo.test.sites} sacred places here lie within ${formatDistance(geo.test.observed)} of a mapped active fault; for random points in the same area it is ${formatDistance(geo.test.random)}. <span class="p">${pTxt(geo.test.p)}</span>: ${geo.test.observed < geo.test.random ? verdict(geo.test.p) : 'they are no closer than chance'}.</li>`);
  else if (geo && !geo.lines.length) tests.push(`<li><b>Active faults.</b> No active fault is mapped within ${formatDistance(m.radius * 4)} of the pin.</li>`);
  const scienceBox = `
    <div class="line-science">
      <h4>Can these lines be calculated?</h4>
      <p>Partly. What can be measured here is shown as <span class="claim measured">Measured</span>; everything else is belief or a guess, and says so.</p>
      <ul>${tests.join('')}</ul>
      <p class="small-print muted">How: the chance tests are the ones statisticians used on ley lines (Broadbent 1980, Furness, Williamson &amp; Bellamy 1983): count alignments in the real sites, then in random sites, and see how often chance does as well (p = that share). With hundreds of old sites, chance makes many alignments, which is why no ley line has passed such a test. No instrument has measured an energy line; dowsing has failed controlled tests. The one physical thing energy writers point to that is mapped is active faults (the “tectonic strain” idea of Persinger and Devereux), so that is tested here too.</p>
    </div>`;
  const faultsList = nearFaults(m);
  const faultBlock = geo ? `
      <h3>${icon('fault', 14)} Active faults <span class="claim measured">Measured</span></h3>
      <p class="small-print muted">${geo.nearest.fault ? `The nearest mapped active fault is ${formatDistance(geo.nearest.dist)} from your pin.` : `No active fault is mapped within ${formatDistance(m.radius * 4)} of the pin.`} From the <a href="${esc(geo.source.url)}" target="_blank" rel="noopener">${esc(geo.source.label)}</a>: faults that moved in recent geological time. Smaller faults are often not mapped.</p>
      <div class="list">${faultsList.slice(0, 6).map(lineCard).join('')}</div>` : `
      <p class="small-print muted">Active faults did not load this time.</p>`;
  const list = m.places.filter(p => state.mysticFilter === 'all' || p.kind === state.mysticFilter);
  const told = m.places.filter(p => p.stories?.length);
  const storiesBlock = told.length || m.areaStories?.length ? `
    <div class="section mystic-stories">
      <h3>${icon('witch', 14)} Legends &amp; witch lore <span class="count">${told.length}</span></h3>
      ${(m.areaStories || []).map(st => storyHTML(st)).join('')}
      <div class="list">${told.slice(0, 40).map(p => `
        <button class="item" type="button" data-mystic="${esc(p.id)}">
          <span class="badge ${p.stories[0].kind}" aria-hidden="true">${icon(p.stories[0].kind, 18)}</span>
          <span class="body"><span class="title">${esc(p.stories[0].title)}</span><span class="meta">${esc(p.name)} · ${formatDistance(p.distance)} ${compass(p.bearing)} of the pin${p.stories[0].when ? ` · ${esc(p.stories[0].when)}` : ''}</span><span class="notes">${esc(p.stories[0].text.slice(0, 180))}…</span></span>
        </button>`).join('')}</div>
      <p class="small-print muted">Local stories from published Kastav, Rijeka and Opatija sources, and legends found in Wikipedia articles${m.wikipedia ? '' : ' (Wikipedia did not answer this time)'}. Tap one for the whole story and its sources.</p>
    </div>` : '';
  $('mysticBody').innerHTML = `${storiesBlock}
    <div class="section mystic-lines">
      ${scienceBox}
      <h3>${icon('ley', 14)} Ley lines</h3>
      <p class="small-print muted">${esc(leyNote)} Ley lines (Alfred Watkins, 1921) are alignments of old sites; whether they mean anything is disputed.</p>
      <div class="list">${ley.lines.map(lineCard).join('')}</div>
      <h3>${icon('synchronic', 14)} Synchronic lines</h3>
      <p class="small-print muted">${esc(syncNote)}</p>
      <div class="list">${[sync.meridian, ...sync.lines].filter(Boolean).map(lineCard).join('')}</div>
      <h3>${icon('famous', 14)} Famous claimed lines</h3>
      <div class="list">${m.famous.map(lineCard).join('')}</div>
      ${faultBlock}
      <p class="small-print muted">Hartmann and Curry grids are not drawn: dowsers say they find these nets of lines a few metres apart (Hartmann about 2 by 2.5 m, Curry running diagonally) on the spot, so no map of where they lie exists, and controlled dowsing tests have not shown they can be found reliably. <a href="https://en.wikipedia.org/wiki/Geobiology_(pseudoscience)" target="_blank" rel="noopener">More</a></p>
    </div>
    <div class="section mystic-places">
      <h3>${icon('mystic', 14)} Places <span class="count">${list.length}</span></h3>
      ${list.length ? `<div class="list">${list.slice(0, 80).map(p => `
        <button class="item" type="button" data-mystic="${esc(p.id)}">
          <span class="badge ${p.kind}" aria-hidden="true">${icon(p.kind, 18)}</span>
          <span class="body"><span class="title">${esc(p.name)}</span><span class="meta">${esc(p.label)} · ${formatDistance(p.distance)} ${compass(p.bearing)} of the pin</span>${p.stories?.length ? `<span class="notes">${icon(p.stories[0].kind, 12)} ${esc(p.stories[0].title)}</span>` : ''}<span class="layer-tags">${claimTag(p.claim)}<span class="src">${esc(p.source)}</span></span></span>
        </button>`).join('')}</div>`
        : `<div class="empty">No sacred, odd or energy places are mapped within ${formatDistance(m.radius)}. Try a bigger area.</div>`}
      <p class="small-print muted">From OpenStreetMap${m.wikidata ? ', Wikidata' : ' (Wikidata did not answer this time)'}, Wikipedia and local sources. Folklore and belief, not fact: always respect private land and places of worship.</p>
    </div>`;
  $('mysticBody').querySelectorAll('[data-mystic]').forEach(b => b.addEventListener('click', () => openSubject(m.places.find(p => p.id === b.dataset.mystic))));
  $('mysticBody').querySelectorAll('[data-show-line]').forEach(b => b.addEventListener('click', () => focusMysticLine(b.dataset.showLine)));

  clearMarkers('mystic');
  for (const p of list.slice(0, 150)) {
    const el = markerButton(`mystic ${p.kind}`, '', `${p.name} (${p.label}, ${CLAIM_LABEL[p.claim].toLowerCase()})`);
    el.innerHTML = icon(p.kind, 14);
    el.dataset.id = p.id;
    state.markers.mystic.push(marker(el, p, () => openSubject(p)));
  }
  drawMysticLines();
}

function drawMysticLines() {
  if (!styleLoaded) return;
  setData('mystic-lines', allMysticLines().map(l => ({
    type: 'Feature',
    properties: { color: LINE_COLOR[l.type], active: state.mysticActiveLine === l.id, id: l.id },
    geometry: { type: 'LineString', coordinates: l.path.map(p => [p.lng, p.lat]) },
  })));
}

function focusMysticLine(id) {
  const l = allMysticLines().find(x => x.id === id);
  if (!l) return;
  state.mysticActiveLine = id;
  document.querySelectorAll('.line-item').forEach(el => el.classList.toggle('active', el.dataset.line === id));
  drawMysticLines();
  // Long lines: show the part near the pin plus the whole line's sites.
  const pts = l.id === 'sync-meridian' ? [{ lat: state.pin.lat, lng: l.stats.meridian }]
    : l.type === 'synchronic' ? l.path.filter(p => distance(p, state.pin) < state.mystic.radius * 1.5) : l.path;
  const bounds = new maplibregl.LngLatBounds([state.pin.lng, state.pin.lat], [state.pin.lng, state.pin.lat]);
  (pts.length ? pts : l.path).forEach(p => bounds.extend([p.lng, p.lat]));
  map.fitBounds(bounds, { padding: mapPadding(), maxZoom: 15, duration: 600 });
}

function fitToMystic() {
  const m = state.mystic;
  if (!m || state.mapMovedByUser) return;
  const bounds = new maplibregl.LngLatBounds([state.pin.lng, state.pin.lat], [state.pin.lng, state.pin.lat]);
  m.places.slice(0, 80).forEach(p => bounds.extend([p.lng, p.lat]));
  m.ley.lines.forEach(l => l.path.forEach(p => bounds.extend([p.lng, p.lat])));
  map.fitBounds(bounds, { padding: mapPadding(), maxZoom: 15, duration: 600 });
}

$('mysticBtn').addEventListener('click', runMystic);

renderSavedCount();
if (hash.lat != null) {
  // Ask for the area's data straight away, while the map is still loading;
  // the pin then picks up the same request instead of starting its own.
  scanArea({ lat: hash.lat, lng: hash.lng }, +$('radius').value).catch(() => {});
  map.once('load', () => setPin({ lat: hash.lat, lng: hash.lng }, { zoom: false }));
}
