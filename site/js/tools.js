import { chooseCrop } from "./crop.js";
import { CURVE_DEFAULTS } from "./curved-text.js";
import { CUTOUT_DEFAULT_LEVEL, hasWhiteBorder, suggestMode } from "./cutout.js";
import { CANVAS_PX, StickerEditor } from "./editor.js";
import {
  download, exportContour, exportPng, exportSheetCut, exportSheetPdf, layoutFor,
} from "./export.js";
import { cropPixels, readImage, renderCutout } from "./image.js";
import { History, fromProjectFile, restore, snapshot, snapshotKey, toProjectFile } from "./project.js";
import { buildSticker, renderSticker, ringsPath } from "./sticker.js";

const { FabricImage, IText } = window.fabric;

const $ = (id) => document.getElementById(id);
const MIN_DPI = 200;
const PREVIEW_PX = 480;
const SHEET_BUTTONS = ["download-pdf", "download-cut", "download-cut-pdf"];
const SINGLE_BUTTONS = ["download-png", "download-contour", "download-contour-pdf"];

const editor = new StickerEditor($("editor"));
window.stickerEditor = editor; // fuer Debugging und Browser-Tests

const checked = (name) => document.querySelector(`input[name="${name}"]:checked`).value;
const formatMm = (mm) => mm.toLocaleString("de-DE", { maximumFractionDigits: 1 });

// --- Sticker, Vorschau, Infos ----------------------------------------------

let sticker = null;
let notice = ""; // Hinweis zum zuletzt geladenen Bild
let failure = ""; // Fehlermeldung, gilt bis zur naechsten Aenderung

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
  if (failure) return failure;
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
  for (const id of SINGLE_BUTTONS) $(id).disabled = !sticker;
  for (const id of SHEET_BUTTONS) $(id).disabled = !count;
}

function fail(message) {
  failure = message;
  $("status").textContent = status();
}

