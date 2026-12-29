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

// Passermarken: Mittelpunkt 7 mm von den Blattkanten, 4 mm gross. Damit liegen sie
// ausserhalb des 5-mm-Randes, den viele Drucker nicht bedrucken.
const MARK_INSET = 7;
const MARK_R = 2;
const MARK_LINE_MM = 0.2;
const BLACK = { svg: "#000000", pdf: "0 0 0 RG" };
const RED = { svg: "#ff0000", pdf: "1 0 0 RG" };
const BLUE = { svg: "#0000ff", pdf: "0 0 1 RG" };
const MARK_CLEARANCE = 1.5;
const MARK_ZONE = MARK_INSET + MARK_R + MARK_CLEARANCE;

// Je Marke ein Fadenkreuz mit Kreis; oben links ein Quadrat, damit ein um
// 180 Grad gedrehtes Blatt auffaellt. Offene Linienzuege in mm.
export function registrationMarks() {
  const right = A4_MM.width - MARK_INSET;
  const bottom = A4_MM.height - MARK_INSET;
  return [
    [MARK_INSET, MARK_INSET], [right, MARK_INSET], [right, bottom], [MARK_INSET, bottom],
  ].map(([x, y], i) => {
    const r = MARK_R * 0.6;
    const frame = i === 0
      ? [[-r, -r], [r, -r], [r, r], [-r, r]].map(([dx, dy]) => ({ x: x + dx, y: y + dy }))
      : circle(x, y, r).filter((_, n) => n % 5 === 0);
    return [
      [{ x: x - MARK_R, y }, { x: x + MARK_R, y }],
      [{ x, y: y - MARK_R }, { x, y: y + MARK_R }],
      [...frame, frame[0]],
    ];
  });
}

// Liegt ein Sticker in einer Ecke, die den Passermarken gehoert?
function coversMark({ x, y }, w, h, round) {
  const zoneX = Math.min(x, A4_MM.width - x - w);
  const zoneY = Math.min(y, A4_MM.height - y - h);
  if (zoneX >= MARK_ZONE - EPS || zoneY >= MARK_ZONE - EPS) return false;
  if (!round) return true;
  const r = w / 2;
  return Math.hypot(zoneX + r - MARK_ZONE, zoneY + r - MARK_ZONE) < r;
}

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
export function sheetLayout(w, h, { round = false, spacing = "normal", marks = false } = {}) {
  const { margin, gap } = SPACINGS[spacing];
  const layouts = [arrange(w, h, margin, margin, gap, round)];
  if (marks) {
    // Notfalls oben und unten oder links und rechts einen Streifen freilassen.
    const strip = Math.max(margin, MARK_ZONE);
    layouts.push(arrange(w, h, margin, strip, gap, round), arrange(w, h, strip, margin, gap, round));
  }
  const free = layouts.flat().filter(({ cells, rotated }) => {
    const [cw, ch] = rotated ? [h, w] : [w, h];
    return !marks || !cells.some((cell) => coversMark(cell, cw, ch, round));
  });
  const best = free.reduce((a, b) => (b.cells.length > a.cells.length ? b : a));
  return { ...best, round, marks };
}

