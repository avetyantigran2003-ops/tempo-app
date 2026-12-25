import { Tracker, dist, lineLength, km, clock, pace, splits, HIDE_RADIUS, GOOD_ACCURACY, MAX_ACCURACY } from './geo.js';
import { PLANS, intervalAt, Coach, Guide, records, gpx } from './coach.js';
import { PLACES } from './places.js';
import { climb, height } from './elevation.js';
import { cityLayer, fogLayer, inCity } from './citymap.js';
import { Discover, DISTRICTS } from './discover.js';
import { NATIVE, LOCAL, call, uuid, localApi, kvLoad, kvSave, backup, restore, copyForGym, photo } from './native.js';

// LOCAL: everything is saved on this phone, in the iPhone app and in the Home Screen version. NATIVE: the iPhone app only.
// TOOLS need the page to stay awake during the run, so they are for the Home Screen version.
const TOOLS = !NATIVE, VERSION = document.querySelector('meta[name="tempo-local"]')?.content;
const IPHONE = /iPhone|iPad|iPod/.test(navigator.userAgent), INSTALLED = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

// ---------- helpers ----------
const $ = (s) => document.querySelector(s), app = $('#app');
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && k !== 'list') e[k] = v; else if (v !== false && v != null) e.setAttribute(k, v);
  }
  e.append(...kids.flat().filter((x) => x != null && x !== false)); return e;
}
let toastTimer;
const toast = (m) => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 4000); };
const load = LOCAL ? kvLoad : (k) => { try { return JSON.parse(localStorage.getItem('tempo.' + k)); } catch { return null; } };
const save = LOCAL ? kvSave : (k, v) => { try { v == null ? localStorage.removeItem('tempo.' + k) : localStorage.setItem('tempo.' + k, JSON.stringify(v)); return true; } catch { return false; } };
async function api(method, path, body, type = 'application/json') {
  if (LOCAL) return localApi(method, path, body);
  let r;
  try { r = await fetch('/api/' + path, { method, headers: body ? { 'content-type': type } : {}, body: body && (type === 'application/json' ? JSON.stringify(body) : body) }); }
  catch { throw Object.assign(new Error('No connection. Try again when you are online.'), { offline: true }); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Something went wrong'), { status: r.status });
  return data;
}
const attempt = async (fn) => { try { return await fn(); } catch (e) { toast(e.message); } };
const btn = (label, onclick, cls = '') => h('button', { type: 'button', className: 'btn ' + cls, onclick }, ...[label].flat());
const when = (t) => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

let me = null, tab = 'today', counts = {}, saved = [], here = null, guide = null, photos = [], friendRoutes = [];
const places = () => [...PLACES, ...friendRoutes.map((r) => ({ ...r, friend: true, about: LOCAL ? 'Your own route.' : `A route made by ${r.by}.` }))];

// ---------- map ----------
const YEREVAN = [40.1811, 44.5136];
function makeMap(el, opts = {}) {
  const m = L.map(el, { zoomControl: false, attributionControl: true, minZoom: 10, maxZoom: 19, ...opts }).setView(YEREVAN, 13);
  m.attributionControl.setPrefix(false); setBase(m, opts.detail ?? detail); return m;
}
// The clean map is drawn on the phone and covers Yerevan. The detailed one comes from OpenStreetMap and needs internet.
let detail = load('detail') === true;
function setBase(m, full) {
  m.base?.remove(); m.full = full;
  m.base = (full ? L.tileLayer(NATIVE ? '/tile/{z}/{x}/{y}.png' : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, crossOrigin: !NATIVE, detectRetina: true, attribution: '© OpenStreetMap' }) : cityLayer()).addTo(m);
}
const ICONS = {
  back: 'M15 5l-7 7 7 7', explore: 'M9 4 3 6.5v13L9 17l6 2.5 6-2.5V4l-6 2.5L9 4zm0 0v13m6-10.5v13', run: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm-2 5.5v7l5.5-3.500z', friends: 'M9 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zm-6 9c0-3.500 2.500-6 6-6s6 2.500 6 6m1-9.500a3 3 0 1 0-1-5.800M17.500 14.500c2.200.6 3.500 2.700 3.500 5.500',
  you: 'M4 20V10m5.300 10V4m5.400 16v-7M20 20V7', locate: 'M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12zm0-4v4m0 12v4M2 12h4m12 0h4', draw: 'm4 20 1-4.500L16.500 4 20 7.500 8.500 19 4 20zM14 6.500 17.500 10', save: 'M6 3.500h12v17l-6-4.500-6 4.500z',
  layers: 'M12 3.500 3 8.500l9 5 9-5-9-5zM3.500 13l8.500 4.700L20.500 13', lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3', city: 'M12 3l1.900 5.600L19.500 10.500l-5.600 1.900L12 18l-1.900-5.600L4.500 10.500l5.600-1.900zM19 16v5m-2.500-2.500h5', today: 'M4 11l8-7 8 7v9h-5.500v-6h-5v6H4z', go: 'M8 5v14l11-7z', way: 'M12 21s7-6.200 7-11.500a7 7 0 0 0-14 0C5 14.800 12 21 12 21zm0-9a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z', timer: 'M12 7v6l3.5 2M12 4.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM9.5 1.5h5', waves: 'M3 17h3.5V7h5v10h5V7H20', voice: 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11', share: 'M12 15V3.5M8 7l4-4 4 4M6 11.5H5V21h14v-9.5h-1', photo: 'M4 7h4l1.500-2.500h5L16 7h4v12H4zm8 9a3.200 3.200 0 1 0 0-6.400 3.200 3.200 0 0 0 0 6.400z',
};
function svgEl(tag, attrs, ...kids) { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.append(...kids); return e; }
const icon = (n) => svgEl('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' }, svgEl('path', { d: ICONS[n] }));
const label = (cls, text) => { const s = document.createElement('span'); s.className = cls; s.textContent = text; return L.divIcon({ className: '', iconSize: [0, 0], html: s }); };
const BLUE = '#0a5fd8';
const drawRun = (m, segs) => segs.map((s) => L.polyline(s.map((p) => [p[0], p[1]]), { color: BLUE, weight: 7, lineJoin: 'round' }).addTo(m));
const drawGuide = (m, path) => L.featureGroup([L.polyline(path, { color: '#fff', weight: 12, lineJoin: 'round' }), L.polyline(path, { color: BLUE, weight: 6, lineJoin: 'round' }),
  L.circleMarker(path[0], { radius: 8, color: BLUE, weight: 4, fillColor: '#fff', fillOpacity: 1 })]).addTo(m);
const drawAhead = (m, path) => L.featureGroup([L.polyline(path, { color: '#fff', weight: 12, lineJoin: 'round' }), L.polyline(path, { color: '#8db6ef', weight: 7, lineJoin: 'round' })]).addTo(m);

