// Zustand der Arbeitsflaeche: Momentaufnahmen fuer Rueckgaengig und Projektdateien.
import { cropPixels, readImage, renderCutout } from "./image.js";

const { FabricImage, util } = window.fabric;
const FORMAT = "stickermaker";
const VERSION = 1;
const MAX_STEPS = 40;

// Lage auf der Flaeche, auch fuer Objekte innerhalb einer Mehrfachauswahl.
function placement(obj) {
  const m = util.qrDecompose(obj.calcTransformMatrix());
  return {
    left: m.translateX, top: m.translateY, angle: m.angle,
    scaleX: m.scaleX, scaleY: m.scaleY, skewX: m.skewX, skewY: m.skewY,
  };
}

function describe(obj) {
  if (obj.curvedText) return { kind: "curved", spec: { ...obj.curvedText } };
  if (obj instanceof FabricImage) {
    const { original, crop, cutoutSettings } = obj;
    return { kind: "image", original, crop, cutoutSettings: { ...cutoutSettings }, place: placement(obj) };
  }
  const { text, fontFamily, fill, fontSize, outline, outlineColor } = obj;
  const style = { fontFamily, fill, fontSize, outline, outlineColor };
  return { kind: "text", text, style, place: placement(obj) };
}

export const snapshot = (editor) => editor.contentObjects().map(describe);

const ids = new WeakMap();
let nextId = 1;

// Vergleichsschluessel; Originalbilder zaehlen ueber ihre Identitaet.
export function snapshotKey(items) {
  return JSON.stringify(items, (_, value) => {
    if (value instanceof HTMLCanvasElement) {
      if (!ids.has(value)) ids.set(value, nextId++);
      return `#${ids.get(value)}`;
    }
    return typeof value === "number" ? Math.round(value * 100) / 100 : value;
  });
}

const sameImage = (item, img) =>
  img.original === item.original && img.crop === item.crop &&
  JSON.stringify(img.cutoutSettings) === JSON.stringify(item.cutoutSettings);

function build(editor, item, live) {
  if (item.kind === "curved") return editor.buildCurved(item.spec);
  if (item.kind === "text") return editor.createText(item.text, item.style).set(item.place);
  // Freistellen dauert; unveraenderte Bilder behalten ihre Pixel.
  const known = live.find((o) => o instanceof FabricImage && !o.cutoutPending && sameImage(item, o));
  const source = known?.source ?? cropPixels(item.original, item.crop);
  const img = editor.createImage(known?.getElement() ?? renderCutout(source, item.cutoutSettings));
  const { original, crop, cutoutSettings } = item;
  Object.assign(img, { original, crop, source, cutoutSettings: { ...cutoutSettings } });
  return img.set(item.place);
}

export function restore(editor, items) {
  const live = editor.contentObjects();
  // Erst alles bauen: schlaegt etwas fehl, bleibt der alte Stand stehen.
  const objects = items.map((item) => build(editor, item, live)).filter(Boolean);
  editor.replaceAll(objects);
}

export class History {
  constructor(editor) {
    this.editor = editor;
    this.steps = [snapshot(editor)];
    this.index = 0;
    this.key = snapshotKey(this.steps[0]);
  }

  record() {
    const items = snapshot(this.editor);
    const key = snapshotKey(items);
    if (key === this.key) return;
    this.steps = [...this.steps.slice(0, this.index + 1), items].slice(-MAX_STEPS);
    this.index = this.steps.length - 1;
    this.key = key;
  }

  can(step) {
    return this.index + step in this.steps;
  }

  go(step) {
    this.record();
    if (!this.can(step)) return;
    this.index += step;
    restore(this.editor, this.steps[this.index]);
    this.key = snapshotKey(snapshot(this.editor));
  }
}

const dataUrl = (canvas) =>
  new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) return reject(new Error("Bild laesst sich nicht kodieren"));
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    }, "image/png");
  });

export async function toProjectFile(items, settings) {
  const originals = [...new Set(items.filter((i) => i.original).map((i) => i.original))];
  const objects = items.map((i) => (i.original ? { ...i, original: originals.indexOf(i.original) } : i));
  const images = await Promise.all(originals.map(dataUrl));
  const project = { format: FORMAT, version: VERSION, settings, images, objects };
  return new Blob([JSON.stringify(project)], { type: "application/json" });
}

export async function fromProjectFile(file) {
  const { format, version, settings, images, objects } = JSON.parse(await file.text());
  if (format !== FORMAT || version !== VERSION) throw new Error("Keine Projektdatei");
  const originals = await Promise.all(
    images.map(async (url) => {
      // Nur eingebettete Bilder: eine Projektdatei soll nichts aus dem Netz laden.
      if (!url.startsWith("data:image/png;base64,")) throw new Error("Unerwartetes Bildformat");
      const bytes = Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), (c) => c.charCodeAt(0));
      return readImage(new Blob([bytes], { type: "image/png" }));
    }),
  );
  const items = objects.map((o) => {
    if (o.kind !== "image") return o;
    if (!originals[o.original]) throw new Error("Bild fehlt in der Projektdatei");
    return { ...o, original: originals[o.original] };
  });
  return { settings, items };
}
