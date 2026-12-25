// Pure run maths, shared by the phone and the server.
const R = 6371008.8, rad = Math.PI / 180;
export function dist(a, b) {
  const dLat = (b[0] - a[0]) * rad, dLon = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
export const lineLength = (pts) => pts.reduce((s, p, i) => (i ? s + dist(pts[i - 1], p) : 0), 0);
export const totalLength = (segs) => segs.reduce((s, g) => s + lineLength(g), 0);

export const MAX_ACCURACY = 65;   // metres; worse fixes are ignored
export const GOOD_ACCURACY = 35;  // metres; worse than this is shown as weak
export const GAP_MS = 25000;      // silence longer than this breaks the line
export const MAX_SPEED = 9;       // m/s; faster is a GPS jump, not a runner
export const HIDE_RADIUS = 200;   // metres hidden around each run's start and end

// Turns raw GPS fixes into clean segments of [lat, lon, tMs].
// GPS wanders by several metres even when nobody moves, and adding up that wander makes a run too long.
// So positions are averaged over a few seconds, and only a step clearly bigger than the wander is counted.
export class Tracker {
  constructor(saved) {
    this.segments = saved?.segments ?? [];
    this.distance = saved?.distance ?? 0;
    this.gaps = saved?.gaps ?? 0;
    this.lost = saved?.lost ?? 0; // ms without usable GPS
    this.lastFix = saved?.lastFix ?? 0;
    this.broken = true;           // the next good fix starts a new segment
    this.waiting = null;          // recording since then without a usable fix
    this.jumps = 0; this.recent = [];
  }
  open(t) { this.waiting = t; }
  // Pause or finish. With a time, silence up to that moment counts as lost.
  breakLine(t) {
    if (!this.broken && this.recent.length) this.#step(this.#average(this.recent.slice(-3)), 1);
    if (t != null) this.#silence(t);
    this.waiting = null; this.broken = true; this.recent = [];
  }
  #silence(t) {
    const quiet = this.waiting != null && t - this.waiting > GAP_MS;
    if (quiet) { this.gaps++; this.lost += t - this.waiting; }
    this.waiting = t; return quiet;
  }
  add({ lat, lon, acc, t, speed }) {
    if (!(acc <= MAX_ACCURACY)) return false;
    const f = { lat, lon, acc: Math.max(acc, 3), t, speed }, before = this.recent.at(-1);
    const silent = this.#silence(t);
    this.lastFix = t;
    if (this.broken || silent || !before) { this.#start(f); return true; }
    const dt = (t - before.t) / 1000;
    if (dt <= 0) return false;
    if (dist([before.lat, before.lon], [lat, lon]) / dt > MAX_SPEED + acc / dt / 4) {
      if (++this.jumps >= 5) this.#start(f); // the new position is the real one
      return false;
    }
    this.jumps = 0; this.recent.push(f);
    const span = Math.min(15, Math.max(2, acc * .6)) * 1000;
    while (t - this.recent[0].t > span) this.recent.shift();
    if (this.recent.length > 2 && this.recent.every((x) => x.speed >= 0 && x.speed < .4)) return false; // the phone itself says: standing
    const p = this.#average(this.recent), slow = p.t - this.segments.at(-1).at(-1)[2] > 12000;
    return this.#step(p, slow ? 2 : 1);
  }
  #average(list) {
    let w = 0, lat = 0, lon = 0, t = 0, acc = 0; const t0 = list[0].t;
    for (const f of list) { const k = 1 / f.acc ** 2; w += k; lat += k * f.lat; lon += k * f.lon; t += k * (f.t - t0); acc += k * f.acc; }
    return { lat: lat / w, lon: lon / w, t: Math.round(t0 + t / w), acc: acc / w };
  }
  #step(p, times) {
    const seg = this.segments.at(-1), last = seg.at(-1), q = [+p.lat.toFixed(6), +p.lon.toFixed(6), p.t], d = dist(last, q);
    if (d < Math.min(35, Math.max(6, p.acc)) * times || q[2] <= last[2]) return false;
    seg.push(q); this.distance += d; return true;
  }
  #start(f) { this.segments.push([[+f.lat.toFixed(6), +f.lon.toFixed(6), f.t]]); this.recent = [f]; this.broken = false; this.jumps = 0; }
  // seconds per km over the last ~40 seconds, or null
  recentPace(now) {
    const seg = this.segments.at(-1); if (!seg || seg.length < 3) return null;
    if (now - seg.at(-1)[2] > 20000) return null;
    let i = seg.length - 1, d = 0;
    while (i > 0 && seg.at(-1)[2] - seg[i - 1][2] <= 40000) { d += dist(seg[i - 1], seg[i]); i--; }
    const t = (seg.at(-1)[2] - seg[i][2]) / 1000;
    return d > 20 ? t / d * 1000 : null;
  }
}

// What friends see: everything near the start and end is removed.
export function hideEnds(segs, radius = HIDE_RADIUS) {
  const first = segs[0]?.[0], last = segs.at(-1)?.at(-1);
  if (!first) return [];
  const out = [];
  for (const seg of segs) {
    let cur = [];
    for (const p of seg) {
      if (dist(p, first) < radius || dist(p, last) < radius) { if (cur.length > 1) out.push(cur); cur = []; }
      else cur.push(p);
    }
    if (cur.length > 1) out.push(cur);
  }
  return out;
}

export function thin(segs, max = 400) {
  const n = segs.reduce((s, g) => s + g.length, 0), step = Math.ceil(n / max);
  if (step <= 1) return segs;
  return segs.map((g) => g.filter((_, i) => i % step === 0 || i === g.length - 1));
}

export function splits(segs) {
  const out = []; let d = 0, t = 0;
  for (const g of segs) for (let i = 1; i < g.length; i++) {
    let step = dist(g[i - 1], g[i]), dt = (g[i][2] - g[i - 1][2]) / 1000;
    while (d + step >= 1000) {
      const f = (1000 - d) / step;
      out.push(t + dt * f); step *= 1 - f; dt *= 1 - f; d = 0; t = 0;
    }
    d += step; t += dt;
  }
  return out;
}

export const km = (m, digits = 2) => (m / 1000).toFixed(digits);
export function clock(s) {
  s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
}
export const pace = (secPerKm) => (secPerKm && isFinite(secPerKm) && secPerKm < 3600 ? clock(Math.round(secPerKm)) : '–:––');
