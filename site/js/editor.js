// Fabric.js wird als UMD-Bundle geladen und haengt am globalen Objekt.
const { Canvas, Control, FabricImage, IText, Point, cache, controlsUtils } = window.fabric;

import { buildCurvedText, outlineProps } from "./curved-text.js";

// Feste Pixelgroesse der Arbeitsflaeche. Sie hat keine eigene mm-Groesse: der Massstab
// ergibt sich aus der gewaehlten Stickerbreite (siehe sticker.js).
export const CANVAS_PX = 520;
const CENTER = CANVAS_PX / 2;
const CURVE_RADIUS = 220;
// Anteil der Flaeche, den ein neues Bild einnimmt; der Rest ist Platz fuer die Kontur.
const IMAGE_SHARE = 0.65;

// Skaliert proportional um den Mittelpunkt, egal an welchem Anfasser gezogen wird.
function scaleFromCenter(eventData, transform, x, y) {
  const target = transform.target;
  const center = target.getCenterPoint();
  const startDist = Math.hypot(transform.ex - center.x, transform.ey - center.y);
  if (startDist < 1) return false;
  const dist = Math.hypot(x - center.x, y - center.y);
  const scale = Math.max(0.01, transform.original.scaleX * (dist / startDist));
  target.set({ scaleX: scale, scaleY: scale });
  target.setPositionByOrigin(center, "center", "center");
  return true;
}

function useCenteredScaling(img) {
  const controls = { ...img.controls };
  for (const key of ["tl", "tr", "bl", "br", "ml", "mr", "mt", "mb"]) {
    const base = controls[key];
    controls[key] = new Control({
      x: base.x,
      y: base.y,
      cursorStyleHandler: controlsUtils.scaleCursorStyleHandler,
      actionHandler: controlsUtils.wrapWithFireEvent("scaling", scaleFromCenter),
      actionName: "scale",
    });
  }
  img.controls = controls;
}

const normalizeDeg = (deg) => ((((deg + 180) % 360) + 360) % 360) - 180;

export class StickerEditor {
  constructor(canvasEl) {
    this.listeners = new Set();
    this.canvas = new Canvas(canvasEl, {
      width: CANVAS_PX,
      height: CANVAS_PX,
      preserveObjectStacking: true,
      targetFindTolerance: 6,
    });
    this.bindCanvasEvents();
    this.bindTouchGestures();
  }

  // Anzeige an den verfuegbaren Platz anpassen (Handy); intern bleiben es CANVAS_PX.
  fitTo(displayPx) {
    const px = `${Math.round(displayPx)}px`;
    this.canvas.setDimensions({ width: px, height: px }, { cssOnly: true });
    this.canvas.calcOffset();
  }

  static isCurved(obj) {
    return Boolean(obj?.curvedText);
  }

  contentObjects() {
    return this.canvas.getObjects();
  }

  onChange(fn) {
    this.listeners.add(fn);
  }

  emitChange() {
    for (const fn of this.listeners) fn(this);
  }

  bindCanvasEvents() {
    const changed = () => this.emitChange();
    // Leer getippter Text waere unsichtbar und nicht mehr anwaehlbar.
    this.canvas.on("text:editing:exited", ({ target }) => {
      // Erst danach: Fabric greift beim Beenden noch auf target.canvas zu.
      if (!target.text.trim()) setTimeout(() => this.canvas.remove(target));
    });
    // Bogentext gehoert auf seinen Kreis, auch in einer Mehrfachauswahl.
    const lockCurved = () => {
      const active = this.canvas.getActiveObject();
      if (!active?.isType("ActiveSelection") || !active.getObjects().some(StickerEditor.isCurved)) return;
      active.set({ lockMovementX: true, lockMovementY: true, hasControls: false });
    };
    this.canvas.on("selection:created", lockCurved);
    this.canvas.on("selection:updated", lockCurved);
    for (const name of [
      "object:modified", "object:moving", "object:scaling", "object:rotating",
      "object:added", "object:removed", "text:changed",
    ]) {
      this.canvas.on(name, changed);
    }

    // Bogentext durch Ziehen um die Flaechenmitte drehen.
    let drag = null;
    const pointerAngle = (e) => {
      const p = this.canvas.getScenePoint(e);
      return (Math.atan2(p.x - CENTER, -(p.y - CENTER)) * 180) / Math.PI;
    };
    this.canvas.on("mouse:down", (opt) => {
      if (!StickerEditor.isCurved(opt.target) || this.pinch) return;
      drag = {
        target: opt.target,
        start: pointerAngle(opt.e),
        offset: opt.target.curvedText.offsetDeg,
      };
    });
    this.canvas.on("mouse:move", (opt) => {
      if (!drag || this.pinch) return;
      const deg = normalizeDeg(drag.offset + pointerAngle(opt.e) - drag.start);
      drag.target = this.updateCurvedText(drag.target, { offsetDeg: Math.round(deg) });
    });
    this.canvas.on("mouse:up", () => {
      drag = null;
    });

    // Mausrad zoomt das ausgewaehlte Objekt um seinen Mittelpunkt, nicht die Ansicht.
    this.canvas.on("mouse:wheel", (opt) => {
      const obj = this.canvas.getActiveObject();
      if (!obj) return;
      opt.e.preventDefault();
      const factor = Math.exp(-opt.e.deltaY / 500);
      if (StickerEditor.isCurved(obj)) {
        this.updateCurvedText(obj, { fontSize: Math.max(4, obj.curvedText.fontSize * factor) });
      } else {
        this.scaleAroundCenter(obj, factor);
      }
    });
  }