// ---------- recording ----------
let run = null, watch = null, wake = null, gps = 'off';
const elapsed = () => run ? (run.active + (run.since ? Date.now() - run.since : 0)) / 1000 : 0;
const keep = () => run && save('run', { ...run, running: !!run.since, savedAt: Date.now(), active: elapsed() * 1000, since: null, tracker: { segments: run.tracker.segments, distance: run.tracker.distance, gaps: run.tracker.gaps, lost: run.tracker.lost, lastFix: 0 } });
// Before iOS 18.4 the wake lock did nothing for Home Screen apps. There a silent video keeps the screen on instead.
const ios = /OS (\d+)_(\d+)/.exec(navigator.userAgent), NEEDS_VIDEO = !NATIVE && IPHONE && (!navigator.wakeLock || (INSTALLED && ios && +ios[1] * 100 + +ios[2] < 1804));
let film = null;
if (NEEDS_VIDEO) import('./awake.js').then((m) => { film = h('video', { src: m.default, playsInline: true }); film.setAttribute('playsinline', ''); film.ontimeupdate = () => { if (film.currentTime > 15) film.currentTime = 1; }; }).catch(() => {});
async function stayAwake() {
  if (NATIVE) return;
  if (NEEDS_VIDEO) { if (run?.since && film) await film.play().then(() => { wake = film; }, () => { wake = null; }); return paint(); }
  if (!run?.since || document.hidden || wake) return;
  try { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } catch { wake = null; }
  paint();
}
// In the iPhone app, iOS records positions itself, also while the phone is locked and this page sleeps.
// Every position has a number, so the page simply asks for the ones it has not seen.
const letSleep = () => { if (wake && wake === film) { film.pause(); wake = null; } else wake?.release(); };
let pulling = null;
function pull() { return pulling ??= readFixes().catch(() => {}).finally(() => { pulling = null; }); }
async function readFixes() {
  if (!run) return; const mine = run, list = await call('fixes', { after: run.seq ?? 0 }); if (run !== mine) return;
  for (const [n, lat, lon, acc, t] of list) if (n > (run.seq ?? 0)) { run.seq = n; run.lastT = t; here = [lat, lon]; run.tracker.add({ lat, lon, acc, t }); }
  paint();
}
const quality = (acc) => acc <= GOOD_ACCURACY ? 'on' : acc <= MAX_ACCURACY ? 'weak' : acc <= 1000 ? 'bad' : 'rough';
window.tempoEvent = (e) => {
  gps = e.status === 'on' ? quality(e.acc) : e.status; if (e.lat != null) here = [e.lat, e.lon];
  run?.since ? pull() : paint();
};
function startGps() {
  if (NATIVE) { if (gps !== 'on') gps = 'wait'; call('gps', { mode: run?.since ? 'record' : 'view' }); return; }
  if (watch != null) return;
  if (!navigator.geolocation) { gps = 'none'; return; }
  if (gps !== 'on') gps = 'wait';
  watch = navigator.geolocation.watchPosition((p) => {
    gps = quality(p.coords.accuracy);
    here = [p.coords.latitude, p.coords.longitude];
    if (run?.since) run.tracker.add({ lat: here[0], lon: here[1], acc: p.coords.accuracy, t: Date.now(), speed: p.coords.speed ?? undefined });
    paint();
  }, (e) => { gps = e.code === 1 ? 'denied' : 'wait'; if (e.code === 1) { stopGps(); if (run?.since) locationHelp(); } paint(); }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
}
function stopGps() {
  if (NATIVE) { call('gps', { mode: 'off' }); return; }
  if (watch != null) navigator.geolocation.clearWatch(watch); watch = null; }
function locationHelp() {
  if ($('.sheet.help')) return;
  const close = sheet(h('h1', {}, 'Tempo needs your location'), h('p', {}, 'Without it, no distance or route can be recorded.'),
    h('ol', { className: 'steps' }, (NATIVE ? ['Open iPhone Settings and find Tempo.', 'Tap Location and choose While Using the App.', 'Turn on Precise Location.']
      : ['Open iPhone Settings, then Privacy & Security, then Location Services, and turn it on.', 'In the list, tap Safari Websites and choose While Using the App.', 'Turn on Precise Location there.']).map((t) => h('li', {}, t))),
    btn('Try again', () => { close(); gps = 'wait'; startGps(); paint(); }));
  $('.sheet:last-of-type').classList.add('help');
}
function begin() {
  if (gps === 'denied' || gps === 'rough') return locationHelp();
  run = { id: `${Date.now()}-${uuid()}`, active: 0, since: Date.now(), tracker: new Tracker(), placeId: guide?.friend ? null : guide?.id ?? null, share: load('share') === true, goal: load('goal') || 0, plan: TOOLS ? load('plan') : null, voice: TOOLS && load('voice') !== false, seq: 0 };
  run.tracker.open(run.since); startTools();
  if (NATIVE) call('reset');
  startGps(); stayAwake(); setTimer(); keep(); follow = true; newStreets = 0; findStreets(); showRun();
}
// The countdown. iOS rings it, so it also works when locked.
const left = () => run?.goal ? run.goal - elapsed() : 0;
function setTimer() { if (NATIVE) call('timer', { seconds: run?.since && left() > 0 ? left() : 0 }); }
async function pause() {
  if (NATIVE) { run.active = elapsed() * 1000; run.since = null; setTimer(); await call('gps', { mode: 'view' }); await pulling; await pull(); }
  else { run.active = elapsed() * 1000; run.since = null; }
  run.tracker.breakLine(Date.now()); letSleep(); stopLive(); keep(); showRun();
}
function resume() { if (gps === 'denied') return locationHelp(); run.since = Date.now(); run.tracker.breakLine(); run.tracker.open(run.since); startTools(); startGps(); stayAwake(); setTimer(); keep(); showRun(); }
// ---------- run tools: voice, intervals, following the route ----------
let coach = null, follower = null, onRoute = null, offSince = 0, warned = false, sound = null;
function startTools() {
  const place = places().find((p) => p.id === (run.placeId ?? guide?.id)) ?? guide; if (!follower && place) follower = new Guide(place.path, place.loop || !!place.friend);
  if (!TOOLS) return;
  coach = new Coach(PLANS[run.plan] ?? null, run.tracker.distance, elapsed()); sound ??= window.AudioContext && new AudioContext(); sound?.resume?.();
  say(elapsed() < 1 ? 'Go.' : 'Going on.'); // iPhone only lets a page speak later if it first spoke after a tap
}
function endTools() { coach = follower = onRoute = null; offSince = 0; warned = false; window.speechSynthesis?.cancel(); }
function say(text) {
  if (!run?.voice || !window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(text); u.lang = 'en-US'; speechSynthesis.speak(u);
}
function beep() {
  if (!sound) return; const o = sound.createOscillator(), g = sound.createGain(), t = sound.currentTime;
  o.frequency.value = 880; g.gain.setValueAtTime(.4, t); g.gain.exponentialRampToValueAtTime(.001, t + .5); o.connect(g).connect(sound.destination); o.start(t); o.stop(t + .5);
}
function tools() {
  if (!run?.since) return;
  for (const text of coach?.tick(run.tracker.distance, elapsed()) ?? []) { beep(); say(text); }
  if (!follower || !here || !run.tracker.lastFix || (gps !== 'on' && gps !== 'weak')) return;
  onRoute = follower.at(here);
  if (onRoute.off < 45) { offSince = 0; if (warned) { warned = false; say('Back on the route.'); } }
  else { offSince ||= Date.now(); if (!warned && Date.now() - offSince > 12000) { warned = true; beep(); say(`You left the route. It is ${Math.round(onRoute.off / 10) * 10} metres away.`); } }
}
setInterval(tools, 1000);
let newStreets = 0;
setInterval(() => { if (run && found) newStreets = found.fresh(run.tracker.segments); }, 5000);
function stopLive() { if (run?.wasLive) { run.wasLive = false; api('DELETE', 'live').catch(() => {}); } }
// Friends see you only when you are away from where you started.
function sendLive() {
  if (!run?.since || !here || !navigator.onLine) return;
  const start = run.tracker.segments[0]?.[0], fresh = Date.now() - run.tracker.lastFix < 20000;
  if (!run.share || !start || dist(start, here) < HIDE_RADIUS) return stopLive();
  if (!fresh) return;
  run.wasLive = true; api('POST', 'live', { lat: here[0], lon: here[1], distance: run.tracker.distance }).catch(() => {});
}
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  keep(); if (document.hidden) { hiddenAt = Date.now(); return; }
  if (!NATIVE && run?.since) { stopGps(); startGps(); const away = Math.round((Date.now() - hiddenAt) / 1000); if (away > 25) toast(`Tempo was not on the screen for ${clock(away)}, so GPS stopped. Keep Tempo open while you run.`); }
  if (!document.hidden) { stayAwake(); if (NATIVE && run?.since) pull(); pollFriends(); } });
addEventListener('pagehide', keep);
setInterval(keep, LOCAL ? 15000 : 5000); setInterval(sendLive, 10000); setInterval(() => paint(), 1000);

// Finished runs wait on the phone until the server has them.
async function flush() {
  if (LOCAL) return true;
  for (const r of load('queue') || []) {
    if (r.owner !== me?.id) continue;
    try { await api('POST', 'runs', r); }
    catch (e) { if (!e.status || e.status === 401 || e.status >= 500) return false; toast(`“${r.title}” was refused: ${e.message}`); }
    save('queue', (load('queue') || []).filter((x) => x.id !== r.id));
  }
  return true;
}
addEventListener('online', () => me && flush());