let timer = 0;
function scheduleRefresh() {
  failure = "";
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

$("sticker-options").addEventListener("input", (e) => {
  if (e.target.id === "margin") marginBefore = null; // von Hand gesetzt gilt
  notice = "";
  showShapeControls();
  showValues();
  scheduleRefresh();
});

for (const id of ["spacing", "marks"]) $(id).addEventListener("change", scheduleRefresh);

// --- Bild ------------------------------------------------------------------

// Bringt das Motiv seinen weissen Rand schon mit, waere ein zweiter zu viel.
// marginBefore merkt sich den Wert, den die Automatik ueberschrieben hat.
let marginBefore = null;
function dropMargin() {
  if ($("margin").value !== "0") marginBefore = $("margin").value;
  $("margin").value = "0";
  showValues();
}
function restoreMargin() {
  if (marginBefore === null) return;
  $("margin").value = marginBefore;
  marginBefore = null;
  showValues();
}
function adaptMargin(el) {
  notice = "";
  const pixels = el.getContext("2d").getImageData(0, 0, el.width, el.height);
  if (hasWhiteBorder(pixels)) {
    dropMargin();
    notice = "Das Bild hat schon einen weißen Rand, deshalb steht „Rand“ auf 0.";
  } else {
    restoreMargin();
  }
}

async function loadFile(file) {
  if (file?.name.endsWith(".json")) {
    await openProject(file);
    return;
  }
  if (!file?.type.startsWith("image/")) return;
  let original;
  try {
    original = await readImage(file);
  } catch {
    fail(`„${file.name}“ lässt sich in diesem Browser nicht öffnen.`);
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
  // Am neuen Rand kann etwas anderes liegen als am Bildrand; eine eigene Wahl bleibt.
  const cutoutSettings = { ...img.cutoutSettings };
  if (!cutoutSettings.manual) cutoutSettings.mode = suggestMode(source.pixels);
  const share = img.scaleX / editor.fitScale(img);
  Object.assign(img, { crop, source, cutoutSettings });
  const el = renderCutout(source, cutoutSettings);
  if (editor.contentObjects().length === 1) adaptMargin(el);
  editor.replaceImageElement(img, el);
  editor.setImageScale(img, editor.fitScale(img) * share);
});

$("upload").addEventListener("change", (e) => {
  loadFile(e.target.files[0]);
  e.target.value = "";
});

// Ablegen geht im ganzen Fenster: daneben geworfen, wuerde der Browser das Bild
// sonst statt der App oeffnen.
const dropTargets = [$("dropzone"), $("stage")];
const showDragging = (on) => dropTargets.forEach((el) => el.classList.toggle("dragging", on));
const hasFiles = (e) => e.dataTransfer?.types.includes("Files");
document.addEventListener("dragover", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  showDragging(!$("crop-dialog").open);
});
document.addEventListener("dragleave", (e) => {
  if (!e.relatedTarget) showDragging(false);
});
document.addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  showDragging(false);
  if (!$("crop-dialog").open) loadFile(e.dataTransfer.files[0]);
});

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
  img.cutoutSettings = {
    ...img.cutoutSettings, mode: $("cutout-mode").value, level: Number($("cutout-level").value),
  };
  img.cutoutPending = true;
  clearTimeout(cutoutTimer);
  cutoutTimer = setTimeout(() => {
    img.cutoutPending = false;
    editor.replaceImageElement(img, renderCutout(img.source, img.cutoutSettings));
  }, 60);
}
$("cutout-level").addEventListener("input", applyCutout);
$("cutout-mode").addEventListener("change", () => {
  const img = targetImage();
  // Der fotografierte Sticker bringt seinen weissen Rand schon mit.
  if ($("cutout-mode").value === "border") dropMargin();
  else if (img?.cutoutSettings.mode === "border") restoreMargin();
  if (img) img.cutoutSettings = { ...img.cutoutSettings, manual: true };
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
  outline: Number($("outline").value),
  outlineColor: $("outline-color").value,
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
  editor.styleText(t, props);
}

$("text-value").addEventListener("input", (e) => {
  if (e.target.value.trim()) applyToActiveText({ text: e.target.value });
});
$("font").addEventListener("change", (e) => applyToActiveText({ fontFamily: e.target.value }));
$("text-color").addEventListener("input", (e) => applyToActiveText({ fill: e.target.value }));
$("text-size").addEventListener("input", (e) => applyToActiveText({ fontSize: Number(e.target.value) }));
$("outline").addEventListener("input", (e) => applyToActiveText({
  outline: Number(e.target.value), outlineColor: $("outline-color").value,
}));
$("outline-color").addEventListener("input", (e) => applyToActiveText({ outlineColor: e.target.value }));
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
  $("outline").value = props.outline ?? 0;
  if (props.outlineColor) $("outline-color").value = props.outlineColor;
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
  restoreMargin();
  notice = "";
  $("name").value = "";
});

// --- Rueckgaengig, Projektdatei --------------------------------------------

const history = new History(editor);
let savedKey = "";
let historyTimer = 0;
let pointerDown = false;

function syncHistory() {
  $("undo").disabled = !history.can(-1);
  $("redo").disabled = !history.can(1);
}

// Erst nach einer Pause festhalten: eine Ziehbewegung ist ein Schritt.
function scheduleRecord() {
  clearTimeout(historyTimer);
  historyTimer = setTimeout(() => {
    if (pointerDown || activeText()?.isEditing) return scheduleRecord();
    history.record();
    syncHistory();
  }, 300);
}
editor.onChange(scheduleRecord);
// Vor jeder Schaltflaeche sofort, sonst verschmelzen schnelle Aktionen zu einem Schritt.
document.addEventListener("click", (e) => {
  if (e.target.closest("button")) history.record();
}, true);
window.addEventListener("pointerdown", () => { pointerDown = true; }, true);
for (const name of ["pointerup", "pointercancel"]) {
  window.addEventListener(name, () => { pointerDown = false; }, true);
}

