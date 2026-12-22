// Aus dem Editorinhalt wird ein Sticker: Schnittform, Massstab und Druckbild.
import {
  circle, maskBounds, offsetContour, ringArea, ringsBounds, roundedRect,
} from "./contour.js";

const MASK_PX = 700; // laengste Seite der Maske fuer die Konturberechnung
const ALPHA_MIN = 64;
const TOLERANCE_MM = 0.03;
// Lose Teile unter 2 mm Durchmesser sind Staub oder lassen sich nicht sinnvoll schneiden.
const MIN_PART_RADIUS_MM = 1;
const MIN_PART_MM2 = 9;
// So weit druckt der Bogen ueber die Schnittkante hinaus.
export const BLEED_MM = 1;

const width = (b) => b.x1 - b.x0;
const height = (b) => b.y1 - b.y0;

function contentMask(editor) {
  const rect = editor.contentRect();
  if (!rect) return null;
  const scale = MASK_PX / Math.max(rect.width, rect.height);
  const el = editor.render(rect, scale);
  const { data } = el.getContext("2d").getImageData(0, 0, el.width, el.height);
  const mask = new Uint8Array(el.width * el.height);
  for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] >= ALPHA_MIN ? 1 : 0;
  const bounds = maskBounds(mask, el.width, el.height);
  return bounds && { mask, w: el.width, h: el.height, bounds, rect, scale };
}

function contourRings(content, { widthMm, marginMm, bridgeMm }) {
  const { mask, w, h, bounds } = content;
  // Der Rand ist in mm angegeben, der Massstab haengt aber von der Gesamtbreite samt
  // Rand ab. Startwert ohne verworfene Kleinteile, danach nachziehen.
  let k = width(bounds) / (widthMm - 2 * marginMm);
  // Auch Staub bekommt ringsum den Rand; ohne ihn mitzurechnen, blieben kleine
  // Kreise zwischen den Stickern uebrig.
  const minArea = Math.max(MIN_PART_MM2, Math.PI * (marginMm + MIN_PART_RADIUS_MM) ** 2);
  let rings = [];
  for (let pass = 0; pass < 3; pass++) {
    rings = offsetContour(mask, w, h, {
      margin: marginMm * k, bridge: bridgeMm * k, tolerance: TOLERANCE_MM * k,
    }).filter((ring) => ringArea(ring) >= minArea * k * k);
    if (!rings.length) return null;
    const actual = width(ringsBounds(rings));
    if (Math.abs(actual / k - widthMm) < widthMm * 0.01) break;
    k = Math.max(1, actual - 2 * marginMm * k) / (widthMm - 2 * marginMm);
  }
  return { rings, clip: null };
}

function rectRings({ bounds }, { widthMm, marginMm, radiusMm }) {
  const k = width(bounds) / (widthMm - 2 * marginMm);
  const m = marginMm * k;
  const outer = {
    x0: bounds.x0 - m, y0: bounds.y0 - m, x1: bounds.x1 + m, y1: bounds.y1 + m,
  };
  return {
    rings: [roundedRect(outer, radiusMm * k)],
    clip: [roundedRect(bounds, Math.max(0, radiusMm - marginMm) * k)],
  };
}

function circleRings({ mask, w, h, bounds }, { widthMm, marginMm, crop }) {
  const cx = (bounds.x0 + bounds.x1) / 2;
  const cy = (bounds.y0 + bounds.y1) / 2;
  let r = Math.min(width(bounds), height(bounds)) / 2;
  // Ohne Rand braucht das Motiv ausserhalb des Schnitts noch Bild fuer den Beschnitt.
  if (crop && marginMm === 0) r *= widthMm / (widthMm + 2 * BLEED_MM);
  if (!crop) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (mask[y * w + x]) r = Math.max(r, Math.hypot(x + 0.5 - cx, y + 0.5 - cy));
      }
    }
  }
  const outer = (r * widthMm) / (widthMm - 2 * marginMm);
  return { rings: [circle(cx, cy, outer)], clip: crop ? [circle(cx, cy, r)] : null };
}

const SHAPES = { contour: contourRings, rect: rectRings, circle: circleRings };

// options: { shape, widthMm, marginMm, bridgeMm, radiusMm, crop, fill }
export function buildSticker(editor, options) {
  if (!(options.widthMm - 2 * options.marginMm >= 5)) return null;
  const content = contentMask(editor);
  const shape = content && SHAPES[options.shape](content, options);
  if (!shape) return null;

  // Maskenpixel zurueck in Editor-Koordinaten.
  const toEditor = (ring) =>
    ring.map((p) => ({
      x: content.rect.left + p.x / content.scale,
      y: content.rect.top + p.y / content.scale,
    }));
  const rings = shape.rings.map(toEditor);
  const bounds = ringsBounds(rings);
  const pxPerMm = width(bounds) / options.widthMm;
  return {
    ...options,
    rings,
    clip: shape.clip?.map(toEditor) ?? null,
    bounds,
    pxPerMm,
    heightMm: height(bounds) / pxPerMm,
    ringsMm: rings.map((ring) =>
      ring.map((p) => ({ x: (p.x - bounds.x0) / pxPerMm, y: (p.y - bounds.y0) / pxPerMm })),
    ),
  };
}

export function ringsPath(rings) {
  return rings
    .map((r) => `M${r.map((p) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join("L")}Z`)
    .join("");
}

// Druckbild ohne Schnittlinie. `bleedMm` druckt die Randfarbe ueber die Kontur hinaus,
// damit ein leicht versetzter Schnitt kein weisses Papier zeigt.
export function renderSticker(editor, sticker, { dpi, bleedMm = 0 }) {
  const { bounds, pxPerMm, marginMm } = sticker;
  const bleed = bleedMm * pxPerMm;
  const crop = {
    left: bounds.x0 - bleed,
    top: bounds.y0 - bleed,
    width: width(bounds) + 2 * bleed,
    height: height(bounds) + 2 * bleed,
  };
  const scale = dpi / 25.4 / pxPerMm;
  const art = editor.render(crop, scale);

  const layer = () => {
    const el = document.createElement("canvas");
    el.width = art.width;
    el.height = art.height;
    const ctx = el.getContext("2d");
    ctx.setTransform(scale, 0, 0, scale, -crop.left * scale, -crop.top * scale);
    ctx.lineJoin = "round";
    return { el, ctx };
  };
  const paint = (ctx, rings, color, grow) => {
    const path = new Path2D(ringsPath(rings));
    ctx.fillStyle = ctx.strokeStyle = color;
    ctx.fill(path);
    if (grow > 0) {
      ctx.lineWidth = 2 * grow;
      ctx.stroke(path);
    }
  };

  const out = layer();
  paint(out.ctx, sticker.rings, sticker.fill, bleed);
  const motif = layer();
  // Ohne Rand muss auch das Motiv selbst in den Beschnitt laufen.
  paint(motif.ctx, sticker.clip ?? sticker.rings, "#000", marginMm > 0 ? 0 : bleed);
  motif.ctx.setTransform(1, 0, 0, 1, 0, 0);
  motif.ctx.globalCompositeOperation = "source-in";
  motif.ctx.drawImage(art, 0, 0);
  out.ctx.setTransform(1, 0, 0, 1, 0, 0);
  out.ctx.drawImage(motif.el, 0, 0);
  return out.el;
}
