// The run tools as pure logic: intervals, what the voice says, following a route, records, GPX.
import { dist, lineLength } from './geo.js';

const FAST = 'Fast', EASY = 'Easy';
export const PLANS = {
  short: { name: '10 × 30 s fast, 30 s easy', short: '10 × 30 s', warm: 300, steps: [[30, FAST], [30, EASY]], times: 10, cool: 300 },
  one: { name: '8 × 1 min fast, 1 min easy', short: '8 × 1 min', warm: 300, steps: [[60, FAST], [60, EASY]], times: 8, cool: 300 },
  three: { name: '5 × 3 min fast, 2 min easy', short: '5 × 3 min', warm: 600, steps: [[180, FAST], [120, EASY]], times: 5, cool: 300 },
  long: { name: '3 × 8 min fast, 3 min easy', short: '3 × 8 min', warm: 600, steps: [[480, FAST], [180, EASY]], times: 3, cool: 300 },
  walk: { name: '6 × 4 min run, 1 min walk', short: 'Run and walk', warm: 0, steps: [[240, 'Run'], [60, 'Walk']], times: 6, cool: 0 },
};
// Where in the plan second t is, or null when the plan is over.
export function intervalAt(p, t) {
  let n = 0; const at = (label, length, round) => { if (t < length) return { n, label, left: length - t, round, of: p.times }; t -= length; n++; return null; };
  let s = p.warm ? at('Warm up', p.warm, 0) : null; if (s) return s;
  for (let i = 1; i <= p.times; i++) for (const [length, label] of p.steps) if ((s = at(label, length, i))) return s;
  return p.cool ? at('Cool down', p.cool, p.times) : null;
}

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export function spoken(seconds) {
  const s = Math.round(seconds), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60;
  return [h && count(h, 'hour'), m && count(m, 'minute'), x && count(x, 'second')].filter(Boolean).join(' ') || '0 seconds';
}
// Called often with the distance and time so far; answers with the sentences to say now.
export class Coach {
  constructor(plan = null, metres = 0, seconds = 0) {
    this.plan = plan; this.km = Math.floor(metres / 1000); this.kmAt = metres ? null : 0;
    this.n = seconds > 0 && plan ? intervalAt(plan, seconds)?.n ?? -1 : null;
  }
  tick(metres, seconds) {
    const say = [];
    if (this.plan && this.n !== -1) {
      const s = intervalAt(this.plan, seconds);
      if (!s) { this.n = -1; say.push('Intervals finished.'); } else if (s.n !== this.n) { this.n = s.n; say.push(`${s.label}, ${spoken(Math.ceil(s.left / 5) * 5)}.`); }
    }
    const km = Math.floor(metres / 1000);
    if (km > this.km) {
      say.push(`${count(km, 'kilometre')}. Time, ${spoken(seconds)}.${km > 1 && this.kmAt != null && km === this.km + 1 ? ` Last kilometre, ${spoken(seconds - this.kmAt)}.` : ''}`);
      this.km = km; this.kmAt = seconds;
    }
    return say;
  }
}

// Follows a route: how far off it you are, and how much is left. Routes cross and repeat themselves,
// so it looks just ahead of the last known place first.
export class Guide {
  constructor(path, loop) {
    this.loop = loop; this.path = loop ? path : [...path, ...path.slice(0, -1).reverse()];
    this.sum = [0]; for (let i = 1; i < this.path.length; i++) this.sum.push(this.sum[i - 1] + dist(this.path[i - 1], this.path[i]));
    this.total = this.sum.at(-1); this.done = null; this.start = 0;
  }
  #nearest(p, from, to) {
    const k = Math.cos(p[0] * Math.PI / 180), m = 111195; let best = null;
    for (let i = 1; i < this.path.length; i++) {
      if (this.sum[i] < from || this.sum[i - 1] > to) continue;
      const a = this.path[i - 1], b = this.path[i], ax = (a[1] - p[1]) * k * m, ay = (a[0] - p[0]) * m, dx = (b[1] - a[1]) * k * m, dy = (b[0] - a[0]) * m, l = Math.hypot(dx, dy) || 1e-9;
      const lo = Math.max(0, (from - this.sum[i - 1]) / l), hi = Math.min(1, (to - this.sum[i - 1]) / l), f = Math.max(lo, Math.min(hi, -(ax * dx + ay * dy) / l / l)), off = Math.hypot(ax + dx * f, ay + dy * f);
      if (!best || off < best.off - 3) best = { off, at: this.sum[i - 1] + l * f };
    }
    return best;
  }
  at(p) {
    let s;
    if (this.done == null) { s = this.#nearest(p, 0, this.total); this.start = this.loop && s.at > 100 ? s.at : 0; }
    else {
      const window = (from, to) => { const list = [this.#nearest(p, Math.max(0, from), Math.min(this.total, to))]; if (this.loop && this.start && to > this.total) list.push(this.#nearest(p, 0, to - this.total)); return list.filter(Boolean).sort((a, b) => a.off - b.off)[0]; };
      s = window(this.done, this.done + 60); if (!s || s.off > 25) s = window(this.done, this.done + 500);
      if (!s || s.off > 60) { const any = this.#nearest(p, 0, this.total); if (!s || any.off < 30) s = any; else s = { off: any.off, at: this.done }; }
    }
    this.done = s.at;
    const gone = this.start ? (s.at - this.start + this.total) % this.total : s.at;
    if (this.start && gone > this.total / 2) this.half = true;
    return { off: s.off, left: this.start && this.half && gone < 60 ? 0 : this.total - gone };
  }
}

export const DISTANCES = [[1000, '1 km'], [5000, '5 km'], [10000, '10 km'], [21097.5, 'Half marathon']];
// The fastest stretch of a given length without a break in the line.
export function fastest(segs, metres) {
  let best = null;
  for (const g of segs) {
    if (lineLength(g) < metres) continue; const sum = [0]; for (let i = 1; i < g.length; i++) sum.push(sum[i - 1] + dist(g[i - 1], g[i]));
    for (let i = 0, j = 0; j < g.length; j++) {
      while (i + 1 < j && sum[j] - sum[i + 1] >= metres) i++;
      if (sum[j] - sum[i] < metres) continue;
      const extra = sum[j] - sum[i] - metres, step = sum[i + 1] - sum[i], t = (g[j][2] - g[i][2] - (step ? Math.min(1, extra / step) * (g[i + 1][2] - g[i][2]) : 0)) / 1000;
      if (best == null || t < best) best = t;
    }
  }
  return best;
}
export function records(runs) {
  return DISTANCES.map(([metres, label]) => { let r = null; for (const run of runs) { const seconds = fastest(run.segments, metres); if (seconds && (!r || seconds < r.seconds)) r = { metres, label, seconds, run }; } return r; }).filter(Boolean);
}

const xml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const gpx = (r) => `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Tempo" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${xml(r.title)}</name>${r.segments.map((s) => `<trkseg>${s.map(([a, o, t]) => `<trkpt lat="${a}" lon="${o}"><time>${new Date(t).toISOString()}</time></trkpt>`).join('')}</trkseg>`).join('')}</trk></gpx>\n`;
