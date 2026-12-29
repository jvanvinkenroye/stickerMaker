import { ringsBounds } from "./contour.js";
import { chooseCrop } from "./crop.js";
import { CURVE_DEFAULTS } from "./curved-text.js";
import { CUTOUT_DEFAULT_LEVEL, cutout, hasWhiteBorder, suggestMode } from "./cutout.js";
import { CANVAS_PX, StickerEditor } from "./editor.js";
import {
  exportContour, exportPng, exportSheetCut, exportSheetPdf, layoutFor,
} from "./export.js";
import { buildSticker, renderSticker, ringsPath } from "./sticker.js";

const { FabricImage, IText } = window.fabric;

const $ = (id) => document.getElementById(id);
const MAX_IMAGE_PX = 2400; // genuegt fuer 200 mm bei 300 dpi
const MAX_ORIGINAL_AREA = 16e6; // groessere Canvas-Flaechen lehnt iOS ab
const MIN_DPI = 200;
const PREVIEW_PX = 480;
const EXPORT_BUTTONS = ["download-pdf", "download-cut", "download-png", "download-contour"];

const editor = new StickerEditor($("editor"));
window.stickerEditor = editor; // fuer Debugging und Browser-Tests

const checked = (name) => document.querySelector(`input[name="${name}"]:checked`).value;
const formatMm = (mm) => mm.toLocaleString("de-DE", { maximumFractionDigits: 1 });

// --- Sticker, Vorschau, Infos ----------------------------------------------

let sticker = null;
let notice = ""; // Hinweis zum zuletzt geladenen Bild

const stickerOptions = () => ({
  shape: checked("shape"),
  widthMm: $("width").valueAsNumber,
  marginMm: Number($("margin").value),
  bridgeMm: Number($("bridge").value),
  radiusMm: Number($("radius").value),
  crop: $("crop").checked,
  fill: $("fill").value,
});

const sheetOptions = () => ({
  spacing: $("spacing").value,
  marks: $("marks").checked,
  printLine: $("print-line").checked,
  redCut: $("red-cut").checked,
});

// Druckaufloesung des am staerksten vergroesserten Bildes.
function imageDpi() {
  const scales = editor.contentObjects().filter((o) => o.source).map((o) => o.scaleX);
  return (sticker.pxPerMm * 25.4) / Math.max(...scales, 1e-9);
}

function status() {
  if (!editor.contentObjects().length) return "Bild oder Text hinzufügen, die Kontur entsteht von selbst.";
  const { widthMm, marginMm } = stickerOptions();
  if (!(widthMm - 2 * marginMm >= 5)) return "Die Breite ist zu klein für diesen Rand.";
  if (!sticker) return "Kein schneidbares Motiv gefunden. Freistellen prüfen oder Breite erhöhen.";
  if (!layoutFor(sticker, sheetOptions()).cells.length) return "Der Sticker passt nicht auf A4.";
  if (sticker.rings.length > 1) {
    return `Die Kontur zerfällt in ${sticker.rings.length} Teile. „Lücken schließen“ erhöhen, um sie zu verbinden.`;
  }
  const dpi = imageDpi();
  if (dpi < MIN_DPI) {
    return `Das Bild hat bei dieser Größe nur ${Math.round(dpi)} dpi und wird unscharf. Kleiner drucken oder größeren Ausschnitt wählen.`;
  }
  return notice;
}

function refresh() {
  sticker = buildSticker(editor, stickerOptions());
  const path = sticker ? ringsPath(sticker.rings) : "";
  $("contour-fill").setAttribute("d", path);
  $("contour-line").setAttribute("d", path);
  $("contour-fill").setAttribute("fill", $("fill").value);

  const count = sticker ? layoutFor(sticker, sheetOptions()).cells.length : 0;
  $("status").textContent = status();
  $("size-info").textContent = sticker
    ? `${formatMm(sticker.widthMm)} × ${formatMm(sticker.heightMm)} mm`
    : "";
  $("sheet-info").textContent = count ? `${count} Sticker pro A4-Bogen` : "";
  $("preview").hidden = !sticker;
  if (sticker) {
    const longest = Math.max(sticker.widthMm, sticker.heightMm);
    const el = renderSticker(editor, sticker, { dpi: (PREVIEW_PX * 25.4) / longest });
    $("preview").src = el.toDataURL("image/png");
  }
  for (const id of EXPORT_BUTTONS) $(id).disabled = !sticker;
  for (const id of ["download-pdf", "download-cut"]) $(id).disabled = !count;
}

