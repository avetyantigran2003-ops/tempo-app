// Uncover Yerevan: which streets of the city your runs have reached. Everything is worked out on the phone.
import { MAP } from './streets.js';
import { points } from './citymap.js';
export const DISTRICTS = MAP.districts.map(([name, ring]) => { const r = points(ring), la = r.map((p) => p[0]), lo = r.map((p) => p[1]); return { name, ring: r, box: [Math.min(...la), Math.min(...lo), Math.max(...la), Math.max(...lo)] }; });
const STEP = 25, REACH = 35, M = 111195, K = Math.cos(40.18 * Math.PI / 180), CELL = 40;
const inside = (a, o, r) => { let hit = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > o) !== (r[j][1] > o) && a < (r[j][0] - r[i][0]) * (o - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) hit = !hit; return hit; };
export const districtAt = ([a, o]) => DISTRICTS.findIndex((d) => a > d.box[0] && a < d.box[2] && o > d.box[1] && o < d.box[3] && inside(a, o, d.ring));
// calls fn(y, x, ux, uy) in metres, with the direction, every `step` metres along a line
function walk(path, step, fn) {
  let need = 0;
  for (let i = 1; i < path.length; i++) {
    const y = path[i - 1][0] * M, x = path[i - 1][1] * M * K, dy = path[i][0] * M - y, dx = path[i][1] * M * K - x, l = Math.hypot(dx, dy); let d = need;
    for (; d < l; d += step) fn(y + dy * d / l, x + dx * d / l, dx / l, dy / l); need = d - l;
  }
}
// the same direction or the opposite one, within about 37 degrees: crossing a street does not count as running it
const along = (ux, uy, vx, vy) => Math.abs(ux * vx + uy * vy) > .8;
const key = (y, x) => Math.floor(y / CELL) * 1e6 + Math.floor(x / CELL) % 1e6;
// Each street is a row of dots, 25 m apart. The two sides of a wide road count as one street. Paths, yards and motorways are drawn on the map but do not count.
let city = null;
function prepare() {
  const Y = [], X = [], U = [], V = [], D = [], grid = new Map();
  const twin = (y, x, u, v) => { for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const n of grid.get(key(y + i * CELL, x + j * CELL)) ?? []) if ((Y[n] - y) ** 2 + (X[n] - x) ** 2 < 576 && along(u, v, U[n], V[n])) return true; return false; };
  for (const kind of [5, 4, 3, 2]) for (const line of MAP.lines[kind]) walk(points(line), STEP, (y, x, u, v) => {
    if (twin(y, x, u, v)) return;
    const d = districtAt([y / M, x / M / K]); if (d < 0) return;
    const k = key(y, x), n = Y.length; Y.push(y); X.push(x); U.push(u); V.push(v); D.push(d); grid.has(k) ? grid.get(k).push(n) : grid.set(k, [n]);
  });
  const totals = DISTRICTS.map(() => 0); for (const d of D) totals[d]++;
  city = { Y, X, U, V, D, grid, totals };
}
export class Discover {
  constructor() { city ?? prepare(); this.seen = new Uint8Array(city.Y.length); this.runs = new Set(); this.counts = DISTRICTS.map(() => 0); }
  #reach(segments, hit) {
    const { Y, X, U, V, grid } = city;
    for (const s of segments ?? []) walk(s, 15, (y, x, u, v) => {
      for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const n of grid.get(key(y + i * CELL, x + j * CELL)) ?? []) if (!this.seen[n] && (Y[n] - y) ** 2 + (X[n] - x) ** 2 <= REACH ** 2 && along(u, v, U[n], V[n])) hit(n);
    });
  }
  // Adds a run and says how many metres of street are new.
  add(run) { if (this.runs.has(run.id)) return 0; this.runs.add(run.id); let n = 0; this.#reach(run.segments, (i) => { this.seen[i] = 1; this.counts[city.D[i]]++; n++; }); return n * STEP; }
  fresh(segments) { const s = new Set(); this.#reach(segments, (i) => s.add(i)); return s.size * STEP; }
  result() { const districts = DISTRICTS.map((d, i) => ({ name: d.name, done: this.counts[i] * STEP, total: city.totals[i] * STEP })), sum = (k) => districts.reduce((n, d) => n + d[k], 0); return { done: sum('done'), total: sum('total'), districts }; }
  // The closest piece of street, at least 60 m away, that is still covered.
  nearest([a, o]) {
    const y = a * M, x = o * M * K; let best = Infinity, at = -1;
    for (let n = 0; n < this.seen.length; n++) if (!this.seen[n]) { const d = (city.Y[n] - y) ** 2 + (city.X[n] - x) ** 2; if (d < best && d > 3600) { best = d; at = n; } }
    return at < 0 ? null : [city.Y[at] / M, city.X[at] / M / K];
  }
}