// ---------- run screen ----------
let map, line = [], dot, follow = true, friendMarks = [], ui = {}, pocket = null;
function shell() {
  app.replaceChildren(h('div', { id: 'map' }), h('div', { id: 'view' }),
    h('nav', { className: 'tabs', 'aria-label': 'Main' }, [['today', 'Today'], ['explore', 'Routes'], ['run', 'Run'], LOCAL && ['city', 'Uncover'], !LOCAL && ['friends', 'Friends'], ['you', 'Progress']].filter(Boolean).map(([id, name]) =>
      h('button', { type: 'button', id: 'tab-' + id, onclick: () => go(id) }, icon(id), name))));
  map = makeMap($('#map')); map.on('dragstart', () => { follow = false; paint(); }); map.on('click', (e) => { if (drawing) { drawing.pts.push([+e.latlng.lat.toFixed(5), +e.latlng.lng.toFixed(5)]); paintDrawing(); } });
}
function go(t) {
  tab = t; for (const b of document.querySelectorAll('.tabs button')) b.id === 'tab-' + t ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  const onMap = t === 'run' || t === 'explore' || t === 'city'; $('#map').style.visibility = onMap ? '' : 'hidden'; ui = {}; drawing = null;
  if (!run) onMap ? startGps() : stopGps();
  $('#toast').classList.remove('on'); clearMap(); document.body.classList.toggle('photo', t === 'today');
  ({ today: showToday, explore: showExplore, run: showRun, city: showCity, friends: showFriends, you: showYou })[t]();
}
let guideLayer = null, exploreLayers = [], drawing = null;
function clearMap() { guideLayer?.remove(); guideLayer = null; exploreLayers.forEach((l) => l.remove()); exploreLayers = []; }
const fab = (name, text, onclick) => h('button', { type: 'button', className: 'fab', 'aria-label': text, title: text, onclick }, icon(name));
const locate = () => { if (!here) { gps = 'wait'; startGps(); return toast('Looking for you. Allow location if iPhone asks.'); } follow = true; map.setView(here, 16); paint(); };
const layersButton = () => { const b = fab('layers', 'Detailed map', () => { detail = !map.full; save('detail', detail); setBase(map, detail); b.setAttribute('aria-pressed', String(detail)); toast(detail ? 'Detailed map. It needs internet.' : 'Clean map. It works without internet.'); }); b.setAttribute('aria-pressed', String(!!map.full)); return b; };
const fabs = (...extra) => h('div', { className: 'fabs' }, fab('locate', 'Centre on me', locate), ...(run ? [] : [layersButton()]), ...extra);
function showRun() {
  document.body.classList.toggle('full', !!run); map.invalidateSize();
  clearMap(); guideLayer = guide ? drawAhead(map, guide.path) : null;
  ui = { status: h('span', { className: 'pill', role: 'status' }), 
    km: h('span'), time: h('b'), now: h('b'), avg: h('b'), left: h('b'), lane: h('div', { className: 'lane', role: 'img' }, h('i')), phase: h('div', { className: 'phase' }), way: h('p', { className: 'way' }), fresh: h('p', { className: 'fresh' }) };
  const share = !LOCAL && h('label', { className: 'switch' }, h('span', {}, 'Share live with friends', h('small', {}, `Hidden within ${HIDE_RADIUS} m of your start`)),
    h('input', { type: 'checkbox', checked: run ? run.share : load('share') === true, onchange: (e) => { save('share', e.target.checked); if (run) { run.share = e.target.checked; if (!run.share) stopLive(); keep(); } } }));
  const goal = h('select', { 'aria-label': 'Timer', onchange: () => { save('goal', +goal.value); if (NATIVE && +goal.value) call('allowAlerts'); } }, [0, 5, 10, 15, 20, 25, 30, 40, 45, 50, 60, 75, 90, 105, 120, 150, 180].map((m) => h('option', { value: String(m * 60) }, m ? m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : 'Off')));
  goal.value = String(load('goal') || 0);
  const tool = (name, label, value, input) => { const v = h('b', {}, value()); input.addEventListener('change', () => { v.textContent = value(); el.classList.toggle('on', value() !== 'Off'); }); const el = h('label', { className: 'tool' + (value() === 'Off' ? '' : ' on') }, icon(name), h('span', {}, label), v, input); return el; };
  const plan = h('select', { 'aria-label': 'Intervals', onchange: () => save('plan', plan.value || null) }, h('option', { value: '' }, 'Off'), Object.entries(PLANS).map(([k, p]) => h('option', { value: k }, p.name))); plan.value = load('plan') ?? '';
  const voice = h('input', { type: 'checkbox', 'aria-label': 'Voice coach', checked: load('voice') !== false, onchange: () => save('voice', voice.checked) });
  const timer = h('div', { className: 'tools' }, tool('timer', 'Timer', () => goal.selectedOptions[0].textContent, goal),
    TOOLS && tool('waves', 'Intervals', () => PLANS[plan.value]?.short ?? 'Off', plan), TOOLS && tool('voice', 'Voice coach', () => voice.checked ? 'On' : 'Off', voice));
  const panel = run
    ? h('div', { className: run.since ? 'panel rec' : 'panel' }, h('div', { className: 'two' }, h('div', { className: 'big' }, ui.km), h('span', {}, 'km')), ui.lane, ui.way, ui.fresh,
      h('div', { className: 'nums' }, h('div', {}, ui.time, h('span', {}, 'Time')), h('div', {}, ui.now, h('span', {}, 'Pace now')), h('div', {}, ui.avg, h('span', {}, 'Average')), run.goal > 0 && h('div', {}, ui.left, h('span', {}, 'Timer left'))), ui.phase, share,
      run.since ? h('div', { className: 'stop' }, h('button', { type: 'button', className: 'btn quiet round', 'aria-label': 'Pocket screen', title: 'Pocket screen', onclick: showPocket }, icon('lock')), btn('Pause', pause)) : h('div', { className: 'row fill' }, btn('Finish', finish, 'quiet'), btn('Resume', resume)))
    : h('div', { className: 'panel' }, guide
      ? h('div', { className: 'row between' }, h('div', {}, h('h2', {}, guide.name), h('p', { className: 'soft' }, `${km(guide.distance, 1)} km ${kind(guide)}`)), btn('Clear', () => { guide = null; showRun(); }, 'text'))
      : h('div', {}, h('h2', {}, 'Ready to run?'), h('p', { className: 'soft' }, NATIVE ? 'You can lock the phone while you run.' : 'Keep the screen on while you run. If you lock the phone, GPS stops.')), timer, share, btn('Start run', begin));
  $('#view').replaceChildren(h('div', { className: 'bar' }, ui.status), fabs(), panel);
  $('#map').style.setProperty('--panel', panel.offsetHeight + 'px'); if (here && !inCity(here) && !map.full) setBase(map, true);
  if (guide && !run) { follow = false; map.fitBounds(guideLayer.getBounds(), { paddingTopLeft: [30, 80], paddingBottomRight: [30, panel.offsetHeight + 24] }); }
  panelHeight = 0; if (run) { map.invalidateSize(); if (here && follow) map.setView(here, 16, { animate: false }); }
  paint(); pollFriends();
}
const GPS = { off: 'GPS is off', none: 'This device has no GPS', wait: 'Finding you…', weak: 'Weak GPS, distance is rough', bad: 'GPS is too weak to measure', rough: 'Turn on Precise Location', denied: 'Location is blocked', on: 'GPS is good' };
let panelHeight = 0;
// The panel grows and shrinks during a run; the map always ends where it begins, so you stay in view.
function fitMap() {
  const x = $('.panel')?.offsetHeight ?? 0; if (!run || tab !== 'run' || x === panelHeight) return;
  panelHeight = x; $('#map').style.setProperty('--panel', x + 'px'); map.invalidateSize({ pan: false }); if (follow && here) map.setView(here, map.getZoom(), { animate: false });
}
function paint() {
  if (pocket && run) { pocket.km.textContent = km(run.tracker.distance); pocket.time.textContent = clock(elapsed()); }
  if (!map || (tab !== 'run' && tab !== 'explore' && tab !== 'city')) return;
  if (here) {
    dot ? dot.setLatLng(here) : (dot = L.marker(here, { icon: L.divIcon({ className: '', iconSize: [24, 24], html: '<div class="me"></div>' }), zIndexOffset: 1000, title: 'You' }).addTo(map), tab === 'run' && !guide && map.setView(here, 15));
    if (tab === 'run' && follow && !map.getBounds().pad(-0.3).contains(here)) map.panTo(here);
  }
  if (!ui.status) return;
  ui.status.textContent = run && !run.since ? 'Paused' : run?.since && NATIVE && gps === 'on' ? 'Recording. You can lock the phone' : run?.since && !NATIVE && gps === 'on' ? wake ? 'Recording. Do not lock the phone' : 'Do not let the screen lock' : GPS[gps];
  ui.status.classList.toggle('warn', gps !== 'on' || !!(run?.since && !wake && !NATIVE));
  const segs = run?.tracker.segments ?? [];
  while (line.length > segs.length) line.pop().remove();
  segs.forEach((s, i) => { if (!line[i]) line[i] = drawRun(map, [s])[0]; else if (i === segs.length - 1) line[i].setLatLngs(s.map((p) => [p[0], p[1]])); });
  if (!run) return;
  const d = run.tracker.distance, t = elapsed(), s = PLANS[run.plan] && intervalAt(PLANS[run.plan], t);
  ui.phase.hidden = !s; if (s) { ui.phase.classList.toggle('fast', /Fast|Run/.test(s.label)); ui.phase.replaceChildren(h('b', {}, s.label), h('span', {}, s.round ? `${s.round} of ${s.of}` : ''), h('b', {}, clock(Math.ceil(s.left)))); }
  ui.way.hidden = !onRoute; if (onRoute) { ui.way.classList.toggle('off', warned); ui.way.textContent = warned ? `You left the route. It is ${km(onRoute.off) >= 1 ? km(onRoute.off, 1) + ' km' : Math.round(onRoute.off / 10) * 10 + ' m'} away.` : onRoute.left < 30 ? 'Route finished' : `${km(onRoute.left, 1)} km left on this route`; }
  ui.fresh.hidden = !(newStreets >= 100); ui.fresh.textContent = `${km(newStreets, 1)} km of new streets uncovered`;
  fitMap();
  ui.lane.firstChild.style.width = `${d % 1000 / 10}%`; ui.lane.setAttribute('aria-label', `${Math.round(1000 - d % 1000)} metres to the next kilometre`);
  ui.km.textContent = km(d); ui.time.textContent = clock(t); if (run.goal) { const x = left(); ui.left.textContent = x > 0 ? clock(Math.ceil(x)) : 'Done'; if (x <= 0 && run.since && !run.rang) { run.rang = true; toast('Timer: time is up'); beep(); say('Timer. Time is up.'); } } ui.now.textContent = pace(run.since && run.tracker.recentPace(Date.now())); ui.avg.textContent = pace(d > 50 && t / d * 1000);
}
async function pollFriends() {
  if (LOCAL || (tab !== 'run' && tab !== 'explore') || document.hidden || !me) return;
  const list = await api('GET', 'live').catch(() => null); if (!list || !map) return;
  friendMarks.forEach((m) => m.remove());
  friendMarks = list.map((f) => L.marker([f.lat, f.lon], { icon: label('friend', `${f.name} · ${km(f.distance, 1)} km`), title: f.name, zIndexOffset: 900 }).addTo(map));
}
setInterval(pollFriends, 10000);
// Black screen for the pocket: the phone stays awake, touches do nothing, hold to leave.
function showPocket() {
  let hold; const close = () => { pocket.el.remove(); pocket = null; document.body.classList.remove('dark'); };
  const p = { km: h('span'), time: h('b') };
  p.el = h('div', { className: 'pocket', role: 'dialog', 'aria-label': 'Pocket screen', tabIndex: -1, onpointerdown: () => { hold = setTimeout(close, 900); }, onpointerup: () => clearTimeout(hold), onpointercancel: () => clearTimeout(hold), onkeydown: (e) => e.key === 'Escape' && close() },
    h('div', { className: 'big' }, p.km), h('div', { className: 'nums' }, p.time), h('p', { className: 'small' }, 'Press and hold to go back'));
  pocket = p; document.body.classList.add('dark'); document.body.append(p.el); p.el.focus(); paint();
}
function finish() {
  const r = run, place = places().find((p) => p.id === r.placeId), hour = new Date().getHours();
  const title = h('input', { type: 'text', maxLength: 60, value: place?.name ?? (hour < 12 ? 'Morning run' : hour < 18 ? 'Afternoon run' : 'Evening run') }), shared = h('input', { type: 'checkbox', checked: true });
  const done = () => { if (NATIVE) { call('reset'); call('timer', { seconds: 0 }); } save('run', null); endTools(); run = null; guide = null; dot?.remove(); dot = null; close(); go('run'); };
  const enough = r.tracker.distance >= 20, fresh = h('div', { className: 'won', hidden: true });
  if (enough && LOCAL) findStreets().then(() => { newStreets = found.fresh(r.tracker.segments); if (newStreets < 50) return; fresh.replaceChildren(icon('city'), h('p', {}, h('b', {}, `${km(newStreets, 1)} km of new streets`), h('br'), 'Save the run to clear the fog there.')); fresh.hidden = false; });
  const mini = h('div', { className: 'mini' }), close = sheet(enough && mini, h('div', {}, h('h1', {}, enough ? 'Run complete' : 'Very short run')),
    h('div', { className: 'facts' }, fact(`${km(r.tracker.distance)} km`, 'distance'), fact(clock(elapsed()), 'time'), fact(pace(elapsed() / r.tracker.distance * 1000), 'per km')),
    fresh, r.tracker.gaps > 0 && h('p', { className: 'box' }, `GPS was missing ${r.tracker.lost ? `for ${clock(r.tracker.lost / 1000)}` : r.tracker.gaps === 1 ? 'once' : r.tracker.gaps + ' times'}${NATIVE ? '' : ', usually because the screen locked or another app was open'}. Your real distance is longer than this.`),
    enough && h('div', { className: 'box' }, h('label', {}, 'Name', title), !LOCAL && h('label', { className: 'switch' }, h('span', {}, 'Friends can see this run', h('small', {}, `The area ${HIDE_RADIUS} m around your start and end is hidden`)), shared)),
    enough && btn('Save run', async () => {
      const item = { id: r.id, owner: me.id, title: title.value, shared: shared.checked, duration: Math.max(1, Math.round(elapsed())), gaps: r.tracker.gaps, lost: Math.round(r.tracker.lost), placeId: r.placeId, segments: r.tracker.segments };
      if (LOCAL) { if (await attempt(() => api('POST', 'runs', item))) { const won = newStreets >= 50; done(); if (won) lifting = r.id; go(won ? 'city' : 'you'); toast(won ? `Run saved. ${km(newStreets, 1)} km of new streets uncovered.` : 'Run saved'); } return; }
      if (!save('queue', [...(load('queue') || []).filter((x) => x.id !== r.id), item])) return toast('The phone is out of space. The run is still open, try again.');
      done(); go('friends'); toast((await flush()) ? 'Run saved' : 'Saved on this phone. It uploads when you are online.'); if (tab === 'friends') showFriends();
    }),
    btn('Delete this run', () => confirm('Delete this run? It cannot be brought back.') && done(), 'text danger'));
  if (enough) runMap(mini, r.tracker.segments);
}