  // Zwei Finger: ausgewaehltes Objekt zoomen und drehen (Fabric kennt keine Pinch-Gesten).
  bindTouchGestures() {
    const el = this.canvas.upperCanvasEl;
    const geometry = ([a, b]) => {
      const dx = b.clientX - a.clientX;
      const dy = b.clientY - a.clientY;
      return { dist: Math.hypot(dx, dy), angle: (Math.atan2(dy, dx) * 180) / Math.PI };
    };

    el.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length !== 2) return;
        e.preventDefault();
        // Laufende Geste nicht neu erfassen, sonst wuerden die temporaeren Sperren
        // als Originalzustand gespeichert.
        if (this.pinch) return;
        const obj = this.canvas.getActiveObject();
        if (!obj) return;
        // IText verwaltet im Bearbeitungsmodus eigene Sperren, die mit unseren kollidieren.
        if (obj.isEditing) obj.exitEditing();
        this.pinch = {
          obj,
          ...geometry(e.touches),
          scale: obj.scaleX,
          objAngle: obj.angle,
          fontSize: obj.curvedText?.fontSize,
          offsetDeg: obj.curvedText?.offsetDeg,
          locks: [obj.lockMovementX, obj.lockMovementY],
        };
        // Waehrend der Geste soll der erste Finger das Objekt nicht verschieben.
        obj.set({ lockMovementX: true, lockMovementY: true });
      },
      { passive: false },
    );

    el.addEventListener(
      "touchmove",
      (e) => {
        if (!this.pinch || e.touches.length !== 2) return;
        e.preventDefault();
        const g = geometry(e.touches);
        const p = this.pinch;
        const ratio = g.dist / p.dist;
        const rot = g.angle - p.angle;
        if (StickerEditor.isCurved(p.obj)) {
          p.obj = this.updateCurvedText(p.obj, {
            fontSize: Math.max(4, p.fontSize * ratio),
            offsetDeg: Math.round(normalizeDeg(p.offsetDeg + rot)),
          });
          return;
        }
        const center = p.obj.getCenterPoint();
        p.obj.set({ scaleX: p.scale * ratio, scaleY: p.scale * ratio, angle: p.objAngle + rot });
        this.recenter(p.obj, center);
      },
      { passive: false },
    );

    const end = (e) => {
      if (!this.pinch || e.touches.length >= 2) return;
      const { obj, locks } = this.pinch;
      obj.set({ lockMovementX: locks[0], lockMovementY: locks[1] });
      this.pinch = null;
    };
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
  }

  recenter(obj, center) {
    obj.setPositionByOrigin(center, "center", "center");
    obj.setCoords();
    this.canvas.requestRenderAll();
    this.emitChange();
  }

  scaleAroundCenter(obj, factor) {
    const center = obj.getCenterPoint();
    obj.set({ scaleX: obj.scaleX * factor, scaleY: obj.scaleY * factor });
    this.recenter(obj, center);
  }

  fitScale(img) {
    return (CANVAS_PX * IMAGE_SHARE) / Math.max(img.width, img.height);
  }

  setImageScale(img, scale) {
    // In einer Mehrfachauswahl gelten Koordinaten relativ zur Auswahl.
    if (img.group) this.canvas.discardActiveObject();
    const center = img.getCenterPoint();
    img.set({ scaleX: scale, scaleY: scale });
    this.recenter(img, center);
  }

  createImage(element) {
    const img = new FabricImage(element, { originX: "center", originY: "center" });
    useCenteredScaling(img);
    return img;
  }

  addImage(element) {
    const img = this.createImage(element);
    const scale = this.fitScale(img);
    img.set({ scaleX: scale, scaleY: scale, left: CENTER, top: CENTER });
    this.canvas.add(img);
    this.canvas.setActiveObject(img);
    return img;
  }

  replaceImageElement(img, element) {
    img.setElement(element);
    img.set("dirty", true);
    this.canvas.requestRenderAll();
    this.emitChange();
  }

  addText(text, style) {
    const obj = this.createText(text, style);
    this.canvas.add(obj);
    this.canvas.setActiveObject(obj);
    return obj;
  }

  createText(text, { fontFamily, fill, fontSize, outline = 0, outlineColor = null }) {
    return new IText(text, {
      fontFamily,
      fill,
      fontSize,
      outline,
      outlineColor,
      ...outlineProps({ outline, outlineColor }),
      textAlign: "center",
      originX: "center",
      originY: "center",
      left: CENTER,
      top: CENTER,
    });
  }

  styleText(obj, props) {
    obj.set(props);
    obj.set(outlineProps(obj));
    obj.setCoords();
    this.canvas.requestRenderAll();
    this.emitChange();
  }

  buildCurved(spec) {
    return buildCurvedText(spec, new Point(CENTER, CENTER), CURVE_RADIUS);
  }

  addCurvedText(spec) {
    const group = this.buildCurved(spec);
    this.canvas.add(group);
    this.canvas.setActiveObject(group);
    return group;
  }

  // Ersetzt ein Objekt an derselben Ebenenposition (Bogentext wird immer neu gebaut).
  replaceObject(oldObj, newObj) {
    const index = this.canvas.getObjects().indexOf(oldObj);
    const wasActive = this.canvas.getActiveObject() === oldObj;
    this.canvas.remove(oldObj);
    this.canvas.insertAt(index, newObj);
    if (wasActive) this.canvas.setActiveObject(newObj);
    this.canvas.requestRenderAll();
    return newObj;
  }

  updateCurvedText(group, patch) {
    const next = this.buildCurved({ ...group.curvedText, ...patch });
    return next ? this.replaceObject(group, next) : group;
  }

  // Wandelt zwischen geradem Text (IText) und Bogentext um. Der Bogentext merkt sich
  // in `straight`, wo der gerade Text stand.
  convertText(obj, curve) {
    if (curve) {
      const { text, fontFamily, fill, fontSize, outline, outlineColor, scaleY, left, top, angle } = obj;
      const next = this.buildCurved({
        text, fontFamily, fill, fontSize: fontSize * scaleY, outline: outline * scaleY, outlineColor,
        straight: { left, top, angle }, ...curve,
      });
      return next ? this.replaceObject(obj, next) : obj;
    }
    const { text, straight = {}, ...style } = obj.curvedText;
    return this.replaceObject(obj, this.createText(text, style).set(straight));
  }

  rotateActive(delta) {
    const obj = this.canvas.getActiveObject();
    if (!obj) return;
    if (StickerEditor.isCurved(obj)) {
      this.updateCurvedText(obj, { offsetDeg: normalizeDeg(obj.curvedText.offsetDeg + delta) });
      return;
    }
    const center = obj.getCenterPoint();
    obj.rotate((obj.angle + delta) % 360);
    this.recenter(obj, center);
  }

  removeActive() {
    const objs = this.canvas.getActiveObjects();
    if (!objs.length) return;
    this.canvas.discardActiveObject();
    this.canvas.remove(...objs);
  }

  moveActive(direction) {
    // Eine Mehrfachauswahl liegt selbst nicht im Stapel, nur ihre Objekte.
    const selected = new Set(this.canvas.getActiveObjects());
    if (!selected.size) return;
    const order = this.canvas.getObjects().filter((o) => selected.has(o));
    // Das vorderste Objekt in Laufrichtung zuerst, sonst ueberholen sie sich gegenseitig.
    if (direction > 0) order.reverse();
    for (const obj of order) {
      const stack = this.canvas.getObjects();
      const to = stack.indexOf(obj) + direction;
      if (to < 0 || to >= stack.length || selected.has(stack[to])) continue;
      this.canvas.moveObjectTo(obj, to);
    }
    this.canvas.requestRenderAll();
    this.emitChange();
  }

  clear() {
    this.replaceAll([]);
  }

  replaceAll(objects) {
    this.canvas.discardActiveObject();
    this.canvas.remove(...this.contentObjects());
    if (objects.length) this.canvas.add(...objects);
    this.canvas.requestRenderAll();
  }

  // Nach dem Laden der Webfonts: Fabric hat bis dahin mit Ersatzschriften gemessen.
  refreshFonts() {
    cache.clearFontCache();
    for (const obj of this.contentObjects()) {
      if (StickerEditor.isCurved(obj)) {
        this.updateCurvedText(obj, {});
      } else if (obj instanceof IText) {
        obj.initDimensions();
        obj.set("dirty", true);
        obj.setCoords();
      }
    }
    this.canvas.requestRenderAll();
    this.emitChange();
  }

  // Umschliessendes Rechteck aller Inhalte, auch ausserhalb der sichtbaren Flaeche.
  contentRect() {
    const rects = this.contentObjects().map((o) => o.getBoundingRect());
    if (!rects.length) return null;
    const left = Math.min(...rects.map((r) => r.left)) - 1;
    const top = Math.min(...rects.map((r) => r.top)) - 1;
    const right = Math.max(...rects.map((r) => r.left + r.width)) + 1;
    const bottom = Math.max(...rects.map((r) => r.top + r.height)) + 1;
    return { left, top, width: right - left, height: bottom - top };
  }

  render(crop, multiplier) {
    return this.canvas.toCanvasElement(multiplier, crop);
  }
}
