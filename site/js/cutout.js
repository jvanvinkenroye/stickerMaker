// Freistellen direkt auf RGBA-Pixeln (ImageData-Format), ohne DOM.
import { floodFromEdges } from "./contour.js";

export const CUTOUT_DEFAULT_LEVEL = 25;

const luminance = (d, o) => 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];

function edgeOffsets(w, h) {
  const out = [];
  for (let x = 0; x < w; x++) out.push(x * 4, ((h - 1) * w + x) * 4);
  for (let y = 0; y < h; y++) out.push(y * w * 4, (y * w + w - 1) * 4);
  return out;
}

// Median des Bildrands: typische Papier- bzw. Hintergrundfarbe. null, wenn der Rand
// ueberwiegend transparent ist: dann gibt es keinen farbigen Hintergrund.
function edgeColor(data, allOffsets) {
  const offsets = allOffsets.filter((o) => data[o + 3] >= 128);
  if (offsets.length * 2 < allOffsets.length) return null;
  return [0, 1, 2].map((c) => {
    const values = offsets.map((o) => data[o + c]).sort((a, b) => a - b);
    return values[values.length >> 1];
  });
}

const colorDistance = (d, o, c) =>
  Math.max(Math.abs(d[o] - c[0]), Math.abs(d[o + 1] - c[1]), Math.abs(d[o + 2] - c[2]));

// "none", wenn das Bild schon transparent ist oder der Rand kein einheitlicher
// Hintergrund ist (Foto), sonst "flat".
export function suggestMode({ data, width, height }) {
  const offsets = edgeOffsets(width, height);
  if (offsets.some((o) => data[o + 3] < 250)) return "none";
  const bg = edgeColor(data, offsets);
  const same = offsets.filter((o) => colorDistance(data, o, bg) < 18).length;
  return same > offsets.length * 0.95 ? "flat" : "none";
}

// Bringt das freigestellte Motiv schon einen weissen Stickerrand mit? Geprueft wird
// von allen vier Seiten knapp innerhalb der Aussenkante.
export function hasWhiteBorder({ data, width: w, height: h }) {
  const inset = Math.max(2, Math.round(Math.max(w, h) * 0.008));
  let hits = 0;
  let white = 0;
  const probe = (start, step, count) => {
    let n = 0;
    while (n < count && data[(start + n * step) * 4 + 3] < 128) n++;
    if (n + inset >= count) return;
    const o = (start + (n + inset) * step) * 4;
    hits++;
    if (data[o + 3] > 128 && Math.min(data[o], data[o + 1], data[o + 2]) > 215) white++;
  };
  for (let y = 0; y < h; y += 3) {
    probe(y * w, 1, w);
    probe(y * w + w - 1, -1, w);
  }
  for (let x = 0; x < w; x += 3) {
    probe(x, w, h);
    probe((h - 1) * w + x, -w, h);
  }
  return hits > 0 && white / hits > 0.9;
}

function removeFlat(img, level, enclosed = false) {
  const { data, width: w, height: h } = img;
  const bg = edgeColor(data, edgeOffsets(w, h));
  const isBackground = (i) =>
    data[i * 4 + 3] < 8 || (bg !== null && colorDistance(data, i * 4, bg) <= level);
  const outside = enclosed
    ? Uint8Array.from({ length: w * h }, (_, i) => (isBackground(i) ? 1 : 0))
    : floodFromEdges(w, h, isBackground);
  for (let i = 0; i < outside.length; i++) {
    if (outside[i]) {
      data[i * 4 + 3] = 0;
      continue;
    }
    const x = i % w;
    const atEdge =
      (x > 0 && outside[i - 1]) || (x < w - 1 && outside[i + 1]) ||
      outside[i - w] || outside[i + w];
    // Randpixel sind meist mit dem Hintergrund vermischt.
    if (atEdge) data[i * 4 + 3] = data[i * 4 + 3] >> 1;
  }
}

function largestPart(blocked, w, h) {
  const label = new Int32Array(w * h);
  let best = 0, bestSize = 0, count = 0;
  for (let s = 0; s < label.length; s++) {
    if (blocked[s] || label[s]) continue;
    const id = ++count;
    const stack = [s];
    label[s] = id;
    let size = 0;
    while (stack.length) {
      const i = stack.pop();
      size++;
      const x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= label.length || blocked[j] || label[j]) continue;
        label[j] = id;
        stack.push(j);
      }
    }
    if (size > bestSize) [best, bestSize] = [id, size];
  }
  return (i) => best > 0 && label[i] === best;
}

// Foto eines gedruckten Stickers: alles innerhalb des hellen, unbunten Randes bleibt.
function keepInsideWhiteBorder(img, level) {
  const { data, width: w, height: h } = img;
  const minValue = 215 - level;
  const isWhite = (i) => {
    const o = i * 4;
    const max = Math.max(data[o], data[o + 1], data[o + 2]);
    const min = Math.min(data[o], data[o + 1], data[o + 2]);
    return max > minValue && (max - min) * 255 < 45 * max;
  };
  const outside = floodFromEdges(w, h, (i) => !isWhite(i));
  const keep = largestPart(outside, w, h);

  // Weissabgleich: der typische Randton wird reines Weiss.
  const whites = [];
  for (let i = 0; i < w * h; i += 7) if (keep(i) && isWhite(i)) whites.push(i * 4);
  const gains = [0, 1, 2].map((c) => {
    if (!whites.length) return 1;
    const values = whites.map((o) => data[o + c]).sort((a, b) => a - b);
    return 255 / values[Math.floor(values.length * 0.6)];
  });
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    if (!keep(i)) data[o + 3] = 0;
    else for (let c = 0; c < 3; c++) data[o + c] = Math.min(255, data[o + c] * gains[c]);
  }
}

// Zeichnung oder Schrift auf Papier: nur die dunkle Farbe bleibt.
function keepInk(img, level) {
  const { data, width: w, height: h } = img;
  // Transparenter Rand: Die Zeichnung liegt gedacht auf weissem Papier.
  const bg = edgeColor(data, edgeOffsets(w, h));
  const paper = bg ? Math.max(1, luminance(bg, 0)) : 255;
  const threshold = 60 + 2 * level;
  for (let o = 0; o < data.length; o += 4) {
    const lum = (luminance(data, o) * 255) / paper;
    data[o + 3] *= Math.max(0, Math.min(1, (threshold + 25 - lum) / 50));
  }
}

const MODES = {
  flat: removeFlat,
  "flat-all": (img, level) => removeFlat(img, level, true),
  border: keepInsideWhiteBorder,
  ink: keepInk,
};

// Liefert neue Pixel; das Original bleibt fuer spaetere Aenderungen erhalten.
export function cutout({ data, width, height }, mode, level = CUTOUT_DEFAULT_LEVEL) {
  const img = { data: new Uint8ClampedArray(data), width, height };
  MODES[mode]?.(img, level);
  return img;
}