const runMap = (el, segs) => { const all = segs.flat(), m = makeMap(el, inCity(all[0]) ? {} : { detail: true }); m.fitBounds(L.featureGroup(drawRun(m, segs)).getBounds(), { paddingTopLeft: [30, 24], paddingBottomRight: [30, 60], maxZoom: 17 }); };
// ---------- sheets ----------
function sheet(...kids) {
  const back = document.activeElement, el = h('div', { className: 'sheet', role: 'dialog', 'aria-modal': 'true', tabIndex: -1, onkeydown: (e) => e.key === 'Escape' && close() });
  const close = () => { el.remove(); back?.focus?.(); };
  el.append(h('div', { className: 'head' }, h('button', { type: 'button', className: 'btn text', onclick: close }, icon('back'), 'Back')), ...kids.filter(Boolean)); document.body.append(el); el.focus(); return close;
}
const fact = (a, b) => h('div', {}, h('b', {}, a), h('span', { className: 'soft small' }, b));
function shape(path) {
  const k = Math.cos(40.18 * Math.PI / 180), P = path.map((s) => s.map((p) => [p[1] * k, -p[0]])), all = P.flat();
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'); svg.setAttribute('class', 'cover'); svg.setAttribute('aria-hidden', 'true');
  if (!all.length) return svg;
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]), x = Math.min(...xs), y = Math.min(...ys), s = 100 / Math.max(Math.max(...xs) - x, Math.max(...ys) - y, 1e-6);
  svg.setAttribute('viewBox', `-3 -3 ${(Math.max(...xs) - x) * s + 6} ${(Math.max(...ys) - y) * s + 6}`);
  for (const seg of P) { const l = document.createElementNS(NS, 'polyline'); l.setAttribute('points', seg.map((p) => `${((p[0] - x) * s).toFixed(1)},${((p[1] - y) * s).toFixed(1)}`).join(' ')); for (const [a, v] of Object.entries({ fill: 'none', stroke: BLUE, 'stroke-width': 5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'vector-effect': 'non-scaling-stroke' })) l.setAttribute(a, v); svg.append(l); }
  return svg;
}