function travel(step) {
  if (activeText()?.isEditing) activeText().exitEditing();
  notice = "";
  history.go(step);
  clearTimeout(historyTimer);
  syncHistory();
  syncImageControls();
  scheduleRefresh();
}
$("undo").addEventListener("click", () => travel(-1));
$("redo").addEventListener("click", () => travel(1));

const VALUE_IDS = ["name", "width", "margin", "bridge", "radius", "fill", "spacing"];
const CHECK_IDS = ["crop", "print-line", "marks", "red-cut"];

const readSettings = () => ({
  shape: checked("shape"),
  ...Object.fromEntries(VALUE_IDS.map((id) => [id, $(id).value])),
  ...Object.fromEntries(CHECK_IDS.map((id) => [id, $(id).checked])),
});

function applySettings(settings) {
  for (const id of VALUE_IDS) if (typeof settings[id] === "string") $(id).value = settings[id];
  for (const id of CHECK_IDS) if (typeof settings[id] === "boolean") $(id).checked = settings[id];
  for (const r of document.querySelectorAll('input[name="shape"]')) {
    if (r.value === settings.shape) r.checked = true;
  }
  marginBefore = null;
  showShapeControls();
  showValues();
}

const projectKey = () => snapshotKey([snapshot(editor), readSettings()]);

$("save-project").addEventListener("click", async () => {
  const key = projectKey();
  try {
    download(await toProjectFile(snapshot(editor), readSettings()), `${fileName()}.sticker.json`);
    savedKey = key;
  } catch (err) {
    console.error(err);
    fail("Das Projekt konnte nicht gespeichert werden.");
  }
});

async function openProject(file) {
  try {
    const { settings, items } = await fromProjectFile(file);
    restore(editor, items);
    applySettings(settings);
    notice = "";
    savedKey = projectKey();
    syncImageControls();
    scheduleRefresh();
  } catch (err) {
    console.error(err);
    fail(`„${file.name}“ ist keine gültige Projektdatei.`);
  }
}
$("open-project").addEventListener("change", (e) => {
  openProject(e.target.files[0]);
  e.target.value = "";
});

window.addEventListener("beforeunload", (e) => {
  if (editor.contentObjects().length && projectKey() !== savedKey) e.preventDefault();
});

document.addEventListener("keydown", (e) => {
  if ($("crop-dialog").open || activeText()?.isEditing) return;
  const key = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (key === "z" || key === "y")) {
    // In Textfeldern gehoert die Tastenkombination dem Browser.
    if (document.activeElement?.matches("textarea, input:not([type]), input[type=number]")) return;
    e.preventDefault();
    travel(key === "y" || e.shiftKey ? 1 : -1);
    return;
  }
  if (e.key !== "Delete" && e.key !== "Backspace") return;
  if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
  e.preventDefault();
  history.record();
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
      fail("Der Export ist fehlgeschlagen.");
    }
  });
}
onExport("download-pdf", (s, name) => exportSheetPdf(editor, s, sheetOptions(), name));
onExport("download-cut", (s, name) => exportSheetCut(s, sheetOptions(), name, "svg"));
onExport("download-cut-pdf", (s, name) => exportSheetCut(s, sheetOptions(), name, "pdf"));
onExport("download-png", (s, name) => exportPng(editor, s, name));
onExport("download-contour", (s, name) => exportContour(s, sheetOptions(), name, "svg"));
onExport("download-contour-pdf", (s, name) => exportContour(s, sheetOptions(), name, "pdf"));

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
syncHistory();
refresh();

// Fabric zeichnet auf ein Canvas und wartet nicht von selbst auf Webfonts.
const fonts = [...$("font").options].map((o) => o.value.split(",")[0]);
Promise.all(fonts.map((name) => document.fonts.load(`16px ${name}`, "Aą")))
  .catch((err) => console.error(err)) // dann bleibt es bei den Ersatzschriften
  .then(() => editor.refreshFonts());