// Alle Anordnungen fuer einen Druckbereich, jeweils auf dem Blatt zentriert.
function arrange(w, h, marginX, marginY, gap, round) {
  const availW = A4_MM.width - 2 * marginX;
  const availH = A4_MM.height - 2 * marginY;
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
  return candidates.map(({ rotated, cells }) => {
    const [cw, ch] = rotated ? [h, w] : [w, h];
    const dx = (A4_MM.width - Math.max(...cells.map((p) => p.x)) - cw) / 2;
    const dy = (A4_MM.height - Math.max(...cells.map((p) => p.y)) - ch) / 2;
    return { rotated, cells: cells.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
  });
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

// `redCut` zeichnet die Schnittlinien rot, wie es viele Lasercutter erwarten.
// Laserprogramme trennen nach Farbe, deshalb haben die Marken nie dieselbe.
const cutColors = (redCut) => (redCut ? { cut: RED, mark: BLUE } : { cut: BLACK, mark: RED });

// Schneideprogramme stolpern ueber <use>, verschachtelte <svg> und transform,
// deshalb stehen alle Pfade mit absoluten mm-Koordinaten in der Datei.
export function cutSvg(width, height, ringSets, { marks = [], redCut = false } = {}) {
  const colors = cutColors(redCut);
  const f = (n) => n.toFixed(3);
  const paths = ringSets.map((rings) => {
    const d = rings
      .map((ring) => `M${ring.map((p) => `${f(p.x)},${f(p.y)}`).join(" L")} Z`)
      .join(" ");
    return `<path d="${d}" fill="none" stroke="${colors.cut.svg}" stroke-width="${CUT_MM}"/>`;
  });
  // Eigene Farbe und id: so lassen sich die Marken im Schneideprogramm auswaehlen.
  marks.forEach((lines, i) => {
    const d = lines.map((l) => `M${l.map((p) => `${f(p.x)},${f(p.y)}`).join(" L")}`).join(" ");
    paths.push(
      `<path id="passermarke-${i + 1}" d="${d}" fill="none" stroke="${colors.mark.svg}" stroke-width="${MARK_LINE_MM}"/>`,
    );
  });
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<svg xmlns="http://www.w3.org/2000/svg" width="${f(width)}mm" height="${f(height)}mm" ` +
    `viewBox="0 0 ${f(width)} ${f(height)}">\n${paths.join("\n")}\n</svg>\n`
  );
}

const f3 = (mm) => (mm * PT_PER_MM).toFixed(3);

// Linienzug in PDF-Punkten; PDF zaehlt y von unten.
const pdfLine = (points, pageHeight) =>
  points.map((p, i) => `${f3(p.x)} ${f3(pageHeight - p.y)} ${i ? "l" : "m"}`).join(" ");

// Dieselben Linien wie cutSvg, als reine Vektorgrafik fuer Programme ohne SVG-Import.
export function cutPdf(width, height, ringSets, { marks = [], redCut = false } = {}) {
  const colors = cutColors(redCut);
  const lines = [`${colors.cut.pdf} ${f3(CUT_MM)} w 1 j`];
  // Ein Pfad je Sticker, damit seine Teile zusammenbleiben.
  for (const rings of ringSets) {
    lines.push(`${rings.map((ring) => `${pdfLine(ring, height)} h`).join(" ")} S`);
  }
  if (marks.length) lines.push(`${colors.mark.pdf} ${f3(MARK_LINE_MM)} w`);
  for (const mark of marks) lines.push(`${mark.map((l) => pdfLine(l, height)).join(" ")} S`);
  return buildPdf({ content: lines.join("\n"), width, height });
}

const sheetCutArgs = (rings, h, layout, redCut) => [
  A4_MM.width,
  A4_MM.height,
  layout.cells.map((cell) => placeRings(rings, h, cell, layout.rotated)),
  { marks: layout.marks ? registrationMarks() : [], redCut },
];

export const sheetCutSvg = (rings, h, layout, redCut = false) =>
  cutSvg(...sheetCutArgs(rings, h, layout, redCut));

export const sheetCutPdf = (rings, h, layout, redCut = false) =>
  cutPdf(...sheetCutArgs(rings, h, layout, redCut));

// Das Bild ist ringsum um `bleed` groesser als der Sticker.
export function sheetContent(rings, w, h, bleed, layout, printLine = true) {
  const f = f3;
  const up = (y) => A4_MM.height - y; // PDF zaehlt y von unten
  const bw = w + 2 * bleed;
  const bh = h + 2 * bleed;
  const polygon = (ring) => pdfLine(ring, A4_MM.height);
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
  const marks = layout.marks
    ? [`${RED.pdf} ${f(MARK_LINE_MM)} w`, ...registrationMarks().flat().map((l) => `${polygon(l)} S`)]
    : [];
  return [...images, ...(printLine ? lines : []), ...marks].join("\n");
}

const encoder = new TextEncoder();

// Eine Seite mit `content`; `image` ist darin als /Im1 ansprechbar.
export function buildPdf({ image, content, width = A4_MM.width, height = A4_MM.height }) {
  const resources = image ? "/XObject << /Im1 5 0 R >>" : "";
  const contentBytes = encoder.encode(content);
  const objects = [
    { dict: "<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>" },
    { dict: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
    {
      dict:
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f3(width)} ${f3(height)}] ` +
        `/Resources << ${resources} >> /Contents 4 0 R >>`,
    },
    { dict: `<< /Length ${contentBytes.length} >>`, stream: contentBytes },
  ];
  if (image) {
    objects.push({
      dict:
        `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} ` +
        "/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode " +
        `/Length ${image.data.length} >>`,
      stream: image.data,
    });
  }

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