// ---------- explore ----------
const kind = (p) => p.loop ? 'loop' : p.friend ? 'one way' : 'there and back';
const climbOf = (p) => p.climb ?? climb(p.path);
const level = (p) => { const c = (climbOf(p) ?? 0) / (p.distance / 1000); return c > 35 || p.distance > 18000 ? 'Hard' : c > 15 || p.distance > 9000 ? 'Moderate' : 'Easy'; };
const span = (p) => { const f = (pace) => { const m = Math.round(p.distance / 1000 * pace); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; }; return p.distance < 7000 ? `${Math.round(p.distance / 1000 * 5.2)}–${Math.round(p.distance / 1000 * 7.2)} min` : `${f(5.2)}–${f(7.2)} h`; };
const badge = (p) => h('span', { className: 'badge ' + level(p).toLowerCase() }, level(p));
const FILTERS = {
  length: ['Length', { 'Under 5 km': (p) => p.distance < 5000, '5 to 10 km': (p) => p.distance >= 5000 && p.distance < 10000, '10 km and more': (p) => p.distance >= 10000, '15 km and more': (p) => p.distance >= 15000 }],
  climb: ['Climb', { 'Under 50 m': (p) => climbOf(p) < 50, '50 to 100 m': (p) => climbOf(p) >= 50 && climbOf(p) <= 100, 'Over 100 m': (p) => climbOf(p) > 100 }],
  level: ['Difficulty', { Easy: (p) => level(p) === 'Easy', Moderate: (p) => level(p) === 'Moderate', Hard: (p) => level(p) === 'Hard' }],
  who: ['Made by', { 'Tempo': (p) => !p.friend, [LOCAL ? 'Me' : 'Friends']: (p) => !!p.friend }],
};
let filter = { text: '', saved: false }, chosen = null;
const matches = () => places().filter((p) => (!filter.saved || saved.includes(p.id)) && `${p.name} ${p.hy ?? ''} ${p.by ?? ''}`.toLowerCase().includes(filter.text.toLowerCase()) && Object.entries(FILTERS).every(([k, [, o]]) => !filter[k] || o[filter[k]](p))).sort((a, b) => b.distance - a.distance);
async function refreshPlaces() {
  try { let st; [photos, friendRoutes, saved, st] = await Promise.all([api('GET', 'photos'), api('GET', 'routes'), api('GET', 'saved'), api('GET', 'stats')]); counts = st.counts; } catch (e) { if (!e.offline) toast(e.message); }
}
async function toggleSave(p) {
  const before = saved; saved = saved.includes(p.id) ? saved.filter((i) => i !== p.id) : [...saved, p.id];
  if (!(await attempt(() => api('POST', 'saved', { ids: saved })))) saved = before;
}
const saveButton = (p, cls = 'mark') => { const on = () => { b.setAttribute('aria-pressed', String(saved.includes(p.id))); }; const b = h('button', { type: 'button', className: cls, 'aria-label': `Save ${p.name}`, onclick: async (e) => { e.stopPropagation(); await toggleSave(p); on(); } }, icon('save')); on(); return b; };
const image = (p, alt) => { const e = h('img', { alt, loading: 'lazy' }); LOCAL && !NATIVE ? photo(p.id).then((u) => { e.src = u; }) : e.src = '/api/photos/' + p.id; return e; };
let hot = null, cards = [], shown = [];
function choose(p, fit = true) {
  chosen = p?.id ?? null; hot?.remove(); hot = null; if (!p) return;
  hot = drawGuide(map, p.path); exploreLayers.push(hot);
  if (fit) map.fitBounds(hot.getBounds(), { paddingTopLeft: [28, 140], paddingBottomRight: [76, 235], maxZoom: 16 });
}
function showExplore() {
  document.body.classList.remove('full'); map.invalidateSize(); $('#map').style.setProperty('--panel', '0px'); follow = false;
  const deck = h('div', { className: 'deck' }), search = h('input', { type: 'search', placeholder: 'Search routes', 'aria-label': 'Search routes', value: filter.text, oninput: () => { filter.text = search.value; fill(); } });
  const onlySaved = h('button', { type: 'button', className: 'only', 'aria-pressed': String(filter.saved), onclick: () => { filter.saved = !filter.saved; onlySaved.setAttribute('aria-pressed', String(filter.saved)); fill(); } }, icon('save'), 'Saved');
  const chips = h('div', { className: 'chips' }, Object.entries(FILTERS).map(([k, [name, options]]) => { const s = h('select', { 'aria-label': name, onchange: () => { filter[k] = s.value; s.classList.toggle('on', !!s.value); fill(); } }, h('option', { value: '' }, name), Object.keys(options).map((o) => h('option', { value: o }, o))); s.value = filter[k] ?? ''; s.classList.toggle('on', !!s.value); return s; }));
  $('#view').replaceChildren(h('div', { className: 'top' }, h('div', { className: 'search' }, search, onlySaved), chips), fabs(fab('draw', 'Draw a route', startDrawing)), deck);
  function fill(keep = false) {
    clearMap(); hot = null; shown = matches();
    exploreLayers = shown.flatMap((p) => [L.polyline(p.path, { color: BLUE, weight: 4, opacity: .35, lineJoin: 'round', interactive: false }).addTo(map),
      L.polyline(p.path, { weight: 26, opacity: 0 }).on('click', (e) => { L.DomEvent.stop(e); const i = shown.indexOf(p); cards[i].scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); choose(p); }).addTo(map)]);
    cards = shown.map((p) => {
      const pic = photos.find((x) => x.place === p.id), away = here && dist(here, p.path[0]);
      return h('article', { className: 'route' }, h('button', { type: 'button', className: 'open', onclick: () => placeSheet(p) }, pic ? image(pic, '') : shape([p.path]),
        h('span', { className: 'txt' }, h('span', { className: 'big' }, km(p.distance, 1), h('small', {}, 'km')), h('b', {}, p.name), h('span', { className: 'line' }, badge(p), climbOf(p) != null && h('span', { className: 'soft' }, `${climbOf(p)} m up`)), h('span', { className: 'soft' }, away > 100 ? `${span(p)}, ${km(away, 1)} km away` : span(p)))), saveButton(p));
    });
    deck.replaceChildren(...(cards.length ? cards : [h('p', { className: 'route none' }, filter.saved ? 'Nothing saved here yet. Tap the ribbon on a route to keep it.' : 'No route fits these filters.')]));
    const i = Math.max(0, shown.findIndex((p) => p.id === chosen)); if (shown[i]) { choose(shown[i], !keep); deck.scrollLeft = cards[i].offsetLeft - 16; }
  }
  let t; deck.addEventListener('scroll', () => { clearTimeout(t); t = setTimeout(() => {
    if (tab !== 'explore' || drawing || !cards.length) return; const mid = deck.scrollLeft + deck.clientWidth / 2;
    const i = cards.reduce((b, c, n) => Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid) < Math.abs(cards[b].offsetLeft + cards[b].offsetWidth / 2 - mid) ? n : b, 0);
    if (shown[i].id !== chosen) choose(shown[i]);
  }, 90); }, { passive: true });
  fill(); paint(); pollFriends();
  refreshPlaces().then(() => { if (tab === 'explore' && deck.isConnected) fill(true); });
}
// ---------- draw a route ----------
function startDrawing() {
  if (run) return toast('Finish your current run first.');
  clearMap(); document.body.classList.add('full'); map.invalidateSize(); map.doubleClickZoom.disable();
  const back = () => { drawing = null; map.doubleClickZoom.enable(); showExplore(); };
  const info = h('div'), loop = h('input', { type: 'checkbox', onchange: () => paintDrawing() }), name = h('input', { type: 'text', maxLength: 60, placeholder: 'Route name', 'aria-label': 'Route name' });
  const undo = btn('Undo', () => { drawing.pts.pop(); paintDrawing(); }, 'quiet'), ok = btn('Save route', () => attempt(async () => {
    if (!name.value.trim()) { name.focus(); throw new Error('Give the route a name.'); }
    const r = await api('POST', 'routes', { name: name.value, path: drawing.pts, loop: loop.checked }); friendRoutes.push(r); chosen = r.id; filter = { text: '', saved: false }; toast(LOCAL ? 'Route saved' : 'Saved. Your friends can run it too.'); back();
  }));
  drawing = { pts: [], loop, info, undo, ok };
  const panel = h('div', { className: 'panel' }, info, h('label', { className: 'switch' }, 'Finish where it starts', loop), name, h('div', { className: 'row fill' }, btn('Cancel', back, 'quiet'), undo, ok));
  $('#view').replaceChildren(h('div', { className: 'bar' }, h('span', { className: 'pill plain' }, 'Tap the map along your route')), fabs(), panel);
  $('#map').style.setProperty('--panel', panel.offsetHeight + 'px'); paintDrawing();
}
function paintDrawing() {
  const d = drawing, path = d.loop.checked && d.pts.length > 2 ? [...d.pts, d.pts[0]] : d.pts, up = path.length > 1 ? climb(path) : 0;
  clearMap(); if (path.length) guideLayer = drawGuide(map, path);
  d.info.replaceChildren(h('div', { className: 'big mid' }, km(lineLength(path)), h('small', {}, up ? `km, about ${up} m up` : 'km'))); d.undo.disabled = !d.pts.length; d.ok.disabled = d.pts.length < 2;
}
// ---------- one route ----------
function profile(path) {
  const pts = []; let d = 0;
  for (let i = 0; i < path.length - 1; i++) { const a = path[i], b = path[i + 1], l = dist(a, b), n = Math.max(1, Math.ceil(l / 80)); for (let k = 0; k < n; k++) pts.push([d + l * k / n, height([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n])]); d += l; }
  if (pts.length < 4 || pts.some((p) => p[1] == null)) return null;
  const hs = pts.map((p) => p[1]), lo = Math.min(...hs), hi = Math.max(...hs), H = Math.max(hi - lo, 30), line = pts.map((p) => `${(p[0] / d * 300).toFixed(1)},${(66 - (p[1] - lo) / H * 56).toFixed(1)}`).join(' ');
  return h('div', { className: 'box' }, h('h2', {}, 'Hills'), svgEl('svg', { viewBox: '0 0 300 70', class: 'profile', preserveAspectRatio: 'none', role: 'img', 'aria-label': `Height from ${Math.round(lo)} to ${Math.round(hi)} metres` }, svgEl('polygon', { points: `0,70 ${line} 300,70` }), svgEl('polyline', { points: line })), h('div', { className: 'row between soft small' }, h('span', {}, `Lowest ${Math.round(lo)} m`), h('span', {}, `Highest ${Math.round(hi)} m`)));
}
function placeSheet(p) {
  const strip = h('div', { className: 'strip' }), mini = h('div', { className: 'mini' });
  const act = (name, text, onclick) => { const t = h('span', {}, text); return h('button', { type: 'button', className: 'act', onclick }, h('i', {}, icon(name)), t); };
  const pick = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: async () => {
    const files = [...pick.files], t = add.querySelector('span'); pick.value = ''; add.disabled = true;
    for (const [i, f] of files.entries()) { t.textContent = `${i + 1} of ${files.length}`; await attempt(async () => photos.unshift(await api('POST', 'photos?place=' + p.id, await shrink(f), 'image/jpeg'))); }
    add.disabled = false; t.textContent = 'Add photos'; fill();
  } });
  const add = act('photo', 'Add photos', () => pick.click());
  const keep = act('save', saved.includes(p.id) ? 'Saved' : 'Save', async () => { await toggleSave(p); keep.querySelector('span').textContent = saved.includes(p.id) ? 'Saved' : 'Save'; keep.setAttribute('aria-pressed', String(saved.includes(p.id))); }); keep.setAttribute('aria-pressed', String(saved.includes(p.id)));
  const fill = () => { const own = photos.filter((x) => x.place === p.id);
    strip.replaceChildren(...(own.length ? own.map((x) => h('figure', {}, image(x, `${p.name}, photo by ${x.by}`), h('figcaption', {}, x.by, x.userId === me.id && h('button', { type: 'button', onclick: () => confirm('Delete this photo?') && attempt(async () => { await api('DELETE', 'photos/' + x.id); photos = photos.filter((y) => y !== x); fill(); }) }, 'Delete')))) : [h('p', { className: 'soft' }, 'No photos yet. Add the first one.')])); };
  const n = counts[p.id] ?? 0, away = here && dist(here, p.path[0]), laps = p.loop && p.distance < 6000 ? [5, 10, 15, 21.1].map((g) => [g, Math.round(g * 1000 / p.distance)]).filter(([, k], i, a) => k > 1 && (!i || a[i - 1][1] !== k)) : [];
  const close = sheet(mini, h('div', {}, h('h1', {}, p.name), p.hy && h('p', { className: 'soft', lang: 'hy' }, p.hy)),
    h('div', { className: 'line' }, badge(p), [kind(p)[0].toUpperCase() + kind(p).slice(1), p.surface?.toLowerCase(), away > 100 && `${km(away, 1)} km away`].filter(Boolean).join(', ')),
    h('div', { className: 'facts' }, fact(`${km(p.distance, 1)} km`, 'distance'), climbOf(p) != null && fact(`${climbOf(p)} m`, 'climb, about'), fact(span(p), 'time')),
    h('div', { className: 'acts' }, act('go', 'Run here', () => { if (run) return toast('Finish your current run first.'); guide = p; close(); go('run'); }), keep, add, act('way', 'Directions', () => open(`https://maps.apple.com/?daddr=${p.path[0].join(',')}`, '_blank', 'noopener'))),
    h('p', {}, p.about), n > 0 && h('p', { className: 'soft' }, `${LOCAL ? 'You' : 'Your group'} ran here ${n === 1 ? 'once' : n + ' times'}.`), pick, h('h2', {}, 'Photos'), strip,
    laps.length > 0 && h('div', { className: 'box' }, h('h2', {}, 'Make it longer'), h('div', { className: 'laps' }, laps.map(([, k]) => [h('b', {}, `${km(k * p.distance, 1)} km`), h('span', { className: 'soft' }, `${k} laps`)]).flat())),
    !p.rough && profile(p.path),
    h('p', { className: 'soft small' }, p.friend ? 'Distance and climb are estimates.' : 'Follows streets and paths from OpenStreetMap. Climb is an estimate. Check the path the first time you run it.'),
    p.friend && p.userId === me.id && btn('Delete this route', () => confirm('Delete this route?') && attempt(async () => { await api('DELETE', 'routes/' + p.id); friendRoutes = friendRoutes.filter((r) => r.id !== p.id); close(); go('explore'); }), 'text danger'));
  fill(); const m = makeMap(mini); m.fitBounds(drawGuide(m, p.path).getBounds(), { paddingTopLeft: [24, 24], paddingBottomRight: [24, 60] });
}
// Re-drawing the picture also removes the GPS position iPhone stores inside photos.
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode().catch(() => { throw new Error('This picture could not be opened.'); });
    const s = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight)), c = h('canvas', { width: Math.round(img.naturalWidth * s), height: Math.round(img.naturalHeight * s) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((ok, no) => c.toBlob((b) => b ? ok(b) : no(new Error('This picture could not be prepared.')), 'image/jpeg', .82));
  } finally { URL.revokeObjectURL(url); }
}

