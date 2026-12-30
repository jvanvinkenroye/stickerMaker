import {
  buildPdf, canvasToFlateRgb, cutPdf, cutSvg, sheetContent, sheetCutPdf, sheetCutSvg, sheetLayout,
} from "./sheet.js";
import { BLEED_MM, renderSticker } from "./sticker.js";

export const EXPORT_DPI = 300;

const baseName = (name, sticker) => `${name}_${Math.round(sticker.widthMm)}mm`;

export function layoutFor(sticker, { spacing, marks }) {
  return sheetLayout(sticker.widthMm, sticker.heightMm, {
    round: sticker.shape === "circle",
    spacing,
    marks,
  });
}

export async function exportPng(editor, sticker, name) {
  const el = renderSticker(editor, sticker, { dpi: EXPORT_DPI });
  const blob = await new Promise((resolve) => el.toBlob(resolve, "image/png"));
  download(await setPngDpi(blob, EXPORT_DPI), `${baseName(name, sticker)}_sticker.png`);
}

// Schnittdateien gibt es als "svg" oder "pdf" mit denselben Linien.
export function exportContour(sticker, { redCut }, name, format) {
  const args = [sticker.widthMm, sticker.heightMm, [sticker.ringsMm], { redCut }];
  download(
    format === "pdf" ? cutPdf(...args) : svgBlob(cutSvg(...args)),
    `${baseName(name, sticker)}_kontur.${format}`,
  );
}

export async function exportSheetPdf(editor, sticker, sheet, name) {
  const el = renderSticker(editor, sticker, { dpi: EXPORT_DPI, bleedMm: BLEED_MM });
  const content = sheetContent(
    sticker.ringsMm, sticker.widthMm, sticker.heightMm, BLEED_MM, layoutFor(sticker, sheet),
    sheet.printLine,
  );
  const image = await canvasToFlateRgb(el);
  download(buildPdf({ image, content }), `a4_${baseName(name, sticker)}_druck.pdf`);
}

export function exportSheetCut(sticker, sheet, name, format) {
  const args = [sticker.ringsMm, sticker.heightMm, layoutFor(sticker, sheet), sheet.redCut];
  download(
    format === "pdf" ? sheetCutPdf(...args) : svgBlob(sheetCutSvg(...args)),
    `a4_${baseName(name, sticker)}_schnitt.${format}`,
  );
}

const svgBlob = (text) => new Blob([text], { type: "image/svg+xml" });

export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Browser schreiben keine Aufloesung ins PNG; ohne pHYs-Chunk nehmen Druckprogramme
// meist 72 dpi an und der Sticker kaeme viel zu gross aus dem Drucker.
async function setPngDpi(blob, dpi) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const ihdrEnd = 8 + 4 + 4 + 13 + 4; // Signatur + IHDR (Laenge, Typ, Daten, CRC)
  const pxPerMeter = Math.round(dpi / 0.0254);

  const chunk = new Uint8Array(4 + 4 + 9 + 4);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4); // "pHYs"
  view.setUint32(8, pxPerMeter);
  view.setUint32(12, pxPerMeter);
  chunk[16] = 1; // Einheit: Meter
  view.setUint32(17, crc32(chunk.subarray(4, 17)));

  const out = new Uint8Array(bytes.length + chunk.length);
  out.set(bytes.subarray(0, ihdrEnd), 0);
  out.set(chunk, ihdrEnd);
  out.set(bytes.subarray(ihdrEnd), ihdrEnd + chunk.length);
  return new Blob([out], { type: "image/png" });
}

let crcTable = null;
function crc32(data) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const b of data) crc = crcTable[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
