import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

let errors;

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.waitForFunction(() => window.stickerEditor);
  await page.evaluate(() => document.fonts.ready);
});

test.afterEach(() => expect(errors).toEqual([]));

// Bild im Browser zeichnen: rects sind [Farbe, x, y, Breite, Hoehe] in Anteilen.
async function pngOf(page, rects, w = 800, h = 600) {
  const url = await page.evaluate(([list, width, height]) => {
    const c = Object.assign(document.createElement("canvas"), { width, height });
    const ctx = c.getContext("2d");
    for (const [color, x, y, rw, rh] of list) {
      ctx.fillStyle = color;
      ctx.fillRect(x * width, y * height, rw * width, rh * height);
    }
    return c.toDataURL("image/png");
  }, [rects, w, h]);
  return { name: "bild.png", mimeType: "image/png", buffer: Buffer.from(url.split(",")[1], "base64") };
}

const RED_ON_WHITE = [["#fff", 0, 0, 1, 1], ["#c00", 0.25, 0.25, 0.5, 0.5]];
const WHITE_BORDER = [["#999", 0, 0, 1, 1], ["#fff", 0.1, 0.1, 0.8, 0.8], ["#00c", 0.2, 0.2, 0.6, 0.6]];

const count = (page) => page.evaluate(() => window.stickerEditor.contentObjects().length);

async function addImage(page, rects = RED_ON_WHITE) {
  const before = await count(page);
  await page.setInputFiles("#upload", await pngOf(page, rects));
  await expect.poll(() => count(page)).toBe(before + 1);
}

const setRange = (page, id, value) => page.locator(id).fill(String(value));

const objects = (page) =>
  page.evaluate(() => window.stickerEditor.contentObjects().map((o) => ({
    left: o.left, top: o.top, angle: o.angle, scale: o.scaleX, text: o.text ?? o.curvedText?.text,
    curved: Boolean(o.curvedText), letters: o.curvedText ? o.getObjects().map((c) => c.text).join("") : null,
  })));

const opaquePixels = (page) =>
  page.evaluate(() => {
    const el = window.stickerEditor.contentObjects()[0].getElement();
    const { data } = el.getContext("2d").getImageData(0, 0, el.width, el.height);
    let n = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 128) n++;
    return n;
  });

async function addText(page, text) {
  await page.fill("#text-value", text);
  await page.click("#add-text");
}
const textShape = (page, value) => page.locator(`input[name="text-shape"][value="${value}"]`).check({ force: true });

test("Bild laden ergibt Kontur, Infos und freie Downloads", async ({ page }) => {
  await addImage(page);
  await expect(page.locator("#size-info")).toContainText("60 ×");
  await expect(page.locator("#download-pdf")).toBeEnabled();
  for (const id of ["pdf", "cut", "cut-pdf", "png", "contour", "contour-pdf"]) {
    const [file] = await Promise.all([page.waitForEvent("download"), page.click(`#download-${id}`)]);
    const bytes = await readFile(await file.path());
    expect(bytes.subarray(0, 5).toString("latin1")).toMatch(/%PDF-|<\?xml|PNG/);
  }
});

test("Leerer Text zerstoert den Editor nicht", async ({ page }) => {
  await addText(page, "AB");
  await page.evaluate(() => {
    const t = window.stickerEditor.contentObjects()[0];
    t.enterEditing();
    t.selectAll();
    t.removeChars(0, 2);
    window.stickerEditor.convertText(t, { side: "top", radiusPct: 100, offsetDeg: 0, spacing: 2 });
  });
  expect((await objects(page))[0].curved).toBe(false);
  await page.evaluate(() => window.stickerEditor.contentObjects()[0].exitEditing());
  await expect.poll(() => count(page)).toBe(0);
  await addImage(page);
});

test("Bogentext: Zeilenumbruch wird Leerzeichen, zurueck an die alte Stelle", async ({ page }) => {
  await addText(page, "AB\nCD");
  await page.evaluate(() => window.stickerEditor.contentObjects()[0].set({ left: 100, top: 80, angle: 30 }));
  await textShape(page, "top");
  expect((await objects(page))[0].letters).toBe("AB CD");
  await textShape(page, "straight");
  expect((await objects(page))[0]).toMatchObject({ left: 100, top: 80, angle: 30, text: "AB\nCD" });
});

test("Entf im Ausschnitt-Dialog laesst das Bild in Ruhe", async ({ page }) => {
  await addImage(page);
  await page.click("#choose-crop");
  await page.focus("#crop-cancel");
  await page.keyboard.press("Delete");
  expect(await count(page)).toBe(1);
  await page.click("#crop-cancel");
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press("Delete");
  expect(await count(page)).toBe(0);
});

