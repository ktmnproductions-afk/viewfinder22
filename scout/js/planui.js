// The Plan tab: a time slider, a simulated R50 viewfinder, sun/moon/Milky Way lines on the map
// and the dates when one of them lines up with the subject. The maths is in planner.js and sky.js.
import {
  BODIES, buildShot, skyTrack, findLineups, qualityOf, reach, dayEvents, standSpot, describePosition, lineupTitle,
  settingsFor, discShare, frame, brightEdge, litPath, skylineAt, apparentAltitude, zonedTime, zonedParts, addDays, toICS,
} from './planner.js';
import { sunAt, galacticAt, phaseName, skyLight } from './sky.js';
import { icon } from './icons.js';
import { distance, bearing, destination, compass, formatDistance, angleDiff } from './geo.js';
import { CAMERA, lensAdvice, horizontalFov } from './optics.js';
import { addSaved, download, mapsLink } from './store.js';
import { fovWedge } from './vantage.js';

const MIN = 60000;
const COLOR = { sun: '#f2a01e', moon: '#6d86b8', core: '#a06be0' };
const UP = -0.8; // degrees: the disc's top edge is at the horizon
const NEAR_SUBJECTS = 15;
const PAGE = 8;

// Sky colours by the sun's altitude: [altitude, top of the frame, horizon].
const SKY = [
  [-18, [8, 11, 26], [18, 22, 42]], [-12, [13, 20, 46], [36, 44, 80]], [-7, [27, 42, 88], [96, 92, 132]],
  [-3, [58, 82, 138], [226, 146, 118]], [0, [98, 130, 180], [250, 186, 122]], [6, [112, 160, 212], [246, 222, 180]], [15, [96, 156, 222], [206, 226, 240]],
];
function skyColor(alt) {
  let i = SKY.findIndex(s => alt < s[0]);
  if (i === 0) i = 1;
  if (i < 0) i = SKY.length - 1;
  const [a, b] = [SKY[i - 1], SKY[i]];
  const f = Math.max(0, Math.min(1, (alt - a[0]) / (b[0] - a[0])));
  const mix = k => `rgb(${a[k].map((v, j) => Math.round(v + (b[k][j] - v) * f)).join(',')})`;
  return { top: mix(1), low: mix(2) };
}
const pts = list => list.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