let timer = 0;
function scheduleRefresh() {
  clearTimeout(timer);
  timer = setTimeout(refresh, 80);
}
editor.onChange(scheduleRefresh);

function showShapeControls() {
  const shape = checked("shape");
  for (const el of document.querySelectorAll("[data-shape]")) {
    el.hidden = el.dataset.shape !== shape;
  }
}

function showValues() {
  for (const id of ["margin", "bridge", "radius"]) {
    $(`${id}-value`).textContent = `${formatMm(Number($(id).value))} mm`;
  }
}

$("sticker-options").addEventListener("input", () => {
  notice = "";
  showShapeControls();
  showValues();
  scheduleRefresh();
});

for (const id of ["spacing", "marks"]) $(id).addEventListener("change", scheduleRefresh);

// --- Bild ------------------------------------------------------------------

function newCanvas(width, height) {
  const el = document.createElement("canvas");
  el.width = Math.max(1, Math.round(width));
  el.height = Math.max(1, Math.round(height));
  const ctx = el.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  return { el, ctx };
}

// Original in voller Aufloesung, damit auch kleine Ausschnitte scharf bleiben.
async function readImage(file) {
  // Blob-URL statt Server-Upload: das Bild verlaesst den Browser nie.
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    // SVGs ohne feste Groesse melden 0; Vektoren immer gross rastern.
    const w = img.naturalWidth || 1000;
    const h = img.naturalHeight || 1000;
    const limit = Math.sqrt(MAX_ORIGINAL_AREA / (w * h));
    const scale = file.type === "image/svg+xml" ? limit : Math.min(1, limit);
    const { el, ctx } = newCanvas(w * scale, h * scale);
    ctx.drawImage(img, 0, 0, el.width, el.height);
    return el;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Pixel des Ausschnitts (Rechteck um das Polygon), Grundlage fuers Freistellen.
function cropPixels(original, crop) {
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

function renderCutout({ pixels, polygon }, { mode, level }) {
  const { data, width, height } = cutout(pixels, mode, level);
  const { el, ctx } = newCanvas(width, height);
  ctx.putImageData(new ImageData(data, width, height), 0, 0);
  if (polygon) {
    ctx.globalCompositeOperation = "destination-in";
    ctx.fill(new Path2D(ringsPath([polygon])));
  }
  return el;
}

// Bringt das Motiv seinen weissen Rand schon mit, waere ein zweiter zu viel.
let marginBefore = null;
function adaptMargin(el) {
  notice = "";
  const pixels = el.getContext("2d").getImageData(0, 0, el.width, el.height);
  if (hasWhiteBorder(pixels)) {
    if ($("margin").value !== "0") marginBefore = $("margin").value;
    $("margin").value = "0";
    notice = "Das Bild hat schon einen weißen Rand, deshalb steht „Rand“ auf 0.";
  } else if (marginBefore !== null) {
    $("margin").value = marginBefore;
    marginBefore = null;
  }
  showValues();
}

async function loadFile(file) {
  if (!file?.type.startsWith("image/")) return;
  let original;
  try {
    original = await readImage(file);
  } catch {
    $("status").textContent = `„${file.name}“ lässt sich in diesem Browser nicht öffnen.`;
    return;
  }
  const source = cropPixels(original, null);
  const cutoutSettings = { mode: suggestMode(source.pixels), level: CUTOUT_DEFAULT_LEVEL };
  const el = renderCutout(source, cutoutSettings);
  if (!editor.contentObjects().length) adaptMargin(el);
  const img = editor.addImage(el);
  Object.assign(img, { original, crop: null, source, cutoutSettings });
  if (!$("name").value) $("name").value = file.name.replace(/\.[^.]+$/, "");
  syncImageControls();
}

$("choose-crop").addEventListener("click", async () => {
  const img = targetImage();
  if (!img) return;
  const crop = await chooseCrop(img.original, img.crop);
  if (crop === undefined) return;
  const source = cropPixels(img.original, crop);
  // Am neuen Rand kann etwas anderes liegen als am Bildrand.
  const cutoutSettings = { ...img.cutoutSettings, mode: suggestMode(source.pixels) };
  Object.assign(img, { crop, source, cutoutSettings });
  const el = renderCutout(source, cutoutSettings);
  if (editor.contentObjects().length === 1) adaptMargin(el);
  editor.replaceImageElement(img, el);
  editor.setImageScale(img, editor.fitScale(img));
});

$("upload").addEventListener("change", (e) => {
  loadFile(e.target.files[0]);
  e.target.value = "";
});

for (const target of [$("dropzone"), $("stage")]) {
  target.addEventListener("dragover", (e) => {
    e.preventDefault();
    target.classList.add("dragging");
  });
  target.addEventListener("dragleave", () => target.classList.remove("dragging"));
  target.addEventListener("drop", (e) => {
    e.preventDefault();
    target.classList.remove("dragging");
    loadFile(e.dataTransfer.files[0]);
  });
}

// Ausgewaehltes Bild, sonst das oberste: so wirken die Regler auch ohne Auswahl.
function targetImage() {
  const obj = editor.canvas.getActiveObject();
  if (obj instanceof FabricImage) return obj;
  return editor.contentObjects().findLast((o) => o instanceof FabricImage) ?? null;
}

function syncImageControls() {
  const img = targetImage();
  for (const id of ["choose-crop", "image-scale", "cutout-mode", "cutout-level"]) $(id).disabled = !img;
  if (!img?.cutoutSettings) return;
  const { mode, level } = img.cutoutSettings;
  $("cutout-mode").value = mode;
  $("cutout-level").value = String(level);
  $("cutout-level").disabled = mode === "none";
  const pct = Math.round((img.scaleX / editor.fitScale(img)) * 100);
  $("image-scale").value = String(pct);
  $("image-scale-value").textContent = `${pct} %`;
}
editor.onChange(syncImageControls);

let cutoutTimer = 0;
function applyCutout() {
  const img = targetImage();
  if (!img) return;
  img.cutoutSettings = { mode: $("cutout-mode").value, level: Number($("cutout-level").value) };
  clearTimeout(cutoutTimer);
  cutoutTimer = setTimeout(() => {
    const { mode, level } = img.cutoutSettings;
    editor.replaceImageElement(img, renderCutout(img.source, { mode, level }));
  }, 60);
}
$("cutout-level").addEventListener("input", applyCutout);
$("cutout-mode").addEventListener("change", () => {
  // Der fotografierte Sticker bringt seinen weissen Rand schon mit.
  if ($("cutout-mode").value === "border") {
    $("margin").value = "0";
    showValues();
  }
  applyCutout();
});

$("image-scale").addEventListener("input", (e) => {
  const img = targetImage();
  if (img) editor.setImageScale(img, (editor.fitScale(img) * Number(e.target.value)) / 100);
});
$("rotate").addEventListener("click", () => editor.rotateActive(90));

// --- Text ------------------------------------------------------------------

const textStyle = () => ({
  fontFamily: $("font").value,
  fill: $("text-color").value,
  fontSize: Number($("text-size").value),
});

const curveSettings = () => ({
  side: checked("text-shape"),
  radiusPct: Number($("curve-radius").value),
  offsetDeg: Number($("curve-offset").value),
  spacing: Number($("curve-spacing").value),
});

function showCurveControls() {
  $("curve-controls").hidden = checked("text-shape") === "straight";
}

$("add-text").addEventListener("click", () => {
  const text = $("text-value").value.trim() || "Text";
  if (checked("text-shape") === "straight") editor.addText(text, textStyle());
  else editor.addCurvedText({ ...CURVE_DEFAULTS, text, ...textStyle(), ...curveSettings() });
});

function activeText() {
  const obj = editor.canvas.getActiveObject();
  return obj instanceof IText || StickerEditor.isCurved(obj) ? obj : null;
}

// Aenderungen an den Textfeldern wirken direkt auf den ausgewaehlten Text.
function applyToActiveText(props) {
  const t = activeText();
  if (!t) return;
  if (StickerEditor.isCurved(t)) {
    editor.updateCurvedText(t, props);
    return;
  }
  t.set(props);
  t.setCoords();
  editor.canvas.requestRenderAll();
  editor.emitChange();
}

$("text-value").addEventListener("input", (e) => {
  if (e.target.value.trim()) applyToActiveText({ text: e.target.value });
});
$("font").addEventListener("change", (e) => applyToActiveText({ fontFamily: e.target.value }));
$("text-color").addEventListener("input", (e) => applyToActiveText({ fill: e.target.value }));
$("text-size").addEventListener("input", (e) => applyToActiveText({ fontSize: Number(e.target.value) }));
for (const [id, key] of [
  ["curve-radius", "radiusPct"], ["curve-offset", "offsetDeg"], ["curve-spacing", "spacing"],
]) {
  $(id).addEventListener("input", (e) => {
    if (StickerEditor.isCurved(activeText())) applyToActiveText({ [key]: Number(e.target.value) });
  });
}

// Formwechsel wandelt den ausgewaehlten Text direkt um.
for (const radio of document.querySelectorAll('input[name="text-shape"]')) {
  radio.addEventListener("change", () => {
    showCurveControls();
    const t = activeText();
    if (!t) return;
    const side = checked("text-shape");
    const curved = StickerEditor.isCurved(t);
    if (side === "straight") {
      if (curved) editor.convertText(t, null);
    } else if (curved) {
      editor.updateCurvedText(t, { side });
    } else {
      editor.convertText(t, curveSettings());
    }
  });
}

function syncTextControls() {
  const t = activeText();
  if (!t) return;
  const curved = t.curvedText;
  const props = curved ?? t;
  if (document.activeElement !== $("text-value")) $("text-value").value = props.text;
  $("font").value = props.fontFamily;
  $("text-color").value = props.fill;
  $("text-size").value = Math.round(props.fontSize);
  document.querySelector(
    `input[name="text-shape"][value="${curved ? curved.side : "straight"}"]`,
  ).checked = true;
  if (curved) {
    $("curve-radius").value = curved.radiusPct;
    $("curve-offset").value = curved.offsetDeg;
    $("curve-spacing").value = curved.spacing;
  }
  showCurveControls();
}
for (const name of ["selection:created", "selection:updated", "text:changed"]) {
  editor.canvas.on(name, () => {
    syncTextControls();
    syncImageControls();
  });
}

// --- Auswahl ---------------------------------------------------------------

$("forward").addEventListener("click", () => editor.moveActive(1));
$("backward").addEventListener("click", () => editor.moveActive(-1));
$("delete").addEventListener("click", () => editor.removeActive());
$("clear").addEventListener("click", () => {
  editor.clear();
  notice = "";
  $("name").value = "";
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Delete" && e.key !== "Backspace") return;
  if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
  if (activeText()?.isEditing) return;
  e.preventDefault();
  editor.removeActive();
});

// --- Export ----------------------------------------------------------------

const fileName = () => $("name").value.trim().replace(/[^\p{L}\p{N}_-]+/gu, "_") || "sticker";

function onExport(id, run) {
  $(id).addEventListener("click", async () => {
    clearTimeout(timer);
    refresh(); // nie einen Stand exportieren, der noch auf die Verzoegerung wartet
    if (!sticker || $(id).disabled) return;
    try {
      await run(sticker, fileName());
    } catch (err) {
      console.error(err);
      $("status").textContent = "Der Export ist fehlgeschlagen.";
    }
  });
}
onExport("download-pdf", (s, name) => exportSheetPdf(editor, s, sheetOptions(), name));
onExport("download-cut", (s, name) => exportSheetCut(s, sheetOptions(), name));
onExport("download-png", (s, name) => exportPng(editor, s, name));
onExport("download-contour", (s, name) => exportContour(s, sheetOptions(), name));

// --- Responsives Canvas ----------------------------------------------------

function fitCanvas() {
  const px = Math.max(240, Math.min(CANVAS_PX, $("stage").clientWidth - 32));
  const wrap = $("canvas-wrap");
  wrap.style.width = wrap.style.height = `${px}px`;
  editor.fitTo(px);
}
new ResizeObserver(fitCanvas).observe($("stage"));

showShapeControls();
showCurveControls();
showValues();
fitCanvas();
syncImageControls();
refresh();
