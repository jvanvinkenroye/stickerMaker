// Ausschnitt aus einem Bild waehlen. Ergebnis ist immer ein Polygon in Bildpixeln,
// egal ob Rechteck, Ellipse oder Freihand.
import { ringArea, ringsBounds, simplify } from "./contour.js";
import { ringsPath } from "./sticker.js";

const $ = (id) => document.getElementById(id);
const HANDLE_PX = 16; // Fangbereich der Ecken in Bildschirmpixeln
const MIN_SHARE = 0.0004; // kleinere Flaechen sind ein versehentlicher Klick

export function boxPolygon({ x0, y0, x1, y1 }, tool) {
  if (tool === "rect") {
    return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  }
  return Array.from({ length: 120 }, (_, i) => {
    const a = (i / 120) * 2 * Math.PI;
    return {
      x: (x0 + x1) / 2 + ((x1 - x0) / 2) * Math.cos(a),
      y: (y0 + y1) / 2 + ((y1 - y0) / 2) * Math.sin(a),
    };
  });
}

const clamp = (v, max) => Math.max(0, Math.min(max, v));

// Oeffnet den Dialog; liefert { tool, polygon }, null (ganzes Bild) oder
// undefined (abgebrochen).
export function chooseCrop(source, current) {
  const dialog = $("crop-dialog");
  const canvas = $("crop-canvas");
  const ctx = canvas.getContext("2d");
  const { width: w, height: h } = source;
  const fit = Math.min(1, (window.innerWidth * 0.86) / w, (window.innerHeight * 0.62) / h);
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * fit * ratio);
  canvas.height = Math.round(h * fit * ratio);
  canvas.style.width = `${w * fit}px`;
  canvas.style.height = `${h * fit}px`;
  const scale = canvas.width / w;

  const radios = [...dialog.querySelectorAll('input[name="crop-tool"]')];
  const tool = () => radios.find((r) => r.checked).value;
  let polygon = current?.polygon ?? null;
  if (current) radios.find((r) => r.value === current.tool).checked = true;
  let box = current && current.tool !== "free" ? ringsBounds([polygon]) : null;
  let drag = null;

  const usable = () => polygon?.length > 2 && ringArea(polygon) > MIN_SHARE * w * h;

  function draw() {
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0);
    $("crop-apply").disabled = !usable();
    if (!polygon) return;
    const path = new Path2D(ringsPath([polygon]));
    const shade = new Path2D(`M0 0H${w}V${h}H0Z`);
    shade.addPath(path);
    ctx.fillStyle = "rgba(20, 24, 30, 0.6)";
    ctx.fill(shade, "evenodd");
    ctx.lineWidth = (2 * ratio) / scale;
    ctx.strokeStyle = "#fff";
    ctx.stroke(path);
    if (!box) return;
    const s = (10 * ratio) / scale;
    ctx.fillStyle = "#fff";
    for (const x of [box.x0, box.x1]) {
      for (const y of [box.y0, box.y1]) ctx.fillRect(x - s / 2, y - s / 2, s, s);
    }
  }

  const position = (e) => {
    const r = canvas.getBoundingClientRect();
    return {
      x: clamp(((e.clientX - r.left) / r.width) * w, w),
      y: clamp(((e.clientY - r.top) / r.height) * h, h),
    };
  };
  const spanBox = (a, b) => ({
    x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y),
  });

  function down(e) {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    const p = position(e);
    if (tool() === "free") {
      drag = { free: true };
      box = null;
      polygon = [p];
      return;
    }
    if (box) {
      const reach = HANDLE_PX / fit;
      for (const [x, ax] of [[box.x0, box.x1], [box.x1, box.x0]]) {
        for (const [y, ay] of [[box.y0, box.y1], [box.y1, box.y0]]) {
          if (Math.hypot(p.x - x, p.y - y) < reach) {
            drag = { anchor: { x: ax, y: ay } };
            return;
          }
        }
      }
      if (p.x > box.x0 && p.x < box.x1 && p.y > box.y0 && p.y < box.y1) {
        drag = { from: p, box };
        return;
      }
    }
    drag = { anchor: p };
  }

  function move(e) {
    if (!drag) return;
    const p = position(e);
    if (drag.free) {
      polygon.push(p);
    } else {
      if (drag.anchor) {
        box = spanBox(drag.anchor, p);
      } else {
        const b = drag.box;
        const dx = Math.max(-b.x0, Math.min(w - b.x1, p.x - drag.from.x));
        const dy = Math.max(-b.y0, Math.min(h - b.y1, p.y - drag.from.y));
        box = { x0: b.x0 + dx, y0: b.y0 + dy, x1: b.x1 + dx, y1: b.y1 + dy };
      }
      polygon = boxPolygon(box, tool());
    }
    draw();
  }

  function up() {
    if (drag?.free && polygon.length > 2) polygon = simplify(polygon, 0.7 / fit);
    drag = null;
    if (!usable()) box = polygon = null;
    draw();
  }

  function toolChanged() {
    // Rechteck und Ellipse teilen sich den Rahmen, Freihand beginnt neu.
    if (tool() === "free") box = polygon = null;
    else if (box) polygon = boxPolygon(box, tool());
    else polygon = null;
    draw();
  }

  return new Promise((resolve) => {
    const listeners = new AbortController();
    const { signal } = listeners;
    let result;
    const finish = (value) => {
      result = value;
      dialog.close();
    };
    canvas.addEventListener("pointerdown", down, { signal });
    canvas.addEventListener("pointermove", move, { signal });
    canvas.addEventListener("pointerup", up, { signal });
    canvas.addEventListener("pointercancel", up, { signal });
    for (const r of radios) r.addEventListener("change", toolChanged, { signal });
    $("crop-apply").addEventListener("click", () => finish({ tool: tool(), polygon }), { signal });
    $("crop-all").addEventListener("click", () => finish(null), { signal });
    $("crop-cancel").addEventListener("click", () => dialog.close(), { signal });
    // Feuert auch bei Escape; result ist dann undefined.
    dialog.addEventListener("close", () => {
      listeners.abort();
      resolve(result);
    }, { signal });
    dialog.showModal();
    draw();
  });
}