// ---------- friends and me ----------
const runCard = (r) => {
  const like = h('button', { type: 'button', className: 'btn text', 'aria-pressed': String(r.liked), onclick: () => attempt(async () => { await api(r.liked ? 'DELETE' : 'POST', 'likes/' + r.id); r.likes = r.liked ? r.likes.filter((n) => n !== me.name) : [...r.likes, me.name]; r.liked = !r.liked; card.replaceWith(runCard(r)); }) }, r.liked ? 'Bravo given' : 'Give bravo');
  const card = h('article', { className: 'card' }, h('button', { type: 'button', style: 'display:block;width:100%;padding:0', 'aria-label': `Open ${r.title}`, onclick: () => runSheet(r.id) }, r.segments.length ? shape(r.segments) : h('span', { className: 'cover nomap' }, 'Map hidden: this run stayed near its start')),
    h('div', { className: 'in' }, h('div', { className: 'who' }, h('span', { className: 'face small', 'aria-hidden': 'true' }, r.name[0].toUpperCase()), h('div', {}, h('h2', {}, r.title), h('p', { className: 'soft small' }, `${r.name}, ${when(r.start)}${r.shared ? '' : ', only you'}`))),
      h('div', { className: 'facts' }, fact(`${km(r.distance)} km`, 'distance'), fact(clock(r.duration), 'time'), fact(pace(r.duration / r.distance * 1000), 'per km')),
      (r.likes.length > 0 || !r.mine) && h('div', { className: 'row between foot' }, h('span', { className: 'soft small' }, r.likes.length ? `Bravo from ${r.likes.join(', ')}` : ''), !r.mine && like)));
  return card;
};
async function showFriends() {
  document.body.classList.remove('full');
  const box = h('div', {}, h('p', { className: 'soft' }, 'Loading runs…')); $('#view').replaceChildren(h('div', { className: 'page' }, h('h1', { style: 'margin-bottom:16px' }, 'Friends'), box));
  await flush(); const runs = await api('GET', 'runs').catch((e) => (box.replaceChildren(h('p', {}, e.message), btn('Try again', showFriends, 'text')), null)); if (!runs) return;
  const wait = (load('queue') || []).filter((r) => r.owner === me.id).length;
  box.replaceChildren(...(wait ? [h('p', { className: 'box', style: 'margin-bottom:14px' }, `${wait} run${wait > 1 ? 's' : ''} waiting to upload.`)] : []), ...(runs.length ? runs.map(runCard) : [h('p', { className: 'soft' }, 'No runs yet. Go for the first one, and invite friends with your invite code.')]));
}
async function runSheet(id) {
  const r = await attempt(() => api('GET', 'runs/' + id)); if (!r) return;
  const mini = h('div', { className: 'mini' }), sp = r.mine ? splits(r.segments) : [], slow = Math.max(...sp);
  const close = sheet(r.segments.length > 0 && mini, h('div', {}, h('h1', {}, r.title), h('p', { className: 'soft' }, `${LOCAL ? '' : r.name + ', '}${when(r.start)}`)), !r.segments.length && h('p', { className: 'soft' }, 'This run stayed close to its start, so the map is hidden.'),
    h('div', { className: 'facts' }, fact(`${km(r.distance)} km`, 'distance'), fact(clock(r.duration), 'time'), fact(pace(r.duration / r.distance * 1000), 'per km')),
    r.gaps > 0 && h('p', { className: 'soft small' }, 'GPS stopped during this run, so the real distance is longer.'),
    sp.length > 0 && h('div', { className: 'box' }, h('h2', {}, 'Each kilometre'), h('div', { className: 'splits' }, sp.flatMap((s, i) => [h('span', {}, String(i + 1)), h('i', { style: `width:${Math.round(s / slow * 100)}%` }), h('b', {}, pace(s))]))),
    r.mine && r.segments.length > 0 && h('div', { className: 'row fill' }, !NATIVE && btn([icon('share'), 'Share picture'], () => attempt(() => sharePicture(r))), btn('Export GPX', () => attempt(() => call('share', { name: `tempo-${new Date(r.start).toISOString().slice(0, 10)}.gpx`, text: gpx(r), type: 'application/gpx+xml' })), 'quiet')),
    r.mine && btn(LOCAL ? 'Save as a route' : 'Save as a route for friends', () => { const name = prompt('Name this route'); if (name) attempt(async () => { await api('POST', 'routes', { runId: r.id, name }); toast('Added to Routes'); }); }, 'quiet'),
    r.mine && btn('Delete run', () => confirm(LOCAL ? 'Delete this run?' : 'Delete this run for everyone?') && attempt(async () => { await api('DELETE', 'runs/' + r.id); found = null; close(); go(tab); }), 'text danger'));
  if (r.segments.length) runMap(mini, r.segments);
}
async function sharePicture(r) {
  const W = 1080, H = 1350, c = h('canvas', { width: W, height: H }), x = c.getContext('2d'), P = r.segments.map((s) => s.map((p) => [p[1] * Math.cos(40.18 * Math.PI / 180), -p[0]])), all = P.flat();
  await Promise.all([400, 600, 700, 800].map((w) => document.fonts.load(`${w} 40px Onest`))); x.fillStyle = BLUE; x.fillRect(0, 0, W, 860); x.fillStyle = '#fff'; x.fillRect(0, 860, W, H - 860);
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, hh = Math.max(...ys) - y0, k = Math.min(860 / Math.max(w, 1e-6), 660 / Math.max(hh, 1e-6)), at = (p) => [(W - w * k) / 2 + (p[0] - x0) * k, 100 + (660 - hh * k) / 2 + (p[1] - y0) * k];
  x.strokeStyle = '#fff'; x.lineWidth = 14; x.lineCap = x.lineJoin = 'round'; for (const s of P) { x.beginPath(); s.forEach((p, i) => x[i ? 'lineTo' : 'moveTo'](...at(p))); x.stroke(); }
  x.fillStyle = BLUE; x.beginPath(); x.arc(...at(P[0][0]), 20, 0, 7); x.fill(); x.lineWidth = 10; x.stroke();
  const t = (text, px, py, size, color, weight = 800, align = 'left') => { x.font = `${weight} ${size}px Onest, -apple-system, sans-serif`; x.letterSpacing = weight > 700 ? `${-size * .05}px` : '0px'; x.fillStyle = color; x.textAlign = align; x.fillText(text, px, py, W - 140); };
  t(km(r.distance), 62, 1105, 230, '#0c1c33'); const end = 62 + x.measureText(km(r.distance)).width; t('km', end + 20, 1105, 56, '#0c1c33', 700);
  t(clock(r.duration), W - 66, 1010, 76, '#0c1c33', 800, 'right'); t(`${pace(r.duration / r.distance * 1000)} per km`, W - 66, 1105, 50, BLUE, 700, 'right');
  t(r.title, 70, 1210, 46, '#0c1c33', 700); t(`${new Date(r.start).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}, Tempo`, 70, 1275, 36, '#5b6b82', 400);
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/png')); await call('share', { name: 'tempo-run.png', blob });
}
function backupNotice(mine, again) {
  const kept = load('backup'), waiting = mine.length - (kept?.runs ?? 0), old = Date.now() - (kept?.at ?? Math.min(...mine.map((r) => r.start))) > 12096e5;
  return LOCAL && waiting > 0 && (waiting >= 5 || old) && h('div', { className: 'notice' }, h('p', {}, h('b', {}, `${waiting} run${waiting === 1 ? ' is' : 's are'} not backed up.`), ' They are only on this iPhone.'), btn('Make a backup', () => attempt(async () => { if (await backup()) { toast('Backup made'); again(); } })));
}
const runRow = (r) => h('button', { type: 'button', className: 'box item', onclick: () => runSheet(r.id) }, h('b', {}, r.title), h('b', {}, `${km(r.distance)} km`), h('span', { className: 'soft small' }, when(r.start)), h('span', { className: 'soft small' }, `${pace(r.duration / r.distance * 1000)} per km`));
// ---------- uncover Yerevan ----------
// found: the streets all saved runs have reached. lifting: the run whose fog clears while you watch.
let found = null, lifting = null;
function count(mine) { found ??= new Discover(); for (const r of mine) found.add(r); return found.result(); }
const findStreets = async () => LOCAL ? count((await api('GET', 'stats')).mine) : null;
const percent = (d) => { const p = d.done / d.total * 100; return p > 0 && p < .1 ? 'under 0.1%' : `${p < 10 && p > 0 ? p.toFixed(1) : Math.floor(p)}%`; };
const bar = (d) => h('div', { className: 'fill-bar' }, h('i', { style: `width:${d.done ? Math.max(2, d.done / d.total * 100) : 0}%` }));
function cityCard(mine) {
  const r = count(mine);
  return h('button', { type: 'button', className: 'box uncover', onclick: () => go('city') }, h('span', { className: 'row between' }, h('b', {}, 'Uncover Yerevan'), h('b', {}, percent(r))), bar(r),
    h('span', { className: 'soft' }, r.done ? `${km(r.done, 1)} of ${Math.round(r.total / 1000)} km of streets` : 'The city is under fog. Every street you run clears it.'));
}
async function showCity() {
  document.body.classList.remove('full'); $('#view').replaceChildren(); $('#map').style.setProperty('--panel', '0px'); map.invalidateSize(); follow = false;
  const { mine } = await api('GET', 'stats').catch(() => ({ mine: [] })); if (tab !== 'city') return;
  const all = count(mine), tracks = (l) => l.flatMap((r) => r.segments ?? []).filter((s) => s.length), last = lifting && mine.find((r) => r.id === lifting); lifting = null;
  const fog = fogLayer(tracks(mine)).addTo(map); exploreLayers.push(fog);
  if (last) { const old = fogLayer(tracks(mine.filter((r) => r !== last))).setZIndex(6).addTo(map); exploreLayers.push(old); setTimeout(() => { const e = old.getContainer(); if (!e) return; e.style.transition = 'opacity 1.8s'; e.style.opacity = 0; setTimeout(() => old.remove(), 2000); }, 1100); }
  const names = L.layerGroup(), tags = [], show = () => {
    names.clearLayers(); names.addTo(map); const taken = [];   // names that would cover another one stay hidden until you zoom in
    for (const t of [...tags].sort((a, b) => (b.d === chosen) - (a.d === chosen))) { const p = map.latLngToContainerPoint(t.m.getLatLng()), w = t.text.length * 4 + 16; if (taken.some((q) => Math.abs(q.x - p.x) < q.w + w && Math.abs(q.y - p.y) < 32)) continue; taken.push({ x: p.x, y: p.y, w }); t.m.addTo(names); }
  }; let chosen = null; exploreLayers.push(names);
  const title = h('h1'), value = h('div', { className: 'big' }), text = h('p', { className: 'soft' }), meter = h('div'), chips = h('div', { className: 'areas', role: 'group', 'aria-label': 'Districts' });
  const list = [{ ...all, name: 'Yerevan' }, ...all.districts.map((d, i) => ({ ...d, i })).sort((a, b) => b.done / b.total - a.done / a.total || a.name.localeCompare(b.name))];
  const pad = () => ({ paddingTopLeft: [16, 70], paddingBottomRight: [16, panel.offsetHeight + 12] });
  const pick = (d, move = true) => {
    chosen = d; show();
    title.textContent = d.i == null ? 'Uncover Yerevan' : d.name; value.textContent = percent(d); meter.replaceChildren(bar(d)); [...chips.children].forEach((c, n) => c.setAttribute('aria-pressed', String(list[n] === d)));
    text.textContent = d.done ? `${km(d.done, 1)} of ${Math.round(d.total / 1000)} km of streets` : d.i == null ? 'The city is under fog. Every street you run clears it.' : `${Math.round(d.total / 1000)} km of streets, all still under fog`;
    if (move) map.fitBounds(d.i == null ? DISTRICTS.flatMap((x) => x.ring) : DISTRICTS[d.i].ring, pad());
  };
  chips.append(...list.map((d) => h('button', { type: 'button', onclick: () => pick(d) }, d.name, h('span', {}, percent(d)))));
  for (const d of list.slice(1)) {
    const { ring, box } = DISTRICTS[d.i]; exploreLayers.push(L.polygon(ring, { color: '#fff', weight: 2.5, opacity: .95, fill: false, interactive: false }).addTo(map));
    const text = `${d.name} ${percent(d)}`; tags.push({ d, text, m: L.marker([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], { icon: label('area', text), title: d.name }).on('click', () => pick(d)) });
  }
  const near = btn('Find new streets near me', () => {
    if (!here) return locate(); const p = found.nearest(here); if (!p || dist(here, p) > 20000) return toast('You are outside Yerevan.');
    spot?.remove(); spot = L.circleMarker(p, { radius: 11, color: '#fff', weight: 4, fillColor: '#0c1c33', fillOpacity: 1 }).addTo(map); exploreLayers.push(spot);
    map.fitBounds([here, p], { ...pad(), maxZoom: 16 }); toast(`The closest covered street is ${Math.max(10, Math.round(dist(here, p) / 10) * 10)} m away.`);
  }); let spot = null;
  const panel = h('div', { className: 'panel city' }, h('div', { className: 'row between' }, h('div', {}, title, text), value), meter, chips, near);
  $('#view').replaceChildren(fabs(), panel); $('#map').style.setProperty('--panel', panel.offsetHeight + 'px'); pick(list[0], false);
  const onZoom = () => tab === 'city' ? show() : map.off('zoomend', onZoom); map.on('zoomend', onZoom);
  const focus = last ? tracks([last]) : tracks(mine); if (focus.length) map.fitBounds(focus.flat().map((p) => [p[0], p[1]]), { ...pad(), maxZoom: 14 }); else map.setView([40.168, 44.5126], 12, { animate: false });
  show(); paint();
}
// ---------- today ----------
// A route for the day: a new one each morning, not much longer than what you already run.
function routeOfDay(mine) {
  const most = Math.max(5000, ...mine.slice(0, 20).map((r) => r.distance * 1.3)), list = PLACES.filter((p) => p.distance > 1000 && p.distance <= most), day = Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5);
  return list[day * 3 % list.length];
}
async function showToday() {
  document.body.classList.remove('full'); const hour = new Date().getHours(), night = hour < 6 || hour > 18, body = h('div', { className: 'over' });
  const page = h('div', { className: 'page home' }, h('div', { className: 'hero' + (night ? ' night' : '') }, h('p', {}, new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })), h('h1', {}, `Good ${hour > 4 && hour < 12 ? 'morning' : hour > 11 && hour < 18 ? 'afternoon' : 'evening'}, `, h('br'), me.name)), body);
  $('#view').replaceChildren(page);
  const st = await api('GET', 'stats').catch(() => ({ mine: [] })); if (!page.isConnected) return;
  const mine = st.mine.sort((a, b) => b.start - a.start), from = monday(Date.now()), goal = load('weekGoal') || 0, now = (new Date().getDay() + 6) % 7, p = routeOfDay(mine);
  const days = Array.from({ length: 7 }, (_, i) => { const a = new Date(from); a.setDate(a.getDate() + i); const z = new Date(a); z.setDate(z.getDate() + 1); return mine.filter((r) => r.start >= +a && r.start < +z).reduce((n, r) => n + r.distance, 0); }), most = Math.max(...days, 3000), sum = days.reduce((a, b) => a + b, 0);
  const use = () => { if (run) return toast('Finish your current run first.'); guide = p; go('run'); };
  body.replaceChildren(...[h('div', { className: 'weekly' }, h('div', {}, h('p', { className: 'soft' }, 'This week'), h('div', { className: 'big' }, km(sum, 1), h('small', {}, goal ? `of ${goal} km` : 'km'))),
      h('div', { className: 'days', role: 'img', 'aria-label': 'Kilometres on each day of this week' }, days.map((d, i) => h('span', { className: (d ? 'ran ' : '') + (i === now ? 'now' : '') }, h('i', { style: `height:${d ? Math.max(12, d / most * 58) : 6}px` }), 'MTWTFSS'[i])))),
    h('button', { type: 'button', className: 'today', onclick: () => placeSheet(p) }, shape([p.path]), h('div', {}, h('span', {}, 'A route for today'), h('b', {}, p.name), h('span', {}, `${km(p.distance, 1)} km, ${span(p)}`))),
    btn('Run this route', use), LOCAL && cityCard(mine), backupNotice(mine, showToday),
    mine.length > 0 && h('h2', {}, 'Your last runs'), ...mine.slice(0, 3).map(runRow)].filter(Boolean));
}
const monday = (t, back = 0) => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7 - 7 * back); return +d; };
function progress(mine) {
  const now = Date.now(), weeks = Array.from({ length: 12 }, (_, i) => { const from = monday(now, 11 - i), to = monday(now, 10 - i), l = mine.filter((r) => r.start >= from && r.start < to), sum = (k) => l.reduce((n, r) => n + (r[k] ?? 0), 0); return { from, distance: sum('distance'), duration: sum('duration'), climb: sum('climb') }; });
  const most = Math.max(...weeks.map((w) => w.distance)) / 1000, top = [5, 10, 20, 30, 50, 80, 120, 200, 400].find((n) => n >= most) ?? Math.ceil(most), title = h('p', { className: 'soft' }), facts = h('div', { className: 'facts' });
  const bars = weeks.map((w, i) => h('button', { type: 'button', 'aria-label': `Week of ${new Date(w.from).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}: ${km(w.distance, 1)} km`, onclick: () => pick(i) }, h('i', { style: `height:${w.distance ? Math.max(3, w.distance / 10 / top) : 1}%` })));
  const pick = (i) => { const w = weeks[i]; bars.forEach((b, n) => b.setAttribute('aria-pressed', String(n === i))); title.textContent = i === 11 ? 'This week' : `Week of ${new Date(w.from).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`; facts.replaceChildren(fact(`${km(w.distance, 1)} km`, 'distance'), fact(clock(w.duration), 'time'), fact(`${w.climb} m`, 'climb, about')); };
  pick(11);
  const has = (k) => mine.some((r) => r.start >= monday(now, k) && (k === 0 || r.start < monday(now, k - 1))); let k = has(0) ? 0 : 1, streak = 0; while (has(k)) { streak++; k++; }
  const months = weeks.map((w, i) => { const m = new Date(w.from).toLocaleDateString('en-GB', { month: 'short' }); return h('span', {}, i === 0 || m !== new Date(weeks[i - 1].from).toLocaleDateString('en-GB', { month: 'short' }) ? m : ''); });
  const goal = load('weekGoal') || 0, done = weeks[11].distance / 1000;
  const pickGoal = h('select', { 'aria-label': 'Weekly goal', onchange: () => { save('weekGoal', +pickGoal.value || null); showYou(); } }, [0, 5, 10, 15, 20, 25, 30, 40, 50, 60, 80, 100].map((n) => h('option', { value: String(n) }, n ? `${n} km` : 'Off'))); pickGoal.value = String(goal);
  const best = records(mine);
  return [backupNotice(mine, () => showYou()),
    h('div', { className: 'box' }, h('div', {}, h('h2', {}, 'This week'), h('div', { className: 'big mid', style: 'margin-top:14px' }, km(weeks[11].distance, 1), h('small', {}, goal ? `of ${goal} km` : 'km'))), goal > 0 && h('div', { className: 'fill-bar' }, h('i', { style: `width:${Math.min(100, done / goal * 100)}%` })),
      h('div', { className: 'row between' }, h('p', {}, !goal ? 'How far do you want to run each week?' : done >= goal ? 'Weekly goal done.' : `${km((goal - done) * 1000, 1)} km to go`), h('label', { className: 'pick' }, goal ? 'Goal' : '', pickGoal))),
    h('div', { className: 'box week' }, h('div', {}, h('h2', {}, 'Last 12 weeks'), title), facts, h('div', { className: 'chart' }, h('span', { className: 'soft small max' }, `${top} km`), h('div', { className: 'bars' }, bars), h('div', { className: 'months soft small' }, months))),
    h('div', { className: 'pair' }, h('div', { className: 'box' }, h('h2', {}, 'Streak'), h('div', { className: 'big mid' }, String(streak), h('small', {}, streak === 1 ? 'week' : 'weeks')), h('p', { className: 'soft small' }, 'One run a week keeps it going')),
      h('div', { className: 'box' }, h('h2', {}, 'Longest run'), h('div', { className: 'big mid' }, km(Math.max(0, ...mine.map((r) => r.distance)), 1), h('small', {}, 'km')), h('p', { className: 'soft small' }, `${km(mine.reduce((n, r) => n + r.distance, 0), 0)} km in total`))),
    h('div', { className: 'box' }, h('h2', {}, 'Personal records'), best.length ? h('div', { className: 'best' }, best.map((b) => h('button', { type: 'button', onclick: () => runSheet(b.run.id) }, h('span', {}, b.label), h('span', { className: 'soft small' }, new Date(b.run.start).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })), h('b', {}, clock(b.seconds))))) : h('p', { className: 'soft' }, 'Run 1 km without stopping GPS and your first record shows here.'))].filter(Boolean);
}
async function showYou(part = 'progress') {
  document.body.classList.remove('full');
  const box = h('div', { className: 'stack' }, h('p', { className: 'soft' }, 'Loading…')), count = h('p', { className: 'soft' });
  const seg = h('div', { className: 'seg', role: 'group', 'aria-label': 'Your page' }, [['progress', 'Progress'], ['runs', 'Runs'], ['photos', 'Photos'], ['more', 'More']].map(([k, t]) => h('button', { type: 'button', 'aria-pressed': String(k === part), onclick: () => showYou(k) }, t)));
  $('#view').replaceChildren(h('div', { className: 'page' }, h('div', { className: 'row between' }, h('h1', {}, 'Progress'), count), seg, box));
  if (part === 'more' && LOCAL) {
    const pick = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: () => pick.files[0] && attempt(async () => { const n = await restore(pick.files[0]); found = null; toast(`Backup read: ${n} run${n === 1 ? '' : 's'}`); showYou('more'); }) });
    box.replaceChildren(h('div', { className: 'box' }, h('h2', {}, 'Send runs to My training'), h('p', {}, 'Copy your runs here, then open My training, go to Running and paste them. Runs already there are skipped.'), btn('Copy my runs', () => attempt(async () => { const n = await copyForGym(); toast(`${n} run${n === 1 ? '' : 's'} copied. Now paste in My training.`); }))),
      h('div', { className: 'box' }, h('h2', {}, 'Keep your runs safe'), h('p', {}, 'Everything is saved only on this iPhone. Deleting Tempo deletes your runs, so make a backup now and then and keep it in Files.'), btn('Make a backup', () => attempt(async () => { if (await backup()) toast('Backup made'); })), btn('Read a backup', () => pick.click(), 'quiet'), pick),
      h('p', { className: 'soft small' }, `Map © OpenStreetMap contributors, through Overture Maps. Heights from Terrain Tiles (Mapzen, SRTM). Photos of the Cascade and Republic Square: Diego Delso, CC BY-SA 4.0, cropped.${VERSION ? ` Version ${VERSION}.` : ''}`));
  } else if (part === 'more') { box.replaceChildren(h('div', { className: 'box' }, h('h2', {}, 'Put Tempo on your iPhone'), h('p', {}, 'In Safari, tap Share, then Add to Home Screen. Open it from the icon and sign in once more.')), h('p', { className: 'soft small' }, 'Map © OpenStreetMap contributors. Heights from Terrain Tiles (Mapzen, SRTM).'), btn('Sign out', async () => { if (run) return toast('Finish your run first.'); if (await attempt(() => api('POST', 'logout'))) { save('me', null); location.reload(); } }, 'text')); }
  let st; try { st = await api('GET', 'stats'); } catch (e) { if (part !== 'more') box.replaceChildren(h('p', {}, e.message)); return; }
  if (!box.isConnected) return; const mine = st.mine.sort((a, b) => b.start - a.start); count.textContent = `${mine.length} run${mine.length === 1 ? '' : 's'}`;
  if (part === 'progress') box.replaceChildren(...progress(mine));
  if (part === 'runs') box.replaceChildren(...(mine.length ? mine.map(runRow) : [h('p', { className: 'soft' }, 'Your finished runs show here.')]));
  if (part === 'photos') { await refreshPlaces(); const own = photos.filter((x) => x.userId === me.id); box.className = own.length ? 'grid' : ''; box.replaceChildren(...(own.length ? own.map((x) => image(x, places().find((p) => p.id === x.place)?.name ?? 'Route')) : [h('p', { className: 'soft' }, 'Photos you add to routes show here.')])); }
}