test("Freistellen laesst Motive in transparenten Bildern stehen", async ({ page }) => {
  await addImage(page, [["#111", 0.25, 0.25, 0.5, 0.5]]);
  const all = await opaquePixels(page);
  for (const mode of ["flat", "ink"]) {
    await page.selectOption("#cutout-mode", mode);
    await page.waitForTimeout(200);
    expect(await opaquePixels(page), mode).toBeGreaterThan(all * 0.98);
  }
});

test("Rand: Automatik ueberschreibt keine Eingabe und wird zurueckgenommen", async ({ page }) => {
  const margin = page.locator("#margin");
  await addImage(page, WHITE_BORDER);
  await expect(margin).toHaveValue("0");
  await setRange(page, "#margin", 5);
  await page.click("#clear");
  await addImage(page);
  await expect(margin).toHaveValue("5");
  await page.selectOption("#cutout-mode", "border");
  await expect(margin).toHaveValue("0");
  await page.selectOption("#cutout-mode", "flat");
  await expect(margin).toHaveValue("5");
});

test("Groesse aendern verschiebt Bilder einer Mehrfachauswahl nicht", async ({ page }) => {
  await addImage(page);
  await addImage(page);
  await page.evaluate(() => {
    const e = window.stickerEditor;
    const [a, b] = e.contentObjects();
    a.set({ left: 150, top: 150 });
    b.set({ left: 400, top: 400 });
    e.canvas.discardActiveObject();
    [a, b].forEach((o) => o.setCoords());
    e.canvas.setActiveObject(new window.fabric.ActiveSelection([a, b], { canvas: e.canvas }));
  });
  await setRange(page, "#image-scale", 90);
  const [a, b] = await objects(page);
  expect(a.left).toBeCloseTo(150);
  expect(b.left).toBeCloseTo(400);
  expect(b.top).toBeCloseTo(400);
});

test("Mehrfachauswahl wandert gemeinsam durch die Ebenen und laesst sich loeschen", async ({ page }) => {
  for (const text of ["A", "B", "C"]) {
    await page.evaluate(() => window.stickerEditor.canvas.discardActiveObject());
    await addText(page, text);
  }
  await page.evaluate(() => {
    const e = window.stickerEditor;
    const [, b, c] = e.contentObjects();
    e.canvas.discardActiveObject();
    e.canvas.setActiveObject(new window.fabric.ActiveSelection([b, c], { canvas: e.canvas }));
  });
  const order = async () => (await objects(page)).map((o) => o.text).join("");
  await page.click("#backward");
  expect(await order()).toBe("BCA");
  await page.click("#backward");
  expect(await order()).toBe("BCA");
  await page.click("#forward");
  expect(await order()).toBe("ABC");
  await page.click("#delete");
  expect(await order()).toBe("A");
});

test("Neuer Ausschnitt behaelt Groesse und gewaehlten Modus", async ({ page }) => {
  await addImage(page);
  await page.selectOption("#cutout-mode", "none");
  await setRange(page, "#image-scale", 50);
  await page.click("#choose-crop");
  await page.click("#crop-all");
  await expect(page.locator("#cutout-mode")).toHaveValue("none");
  await expect(page.locator("#image-scale")).toHaveValue("50");
});

test("Rueckgaengig und Wiederholen", async ({ page }) => {
  await addImage(page);
  await expect(page.locator("#undo")).toBeEnabled();
  await setRange(page, "#image-scale", 50);
  const [small] = await objects(page);
  await page.click("#clear");
  expect(await count(page)).toBe(0);
  await page.click("#undo");
  expect((await objects(page))[0].scale).toBeCloseTo(small.scale, 3);
  await page.keyboard.press("Control+z");
  expect((await objects(page))[0].scale).toBeCloseTo(small.scale * 2, 3);
  await page.keyboard.press("Control+Shift+z");
  expect((await objects(page))[0].scale).toBeCloseTo(small.scale, 3);
  await page.click("#redo");
  expect(await count(page)).toBe(0);
  await expect(page.locator("#redo")).toBeDisabled();
});

