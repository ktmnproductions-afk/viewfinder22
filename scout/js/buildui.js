// The Buildings tab: which camera spots really see the subject past the buildings around them,
// and which building is in the way. The maths and the map request are in buildings.js.
import { checkBuildings } from './buildings.js';
import { findVantages } from './vantage.js';
import { icon } from './icons.js';
import { formatDistance } from './geo.js';
import { addSaved, mapsLink } from './store.js';

const MAX_SPOTS = 12;      // more than the subject card shows, since some will be dropped
const NEAR_SUBJECTS = 20;
const COLOR = { clear: '#2f8a58', partly: '#e09a2b', blocked: '#c8412f', hill: '#8a8375', unknown: '#8a8375' };
const VERDICT = { clear: 'Clear of buildings', partly: 'Partly blocked', blocked: 'Blocked by buildings', hill: 'Hidden by a hill', unknown: 'Not checked' };
const TONE = { clear: 'ok', partly: 'warn', blocked: 'bad', hill: 'bad', unknown: 'warn' };
const NOUN = {
  house: 'house', detached: 'house', semidetached_house: 'house', terrace: 'row of houses', apartments: 'block of flats', residential: 'residential building',
  church: 'church', cathedral: 'cathedral', chapel: 'chapel', garage: 'garage', garages: 'row of garages', shed: 'shed', hut: 'hut', school: 'school', hotel: 'hotel',
  hospital: 'hospital', warehouse: 'warehouse', industrial: 'industrial building', retail: 'shop building', commercial: 'commercial building', office: 'office building',
};
const m = x => `${x < 10 ? Math.round(x * 2) / 2 : Math.round(x)} m`;
const percent = x => `${Math.max(5, Math.round(x * 20) * 5)}%`;

