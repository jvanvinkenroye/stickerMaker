// Bringt den Editor fuer jeden Tutorial-Screenshot in einen definierten Zustand.
// Wird nur von serve.py ausgeliefert, nicht von der App selbst.
// Jeder Schritt baut auf den vorherigen auf, weil shot-scraper pro Bild neu laedt.

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const editor = () => window.stickerEditor;

function setValue(id, value) {
  $(id).value = value;
  for (const type of ["input", "change"]) $(id).dispatchEvent(new Event(type, { bubbles: true }));
}

const pick = (name, value) => document.querySelector(`input[name="${name}"][value="${value}"]`).click();

// Beispielbild direkt im Browser zeichnen, damit kein fremdes Bild noetig ist:
// Pilz und Kaktus nebeneinander auf Papier.
async function demoFile() {
  const c = document.createElement("canvas");
  c.width = 2000;
  c.height = 1300;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#e9e2cf";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.lineWidth = 22;
  ctx.lineJoin = ctx.lineCap = "round";
  ctx.strokeStyle = "#2b2230";
  const shape = (d, fill) => {
    const path = new Path2D(d);
    ctx.fillStyle = fill;
    ctx.fill(path);
    ctx.stroke(path);
  };
  const dot = (x, y, rx, ry, fill) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  };

  // Pilz
  shape("M430 690C440 860 400 960 390 1040C380 1130 760 1130 750 1040C740 960 700 860 710 690Z", "#fff1d6");
  shape("M170 690C160 380 360 190 570 190C780 190 980 380 970 690C970 770 170 770 170 690Z", "#d8402f");
  dot(420, 420, 75, 65, "#fff8ea");
  dot(660, 340, 62, 52, "#fff8ea");
  dot(800, 560, 70, 62, "#fff8ea");
  dot(560, 590, 55, 45, "#fff8ea");
  dot(290, 620, 45, 40, "#fff8ea");
  dot(500, 870, 22, 30, "#2b2230");
  dot(640, 870, 22, 30, "#2b2230");
  dot(455, 930, 30, 18, "#f4a59a");
  dot(685, 930, 30, 18, "#f4a59a");
  ctx.lineWidth = 14;
  ctx.stroke(new Path2D("M530 930C550 965 590 965 610 930"));
  ctx.lineWidth = 22;

  // Kaktus
  shape("M1400 760H1320C1220 760 1200 700 1200 640V560C1200 500 1290 500 1290 560V640C1290 670 1300 670 1330 670H1400Z", "#4f9d69");
  shape("M1640 660H1700C1730 660 1740 660 1740 630V520C1740 460 1830 460 1830 520V640C1830 710 1800 750 1720 750H1640Z", "#4f9d69");
  shape("M1390 900V380C1390 210 1650 210 1650 380V900Z", "#5fb37b");
  shape("M1290 880H1750L1700 1130H1340Z", "#d98a4e");
  return new File([await new Promise((r) => c.toBlob(r, "image/png"))], "glueckspilz.png", { type: "image/png" });
}

async function upload() {
  const dt = new DataTransfer();
  dt.items.add(await demoFile());
  $("upload").files = dt.files;
  $("upload").dispatchEvent(new Event("change"));
  while (!editor().contentObjects().length) await sleep(20);
}

// Rahmen um den Pilz aufziehen, der Dialog bleibt offen.
async function openCrop() {
  await upload();
  await sleep(100);
  $("choose-crop").click();
  const canvas = $("crop-canvas");
  canvas.setPointerCapture = () => {}; // kuenstliche Zeiger lassen sich nicht einfangen
  const r = canvas.getBoundingClientRect();
  const fire = (type, x, y) =>
    canvas.dispatchEvent(new PointerEvent(type, {
      clientX: r.left + x * r.width, clientY: r.top + y * r.height, bubbles: true, cancelable: true,
    }));
  fire("pointerdown", 0.045, 0.08);
  fire("pointermove", 0.53, 0.93);
  fire("pointerup", 0.53, 0.93);
}

function deselect() {
  editor().canvas.discardActiveObject();
  editor().canvas.requestRenderAll();
}

async function cropped() {
  await openCrop();
  $("crop-apply").click();
  await sleep(100);
}