// ---------- put it on the Home Screen ----------
// Safari and the Home Screen app do not share saved runs, so this comes before anything can be saved in the wrong one.
const logo = () => svgEl('svg', { viewBox: '16 14 70 74', 'aria-hidden': 'true' }, svgEl('path', { d: 'M28 30 H80 M55 30 L45 80', fill: 'none', stroke: BLUE, 'stroke-width': 11, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }), svgEl('circle', { cx: 68, cy: 74, r: 9, fill: '#0c1c33' }));
function installPage() {
  document.body.classList.add('photo'); app.replaceChildren(h('main', { className: 'gate' }, h('div', { className: 'in' }, h('div', { className: 'brand' }, logo(), h('h1', {}, 'Tempo'), h('p', { className: 'soft' }, 'Put it on your Home Screen. It takes a minute and is free.')),
    h('ol', { className: 'steps' }, [['Tap Share ', icon('share'), ' in Safari. If you do not see it, tap ••• first.'], ['Choose Add to Home Screen. If you see Open as Web App, leave it on.'], ['Tap Add, then open Tempo from your Home Screen.']].map((t) => h('li', {}, h('span', {}, ...t)))),
    btn('Just look around in Safari', () => { sessionStorage.setItem('stay', '1'); start(); }, 'text'))));
}

