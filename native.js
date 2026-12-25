// The iPhone app and the Home Screen version have no server: this file keeps everything on the phone.
import { totalLength, thin } from './geo.js';
import { climb } from './elevation.js';
import { webCall } from './webstore.js';
const port = window.webkit?.messageHandlers?.tempo;
export const NATIVE = !!port;
export const LOCAL = NATIVE || !!document.querySelector('meta[name="tempo-local"]');
export const call = NATIVE ? (cmd, args = {}) => port.postMessage({ cmd, ...args }) : (cmd, args = {}) => webCall(cmd, args);
export const uuid = () => crypto.randomUUID?.() ?? [...crypto.getRandomValues(new Uint8Array(16))].map((b, i) => ((i === 6 ? (b & 15) | 64 : i === 8 ? (b & 63) | 128 : b) + 256).toString(16).slice(1) + ([3, 5, 7, 9].includes(i) ? '-' : '')).join('');

const get = async (key) => { const v = await call('get', { key }); return v == null ? null : JSON.parse(v); };
const put = async (key, v) => { if (!(await call('set', { key, value: typeof v === 'string' ? v : JSON.stringify(v) }))) throw new Error('The phone is out of space.'); };
const del = (key) => call('del', { key });
const all = async (prefix) => (await Promise.all((await call('list', { prefix })).map((k) => get(k).catch(() => null)))).filter(Boolean);

// Small settings and the open run: read once at start, then written through.
const cache = new Map();
if (LOCAL) for (const k of await call('list', { prefix: 'kv/' })) cache.set(k.slice(3), await get(k).catch(() => null));
export const kvLoad = (k) => cache.get(k) ?? null;
export const kvSave = (k, v) => { v == null ? (cache.delete(k), del('kv/' + k)) : (cache.set(k, v), put('kv/' + k, v).catch(() => {})); return true; };

const need = (ok, msg) => { if (!ok) throw new Error(msg); };
const name = (v) => String(v ?? '').trim().slice(0, 60);
const base64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = () => no(new Error('This picture could not be read.')); r.readAsDataURL(blob); });
const mine = (r) => ({ ...r, mine: true, likes: [], liked: false });
const routes = {
  'GET me': async () => { const me = kvLoad('me'); if (!me) throw Object.assign(new Error('No name yet'), { status: 401 }); return me; },
  'POST login': async (b) => { const me = { id: 'me', name: name(b.name).slice(0, 30) }; need(me.name, 'Type your name'); await put('kv/me', me); cache.set('me', me); return me; },
  'GET stats': async () => { const runs = await all('runs/'), counts = {}; for (const r of runs) if (r.placeId) counts[r.placeId] = (counts[r.placeId] ?? 0) + 1; return { counts, mine: runs }; },
  'GET runs': async (_, id) => { const r = await get('runs/' + id); need(r, 'Run not found'); return mine(r); },
  'POST runs': async (b) => {
    const segments = b.segments.filter((s) => s.length); need(segments.length, 'This run has no route.');
    const run = { id: b.id, userId: 'me', name: kvLoad('me').name, title: name(b.title) || 'Run', start: +b.id.slice(0, 13), duration: b.duration, distance: Math.round(totalLength(segments)),
      climb: segments.reduce((n, s) => n + (climb(s) ?? 0), 0), gaps: b.gaps, lost: b.lost, placeId: b.placeId, shared: true, segments };
    await put('runs/' + run.id, run); return mine(run);
  },
  'DELETE runs': async (_, id) => del('runs/' + id),
  'GET saved': async () => (await get('saved')) ?? [],
  'POST saved': async (b) => put('saved', b.ids),
  'GET routes': async () => all('routes/'),
  'POST routes': async (b) => {
    need(name(b.name), 'Give the route a name');
    const run = b.runId && (await get('runs/' + b.runId)), path = (run ? thin(run.segments).flat() : b.path).map(([a, o]) => [a, o]);
    need(path.length > 1, 'Tap at least two points'); const loop = !run && !!b.loop; if (loop) path.push(path[0]);
    const r = { id: uuid(), userId: 'me', by: 'you', name: name(b.name), path, loop, distance: run ? run.distance : Math.round(totalLength([path])), climb: climb(path) };
    await put('routes/' + r.id, r); return r;
  },
  'DELETE routes': async (_, id) => del('routes/' + id),
  'GET photos': async () => (await all('photos/')).sort((a, b) => b.at - a.at),
  'POST photos': async (blob, _, q) => { const p = { id: uuid(), place: q.get('place'), userId: 'me', by: 'You', at: Date.now() }; await put('images/' + p.id, await base64(blob)); await put('photos/' + p.id, p); return p; },
  'DELETE photos': async (_, id) => { await del('photos/' + id); await del('images/' + id); },
};
export async function localApi(method, path, body) {
  const [p, q] = path.split('?'), [res, id] = p.split('/'), fn = routes[`${method} ${res}`];
  if (!fn) throw new Error('Not available in this version');
  return (await fn(body, id, new URLSearchParams(q))) ?? {};
}

// The gym app "My training" reads this text when it is pasted into its Running tab.
const day = (t) => { const d = new Date(t), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
async function gymText() {
  const runs = (await all('runs/')).filter((r) => r.distance >= 10 && r.duration >= 1).map((r) => ({ id: r.id, date: day(r.start), km: Math.round(r.distance / 10) / 100, sec: Math.round(r.duration), note: r.title }));
  need(runs.length, 'No runs to copy yet.');
  return { text: 'TEMPO1 ' + JSON.stringify(runs), n: runs.length };
}
export async function copyForGym() {
  if (NATIVE) { const { text, n } = await gymText(); need(await call('copy', { text }), 'The runs could not be copied.'); return n; }
  // Safari copies only straight after a tap, so it is handed a promise instead of waiting for the runs.
  const made = gymText(), item = new ClipboardItem({ 'text/plain': made.then((m) => new Blob([m.text], { type: 'text/plain' })) });
  const failed = await navigator.clipboard.write([item]).then(() => null, (e) => e), { n } = await made;
  need(!failed, 'The runs could not be copied. Tap once more.'); return n;
}
export const photo = async (id) => { const d = await call('get', { key: 'images/' + id }); return d ? 'data:image/jpeg;base64,' + d : ''; };

// A backup is one file with everything in it. Reading it back adds to what is here.
const KEEP = /^(runs|routes|photos|images)\/[\w-]{1,80}$|^saved$|^kv\/me$/;
export async function backup() {
  const files = {}; for (const k of await call('list', { prefix: '' })) if (KEEP.test(k)) files[k] = await call('get', { key: k });
  const ok = await call('share', { name: `tempo-backup-${new Date().toISOString().slice(0, 10)}.json`, text: JSON.stringify({ tempo: 1, files }) });
  if (ok) kvSave('backup', { at: Date.now(), runs: Object.keys(files).filter((k) => k.startsWith('runs/')).length });
  return ok;
}
export async function restore(file) {
  const b = await file.text().then(JSON.parse).catch(() => null); need(b?.tempo === 1 && b.files, 'This is not a Tempo backup.');
  const list = Object.entries(b.files).filter(([k, v]) => KEEP.test(k) && typeof v === 'string');
  for (const [k, v] of list) { if (!k.startsWith('images/')) try { JSON.parse(v); } catch { continue; } await put(k, v); }
  return list.filter(([k]) => k.startsWith('runs/')).length;
}