export function createPlanner(ui) {
  const { map, state, esc } = ui;
  const panel = document.getElementById('panel-plan');
  const $ = id => document.getElementById(id);
  const P = {
    base: null,          // { target, spots } for the pinned place
    target: null, spots: [], shots: [], index: 0, shot: null, custom: false, back: false,
    track: null, lineups: [], filter: 'all', scope: 'all', shown: PAGE, chosen: null,
    t: null, dayStart: 0, dayEnd: 0, focal: 70, height: null, ctrl: null, moveCtrl: null, markers: [], status: 'wait',
  };

  // ---------- When the tab is on ----------
  const active = () => state.view === 'place' && $('tab-plan')?.getAttribute('aria-selected') === 'true';
  function sync() {
    const on = active();
    if (document.body.classList.contains('planning') === on) return;
    document.body.classList.toggle('planning', on);
    drawMarkers();
    ui.redraw(); // the pin's own sunrise and sunset lines step aside
    if (on && P.shot) fit();
  }

  function reset() {
    P.ctrl?.abort(); P.moveCtrl?.abort();
    Object.assign(P, { base: null, target: null, spots: [], shots: [], shot: null, track: null, lineups: [], chosen: null, t: null, height: null, custom: false, back: false, status: 'wait' });
    $('planCount').textContent = '…';
    panel.innerHTML = '<div class="panel-head"><h3>Shot planner</h3></div><div class="loading">The planner starts when the camera spots are found…</div>';
    drawMarkers(); draw();
  }

  /** Camera spots onto the pinned place, found by the app on its own after each pin. */
  function setPlace(target, spots) {
    P.base = { target, spots };
    if (!P.target || !P.back) load(target, spots, 0);
  }
  /** The Plan tab itself always shows the pinned place. */
  function home() {
    if (P.base && P.target?.key !== keyOf(P.base.target)) { P.back = false; load(P.base.target, P.base.spots, 0); }
  }
  /** The pin's name can arrive after the planner has started. */
  const nameOf = t => (t && P.base && keyOf(t) === keyOf(P.base.target) && $('placeName').textContent) || t?.name || 'the pin';
  function renamed() {
    if (!P.shot || !$('planSubject')) return;
    $('planSubject').innerHTML = subjectChoices();
    renderList();
  }
  const keyOf = t => `${t.lat.toFixed(6)},${t.lng.toFixed(6)},${t.kind}`;

  /** From a camera card: plan this subject from this spot. */
  function open(target, spots, index, { back = false } = {}) {
    if (P.target?.key === keyOf(target) && P.spots === spots && P.shots[index]) { P.back = back; pick(index); }
    else { P.back = back; load(target, spots, index); }
    ui.showPlan();
  }

  async function load(target, spots, index) {
    P.ctrl?.abort(); P.moveCtrl?.abort();
    const { signal } = P.ctrl = new AbortController();
    const list = spots.length ? spots : [fallbackSpot(target)];
    Object.assign(P, {
      target: { ...target, key: keyOf(target) }, spots, shots: [], shot: null, index: spots.length ? index : -1, custom: !spots.length,
      lineups: [], chosen: null, height: null, filter: 'all', scope: 'all', shown: PAGE, status: 'busy',
    });
    renderShell();
    try {
      const first = list[Math.max(0, P.index)];
      useShot(await buildShot(first, target, { signal }), first);
      if (P.index >= 0) P.shots[P.index] = P.shot;
      if (active()) fit();
      if (!P.track || P.track.key !== trackKey(target)) {
        const start = Math.floor(Date.now() / (10 * MIN)) * 10 * MIN;
        const track = await skyTrack(target, start, 365, { signal });
        P.track = { ...track, key: trackKey(target) };
      }
      for (let i = 0; i < spots.length; i++) {
        P.shots[i] ||= await buildShot(spots[i], target, { signal });
        await new Promise(r => setTimeout(r));
        signal.throwIfAborted();
      }
      P.status = 'ready';
      search();
    } catch (err) {
      if (signal.aborted) return;
      console.warn('Planner', err);
      P.status = 'error';
      renderList();
    }
  }
  const trackKey = t => `${t.lat.toFixed(2)},${t.lng.toFixed(2)}`;
  function fallbackSpot(target) {
    const p = destination(target, target.lat >= 0 ? 0 : 180, 800); // sun, moon and core pass behind it from here
    return { ...p, spotLabel: 'Your spot' };
  }

  function useShot(shot, spot) {
    P.shot = shot;
    P.focal = spot.lens?.focal || lensFor(shot);
    if (P.t == null) {
      // Start at sunset: the hour most line-ups are about.
      setDay();
      const down = dayEvents(shot, P.dayStart, P.dayEnd).find(e => e.body === 'sun' && e.type === 'set');
      P.t = down ? +down.time : (P.dayStart + P.dayEnd) / 2;
    }
    renderShot();
    renderDay();
    refresh();
    drawMarkers();
  }
  function lensFor(shot) {
    const tall = shot.shape.height > shot.shape.width;
    return lensAdvice(tall ? shot.shape.height : shot.shape.width, shot.distance, { fill: tall ? 0.5 : 0.7, axis: tall ? 'height' : 'width' }).focal;
  }

  function pick(i) {
    if (!P.shots[i]) return;
    P.moveCtrl?.abort();
    P.index = i; P.custom = false; P.chosen = null;
    useShot(P.shots[i], P.spots[i]);
    if (P.scope === 'spot') search();
    fit();
  }

  /** Any point on the map as the camera: dragged there, or worked out by "stand here". */
  async function moveCamera(p, { focal = null } = {}) {
    P.moveCtrl?.abort();
    const { signal } = P.moveCtrl = new AbortController();
    try {
      const shot = await buildShot(p, P.target, { signal, height: P.height });
      signal.throwIfAborted();
      P.custom = true; P.index = -1; P.chosen = null; P.scope = 'spot';
      useShot(shot, { lens: { focal: focal || lensFor(shot) } });
      if (P.track) search();
    } catch (err) { if (!signal.aborted) ui.toast('That spot could not be checked. Try again.'); }
  }

  async function changeSubject(target) {
    const cam = P.shot.cam, index = P.index;
    P.ctrl?.abort();
    const { signal } = P.ctrl = new AbortController();
    P.target = { ...target, key: keyOf(target) };
    P.height = null; P.chosen = null; P.shots = []; P.status = 'busy'; P.lineups = [];
    renderShell();
    try {
      const shot = await buildShot(cam, target, { signal });
      if (index >= 0) P.shots[index] = shot;
      useShot(shot, { lens: { focal: lensFor(shot) } });
      for (let i = 0; i < P.spots.length; i++) P.shots[i] ||= await buildShot(P.spots[i], target, { signal });
      signal.throwIfAborted();
      P.status = 'ready';
      search();
      if (active()) fit();
    } catch (err) { if (!signal.aborted) { P.status = 'error'; renderList(); } }
  }

  // ---------- Dates that line up ----------
  function search() {
    if (!P.track || P.status !== 'ready') return;
    const one = P.scope === 'spot' || !P.spots.length;
    const jobs = one ? [[P.shot, P.index]] : P.shots.map((s, i) => [s, i]);
    P.lineups = jobs.flatMap(([shot, i]) => {
      if (!shot || shot.hidden) return [];
      const focal = shot === P.shot ? P.focal : focalOf(i, shot);
      return findLineups(P.track, shot, { focal }).map(l => ({ ...l, shot, spot: i, focal: l.body === 'core' ? 18 : focal, id: `${l.body}-${+l.time}-${i}` }));
    }).sort((a, b) => a.time - b.time);
    // Show the good dates; the so-so ones only for a body that has nothing better.
    const good = P.lineups.filter(l => l.score >= 68);
    P.lineups = P.lineups.filter(l => l.score >= 68 || !good.some(g => g.body === l.body));
    $('planCount').textContent = P.lineups.length;
    renderList();
  }
  const isPlace = () => P.base && P.target?.key === keyOf(P.base.target);
  /** The lens a spot was found with fits its own subject; for another subject work it out again. */
  const focalOf = (i, shot) => (i >= 0 && (P.back || isPlace()) && P.spots[i]?.lens?.focal) || lensFor(shot);

  function choose(id) {
    const l = P.lineups.find(x => x.id === id);
    if (!l) return;
    P.chosen = l;
    P.index = l.spot; P.custom = l.spot < 0; P.shot = l.shot; P.focal = l.focal;
    P.t = +l.time;
    const { date } = zonedParts(l.time, state.tz);
    if (date !== $('date').value) ui.setDate(date);
    setDay();
    renderShot(); renderDay(); refresh(); drawMarkers(); renderList();
    fit();
    $('planStage').scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  // ---------- Time ----------
  function setDay() {
    const date = $('date').value;
    P.dayStart = +zonedTime(date, 0, state.tz);
    P.dayEnd = +zonedTime(addDays(date, 1), 0, state.tz);
  }
  /** The date, the forecast or the place's time zone changed. */
  function timeChanged() {
    if (!P.shot) return;
    const before = P.dayStart;
    setDay();
    // Keep the clock time when the day or the zone moves, unless the moment is already inside it.
    if (P.t < P.dayStart || P.t >= P.dayEnd) P.t = Math.min(P.dayEnd - MIN, P.dayStart + Math.max(0, P.t - before) % (24 * 60 * MIN));
    renderDay(); refresh(); renderList();
  }
  const fmt = (t, o) => new Intl.DateTimeFormat('en-GB', { timeZone: state.tz || undefined, hourCycle: 'h23', ...o }).format(new Date(t));
  const clock = t => fmt(t, { hour: '2-digit', minute: '2-digit' });
  const day = t => fmt(t, { weekday: 'short', day: 'numeric', month: 'short', ...(new Date(t).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
  function setTime(t) {
    P.t = Math.max(P.dayStart, Math.min(P.dayEnd - MIN, t));
    if (P.chosen && Math.abs(P.t - P.chosen.time) > 20 * MIN) { P.chosen = null; markChosen(); }
    schedule();
  }
  let queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; refresh(); });
  }
  const now = () => Object.fromEntries(Object.entries(BODIES).map(([k, b]) => [k, b.at(P.t, P.shot.cam.lat, P.shot.cam.lng)]));

  // ---------- Panel ----------
  const spotName = i => {
    const v = P.spots[i];
    if (!v) return 'Your own spot';
    return v.near ? `From ${v.near}` : `${v.spotLabel || 'Spot'}${v.name ? `: ${v.name}` : ''}`;
  };
  function subjectOptions() {
    const base = P.base?.target;
    const list = [base, ...state.subjects.filter(s => !base || distance(s, base) > 3).slice(0, NEAR_SUBJECTS)].filter(Boolean);
    if (!list.some(s => keyOf(s) === P.target.key)) list.unshift(P.target);
    return list;
  }

  const subjectChoices = () => subjectOptions().map((s, i) => `<option value="${i}" ${keyOf(s) === P.target.key ? 'selected' : ''}>${esc(nameOf(s))}</option>`).join('');

  function renderShell() {
    panel.innerHTML = `
      ${P.back ? '<button class="back" type="button" id="planBack">← Back to the subject</button>' : ''}
      <div class="panel-head"><h3>Shot planner</h3></div>
      <p class="hint">Pick a date below, or drag the time line and watch where the sun, moon and Milky Way stand. Drag the blue camera on the map to try another spot.</p>
      <div class="plan-stage" id="planStage"><div class="loading">Reading the hills around the camera spot…</div></div>
      <div class="panel-head plan-list-head"><h3>When it lines up</h3></div>
      <div id="planList" aria-live="polite"><div class="loading">Following the sun, moon and Milky Way for the next 12 months…</div></div>`;
    $('planBack')?.addEventListener('click', () => ui.backToSubject());
  }

  function renderShot() {
    $('planStage').innerHTML = `
      <div class="plan-pick">
        <label>Subject<select id="planSubject">${subjectChoices()}</select></label>
        <label>Stand at<select id="planSpot">${P.spots.map((v, i) => `<option value="${i}" ${i === P.index ? 'selected' : ''}>${i + 1}. ${esc(spotName(i))}, ${formatDistance(v.distance)}</option>`).join('')}${P.custom ? '<option value="-1" selected>Your own spot</option>' : ''}</select></label>
      </div>
      ${P.shot.hidden ? '<p class="plan-warn bad">Hills hide the subject from this spot. Drag the camera somewhere higher or closer.</p>' : ''}
      <figure class="finder-frame"><div id="planFrame"></div><figcaption id="planCaption"></figcaption></figure>
      <label class="plan-lens">Lens <input id="planFocal" type="range" min="${CAMERA.minFocal}" max="${CAMERA.maxFocal}" value="${P.focal}"><output id="planFocalOut"></output></label>
      <div class="plan-when">
        <button type="button" class="icon-btn" data-day="-1" aria-label="Day before" title="Day before">‹</button>
        <div class="plan-now"><b id="planClock"></b><span id="planDate"></span></div>
        <button type="button" class="icon-btn" data-day="1" aria-label="Day after" title="Day after">›</button>
      </div>
      <div class="timeline" id="planTimeline"></div>
      <div class="chips" id="planEvents" role="group" aria-label="Jump to"></div>
      <div class="plan-sky" id="planSky"></div>
      <p class="plan-settings" id="planSettings"></p>
      <div class="links">
        <button class="ghost small" type="button" id="planSave">Save plan</button>
        <button class="ghost small" type="button" id="planCal">Add to calendar</button>
        <a href="${mapsLink(P.shot.cam)}" target="_blank" rel="noopener">Directions</a>
      </div>
      <details class="more"><summary>How exact is this?</summary>
        <p class="small-print muted">Sun and moon positions are exact to about 0.03° (the moon is 0.5° wide). ${P.shot.terrain ? 'The skyline comes from terrain data, so hills count but trees and houses do not.' : 'Terrain data did not load, so the skyline here is a flat horizon.'} The outline in the preview is a simple stand-in, not the real shape. ${P.shot.shape.mapped ? 'The subject height is mapped in OpenStreetMap.' : 'The subject height is a typical value: correct it here if you know it.'}</p>
        <label class="plan-height">Subject height <input id="planHeight" type="number" min="0" max="900" step="1" value="${Math.round(P.shot.shape.height)}"> m</label>
      </details>`;

    $('planSubject').addEventListener('change', e => changeSubject(subjectOptions()[+e.target.value]));
    $('planSpot').addEventListener('change', e => +e.target.value >= 0 && pick(+e.target.value));
    $('planFocal').addEventListener('input', e => { P.focal = +e.target.value; schedule(); });
    $('planHeight').addEventListener('change', async e => {
      const h = Math.max(0, Math.min(900, +e.target.value));
      if (!Number.isFinite(h)) return;
      P.height = h;
      const { signal } = P.ctrl;
      const keep = P.index;
      const focal = P.focal;
      const shots = [];
      for (const v of P.spots) shots.push(await buildShot(v, P.target, { signal, height: h }));
      const shot = keep >= 0 ? shots[keep] : await buildShot(P.shot.cam, P.target, { signal, height: h });
      if (signal.aborted) return;
      P.shots = shots; P.chosen = null;
      useShot(shot, { lens: { focal } });
      search();
    });
    panel.querySelectorAll('[data-day]').forEach(b => b.addEventListener('click', () => {
      P.chosen = null;
      ui.setDate(addDays($('date').value, +b.dataset.day));
      renderList();
    }));
    $('planSave').addEventListener('click', () => {
      const s = summary();
      ui.savedChanged(addSaved({ id: `plan-${Math.round(P.t / MIN)}-${P.shot.cam.lat.toFixed(5)},${P.shot.cam.lng.toFixed(5)}`, name: s.title, lat: P.shot.cam.lat, lng: P.shot.cam.lng, type: 'Planned shot', note: s.note }));
      $('planSave').textContent = 'Saved';
    });
    $('planCal').addEventListener('click', () => {
      const s = summary();
      download('photo-scout-plan.ics', toICS({ title: s.title, time: new Date(P.t), note: `${s.note}\n${$('planSettings').textContent}\nDirections: ${mapsLink(P.shot.cam)}`, ...P.shot.cam }), 'text/calendar');
    });
  }

  function summary() {
    const when = `${day(P.t)}, ${clock(P.t)}`;
    const what = P.chosen ? lineupTitle(P.chosen, nameOf(P.target)) : `${nameOf(P.target)}: planned shot`;
    return {
      title: what,
      note: `${when} · ${spotName(P.index)} · ${P.focal} mm, looking ${compass(P.shot.bearing)} (${Math.round(P.shot.bearing)}°), ${formatDistance(P.shot.distance)} away`,
    };
  }

  // ---------- Time line ----------
  // Square-root height scale, so the few degrees above the horizon (where line-ups happen) get room.
  const yOf = alt => alt >= 0 ? 62 - Math.sqrt(alt / 90) * 56 : 62 + Math.min(1, -alt / 20) * 14;
  function renderDay() {
    if (!P.shot || !$('planTimeline')) return;
    const { lat, lng } = P.shot.cam;
    const span = P.dayEnd - P.dayStart;
    const xOf = t => (t - P.dayStart) / span * 1000;
    const stops = [], lines = { sun: [], moon: [], core: [] };
    for (let i = 0; i <= 144; i++) {
      const t = P.dayStart + span * i / 144;
      for (const b of Object.keys(lines)) lines[b].push({ x: xOf(t), y: yOf(BODIES[b].at(t, lat, lng).altitude) });
      if (i % 3 === 0) stops.push(`<stop offset="${(i / 144).toFixed(4)}" stop-color="${skyColor(sunAt(t, lat, lng).altitude).low}"/>`);
    }
    const hours = [0, 6, 12, 18, 24];
    $('planTimeline').innerHTML = `
      <svg viewBox="0 0 1000 78" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="planDayGrad">${stops.join('')}</linearGradient></defs>
        <rect width="1000" height="78" fill="url(#planDayGrad)"/>
        <rect y="62" width="1000" height="16" fill="rgba(20,18,14,.45)"/>
        ${Object.entries(lines).map(([b, l]) => `<polyline class="tl-${b}" points="${pts(l)}"/>`).join('')}
      </svg>
      <span class="tl-lineups" id="planTicks"></span>
      <i class="tl-cursor" id="planCursor"></i>
      <input id="planTime" type="range" min="0" max="${Math.round(span / MIN) - 1}" step="1" aria-label="Time of day">
      <span class="tl-hours" aria-hidden="true">${hours.map(h => `<i style="left:${h / 24 * 100}%">${h}</i>`).join('')}</span>`;
    const box = $('planTimeline'), input = $('planTime');
    input.addEventListener('input', () => setTime(P.dayStart + +input.value * MIN));
    // Own pointer handling: phones only move a range input by its small thumb.
    const drag = e => {
      const r = box.getBoundingClientRect();
      setTime(P.dayStart + Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * span / MIN) * MIN);
    };
    box.onpointerdown = e => { box.setPointerCapture(e.pointerId); drag(e); input.focus({ preventScroll: true }); };
    box.onpointermove = e => { if (box.hasPointerCapture(e.pointerId)) drag(e); };
    drawTicks();

    const events = dayEvents(P.shot, P.dayStart, P.dayEnd);
    const label = { sun: { rise: 'Sun up', set: 'Sun down' }, moon: { rise: 'Moon up', set: 'Moon down' } };
    const isToday = Date.now() >= P.dayStart && Date.now() < P.dayEnd;
    $('planEvents').innerHTML = `${isToday ? `<button class="chip" type="button" data-t="${Date.now()}">Now</button>` : ''}${events.map(e => `<button class="chip" type="button" data-t="${+e.time}" title="${P.shot.terrain ? 'Over the real skyline, hills included' : 'Over a flat horizon'}">${icon(e.body, 12)} ${label[e.body][e.type]} ${clock(e.time)}, ${compass(e.azimuth)}</button>`).join('')}`;
    $('planEvents').onclick = e => { const b = e.target.closest('[data-t]'); if (b) setTime(+b.dataset.t); };
  }
  function drawTicks() {
    const box = $('planTicks');
    if (!box) return;
    box.innerHTML = P.lineups.filter(l => l.time >= P.dayStart && l.time < P.dayEnd).map(l => `<i class="${l.body}" style="left:${((l.time - P.dayStart) / (P.dayEnd - P.dayStart) * 100).toFixed(2)}%"></i>`).join('');
  }

  // ---------- Everything that follows the time ----------
  function refresh() {
    if (!P.shot || !$('planFrame')) return;
    const at = now();
    $('planClock').textContent = clock(P.t);
    const light = skyLight(at.sun.altitude);
    const wx = ui.weatherAt(new Date(P.t));
    $('planDate').textContent = `${day(P.t)} · ${light.label}${wx?.cloud != null ? ` · ${wx.cloud}% cloud` : ''}`;
    $('planCursor').style.left = `${(P.t - P.dayStart) / (P.dayEnd - P.dayStart) * 100}%`;
    const input = $('planTime');
    input.value = Math.round((P.t - P.dayStart) / MIN);
    input.setAttribute('aria-valuetext', clock(P.t));
    $('planFocal').value = P.focal;
    $('planFocalOut').textContent = `${P.focal} mm`;
    drawFrame(at, light);
    drawSky(at, light);
    draw(at);
  }

  function drawSky(at, light) {
    const rows = Object.keys(BODIES).map(b => {
      const p = at[b];
      const up = p.altitude > UP;
      const extra = b === 'moon' ? `${phaseName(p.fraction, p.waxing)}, ${Math.round(p.fraction * 100)}% lit` : b === 'core' && up && light.id !== 'night' ? 'sky too bright to see it' : '';
      const where = up ? `${Math.round(p.azimuth)}° ${compass(p.azimuth)}, ${p.altitude.toFixed(1)}° high` : 'Below the horizon';
      const rel = up ? describePosition(P.shot, b, p.azimuth, p.altitude, p.radius) : '';
      const canStand = b !== 'core' && p.altitude > 0 && p.altitude < 25;
      return `<div class="sky-row${up ? '' : ' down'}"><span class="mk-dot sky-${b}">${icon(b, 12)}</span><span class="body"><b>${BODIES[b].label}</b> ${where}${extra ? ` · ${extra}` : ''}${rel ? `<small>${esc(rel[0].toUpperCase() + rel.slice(1))}</small>` : ''}</span>${canStand ? `<button class="ghost small" type="button" data-stand="${b}" title="Move the camera to where the ${BODIES[b].label.toLowerCase()} sits on the subject at this time">Where to stand</button>` : ''}</div>`;
    });
    $('planSky').innerHTML = rows.join('');
    $('planSky').onclick = e => { const b = e.target.closest('[data-stand]'); if (b) stand(b.dataset.stand, b); };
    const body = P.chosen?.body || (inFrame(at.moon) ? 'moon' : inFrame(at.sun) ? 'sun' : light.id === 'night' && inFrame(at.core) ? 'core' : null);
    $('planSettings').textContent = body ? settingsFor(body, light, P.focal) : '';
  }
  let view = null; // current viewfinder projection
  function inFrame(p) {
    if (!view || p.altitude < UP) return false;
    const q = view.project(p.azimuth, p.altitude);
    return !!q && q.x > 0 && q.x < view.W && q.y > 0 && q.y < view.H;
  }

  async function stand(body, btn) {
    btn.disabled = true;
    const target = P.target, t = P.t;
    try {
      const spot = await standSpot(target, body, t, { height: P.shot.shape.height, max: Math.max(6000, Math.min(9000, P.shot.distance * 1.5)) });
      if (target !== P.target) return;
      if (!spot) { ui.toast(`No open spot within reach puts the ${BODIES[body].label.toLowerCase()} on it at ${clock(t)}. Try a time when it is lower.`); return; }
      await moveCamera(spot);
      ui.toast(`Stand ${formatDistance(spot.distance)} ${compass(bearing(target, spot))} of it. Check on the satellite map that you can get there.`);
      fit();
    } catch { ui.toast('The terrain could not be loaded. Try again.'); } finally { btn.disabled = false; }
  }

  // ---------- Viewfinder ----------
  function outline(shot) {
    // Stand-in shapes, in metres: x from the middle, h above the ground.
    const { width: w, height: h } = shot.shape, k = P.target.kind;
    if (k === 'peak' || k === 'water' || k === 'lines' || k === 'viewpoint' || h < 1) return [];
    const box = (x, bw, bh, roof = 0) => [[x - bw / 2, -h * 0.4 - 3], [x - bw / 2, bh], ...(roof ? [[x, bh + roof]] : []), [x + bw / 2, bh], [x + bw / 2, -h * 0.4 - 3]];
    if (k === 'town') {
      const out = [];
      for (let i = -11; i <= 11; i++) out.push(box(i / 11 * w * 0.46, w * 0.036, h * (0.26 + ((i * 7 + 77) % 5) * 0.05), h * 0.13));
      return [...out, box(0, Math.min(8, w * 0.03), h * 0.78, h * 0.22)];
    }
    if (['castle', 'fort', 'palace', 'ruins'].includes(k)) return [box(0, w, h * 0.55), box(-w * 0.42, w * 0.14, h * 0.85), box(w * 0.4, w * 0.16, h)];
    if (['church', 'cathedral', 'chapel'].includes(k)) return [box(w * 0.75, w * 1.3, h * 0.36, h * 0.14), box(0, w * 0.42, h * 0.72, h * 0.28)];
    return shot.shape.height > shot.shape.width ? [box(0, w * 0.6, h * 0.86, h * 0.14)] : [box(0, w, h)];
  }

  function drawFrame(at, light) {
    const s = P.shot, W = 600;
    const probe = frame(s.bearing, 0, P.focal, W);
    const aim = Math.min(70, s.top + probe.vfov * (P.focal < 30 ? 0.24 : 0.16));
    const f = view = frame(s.bearing, aim, P.focal, W);
    const c = skyColor(at.sun.altitude);
    const dark = at.sun.altitude < -13;
    const half = f.hfov / 2 + 4;
    const ridge = profile => {
      const line = [];
      const step = Math.max(0.1, f.hfov / 90);
      for (let a = -half; a <= half; a += step) { const q = f.project(s.bearing + a, skylineAt(profile, s.bearing + a)); if (q) line.push(q); }
      if (!line.length) return '';
      return pts([{ x: line[0].x, y: f.H + 400 }, ...line, { x: line[line.length - 1].x, y: f.H + 400 }]);
    };
    const flat = new Float32Array(720);
    const night = Math.max(0, Math.min(1, (at.sun.altitude + 12) / 14)); // 0 dark, 1 light
    const shade = (a, b) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * night)).join(',')})`;

    // Milky Way: a soft band, brightest around the core.
    let band = '';
    if (dark) {
      const seg = [];
      for (let l = -100; l < 100; l += 5) {
        const a = galacticAt(P.t, s.cam.lat, s.cam.lng, l), b = galacticAt(P.t, s.cam.lat, s.cam.lng, l + 5);
        const p = f.project(a.azimuth, a.altitude), q = f.project(b.azimuth, b.altitude);
        if (!p || !q) continue;
        const o = 0.12 + 0.38 * Math.exp(-((l / 28) ** 2));
        seg.push(`<path d="M${p.x.toFixed(1)} ${p.y.toFixed(1)}L${q.x.toFixed(1)} ${q.y.toFixed(1)}" stroke-opacity="${o.toFixed(2)}" stroke-width="${(f.k * 0.17).toFixed(0)}"/>`);
      }
      const washed = at.moon.altitude > 0 ? 1 - at.moon.fraction * 0.8 : 1;
      const core = f.project(at.core.azimuth, at.core.altitude);
      band = `<g filter="url(#planBlur)" stroke="#cfc3ee" fill="none" opacity="${washed.toFixed(2)}">${seg.join('')}</g>${core ? `<circle cx="${core.x}" cy="${core.y}" r="${(f.k * 0.09).toFixed(1)}" fill="url(#planCore)" opacity="${washed.toFixed(2)}"/>` : ''}`;
    }
    let sun = '';
    const sp = f.project(at.sun.azimuth, at.sun.altitude);
    if (sp && at.sun.altitude > -4) {
      const r = f.k * Math.tan(at.sun.radius * Math.PI / 180);
      sun = `<circle cx="${sp.x}" cy="${sp.y}" r="${Math.max(90, r * 9)}" fill="url(#planGlow)"/><circle cx="${sp.x}" cy="${sp.y}" r="${Math.max(1.5, r)}" fill="#fff6d8"/>`;
    }
    let moon = '';
    const mp = f.project(at.moon.azimuth, at.moon.altitude);
    if (mp) {
      const r = Math.max(2, f.k * Math.tan(at.moon.radius * Math.PI / 180));
      moon = `<g transform="translate(${mp.x.toFixed(1)} ${mp.y.toFixed(1)}) rotate(${(brightEdge(at.moon, at.sun) - 90).toFixed(1)})" opacity="${at.sun.altitude > 6 ? 0.55 : 1}">${dark ? `<circle r="${r * 4}" fill="url(#planHalo)"/>` : ''}<circle r="${r}" fill="rgba(170,180,205,.18)"/><path d="${litPath(r, at.moon.fraction)}" fill="#fbf4df"/></g>`;
    }
    const ground = s.ground - 1.6;
    const shapes = outline(s).map(poly => poly.map(([x, h]) => f.project(s.bearing + Math.atan2(x, s.distance) * 180 / Math.PI, apparentAltitude(ground + h, s.distance))).filter(Boolean)).filter(p => p.length > 2);
    const tip = f.project(s.bearing, s.top) || { x: W / 2, y: f.H * 0.6 };

    // Bodies outside the frame: say which way to turn.
    const hints = Object.keys(BODIES).filter(b => at[b].altitude > UP && !inFrame(at[b]) && (b !== 'core' || dark)).map(b => {
      const d = angleDiff(at[b].azimuth, s.bearing);
      return { b, d, right: d > 0 };
    });
    const hint = side => hints.filter(h => h.right === side).map(h => `<span class="sky-${h.b}">${side ? '' : '← '}${icon(h.b, 12)} ${Math.abs(Math.round(h.d))}°${side ? ' →' : ''}</span>`).join('');

    $('planFrame').innerHTML = `
      <svg viewBox="0 0 ${W} ${f.H.toFixed(1)}" role="img" aria-label="Preview of the picture at ${P.focal} mm at ${clock(P.t)}">
        <defs>
          <linearGradient id="planSkyGrad" x2="0" y2="1"><stop stop-color="${c.top}"/><stop offset=".72" stop-color="${c.low}"/></linearGradient>
          <radialGradient id="planGlow"><stop stop-color="#ffe9a8" stop-opacity=".95"/><stop offset=".25" stop-color="#ffcf7a" stop-opacity=".45"/><stop offset="1" stop-color="#ffb65c" stop-opacity="0"/></radialGradient>
          <radialGradient id="planHalo"><stop stop-color="#fbf4df" stop-opacity=".5"/><stop offset="1" stop-color="#fbf4df" stop-opacity="0"/></radialGradient>
          <radialGradient id="planCore"><stop stop-color="#fff0d2" stop-opacity=".75"/><stop offset=".5" stop-color="#e3c4d8" stop-opacity=".35"/><stop offset="1" stop-color="#cfc3ee" stop-opacity="0"/></radialGradient>
          <filter id="planBlur" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${Math.max(6, f.k * 0.035).toFixed(0)}"/></filter>
        </defs>
        <rect width="${W}" height="${f.H}" fill="url(#planSkyGrad)"/>
        ${band}${sun}${moon}
        <polygon points="${ridge(s.far || flat)}" fill="${shade([20, 24, 40], [122, 134, 140])}"/>
        <polygon points="${ridge(s.near || flat)}" fill="${shade([12, 14, 24], [82, 92, 78])}"/>
        ${shapes.map(p => `<polygon points="${pts(p)}" fill="${shade([4, 5, 10], [52, 46, 42])}"/>`).join('')}
        <path d="M${(tip.x - 6).toFixed(1)} ${(tip.y - 20).toFixed(1)}h12l-6 9z" fill="#5fb8ff"/>
      </svg>
      <span class="frame-hint left">${hint(false)}</span><span class="frame-hint right">${hint(true)}</span>`;
    const share = b => Math.round(discShare(at[b].radius, P.focal) * 100);
    const big = inFrame(at.moon) ? `The moon fills ${share('moon')}% of the picture’s height.` : inFrame(at.sun) ? `The sun fills ${share('sun')}% of the picture’s height.` : '';
    $('planCaption').textContent = `R50 at ${P.focal} mm (≈${Math.round(P.focal * CAMERA.crop)} mm full-frame), looking ${compass(s.bearing)} (${Math.round(s.bearing)}°). ${big}`;
  }

  // ---------- List of dates ----------
  function renderList() {
    const box = $('planList');
    if (!box) return;
    if (P.status === 'error') { box.innerHTML = '<div class="error">The dates could not be worked out. <button class="ghost small" type="button" id="planRetry">Try again</button></div>'; $('planRetry').onclick = () => load(P.target, P.spots, Math.max(0, P.index)); return; }
    if (P.status !== 'ready') return;
    drawTicks();
    const name = nameOf(P.target);
    const list = P.lineups.filter(l => P.filter === 'all' || l.body === P.filter);
    const chip = (group, id, label, ic) => `<button class="chip" type="button" data-${group}="${id}" aria-pressed="${P[group] === id}">${ic ? icon(ic, 12) + ' ' : ''}${label}</button>`;
    const count = b => P.lineups.filter(l => l.body === b).length;
    const items = list.slice(0, P.shown).map(l => {
      const nights = l.nights > 1 ? ` · Similar ${l.body === 'sun' ? 'on' : 'over'} ${l.nights} ${l.body === 'sun' ? 'days' : 'nights'}, ${fmt(l.from, { day: 'numeric', month: 'short' })} to ${fmt(l.to, { day: 'numeric', month: 'short' })}` : '';
      const q = qualityOf(l.score);
      return `<button class="item lineup" type="button" data-lineup="${esc(l.id)}" aria-pressed="${P.chosen?.id === l.id}">
        <span class="badge sky-${l.body}" aria-hidden="true">${icon(l.body, 18)}</span>
        <span class="body"><span class="title">${esc(day(l.time))}, ${clock(l.time)}</span>
          <span class="lineup-what">${esc(lineupTitle(l, name))}</span>
          <span class="meta">${l.spot >= 0 ? `Spot ${l.spot + 1}, ` : ''}${esc(spotName(l.spot).replace(/^From/, l.spot >= 0 ? 'from' : 'From'))} · ${l.focal} mm · ${l.light.label}${l.body === 'moon' ? ` · ${Math.round(l.fraction * 100)}% lit` : l.body === 'core' ? ' · no moonlight' : ''}</span>
          <span class="meta">${esc(describePosition(l.shot, l.body, l.azimuth, l.altitude, l.radius).replace(/^./, c => c.toUpperCase()))}${nights}</span></span>
        <span class="quality ${q.toLowerCase()}">${q}</span>
      </button>`;
    }).join('');
    box.innerHTML = `
      <div class="chips" role="group" aria-label="Filter dates">
        ${chip('filter', 'all', 'All')}${chip('filter', 'sun', `Sun ${count('sun')}`, 'sun')}${chip('filter', 'moon', `Moon ${count('moon')}`, 'moon')}${chip('filter', 'core', `Milky Way ${count('core')}`, 'core')}
      </div>
      ${P.spots.length ? `<div class="chips" role="group" aria-label="Which camera spots">${chip('scope', 'all', 'All camera spots')}${chip('scope', 'spot', P.custom ? 'Only my spot' : 'Only the chosen spot')}</div>` : ''}
      <div class="list">${items || `<div class="empty">${esc(whyEmpty(name))}</div>`}</div>
      ${list.length > P.shown ? `<button class="ghost wide" type="button" id="planMore">Show ${Math.min(PAGE, list.length - P.shown)} more of ${list.length - P.shown}</button>` : ''}
      <p class="small-print muted">Next 12 months. Times are when the disc clears the real skyline and stands closest to the top of ${esc(name)}.</p>`;
    box.onclick = e => {
      const l = e.target.closest('[data-lineup]'), f = e.target.closest('[data-filter]'), s = e.target.closest('[data-scope]');
      if (l) choose(l.dataset.lineup);
      else if (f) { P.filter = f.dataset.filter; P.shown = PAGE; renderList(); }
      else if (s) { P.scope = s.dataset.scope; P.shown = PAGE; search(); }
      else if (e.target.id === 'planMore') { P.shown += PAGE; renderList(); }
    };
  }
  function markChosen() {
    panel.querySelectorAll('[data-lineup]').forEach(b => b.setAttribute('aria-pressed', String(P.chosen?.id === b.dataset.lineup)));
  }
  function whyEmpty(name) {
    const shots = P.scope === 'spot' || !P.spots.length ? [P.shot] : P.shots;
    if (shots.every(s => s?.hidden)) return `Hills hide ${name} from ${shots.length > 1 ? 'these spots' : 'this spot'}. Drag the camera to open ground with a view.`;
    if (P.filter === 'all') return `Nothing lines up with ${name} from here in the next 12 months. Drag the blue camera to another side, or use “Where to stand” above.`;
    const r = reach(P.track, P.shot, P.filter), who = BODIES[P.filter].label;
    if (!r) return `${who}: never in the right part of the sky from here.`;
    const mid = P.filter === 'core' ? (P.shot.cam.lat >= 0 ? 180 : 0) : null;
    return `${who}: no line-up from here. ${P.filter === 'core' ? 'Its core only travels' : 'Near this height it is only seen'} between ${r.from}° ${compass(r.from)} and ${r.to}° ${compass(r.to)}, and you are looking ${Math.round(P.shot.bearing)}° ${compass(P.shot.bearing)}.${mid != null ? ` Stand ${mid ? 'north' : 'south'} of ${name} to get it.` : ' Try a spot on another side.'}`;
  }

  // ---------- Map ----------
  function addLayers(add) {
    for (const id of ['plan-lines', 'plan-area']) if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    add({ id: 'plan-fill', type: 'fill', source: 'plan-area', paint: { 'fill-color': '#5fb8ff', 'fill-opacity': .18 } });
    add({ id: 'plan-line-low', type: 'line', source: 'plan-lines', filter: ['==', ['get', 'low'], true], paint: { 'line-color': ['get', 'color'], 'line-width': 2, 'line-opacity': .55, 'line-dasharray': [1.5, 2] } });
    add({ id: 'plan-line', type: 'line', source: 'plan-lines', filter: ['==', ['get', 'low'], false], layout: { 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 4, 'line-opacity': .9 } });
  }
  const skyMarkers = {};
  function draw(at = null) {
    if (!ui.mapReady()) return;
    const on = active() && P.shot && P.t != null;
    if (!on) {
      ui.setData('plan-lines', []); ui.setData('plan-area', []);
      for (const b of Object.keys(skyMarkers)) { skyMarkers[b].remove(); delete skyMarkers[b]; }
      return;
    }
    at ||= now();
    const s = P.shot, cam = s.cam;
    const len = Math.max(250, s.distance * 1.5);
    const line = (end, color, low) => ({ type: 'Feature', properties: { color, low }, geometry: { type: 'LineString', coordinates: [[cam.lng, cam.lat], [end.lng, end.lat]] } });
    const features = [line(P.target, s.hidden ? '#ff8a7a' : '#2f8de4', true)];
    for (const b of Object.keys(BODIES)) {
      const p = at[b];
      const shown = p.altitude > (b === 'core' ? 0 : UP) && (b !== 'core' || at.sun.altitude < -12);
      if (!shown) { skyMarkers[b]?.remove(); delete skyMarkers[b]; continue; }
      const end = destination(cam, p.azimuth, len);
      const mark = destination(cam, p.azimuth, s.distance * { sun: 0.62, moon: 0.48, core: 0.34 }[b]); // on screen, not stacked
      const behind = p.altitude < (s.far ? skylineAt(s.far, p.azimuth) : 0);
      features.push(line(end, COLOR[b], behind));
      if (!skyMarkers[b]) {
        const el = document.createElement('div');
        el.className = `mk sky sky-${b}`;
        el.innerHTML = icon(b, 14);
        el.title = BODIES[b].label;
        skyMarkers[b] = new maplibregl.Marker({ element: el }).setLngLat([mark.lng, mark.lat]).addTo(map);
      } else skyMarkers[b].setLngLat([mark.lng, mark.lat]);
    }
    ui.setData('plan-lines', features);
    ui.setData('plan-area', [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [fovWedge({ ...cam, viewBearing: s.bearing, lens: { fov: horizontalFov(P.focal) } }, s.distance * 1.15)] } }]);
  }

  function drawMarkers() {
    P.markers.forEach(m => m.remove());
    P.markers = [];
    if (!active() || !P.shot) return;
    P.spots.forEach((v, i) => {
      if (i === P.index) return;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'mk camera plan-cam';
      el.textContent = i + 1;
      el.title = `Plan from spot ${i + 1}: ${spotName(i)}`;
      el.setAttribute('aria-label', el.title);
      el.addEventListener('click', e => { e.stopPropagation(); pick(i); });
      P.markers.push(new maplibregl.Marker({ element: el }).setLngLat([v.lng, v.lat]).addTo(map));
    });
    const el = document.createElement('div');
    el.className = 'mk camera plan-cam current';
    el.innerHTML = icon('camera', 18);
    el.title = 'Your camera: drag it to try another spot';
    el.addEventListener('click', e => e.stopPropagation());
    const cam = new maplibregl.Marker({ element: el, draggable: true }).setLngLat([P.shot.cam.lng, P.shot.cam.lat]).addTo(map);
    cam.on('dragend', () => moveCamera(cam.getLngLat()));
    P.markers.push(cam);
  }

  function fit() {
    if (!P.shot) return;
    const bounds = new maplibregl.LngLatBounds([P.target.lng, P.target.lat], [P.target.lng, P.target.lat]).extend([P.shot.cam.lng, P.shot.cam.lat]);
    const padding = ui.mapPadding();
    map.fitBounds(bounds, { padding: { ...padding, right: Math.max(66, padding.right) }, // clear of the zoom buttons
      maxZoom: 17, duration: 500 });
  }

  return { active, sync, reset, setPlace, home, open, timeChanged, renamed, addLayers, draw, plan: P };
}