async function withText() {
  await cropped();
  const img = editor().contentObjects()[0];
  editor().setImageScale(img, img.scaleX * 0.82);
  img.set({ top: 305 });
  img.setCoords();
  deselect();
  setValue("text-size", 80);
  setValue("text-color", "#2b2230");
  setValue("outline", 6);
  setValue("font", "Anton, Impact, sans-serif");
  setValue("curve-radius", 92);
  $("text-value").value = "GLÜCKSPILZ";
  pick("text-shape", "top");
  $("add-text").click();
  setValue("bridge", 4);
}

const options = () => ({
  shape: "contour",
  widthMm: $("width").valueAsNumber,
  marginMm: Number($("margin").value),
  bridgeMm: Number($("bridge").value),
  fill: $("fill").value,
});

// Druck- und Schnittbogen aus denselben Layoutdaten wie der Export. Das PDF selbst
// kann ein Browser ohne Oberflaeche nicht anzeigen.
async function sheets(pxPerMm, redCut = false) {
  const [{ buildSticker, renderSticker, ringsPath }, { layoutFor }, sheet] = await Promise.all([
    import("/static/js/sticker.js"), import("/static/js/export.js"), import("/static/js/sheet.js"),
  ]);
  const sticker = buildSticker(editor(), options());
  const layout = layoutFor(sticker, { spacing: "tight", marks: true });
  const art = renderSticker(editor(), sticker, { dpi: 25.4 * pxPerMm * 2 });
  const print = document.createElement("canvas");
  print.width = 210 * pxPerMm * 2;
  print.height = 297 * pxPerMm * 2;
  print.style.width = `${210 * pxPerMm}px`;
  const ctx = print.getContext("2d");
  ctx.scale(pxPerMm * 2, pxPerMm * 2);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 210, 297);
  const { widthMm: w, heightMm: h } = sticker;
  for (const cell of layout.cells) {
    ctx.save();
    ctx.translate(cell.x + (layout.rotated ? h : 0), cell.y);
    if (layout.rotated) ctx.rotate(Math.PI / 2);
    ctx.drawImage(art, 0, 0, w, h);
    ctx.lineWidth = 0.3;
    ctx.strokeStyle = "#909090";
    ctx.stroke(new Path2D(sticker.ringsMm.map((r) => ringsPath([r])).join("")));
    ctx.restore();
  }
  ctx.lineWidth = 0.2;
  ctx.strokeStyle = "#f00";
  for (const line of sheet.registrationMarks().flat()) {
    ctx.beginPath();
    line.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.stroke();
  }
  const cut = new Image();
  cut.src = URL.createObjectURL(
    new Blob([sheet.sheetCutSvg(sticker.ringsMm, h, layout, redCut)], { type: "image/svg+xml" }),
  );
  await cut.decode();
  cut.style.width = `${210 * pxPerMm}px`;
  return { print, cut };
}

function demoFrame() {
  document.querySelector(".layout").style.visibility = "hidden";
  const el = document.createElement("div");
  el.id = "tutorial-demo";
  el.style.cssText =
    "position:absolute;top:0;left:0;z-index:99;display:flex;gap:24px;padding:24px;background:#cfd4da";
  document.body.append(el);
  return el;
}

const STEPS = {
  start: async () => {},
  upload,
  crop: openCrop,
  cropped,
  shape: cropped,
  text: withText,
  final: async () => {
    await withText();
    deselect();
  },
  sheets: async () => {
    await withText();
    const { print, cut } = await sheets(2.6);
    cut.style.background = "#fff";
    demoFrame().append(print, cut);
  },
  laser: async () => {
    await withText();
    const { print, cut } = await sheets(2.6, true);
    cut.style.background = "#fff";
    demoFrame().append(print, cut);
  },
  marks: async () => {
    await withText();
    const frame = demoFrame();
    for (const [dx, dy, deg] of [[2.6, 1.8, 1.2], [0, 0, 0]]) {
      const mm = 14;
      const { print, cut } = await sheets(mm);
      const box = document.createElement("div");
      box.style.cssText = "position:relative;width:520px;height:300px;overflow:hidden;background:#fff";
      cut.style.cssText +=
        `;position:absolute;left:0;top:0;max-width:none;transform-origin:0 0;transform:translate(${dx * mm}px,${dy * mm}px) rotate(${deg}deg)`;
      box.append(print, cut);
      frame.append(box);
    }
  },
};

export async function step(name) {
  while (!window.stickerEditor) await sleep(20);
  await document.fonts.ready;
  await STEPS[name]();
  await sleep(500); // Kontur und Vorschau werden leicht verzoegert berechnet
  return name;
}
