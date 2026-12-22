// A4-Bogen: Druck-PDF und passende Schnittdatei. Beide nutzen dieselben Positionen,
// alle Masse in mm mit Ursprung oben links.
import { circle } from "./contour.js";

export const A4_MM = { width: 210, height: 297 };
export const SPACINGS = {
  normal: { margin: 8, gap: 4 },
  tight: { margin: 5, gap: 2.5 },
};
// Graue Linie: ein weisser Rand auf weissem Papier waere fuer den Scanner unsichtbar.
const CONTOUR_GRAY = (0x90 / 255).toFixed(3);
const CONTOUR_MM = 0.3;
const CUT_MM = 0.25;
const PT_PER_MM = 72 / 25.4;

const EPS = 1e-6;
const fits = (avail, size, pitch) =>
  avail + EPS < size ? 0 : Math.floor((avail - size) / pitch + EPS) + 1;

function grid(availW, availH, w, h, gap) {
  const out = [];
  for (let r = 0; r < fits(availH, h, h + gap); r++) {
    for (let c = 0; c < fits(availW, w, w + gap); c++) {
      out.push({ x: c * (w + gap), y: r * (h + gap) });
    }
  }
  return out;
}

// Versetzte Reihen fuer runde Sticker.
function honeycomb(availAlong, availAcross, d, gap) {
  const pitch = d + gap;
  const rowPitch = (pitch * Math.sqrt(3)) / 2;
  const out = [];
  for (let r = 0; r < fits(availAcross, d, rowPitch); r++) {
    const shift = r % 2 ? pitch / 2 : 0;
    for (let i = 0; i < fits(availAlong - shift, d, pitch); i++) {
      out.push({ a: shift + i * pitch, b: r * rowPitch });
    }
  }
  return out;
}