test("Rueckgaengig stellt auch Freistellung und Mehrfachauswahl richtig her", async ({ page }) => {
  await addImage(page);
  const cut = await opaquePixels(page);
  await expect(page.locator("#undo")).toBeEnabled();
  await page.selectOption("#cutout-mode", "none");
  await expect.poll(() => opaquePixels(page)).toBeGreaterThan(cut * 2);
  await page.click("#undo");
  expect(await opaquePixels(page)).toBe(cut);
  await expect(page.locator("#cutout-mode")).toHaveValue("flat");

  await addText(page, "Hallo");
  const before = await objects(page);
  await page.evaluate(() => {
    const e = window.stickerEditor;
    const all = e.contentObjects();
    e.canvas.discardActiveObject();
    const sel = new window.fabric.ActiveSelection(all, { canvas: e.canvas });
    e.canvas.setActiveObject(sel);
    sel.set({ left: sel.left + 40 });
    sel.setCoords();
    e.emitChange();
  });
  await page.click("#undo");
  expect((await objects(page))[0].left).toBeCloseTo(before[0].left, 1);
});

test("Projektdatei speichern und wieder oeffnen", async ({ page }) => {
  await addImage(page);
  await addText(page, "Hallo");
  await page.fill("#width", "45");
  await setRange(page, "#margin", 4);
  const before = await objects(page);
  const [file] = await Promise.all([page.waitForEvent("download"), page.click("#save-project")]);
  expect(file.suggestedFilename()).toBe("bild.sticker.json");
  const buffer = await readFile(await file.path());
  await page.reload();
  await page.waitForFunction(() => window.stickerEditor);
  await page.setInputFiles("#open-project", { name: "a.sticker.json", mimeType: "application/json", buffer });
  await expect.poll(() => count(page)).toBe(2);
  const after = await objects(page);
  before.forEach((o, i) => {
    expect(after[i].text).toBe(o.text);
    expect(after[i].left).toBeCloseTo(o.left, 1);
    expect(after[i].scale).toBeCloseTo(o.scale, 3);
  });
  await expect(page.locator("#width")).toHaveValue("45");
  await expect(page.locator("#margin-value")).toHaveText("4 mm");
});

test("Ungueltige Projektdatei laesst die Gestaltung stehen", async ({ page }) => {
  await addImage(page);
  const image = { format: "stickermaker", version: 1, settings: {}, objects: [], images: ["https://example.com/a.png"] };
  for (const text of ["kein json", "{}", JSON.stringify(image)]) {
    await page.setInputFiles("#open-project", { name: "x.json", mimeType: "application/json", buffer: Buffer.from(text) });
    await expect(page.locator("#status")).toContainText("keine gültige Projektdatei");
    expect(await count(page)).toBe(1);
  }
});

test("Schliessen warnt nur bei ungespeicherter Gestaltung", async ({ page }) => {
  const warns = () => page.evaluate(() => {
    const e = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });
  expect(await warns()).toBe(false);
  await addImage(page);
  expect(await warns()).toBe(true);
  await Promise.all([page.waitForEvent("download"), page.click("#save-project")]);
  await expect.poll(warns).toBe(false);
});

test("Dateien duerfen ueberall abgelegt werden", async ({ page }) => {
  const { buffer } = await pngOf(page, RED_ON_WHITE);
  const prevented = await page.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([bytes], "a.png", { type: "image/png" }));
    const e = new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true });
    document.querySelector(".preview").dispatchEvent(e);
    return e.defaultPrevented;
  }, buffer.toString("base64"));
  expect(prevented).toBe(true);
  await expect.poll(() => count(page)).toBe(1);
});

test("Bildauswahl ist per Tastatur erreichbar", async ({ page }) => {
  await page.focus("#clear");
  await page.keyboard.press("Tab");
  await expect(page.locator("#upload")).toBeFocused();
});

test("Mitgelieferte Schriften sind geladen", async ({ page }) => {
  const missing = await page.evaluate(() =>
    [...document.getElementById("font").options]
      .map((o) => o.value.split(",")[0].replaceAll("'", ""))
      .filter((name) => ![...document.fonts].some((f) => f.family.replaceAll('"', "") === name && f.status === "loaded")));
  expect(missing).toEqual([]);
});

const build = (page, options, render) =>
  page.evaluate(async ([o, r]) => {
    const m = await import("/js/sticker.js");
    const t = performance.now();
    const s = m.buildSticker(window.stickerEditor, { bridgeMm: 1.5, radiusMm: 0, fill: "#ffffff", ...o });
    const ms = performance.now() - t;
    const el = r && m.renderSticker(window.stickerEditor, s, { dpi: 300, bleedMm: 1 });
    const at = (x, y) => [...el.getContext("2d").getImageData(x, y, 1, 1).data];
    const pixels = r?.map(([x, y]) => at(x < 0 ? el.width + x : x, y < 0 ? el.height + y : y));
    const img = window.stickerEditor.contentObjects()[0];
    return { ms, pixels, motifMm: (img.getScaledWidth() / 2) / s.pxPerMm };
  }, [options, render]);

