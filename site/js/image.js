// Bilder lesen, zuschneiden und freistellen. Alles bleibt im Browser.
import { ringsBounds } from "./contour.js";
import { cutout } from "./cutout.js";
import { ringsPath } from "./sticker.js";

const MAX_IMAGE_PX = 2400; // genuegt fuer 200 mm bei 300 dpi
const MAX_ORIGINAL_AREA = 16e6; // groessere Canvas-Flaechen lehnt iOS ab

function newCanvas(width, height) {
  const el = document.createElement("canvas");
  el.width = Math.max(1, Math.round(width));
  el.height = Math.max(1, Math.round(height));
  const ctx = el.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  return { el, ctx };
}

// Original in voller Aufloesung, damit auch kleine Ausschnitte scharf bleiben.
export async function readImage(blob) {
  // Blob-URL statt Server-Upload: das Bild verlaesst den Browser nie.
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    // SVGs ohne feste Groesse melden 0; Vektoren immer gross rastern.
    const w = img.naturalWidth || 1000;
    const h = img.naturalHeight || 1000;
    const limit = Math.sqrt(MAX_ORIGINAL_AREA / (w * h));
    const scale = blob.type === "image/svg+xml" ? limit : Math.min(1, limit);
    const { el, ctx } = newCanvas(w * scale, h * scale);
    ctx.drawImage(img, 0, 0, el.width, el.height);
    return el;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Pixel des Ausschnitts (Rechteck um das Polygon), Grundlage fuers Freistellen.
export function cropPixels(original, crop) {
  const box = crop
    ? ringsBounds([crop.polygon])
    : { x0: 0, y0: 0, x1: original.width, y1: original.height };
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const scale = Math.min(1, MAX_IMAGE_PX / Math.max(w, h));
  const { el, ctx } = newCanvas(w * scale, h * scale);
  ctx.drawImage(original, box.x0, box.y0, w, h, 0, 0, el.width, el.height);
  const polygon = crop?.polygon.map((p) => ({ x: (p.x - box.x0) * scale, y: (p.y - box.y0) * scale }));
  return { pixels: ctx.getImageData(0, 0, el.width, el.height), polygon };
}

export function renderCutout({ pixels, polygon }, { mode, level }) {
  const { data, width, height } = cutout(pixels, mode, level);
  const { el, ctx } = newCanvas(width, height);
  ctx.putImageData(new ImageData(data, width, height), 0, 0);
  if (polygon) {
    ctx.globalCompositeOperation = "destination-in";
    ctx.fill(new Path2D(ringsPath([polygon])));
  }
  return el;
}