// Anordnung mit den meisten Stickern; rotated = Sticker um 90 Grad im Uhrzeigersinn.
export function sheetLayout(w, h, { round = false, spacing = "normal" } = {}) {
  const { margin, gap } = SPACINGS[spacing];
  const availW = A4_MM.width - 2 * margin;
  const availH = A4_MM.height - 2 * margin;
  const candidates = [
    { rotated: false, cells: grid(availW, availH, w, h, gap) },
    { rotated: true, cells: grid(availW, availH, h, w, gap) },
  ];
  if (round) {
    candidates.push(
      { rotated: false, cells: honeycomb(availW, availH, w, gap).map((p) => ({ x: p.a, y: p.b })) },
      { rotated: false, cells: honeycomb(availH, availW, w, gap).map((p) => ({ x: p.b, y: p.a })) },
    );
  }
  const best = candidates.reduce((a, b) => (b.cells.length > a.cells.length ? b : a));
  if (!best.cells.length) return { ...best, round };
  const [cw, ch] = best.rotated ? [h, w] : [w, h];
  const dx = (A4_MM.width - Math.max(...best.cells.map((p) => p.x)) - cw) / 2;
  const dy = (A4_MM.height - Math.max(...best.cells.map((p) => p.y)) - ch) / 2;
  return { ...best, round, cells: best.cells.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
}

function placeRings(rings, h, cell, rotated) {
  return rings.map((ring) =>
    ring.map((p) =>
      rotated
        ? { x: cell.x + h - p.y, y: cell.y + p.x }
        : { x: cell.x + p.x, y: cell.y + p.y },
    ),
  );
}

// Schneideprogramme stolpern ueber <use>, verschachtelte <svg> und transform,
// deshalb stehen alle Pfade mit absoluten mm-Koordinaten in der Datei.
export function cutSvg(width, height, ringSets) {
  const f = (n) => n.toFixed(3);
  const paths = ringSets.map((rings) => {
    const d = rings
      .map((ring) => `M${ring.map((p) => `${f(p.x)},${f(p.y)}`).join(" L")} Z`)
      .join(" ");
    return `<path d="${d}" fill="none" stroke="#000000" stroke-width="${CUT_MM}"/>`;
  });
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<svg xmlns="http://www.w3.org/2000/svg" width="${f(width)}mm" height="${f(height)}mm" ` +
    `viewBox="0 0 ${f(width)} ${f(height)}">\n${paths.join("\n")}\n</svg>\n`
  );
}

export function sheetCutSvg(rings, h, layout) {
  return cutSvg(
    A4_MM.width,
    A4_MM.height,
    layout.cells.map((cell) => placeRings(rings, h, cell, layout.rotated)),
  );
}

// Das Bild ist ringsum um `bleed` groesser als der Sticker.
export function sheetContent(rings, w, h, bleed, layout, printLine = true) {
  const f = (mm) => (mm * PT_PER_MM).toFixed(3);
  const up = (y) => A4_MM.height - y; // PDF zaehlt y von unten
  const bw = w + 2 * bleed;
  const bh = h + 2 * bleed;
  const polygon = (ring) =>
    ring.map((p, i) => `${f(p.x)} ${f(up(p.y))} ${i ? "l" : "m"}`).join(" ");
  const images = [];
  const lines = [`${CONTOUR_GRAY} G ${f(CONTOUR_MM)} w 1 j`];
  for (const cell of layout.cells) {
    const x = cell.x - bleed;
    const y = cell.y - bleed;
    const matrix = layout.rotated
      ? `0 ${f(-bw)} ${f(bh)} 0 ${f(x)} ${f(up(y))}`
      : `${f(bw)} 0 0 ${f(bh)} ${f(x)} ${f(up(y + bh))}`;
    // Versetzte Kreise liegen so eng, dass sich die rechteckigen Bilder ueberlappen.
    const clip = layout.round
      ? `${polygon(circle(cell.x + w / 2, cell.y + h / 2, w / 2 + bleed))} h W n `
      : "";
    images.push(`q ${clip}${matrix} cm /Im1 Do Q`);
    for (const ring of placeRings(rings, h, cell, layout.rotated)) {
      lines.push(`${polygon(ring)} s`);
    }
  }
  // Linien nach allen Bildern, damit kein Beschnitt eine Nachbarkontur verdeckt.
  return [...images, ...(printLine ? lines : [])].join("\n");
}

const encoder = new TextEncoder();

export function buildPdf({ image, content }) {
  const pageW = (A4_MM.width * PT_PER_MM).toFixed(2);
  const pageH = (A4_MM.height * PT_PER_MM).toFixed(2);
  const contentBytes = encoder.encode(content);
  const objects = [
    { dict: "<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>" },
    { dict: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
    {
      dict:
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] ` +
        "/Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>",
    },
    {
      dict:
        `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} ` +
        "/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode " +
        `/Length ${image.data.length} >>`,
      stream: image.data,
    },
    { dict: `<< /Length ${contentBytes.length} >>`, stream: contentBytes },
  ];

  const parts = [];
  let offset = 0;
  const push = (chunk) => {
    const bytes = typeof chunk === "string" ? encoder.encode(chunk) : chunk;
    parts.push(bytes);
    offset += bytes.length;
  };
  push("%PDF-1.4\n");
  // Binaer-Kommentar: signalisiert Werkzeugen 8-Bit-Daten.
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const xref = objects.map((obj, i) => {
    const start = offset;
    push(`${i + 1} 0 obj\n${obj.dict}\n`);
    if (obj.stream) {
      push("stream\n");
      push(obj.stream);
      push("\nendstream\n");
    }
    push("endobj\n");
    return start;
  });
  const xrefStart = offset;
  const size = objects.length + 1;
  push(
    `xref\n0 ${size}\n0000000000 65535 f \n` +
      xref.map((pos) => `${String(pos).padStart(10, "0")} 00000 n \n`).join("") +
      `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`,
  );
  return new Blob(parts, { type: "application/pdf" });
}

// Auf Weiss legen, Alphakanal verwerfen, zlib-komprimieren (FlateDecode).
export async function canvasToFlateRgb(canvasEl) {
  const { width, height } = canvasEl;
  const rgba = canvasEl.getContext("2d").getImageData(0, 0, width, height).data;
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    const a = rgba[i + 3] / 255;
    for (let c = 0; c < 3; c++) rgb[j + c] = Math.round(rgba[i + c] * a + 255 * (1 - a));
  }
  const stream = new Blob([rgb]).stream().pipeThrough(new CompressionStream("deflate"));
  return { width, height, data: new Uint8Array(await new Response(stream).arrayBuffer()) };
}
