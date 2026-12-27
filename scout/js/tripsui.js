// The offline-trips interface: the save bar on a place, the list under Saved,
// the no-signal notice, and the saved areas drawn on the map.
import { saveTrip, removeTrip, tripAt, saveShell, brokenTrips, refreshForecasts } from './trips.js';
import { listTrips, tripsNear } from './offline.js';
import { icon } from './icons.js';
import { destination, formatDistance } from './geo.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mb = b => `${b < 10e6 ? (b / 1e6).toFixed(1) : Math.round(b / 1e6)} MB`;
export const savedOn = t => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(t);
const OLD = 30 * 24 * 3600 * 1000;
const MISSING = {
  terrain: 'terrain', paths: 'some paths', views: 'views of here', forecast: 'forecast', 'history and photos': 'some history and photos',
  energy: 'Energy & myth', 'map edges': 'close-up map at the edges',
};

export function initTrips({ map, state, openTrip, toast }) {
  let job = null;              // { id, name, pin, ctrl, share, bytes, doing }
  let failed = null;           // { id, text }
  let broken = new Set();
  let reachable = navigator.onLine !== false;

  const idOf = p => `${p.lat.toFixed(4)}_${p.lng.toFixed(4)}`;
  const status = t => {
    if (broken.has(t.id)) return '<span class="bad">The browser cleared part of this trip. Save it again while you have signal.</span>';
    const gone = (t.missing || []).map(m => MISSING[m] || m);
    return (gone.length ? `<span class="warn">Not saved: ${esc(gone.join(', '))}.</span> ` : '')
      + (Date.now() - t.savedAt > OLD ? '<span class="warn">Over a month old, so parking and paths may have changed.</span>' : '');
  };

  // ---------- The bar on a place ----------
  function renderBar() {
    const bar = $('tripBar');
    if (!state.pin) return;
    const trip = tripAt(state.pin);
    const here = job && job.id === idOf(state.pin);
    if (here) {
      if (!bar.querySelector('progress')) {
        bar.innerHTML = '<div class="trip-row"><span class="trip-text"><b>Saving for offline</b><span class="meta" data-doing></span></span><button class="ghost small" type="button" data-cancel>Cancel</button></div><progress max="100" aria-label="Saving for offline"></progress><p class="small-print muted">Keep this page open until it finishes.</p>';
        bar.querySelector('[data-cancel]').onclick = () => job?.ctrl.abort(new Error('cancelled'));
      }
      bar.querySelector('progress').value = Math.round(job.share * 100);
      bar.querySelector('[data-doing]').textContent = `${job.doing} · ${mb(job.bytes)}`;
      return;
    }
    const whole = trip && trip.radius >= +$('radius').value;
    const inside = !trip && tripsNear(state.pin, +$('radius').value).find(x => x.full);
    let title, meta, button, primary = false;
    if (trip && whole) {
      title = 'Saved for offline'; meta = `${savedOn(trip.savedAt)} · ${mb(trip.bytes)}`; button = 'Update';
    } else if (inside) {
      title = `Inside your saved trip ${esc(inside.trip.name)}`; meta = 'Works without signal'; button = 'Save here too';
    } else {
      title = 'No signal there?'; meta = trip ? `Saved for ${formatDistance(trip.radius)}. Save again for the larger area.` : `Save the map, parking, spots and forecast for ${formatDistance(+$('radius').value)} around.`; button = 'Save for offline'; primary = true;
    }
    const note = failed?.id === idOf(state.pin) ? `<p class="small-print bad" role="alert">${esc(failed.text)}</p>` : trip && status(trip) ? `<p class="small-print">${status(trip)}</p>` : '';
    bar.innerHTML = `<div class="trip-row">${trip && whole || inside ? `<span class="trip-ok" aria-hidden="true">${icon('offline', 18)}</span>` : ''}<span class="trip-text"><b>${title}</b><span class="meta">${meta}</span></span><button class="${primary ? 'primary' : 'ghost'} small" type="button" data-save>${button}</button></div>${note}`;
    const btn = bar.querySelector('[data-save]');
    btn.disabled = !!job;
    btn.onclick = () => save({ pin: { ...state.pin }, radius: +$('radius').value, name: $('placeName').textContent });
  }

  function why(err) {
    const m = String(err?.message || err);
    if (err?.name === 'QuotaExceededError' || /quota/i.test(m)) return 'There is not enough free space for this trip. Remove an old one, or pick a smaller area.';
    if (navigator.onLine === false) return 'The connection dropped before the trip was complete. Try again when you have signal: it carries on from what it has.';
    if (/map server|openfreemap/i.test(m)) return 'The map server stopped answering, so the trip is not saved. Try again in a few minutes.';
    return 'The map data servers are busy, so the trip is not saved. Try again in a few minutes.';
  }

  async function save({ pin, radius, name }) {
    if (job) return;
    failed = null;
    const mine = job = { id: idOf(pin), name, ctrl: new AbortController(), share: 0, bytes: 0, doing: 'Starting' };
    renderBar(); renderList();
    // A phone that locks its screen pauses the download.
    const lock = await navigator.wakeLock?.request('screen').catch(() => null);
    const kept = await navigator.storage?.persist?.().catch(() => false);
    try {
      const [trip] = await Promise.all([
        saveTrip({ pin, radius, name, energy: state.mysticOn, signal: mine.ctrl.signal, onProgress: p => { Object.assign(mine, p); renderBar(); drawJob(); } }),
        saveShell().then(ok => { if (!ok) throw new Error('The app itself could not be saved'); }),
      ]);
      broken.delete(trip.id);
      const iphone = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      toast(!kept && iphone && !navigator.standalone
        ? 'Saved. To stop the iPhone clearing it, tap Share, then Add to Home Screen, and save the trip from there.'
        : `${name} works without signal now.`);
    } catch (err) {
      if (!mine.ctrl.signal.aborted) failed = { id: mine.id, text: why(err) };
      else toast('Saving cancelled.');
      if (!mine.ctrl.signal.aborted) console.warn('Saving the trip failed:', err);
    } finally {
      lock?.release().catch(() => {});
      job = null;
      renderBar(); renderList(); drawAreas();
    }
  }

  // ---------- Saved view and start page ----------
  const row = t => `
    <div class="item" data-trip="${esc(t.id)}"><span class="badge trip" aria-hidden="true">${icon('offline', 18)}</span><span class="body">
      <span class="title">${esc(t.name)}</span>
      <span class="meta">${formatDistance(t.radius)} around · saved ${savedOn(t.savedAt)} · ${mb(t.bytes)}</span>
      ${status(t) ? `<span class="notes">${status(t)}</span>` : ''}
      <span class="links"><button class="ghost small" type="button" data-open>Open</button><button class="ghost small" type="button" data-update ${job ? 'disabled' : ''}>Update</button><button class="ghost small" type="button" data-remove ${job?.id === t.id ? 'disabled' : ''}>Remove</button></span>
    </span></div>`;
  function renderList() {
    const trips = listTrips();
    $('tripList').innerHTML = trips.length ? trips.map(row).join('')
      : '<div class="empty">No trips saved yet. Pin a place and choose “Save for offline”.</div>';
    $('introTrips').hidden = !trips.length;
    $('introTripList').innerHTML = trips.slice(0, 4).map(t => `<button class="item" type="button" data-open-trip="${esc(t.id)}"><span class="badge trip" aria-hidden="true">${icon('offline', 18)}</span><span class="body"><span class="title">${esc(t.name)}</span><span class="meta">${formatDistance(t.radius)} around · saved ${savedOn(t.savedAt)}</span></span></button>`).join('');
    const find = id => listTrips().find(t => t.id === id);
    $('introTripList').querySelectorAll('[data-open-trip]').forEach(b => { b.onclick = () => openTrip(find(b.dataset.openTrip)); });
    $('tripList').querySelectorAll('[data-trip]').forEach(el => {
      const t = find(el.dataset.trip);
      el.querySelector('[data-open]').onclick = () => openTrip(t);
      el.querySelector('[data-update]').onclick = () => { openTrip(t); save({ pin: { lat: t.lat, lng: t.lng }, radius: t.radius, name: t.name }); };
      el.querySelector('[data-remove]').onclick = async e => {
        // Two taps, because it can't be fetched again without signal.
        const b = e.currentTarget;
        if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Remove for good?'; return; }
        b.disabled = true;
        await removeTrip(t.id);
        renderList(); renderBar(); drawAreas();
      };
    });
  }

  // ---------- Map ----------
  function drawAreas() {
    if (!map.isStyleLoaded() && !map.getSource('trips')) return;
    const ring = t => { const c = []; for (let b = 0; b <= 360; b += 6) { const p = destination(t, b, t.radius); c.push([p.lng, p.lat]); } return c; };
    const data = { type: 'FeatureCollection', features: listTrips().map(t => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: ring(t) } })) };
    if (map.getSource('trips')) { map.getSource('trips').setData(data); return; }
    map.addSource('trips', { type: 'geojson', data });
    map.addLayer({ id: 'trip-line', type: 'line', source: 'trips', paint: { 'line-color': '#2f8a58', 'line-width': 2, 'line-opacity': .7 } });
  }
  map.on('style.load', drawAreas);
  function drawJob() { if ($('tripList').offsetParent) { const m = $('tripList').querySelector(`[data-trip="${CSS.escape(job.id)}"] .meta`); if (m) m.textContent = `${job.doing} · ${Math.round(job.share * 100)}%`; } }

  // ---------- No signal ----------
  function renderNet() {
    const n = listTrips().length;
    $('netBar').hidden = reachable;
    $('netBar').textContent = n ? 'No signal. Your saved trips still work.' : 'No signal. Save a trip next time you’re online to use it out here.';
  }
  const setNet = on => { if (on !== reachable) { reachable = on; renderNet(); if (on) refreshForecasts().catch(() => {}); } };
  addEventListener('online', () => setNet(true));
  addEventListener('offline', () => setNet(false));

  // ---------- Start ----------
  async function start() {
    const sw = navigator.serviceWorker;
    if (!sw || !globalThis.caches) { $('tripBar').hidden = true; return; }
    try {
      await sw.register('sw.js', { updateViaCache: 'none' });
      const reg = await sw.ready;
      if (!sw.controller) reg.active?.postMessage('claim');
    } catch (err) { console.warn('Offline support is not available:', err); $('tripBar').hidden = true; return; }
    if (!listTrips().length) return;
    broken = new Set(await brokenTrips().catch(() => []));
    if (broken.size) { renderBar(); renderList(); }
    if (navigator.onLine !== false) {
      saveShell().catch(() => {}); // keep the newest version of the app for next time
      refreshForecasts().catch(() => {});
    }
  }

  renderList();
  renderNet();
  if (document.readyState === 'complete') start(); else addEventListener('load', start, { once: true });
  return { renderBar, renderList };
}
