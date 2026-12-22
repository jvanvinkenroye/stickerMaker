// Schnittkontur aus einer Pixelmaske. Reine Funktionen ohne DOM, damit sie sich
// mit node testen lassen.

const INF = 1e20;

// Quadrierte euklidische Distanz in einer Dimension (Felzenszwalb & Huttenlocher).
function edt1d(f, n, d, v, z) {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s;
    do {
      const p = v[k];
      s = (f[q] + q * q - (f[p] + p * p)) / (2 * q - 2 * p);
    } while (s <= z[k] && --k >= 0);
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const p = v[k];
    d[q] = (q - p) * (q - p) + f[p];
  }
}

// Abstand jedes Pixels zum naechsten Pixel mit mask === value.
export function distanceTo(mask, w, h, value) {
  const grid = new Float64Array(w * h);
  for (let i = 0; i < grid.length; i++) grid[i] = mask[i] === value ? 0 : INF;
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = grid[y * w + x];
    edt1d(f, h, d, v, z);
    for (let y = 0; y < h; y++) grid[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = grid[y * w + x];
    edt1d(f, w, d, v, z);
    for (let x = 0; x < w; x++) grid[y * w + x] = Math.sqrt(d[x]);
  }
  return grid;
}

// Flutet vom Bildrand aus alle Pixel, fuer die passable(i) gilt.
export function floodFromEdges(w, h, passable) {
  const seen = new Uint8Array(w * h);
  const stack = [];
  const visit = (i) => {
    if (seen[i] || !passable(i)) return;
    seen[i] = 1;
    stack.push(i);
  };
  for (let x = 0; x < w; x++) {
    visit(x);
    visit((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    visit(y * w);
    visit(y * w + w - 1);
  }
  while (stack.length) {
    const i = stack.pop();
    const x = i % w;
    if (x > 0) visit(i - 1);
    if (x < w - 1) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i < (h - 1) * w) visit(i + w);
  }
  return seen;
}

export function maskBounds(mask, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

// Marching Squares: verbindet je Zelle zwei Kanten, die Innenseite liegt immer links.
// Bits: 1 = oben links, 2 = oben rechts, 4 = unten rechts, 8 = unten links.
const SEGMENTS = {
  1: ["LT"], 2: ["TR"], 3: ["LR"], 4: ["RB"], 5: ["LT", "RB"], 6: ["TB"], 7: ["LB"],
  8: ["BL"], 9: ["BT"], 10: ["TR", "BL"], 11: ["BR"], 12: ["RL"], 13: ["RT"], 14: ["TL"],
};

// Isolinien field === 0 als geschlossene Ringe; der Rand des Feldes muss negativ sein.
export function isolines(field, w, h) {
  const next = new Map();
  const edgeId = { // gerade: waagerechte Kante, ungerade: senkrechte Kante
    T: (i) => 2 * i,
    B: (i) => 2 * (i + w),
    L: (i) => 2 * i + 1,
    R: (i) => 2 * (i + 1) + 1,
  };
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const i = y * w + x;
      const code =
        (field[i] > 0 ? 1 : 0) | (field[i + 1] > 0 ? 2 : 0) |
        (field[i + w + 1] > 0 ? 4 : 0) | (field[i + w] > 0 ? 8 : 0);
      for (const [from, to] of SEGMENTS[code] ?? []) next.set(edgeId[from](i), edgeId[to](i));
    }
  }
  const point = (id) => {
    const i = id >> 1;
    const x = i % w;
    const y = (i - x) / w;
    const j = id & 1 ? i + w : i + 1;
    const t = field[i] / (field[i] - field[j]);
    // +0.5: Feldwerte gelten fuer Pixelmitten.
    return id & 1 ? { x: x + 0.5, y: y + 0.5 + t } : { x: x + 0.5 + t, y: y + 0.5 };
  };
  const rings = [];
  while (next.size) {
    const start = next.keys().next().value;
    const ring = [];
    let id = start;
    do {
      ring.push(point(id));
      const following = next.get(id);
      next.delete(id);
      id = following;
    } while (id !== start && id !== undefined);
    if (ring.length > 2) rings.push(ring);
  }
  return rings;
}