test("Beschnitt ohne Rand setzt die Randfarben des Motivs fort", async ({ page }) => {
  await addImage(page, [["#c00", 0, 0, 0.5, 1], ["#00c", 0.5, 0, 0.5, 1]]);
  await page.selectOption("#cutout-mode", "none");
  await page.waitForTimeout(200);
  const { pixels } = await build(
    page, { shape: "rect", widthMm: 60, marginMm: 0 }, [[3, 200], [-4, 200], [12, 12], [200, 3]],
  );
  const red = [204, 0, 0, 255];
  expect(pixels).toEqual([red, [0, 0, 204, 255], red, red]);
});

test("Kleine Sticker mit breitem Rand: schnell und masshaltig", async ({ page }) => {
  await addImage(page);
  const { ms, motifMm } = await build(page, { shape: "contour", widthMm: 25, marginMm: 10, bridgeMm: 10 });
  expect(ms).toBeLessThan(1500); // vorher ueber 3 s
  expect(Math.abs((25 - motifMm) / 2 - 10)).toBeLessThan(0.15);
});

test("Bedienelemente bleiben in ihrer Leiste", async ({ page }) => {
  for (const width of [1280, 1000, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const outside = await page.evaluate(() =>
      [...document.querySelectorAll(".topbar, .panel, .preview")].flatMap((bar) => {
        const { left, right } = bar.getBoundingClientRect();
        return [...bar.querySelectorAll("button, select, input, a")]
          .filter((el) => el.offsetParent)
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.left < left - 1 || r.right > right + 1;
          })
          .map((el) => el.id || el.className);
      }));
    expect(outside, `${width} px`).toEqual([]);
  }
});

test("Fehlermeldung uebersteht eine ausstehende Neuberechnung", async ({ page }) => {
  await addImage(page);
  await page.evaluate(async () => {
    const files = new DataTransfer();
    files.items.add(new File(["kein json"], "x.json"));
    const input = document.getElementById("open-project");
    input.files = files.files;
    window.stickerEditor.emitChange();
    input.dispatchEvent(new Event("change"));
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  await expect(page.locator("#status")).toContainText("keine gültige Projektdatei");
  // Die naechste Aenderung raeumt sie weg.
  await setRange(page, "#margin", 4);
  await expect(page.locator("#status")).not.toContainText("Projektdatei");
});

// Anzahl Pixel einer Farbe im gerenderten Inhalt.
const pixelsOf = (page, color) =>
  page.evaluate((rgb) => {
    const e = window.stickerEditor;
    const el = e.render(e.contentRect(), 1);
    const { data } = el.getContext("2d").getImageData(0, 0, el.width, el.height);
    let n = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 250 && rgb.every((v, c) => Math.abs(data[i + c] - v) < 6)) n++;
    }
    return n;
  }, color);

for (const shape of ["straight", "top"]) {
  test(`Schriftrand liegt aussen und verdeckt keine Buchstaben (${shape})`, async ({ page }) => {
    const [black, green] = [[17, 17, 17], [0, 255, 0]];
    await textShape(page, shape);
    await addText(page, "WAVE");
    const letters = await pixelsOf(page, black);
    const width = await page.evaluate(() => window.stickerEditor.contentRect().width);
    await page.locator("#outline-color").fill("#00ff00");
    expect(await pixelsOf(page, green)).toBe(0);
    await setRange(page, "#outline", 8);
    expect(await pixelsOf(page, green)).toBeGreaterThan(1000);
    // Etwas mehr ist normal: geglaettete Kanten waren ohne Rand halb durchsichtig.
    const outlined = await pixelsOf(page, black);
    expect(outlined).toBeGreaterThan(letters * 0.98);
    expect(outlined).toBeLessThan(letters * 1.1);
    const wider = await page.evaluate(() => window.stickerEditor.contentRect().width);
    expect(wider - width).toBeGreaterThan(12);

    // Bleibt beim Wechsel der Textform erhalten und laesst sich zuruecknehmen.
    await textShape(page, shape === "top" ? "straight" : "top");
    expect(await pixelsOf(page, green)).toBeGreaterThan(1000);
    await expect(page.locator("#outline")).toHaveValue("8");
    await page.click("#clear");
    await page.click("#undo");
    expect(await pixelsOf(page, green)).toBeGreaterThan(1000);
    await page.evaluate(() => {
      const { canvas } = window.stickerEditor;
      canvas.setActiveObject(canvas.getObjects()[0]);
    });
    await setRange(page, "#outline", 0);
    expect(await pixelsOf(page, green)).toBe(0);
  });
}
