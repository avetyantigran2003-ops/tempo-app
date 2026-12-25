// Draws the map of Yerevan on the phone itself: sharp on every screen, and it needs no internet.
import { BOX, MAP } from './streets.js';
export const inCity = (p) => p[0] > BOX[0] && p[0] < BOX[2] && p[1] > BOX[1] && p[1] < BOX[3];
const X = (lon) => (lon + 180) / 360 * 256, Y = (lat) => { const s = Math.sin(lat * Math.PI / 180); return (.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256; };
function decode(s) {
  const out = []; let i = 0, la = 0, lo = 0;
  const next = () => { let r = 0, k = 0, b; do { b = s.charCodeAt(i++) - 63; r |= (b & 31) << k; k += 5; } while (b >= 32); return r & 1 ? ~(r >> 1) : r >> 1; };
  while (i < s.length) { la += next(); lo += next(); out.push(X(lo / 1e5), Y(la / 1e5)); }
  return Float64Array.from(out);
}
// Everything is sorted into the squares of zoom 14, so that one piece of the map only looks at its own streets.
const GRID = 2 ** 14 / 256;
let layers = null;
function prepare() {
  const sort = (list) => {
    const cells = new Map();
    list.forEach((s, id) => {
      const g = decode(s); let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      for (let i = 0; i < g.length; i += 2) { a = Math.min(a, g[i]); c = Math.max(c, g[i]); b = Math.min(b, g[i + 1]); d = Math.max(d, g[i + 1]); }
      const item = { id, g };
      for (let x = Math.floor(a * GRID); x <= c * GRID; x++) for (let y = Math.floor(b * GRID); y <= d * GRID; y++) { const k = x * 1e5 + y; cells.has(k) ? cells.get(k).push(item) : cells.set(k, [item]); }
    });
    return cells;
  };
  layers = { parks: sort(MAP.parks), water: sort(MAP.water), river: sort(MAP.river), lines: MAP.lines.map(sort),
    labels: MAP.labels.map(([kind, text, la, lo, turn]) => ({ kind, text, turn, x: X(lo), y: Y(la) })), spots: MAP.spots.map(([type, text, la, lo, size]) => ({ type, text, size, x: X(lo), y: Y(la) })) };
}
const near = (cells, a, b, c, d) => { const seen = new Map(); for (let x = Math.floor(a * GRID); x <= c * GRID; x++) for (let y = Math.floor(b * GRID); y <= d * GRID; y++) for (const i of cells.get(x * 1e5 + y) ?? []) seen.set(i.id, i.g); return seen.values(); };
// width of a street in pixels, by kind and zoom: path, service, small street, then the three sizes of road
const WIDTH = (k, z) => [z < 16 ? 0 : z < 18 ? 1.2 : 2, z < 15 ? 0 : z < 17 ? 1.2 : 3.5, z < 13 ? 0 : z < 14 ? .8 : z < 15 ? 1.6 : z < 16 ? 3 : z < 17 ? 5 : 9, z < 13 ? 1 : z < 15 ? 2.6 : z < 16 ? 4.5 : z < 17 ? 8 : 13, z < 13 ? 1.6 : z < 15 ? 3.6 : z < 16 ? 6 : z < 17 ? 10 : 16, z < 13 ? 2.2 : z < 15 ? 4.6 : z < 16 ? 7.5 : z < 17 ? 12 : 19][k];
const COLOR = ['#d3dde9', '#e2e9f2', '#dbe4ef', '#d3deeb', '#cad7e6', '#c1d0e2'];
function draw(canvas, { x, y, z }) {
  layers ?? prepare(); const dpr = Math.min(3, devicePixelRatio || 1), c = canvas.getContext('2d'), k = 2 ** z, box = (m) => [(x * 256 - m) / k, (y * 256 - m) / k, (x * 256 + 256 + m) / k, (y * 256 + 256 + m) / k];
  c.setTransform(dpr, 0, 0, dpr, 0, 0); c.fillStyle = '#f3f7fb'; c.fillRect(0, 0, 256, 256); c.lineJoin = c.lineCap = 'round';
  const path = (g) => { for (let i = 0; i < g.length; i += 2) c[i ? 'lineTo' : 'moveTo'](g[i] * k - x * 256, g[i + 1] * k - y * 256); };
  const fill = (cells, color) => { c.fillStyle = color; for (const g of near(cells, ...box(2))) { c.beginPath(); path(g); c.fill(); } };
  const line = (cells, color, w) => { if (!w) return; c.strokeStyle = color; c.lineWidth = w; c.beginPath(); for (const g of near(cells, ...box(w))) path(g); c.stroke(); };
  fill(layers.parks, '#ddf0df'); line(layers.river, '#b5dbf7', z < 14 ? 2 : z < 16 ? 4 : 9); fill(layers.water, '#b5dbf7');
  layers.lines.forEach((l, i) => line(l, COLOR[i], WIDTH(i, z)));
  const [a, b, e, f] = box(130), text = (t, px, py, turn, color, size) => { c.save(); c.translate(px * k - x * 256, py * k - y * 256); c.rotate(turn); c.font = `600 ${size}px Onest, system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineWidth = 4; c.strokeStyle = '#f3f7fbe6'; c.strokeText(t, 0, 0); c.fillStyle = color; c.fillText(t, 0, 0); c.restore(); };
  if (z > 14) for (const l of layers.labels) if (l.x > a && l.x < e && l.y > b && l.y < f && l.kind >= (z > 16 ? 3 : z > 15 ? 4 : 5)) text(l.text, l.x, l.y, l.turn, '#5b6b82', 12);
  if (z > 12) for (const l of layers.spots) if (l.x > a && l.x < e && l.y > b && l.y < f && l.size > (z > 14 ? 9e3 : z > 13 ? 6e4 : 2e5)) text(l.text, l.x, l.y, 0, l.type === 'w' ? '#2f6da3' : '#3d7a4a', 12);
}
export const cityLayer = () => new (L.GridLayer.extend({
  createTile(at, done) { const e = document.createElement('canvas'), dpr = Math.min(3, devicePixelRatio || 1); e.width = e.height = 256 * dpr; document.fonts.load('600 12px Onest').catch(() => {}).then(() => { draw(e, at); done(null, e); }); return e; },
}))({ maxZoom: 19, minZoom: 10, attribution: '© OpenStreetMap', updateWhenIdle: false, keepBuffer: 1 });