export function ringArea(ring) {
  let sum = 0;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    sum += p.x * q.y - q.x * p.y;
  });
  return Math.abs(sum) / 2;
}

export function ringsBounds(rings) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const ring of rings) {
    for (const p of ring) {
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
  }
  return { x0, y0, x1, y1 };
}

function smooth(ring, passes) {
  let pts = ring;
  for (let n = 0; n < passes; n++) {
    pts = pts.map((p, i) => {
      const a = pts[(i + pts.length - 1) % pts.length];
      const b = pts[(i + 1) % pts.length];
      return { x: (a.x + 2 * p.x + b.x) / 4, y: (a.y + 2 * p.y + b.y) / 4 };
    });
  }
  return pts;
}

// Douglas-Peucker fuer einen geschlossenen Ring: weniger Knoten fuer den Plotter.
export function simplify(ring, tolerance) {
  let far = 0;
  let best = -1;
  ring.forEach((p, i) => {
    const d = Math.hypot(p.x - ring[0].x, p.y - ring[0].y);
    if (d > best) [best, far] = [d, i];
  });
  const pts = [...ring, ring[0]];
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[far] = 1;
  const stack = [[0, far], [far, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const dx = pts[b].x - pts[a].x;
    const dy = pts[b].y - pts[a].y;
    const len = Math.hypot(dx, dy) || 1;
    let max = tolerance;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i].x - pts[a].x) * dy - (pts[i].y - pts[a].y) * dx) / len;
      if (d > max) [max, at] = [d, i];
    }
    if (at < 0) continue;
    keep[at] = 1;
    stack.push([a, at], [at, b]);
  }
  return ring.filter((_, i) => keep[i]);
}

// Aussenkontur im Abstand `margin` um die Maske; Luecken und Buchten bis etwa
// 2 * `bridge` werden zusaetzlich geschlossen. Alle Laengen in Pixeln.
export function offsetContour(mask, w, h, { margin, bridge, tolerance }) {
  // Mindestens 2 px schliessen: die Isolinie liegt dann in einem glatten
  // Distanzfeld statt auf der Treppenkante der Maske.
  const close = Math.max(bridge, 2);
  const reach = margin + close;
  const pad = Math.ceil(reach) + 3;
  const pw = w + 2 * pad;
  const ph = h + 2 * pad;
  const padded = new Uint8Array(pw * ph);
  for (let y = 0; y < h; y++) {
    padded.set(mask.subarray(y * w, (y + 1) * w), (y + pad) * pw + pad);
  }
  const dist = distanceTo(padded, pw, ph, 1);
  const outside = floodFromEdges(pw, ph, (i) => dist[i] > reach);
  const inner = distanceTo(outside, pw, ph, 1);
  const field = inner.map((d) => d - close);
  return isolines(field, pw, ph).map((ring) =>
    simplify(smooth(ring, 6), tolerance).map((p) => ({ x: p.x - pad, y: p.y - pad })),
  );
}

function arc(cx, cy, r, from, to, steps) {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / steps;
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
  });
}

export function roundedRect({ x0, y0, x1, y1 }, radius) {
  const r = Math.max(0, Math.min(radius, (x1 - x0) / 2, (y1 - y0) / 2));
  if (r === 0) return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  const q = Math.PI / 2;
  return [
    ...arc(x0 + r, y0 + r, r, 2 * q, 3 * q, 16),
    ...arc(x1 - r, y0 + r, r, 3 * q, 4 * q, 16),
    ...arc(x1 - r, y1 - r, r, 0, q, 16),
    ...arc(x0 + r, y1 - r, r, q, 2 * q, 16),
  ];
}

export function circle(cx, cy, r) {
  return arc(cx, cy, r, 0, 2 * Math.PI, 180).slice(0, -1);
}