// ---------- sign in ----------
function gate(mode = 'login') {
  if (LOCAL) mode = 'login';
  const join = mode === 'signup', f = (labelText, name, type, extra = {}) => h('label', {}, labelText, h('input', { name, type, required: true, ...extra })), err = h('p', { className: 'error', role: 'alert' });
  const form = h('form', { onsubmit: async (e) => { e.preventDefault(); err.textContent = ''; const b = form.querySelector('.btn'); b.disabled = true; try { me = await api('POST', mode, Object.fromEntries(new FormData(form))); save('me', me); enter(); } catch (x) { err.textContent = x.message; b.disabled = false; } } },
    join && f('Invite code', 'invite', 'text', { autocapitalize: 'none', autocomplete: 'off' }), f('Your name', 'name', 'text', { maxLength: 30, autocomplete: 'username' }), !LOCAL && f(join ? 'Choose a password (8 characters or more)' : 'Password', 'password', 'password', { minLength: join ? 8 : 1, autocomplete: join ? 'new-password' : 'current-password' }), err, h('button', { className: 'btn' }, LOCAL ? 'Continue' : join ? 'Join' : 'Sign in'));
  document.body.classList.add('photo'); app.replaceChildren(h('main', { className: 'gate' }, h('div', { className: 'in' }, h('div', { className: 'brand' }, logo(), h('h1', {}, 'Tempo'), h('p', { className: 'soft' }, join ? 'Join your friends on Tempo.' : LOCAL ? 'Find your next run in Yerevan.' : 'Run Yerevan with your friends.')), form, !LOCAL && btn(join ? 'I already have an account' : 'I have an invite code', () => gate(join ? 'login' : 'signup'), 'text'))));
}
async function enter() {
  shell(); const old = load('run');
  if (NATIVE && old?.tracker) {
    // The page or the app was closed during a run. Pick up what iOS recorded meanwhile.
    const { recording } = await call('state'); run = { ...old, since: null, tracker: new Tracker(old.tracker) };
    if (old.running) run.tracker.broken = false; await pull();
    if (old.running && recording) { run.active = old.active + Date.now() - old.savedAt; run.since = Date.now(); }
    else { if (old.running && run.lastT > old.savedAt) run.active = old.active + run.lastT - old.savedAt; run.tracker.breakLine(); toast('Your run was kept. Tap Resume or Finish.'); }
  } else if (old?.tracker?.segments?.length) { run = { ...old, since: null, tracker: new Tracker(old.tracker) }; toast('Your run was kept. Tap Resume or Finish.'); }
  if (LOCAL && !NATIVE) navigator.storage?.persist?.().catch(() => {});
  go(run ? 'run' : 'today'); flush();
}
if (!NATIVE && 'serviceWorker' in navigator) {
  // A new version shows itself at once, but never during a run or while something is open.
  if (navigator.serviceWorker.controller) navigator.serviceWorker.addEventListener('controllerchange', () => { if (me && !run && tab === 'today' && !$('.sheet')) location.reload(); });
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
async function start() {
  try { me = await api('GET', 'me'); save('me', me); } catch (e) { me = e.offline || e.status >= 500 ? load('me') : null; }
  me ? enter() : gate();
}
LOCAL && !NATIVE && IPHONE && !INSTALLED && !sessionStorage.getItem('stay') ? installPage() : start();