export function createBuildings(ui) {
  const { map, state, esc } = ui;
  const $ = id => document.getElementById(id);
  const panel = $('panel-build');
  const B = { base: null, target: null, results: new Map(), result: null, active: 0, ctrl: null, busy: false, markers: [] };
  const keyOf = t => t.id || 'place';
  const active = () => state.view === 'place' && $('tab-build')?.getAttribute('aria-selected') === 'true';
  const canCheck = s => s.kind !== 'lines' && s.kind !== 'viewpoint';
  const nameOf = t => t.id ? t.name : $('placeName').textContent;

  function reset() {
    B.ctrl?.abort();
    Object.assign(B, { base: null, target: null, results: new Map(), result: null, active: 0, busy: false });
    $('buildCount').textContent = '';
    $('buildPick').innerHTML = '';
    $('buildBody').innerHTML = '<div class="loading">Waiting for the camera spots onto this place…</div>';
    drawMarkers(); draw();
  }

  /** Camera spots onto the pinned place, found by the app after each pin. */
  function setPlace(target, spots) {
    B.base = { target, spots };
    B.results.delete('place');
    if (active()) start();
  }

  /** Opening the tab checks the place, or the subject whose card was open. Nothing to press. */
  function home(subject) {
    if (subject && canCheck(subject)) B.target = subject;
  }

  let was = false;
  function sync() {
    const on = active();
    if (on === was) return;
    was = on;
    document.body.classList.toggle('building-check', on);
    if (on) start();
    drawMarkers();
    ui.redraw(); // the sunrise and sunset lines step aside: their colours mean something else here
    if (on && B.result) fit();
  }

  function start() {
    const target = B.target || B.base?.target;
    if (!target) return;
    B.target = target.id ? target : null; // the place stays "whatever is pinned"
    renderPick(target);
    const done = B.results.get(keyOf(target));
    if (done) { if (B.result !== done) show(done); return; }
    if (!B.busy || B.busy !== keyOf(target)) run(target);
  }

  function renderPick(target) {
    const near = state.subjects.filter(canCheck).slice(0, NEAR_SUBJECTS);
    if (target.id && !near.some(s => s.id === target.id)) near.unshift(target);
    $('buildPick').innerHTML = `<label>What should be in the photo?<select id="buildTarget">
      ${B.base ? `<option value="place">${esc(nameOf(B.base.target))}, the whole place</option>` : ''}
      ${near.map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select></label>`;
    $('buildTarget').value = keyOf(target);
    $('buildTarget').addEventListener('change', e => {
      B.target = near.find(s => s.id === e.target.value) || null;
      start();
    });
  }

  async function run(target) {
    B.ctrl?.abort();
    const ctrl = B.ctrl = new AbortController(), key = keyOf(target);
    B.busy = key; B.result = null; B.active = 0;
    $('buildCount').textContent = '…';
    $('buildBody').innerHTML = `<div class="loading">Checking the buildings between each camera spot and ${esc(nameOf(target))}…</div>`;
    drawMarkers(); draw();
    try {
      const spots = target.id ? (await findVantages(target, { date: ui.noon(), signal: ctrl.signal, max: MAX_SPOTS })).vantages : B.base.spots;
      ctrl.signal.throwIfAborted();
      const res = await checkBuildings(target, spots, { signal: ctrl.signal });
      if (ctrl.signal.aborted) return;
      B.busy = false;
      const result = { ...res, target };
      B.results.set(key, result);
      show(result);
    } catch (err) {
      if (ctrl.signal.aborted) return;
      B.busy = false;
      $('buildCount').textContent = '!';
      const why = navigator.onLine === false ? 'The building check needs signal: building outlines are not saved with trips yet.' : ui.friendlyError(err);
      $('buildBody').innerHTML = `<div class="error">${why} <button class="ghost small" type="button" data-retry>Try again</button></div>`;
      $('buildBody').querySelector('[data-retry]').onclick = start;
    }
  }

  // ---------- The list ----------
  const good = s => s.walls.status === 'clear' || s.walls.status === 'partly' || s.walls.status === 'unknown';

  function blockerName(b) {
    if (b.name) return esc(b.name);
    const noun = NOUN[b.tags.building] || 'building';
    return `${/^[aeiou]/.test(noun) ? 'an' : 'a'} ${noun}`;
  }

  function reason({ walls: w }, target) {
    if (w.status === 'unknown') return 'The ground height is missing here, so this spot could not be checked.';
    if (w.status === 'hill') return 'The terrain already hides it, whatever the buildings do.';
    const top = w.blockers[0];
    const parts = [];
    if (!top) parts.push('No mapped building reaches into the view.');
    else {
      const name = blockerName(top.building);
      const lead = `${name[0].toUpperCase()}${name.slice(1)} ${formatDistance(top.distance)} in front of you`;
      const others = w.blockers.filter(b => b.rays).length - 1;
      if (!top.rays) parts.push(w.sure ? 'Mapped buildings stay below or beside the view.' : `${lead} would block part of the view if it is taller than usual.`);
      else parts.push(`${lead} hides ${top.share > 0.97 ? 'all' : `about ${percent(top.share)}`} of the view${others > 0 ? `, with ${others} more behind or beside it` : ''}.`);
      if (w.from && w.status !== 'blocked' && target.kind !== 'peak') parts.push(`Straight ahead you see it from about ${m(w.from)} up.`);
      if (!w.sure) {
        const h = top.building.h;
        parts.push(h.source === 'height' ? 'Other heights here are guesses, so check on site.'
          : h.source === 'levels' ? `Only its number of floors is mapped, so it could be ${m(h.low)} to ${m(h.high)} tall.`
            : `Its height is not mapped: it is taken as ${m(h.likely)}, but could be ${m(h.low)} to ${m(h.high)}.`);
      }
    }
    return parts.join(' ');
  }

  function card(s, i, target) {
    const w = s.walls;
    const title = s.near ? `From ${esc(s.near)}` : `${esc(s.spotLabel)}${s.name ? `: ${esc(s.name)}` : ''}`;
    return `
      <article class="vantage" data-b="${i}">
        <div class="vantage-head">
          <span class="badge build-${w.status}" aria-hidden="true">${i + 1}</span>
          <div class="body">
            <span class="title">${title}</span>
            <span class="meta">${formatDistance(s.distance)} away, looking ${s.viewCompass} · ${s.lens.focal} mm</span>
          </div>
        </div>
        <p class="build-verdict"><b class="${TONE[w.status]}">${w.sure || w.status === 'unknown' ? VERDICT[w.status] : `Probably ${VERDICT[w.status].toLowerCase()}`}</b> ${reason(s, target)}</p>
        <div class="links">
          <button class="ghost small" type="button" data-show>Show on map</button>
          <a href="${mapsLink(s)}" target="_blank" rel="noopener">Directions</a>
          <button class="ghost small" type="button" data-save>Save spot</button>
        </div>
      </article>`;
  }

  function show(result) {
    B.result = result; B.active = 0;
    const { spots, target } = result;
    const kept = spots.filter(good), dropped = spots.filter(s => !good(s));
    $('buildCount').textContent = kept.length;
    const extra = kept.filter(s => s.found).length;
    const cards = list => list.map(s => card(s, spots.indexOf(s), target)).join('');
    const known = result.buildings ? `${result.mapped} of the ${result.buildings} buildings checked ${result.mapped === 1 ? 'has' : 'have'} a mapped height or number of floors. The rest use a usual height for their type and size.` : 'No buildings are mapped along these views.';
    $('buildBody').innerHTML = !spots.length
      ? `<div class="empty">No camera spots were found for ${esc(nameOf(target))}, so there is nothing to check. Pick something else above.</div>`
      : `<p class="build-sum"><b>${kept.length}</b> camera ${kept.length === 1 ? 'spot sees' : 'spots see'} ${esc(nameOf(target))} past the buildings.${result.tried ? ` ${extra ? `${extra} of them ${extra === 1 ? 'was' : 'were'} found` : 'Nothing better was found'} by checking ${result.tried.toLocaleString('en')} points along the streets within ${formatDistance(result.streets)}.` : ''}</p>
        <div class="list">${cards(kept) || '<div class="empty">Every spot found is blocked. The dropped ones are below, in case one works on site.</div>'}</div>
        ${dropped.length ? `<details class="more build-dropped"><summary>${dropped.length} dropped ${dropped.length === 1 ? 'spot' : 'spots'}</summary><div class="list">${cards(dropped)}</div></details>` : ''}
        <p class="small-print muted">${known} Trees are not included, and buildings missing from OpenStreetMap can't be seen by this check.</p>`;
    $('buildBody').querySelectorAll('[data-b]').forEach(el => {
      const i = +el.dataset.b, s = spots[i];
      el.querySelector('[data-show]').addEventListener('click', () => focus(i));
      el.querySelector('[data-save]').addEventListener('click', e => {
        ui.savedChanged(addSaved({ id: `v-${s.lat.toFixed(5)},${s.lng.toFixed(5)}`, name: `Shoot ${nameOf(target)} from here`, lat: s.lat, lng: s.lng, type: 'Camera position', note: `${s.lens.focal} mm, looking ${s.viewCompass}, ${formatDistance(s.distance)} away` }));
        e.target.textContent = 'Saved';
      });
    });
    mark(); drawMarkers(); draw();
    if (active()) fit();
  }

  function mark() {
    $('buildBody').querySelectorAll('[data-b]').forEach(el => el.classList.toggle('active', +el.dataset.b === B.active));
  }
  function focus(i) {
    B.active = i;
    mark(); draw();
    const el = $('buildBody').querySelector(`[data-b="${i}"]`);
    if (el?.closest('details')) el.closest('details').open = true;
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    ui.fit([B.result.spots[i]], B.result.target);
  }
  const fit = () => { if (B.result.spots.length) ui.fit(B.result.spots, B.result.target); };

  // ---------- The map ----------
  function drawMarkers() {
    B.markers.forEach(x => x.remove());
    B.markers = [];
    if (!active() || !B.result) return;
    B.result.spots.forEach((s, i) => {
      const el = ui.markerButton(`camera build-cam build-${s.walls.status}`, String(i + 1), `Camera position ${i + 1}: ${VERDICT[s.walls.status].toLowerCase()}`);
      B.markers.push(ui.marker(el, s, () => focus(i)));
    });
  }

  function addLayers(add) {
    const data = { type: 'FeatureCollection', features: [] };
    for (const id of ['build-walls', 'build-lines']) if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data });
    add({ id: 'build-fill', type: 'fill', source: 'build-walls', paint: { 'fill-color': COLOR.blocked, 'fill-opacity': ['get', 'opacity'] } });
    add({ id: 'build-edge', type: 'line', source: 'build-walls', paint: { 'line-color': COLOR.blocked, 'line-width': 1.5 } });
    add({ id: 'build-line', type: 'line', source: 'build-lines', paint: { 'line-color': ['get', 'color'], 'line-width': ['case', ['get', 'active'], 4, 2], 'line-opacity': ['case', ['get', 'active'], 1, .55] } });
  }

  function draw() {
    if (!ui.mapReady()) return;
    const on = active() && B.result;
    const target = on && B.result.target;
    ui.setData('build-lines', on ? B.result.spots.map((s, i) => ({
      type: 'Feature', properties: { color: COLOR[s.walls.status], active: i === B.active },
      geometry: { type: 'LineString', coordinates: [[s.lng, s.lat], [target.lng, target.lat]] },
    })) : []);
    // The buildings in the way of the chosen spot, darker the more they hide.
    ui.setData('build-walls', on ? (B.result.spots[B.active]?.walls.blockers || []).filter(b => b.rays).slice(0, 40).flatMap(b => b.building.lines.map(l => ({
      type: 'Feature', properties: { opacity: 0.25 + 0.5 * b.share }, geometry: { type: 'Polygon', coordinates: [closed(l.map(p => [p.lng, p.lat]))] },
    }))) : []);
  }
  const closed = r => r[0][0] === r.at(-1)[0] && r[0][1] === r.at(-1)[1] ? r : [...r, r[0]];

  /** The pin's name can arrive after the list. */
  function renamed() { if (B.result && !B.result.target.id) { renderPick(B.result.target); show(B.result); } }

  return { reset, setPlace, home, sync, addLayers, draw, active, renamed, data: B, panel };
}
