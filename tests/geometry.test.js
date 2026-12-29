import assert from "node:assert/strict";
import test from "node:test";

import { offsetContour, ringArea, ringsBounds } from "../src/stickermaker/static/js/contour.js";
import { cutout, hasWhiteBorder, suggestMode } from "../src/stickermaker/static/js/cutout.js";
import { A4_MM, SPACINGS, registrationMarks, sheetContent, sheetCutPdf, sheetCutSvg, sheetLayout } from "../src/stickermaker/static/js/sheet.js";

function maskOf(w, h, inside) {
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mask[y * w + x] = inside(x, y) ? 1 : 0;
  return mask;
}

function imageOf(w, h, color) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...color(x, y), 255], (y * w + x) * 4);
  return { data, width: w, height: h };
}

const near = (actual, expected, tol) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${actual} statt ${expected} ± ${tol}`);

test("Kontur liegt im gewuenschten Abstand", () => {
  const mask = maskOf(200, 200, (x, y) => Math.hypot(x - 99.5, y - 99.5) < 80);
  const rings = offsetContour(mask, 200, 200, { margin: 20, bridge: 5, tolerance: 0.2 });
  assert.equal(rings.length, 1);
  near(ringArea(rings[0]), Math.PI * 100 ** 2, 700);
  const b = ringsBounds(rings);
  near(b.x1 - b.x0, 200, 2);
});

test("Loecher werden gefuellt, Luecken nur bei genug Bruecke verbunden", () => {
  const ring = maskOf(100, 100, (x, y) => Math.abs(Math.hypot(x - 50, y - 50) - 35) < 4);
  assert.equal(offsetContour(ring, 100, 100, { margin: 3, bridge: 0, tolerance: 0.2 }).length, 1);
  const two = maskOf(150, 60, (x, y) => y > 5 && y < 55 && (x < 60 || x > 90));
  assert.equal(offsetContour(two, 150, 60, { margin: 4, bridge: 0, tolerance: 0.2 }).length, 2);
  assert.equal(offsetContour(two, 150, 60, { margin: 4, bridge: 14, tolerance: 0.2 }).length, 1);
});

test("Einfarbiger Hintergrund verschwindet, gleiche Farbe im Motiv bleibt", () => {
  const img = imageOf(40, 40, (x, y) => {
    const d = Math.max(Math.abs(x - 20), Math.abs(y - 20));
    return d < 4 || d > 12 ? [240, 240, 240] : [200, 0, 0];
  });
  assert.equal(suggestMode(img), "flat");
  const out = cutout(img, "flat");
  assert.equal(out.data[3], 0);
  assert.equal(out.data[(20 * 40 + 20) * 4 + 3], 255);
  assert.equal(cutout(img, "flat-all").data[(20 * 40 + 20) * 4 + 3], 0);
  assert.equal(img.data[3], 255, "Original bleibt unveraendert");
});

test("Tinte bleibt, Papier verschwindet", () => {
  const out = cutout(imageOf(20, 20, (x) => (x === 10 ? [20, 20, 20] : [230, 220, 200])), "ink");
  assert.equal(out.data[(5 * 20 + 10) * 4 + 3], 255);
  assert.equal(out.data[(5 * 20 + 3) * 4 + 3], 0);
});

test("Fotografierter Sticker: nur das Innere des weissen Randes bleibt", () => {
  const img = imageOf(60, 60, (x, y) => {
    const d = Math.hypot(x - 30, y - 30);
    return d < 15 ? [30, 60, 160] : d < 22 ? [220, 215, 210] : [110, 80, 50];
  });
  const out = cutout(img, "border");
  assert.equal(out.data[3], 0);
  assert.equal(out.data[(30 * 60 + 30) * 4 + 3], 255);
  assert.ok(out.data[(30 * 60 + 48) * 4 + 2] >= 254, "Rand ist weiss abgeglichen");
});

test("Layout bleibt im Druckbereich und dreht, wenn es mehr bringt", () => {
  for (const spacing of ["normal", "tight"]) {
    for (const [w, h, round] of [[60, 40, false], [90, 50, false], [50, 50, true], [194, 100, false]]) {
      const layout = sheetLayout(w, h, { round, spacing });
      const [cw, ch] = layout.rotated ? [h, w] : [w, h];
      const { margin, gap } = SPACINGS[spacing];
      assert.ok(layout.cells.length > 0);
      layout.cells.forEach((p, i) => {
        assert.ok(p.x >= margin - 1e-6 && p.x + cw <= A4_MM.width - margin + 1e-6);
        assert.ok(p.y >= margin - 1e-6 && p.y + ch <= A4_MM.height - margin + 1e-6);
        for (const q of layout.cells.slice(i + 1)) {
          if (round) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) >= w + gap - 1e-6);
          else assert.ok(Math.abs(p.x - q.x) >= cw + gap - 1e-6 || Math.abs(p.y - q.y) >= ch + gap - 1e-6);
        }
      });
    }
  }
  assert.equal(sheetLayout(100, 60).rotated, true);
  assert.equal(sheetLayout(250, 250).cells.length, 0);
});

test("Schnittdatei: absolute mm-Pfade ohne transform und use", () => {
  const ring = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }, { x: 0, y: 60 }];
  const layout = sheetLayout(100, 60);
  const svg = sheetCutSvg([ring], 60, layout);
  assert.match(svg, /width="210.000mm" height="297.000mm"/);
  assert.equal(svg.match(/<path/g).length, layout.cells.length);
  assert.doesNotMatch(svg, /transform|<use/);
});

test("Runde Sticker werden im PDF beschnitten, damit Nachbarn frei bleiben", () => {
  const ring = [{ x: 0, y: 25 }, { x: 25, y: 0 }, { x: 50, y: 25 }, { x: 25, y: 50 }];
  const layout = sheetLayout(50, 50, { round: true });
  const clips = sheetContent([ring], 50, 50, 1, layout).match(/ W n /g);
  assert.equal(clips.length, layout.cells.length);
});

test("Vorhandener weisser Rand wird erkannt", () => {
  const disc = (rim) => cutout(imageOf(120, 120, (x, y) => {
    const d = Math.hypot(x - 60, y - 60);
    return d < 40 ? [30, 60, 160] : d < 50 ? rim : [154, 154, 154];
  }), "flat");
  assert.equal(hasWhiteBorder(disc([252, 252, 250])), true);
  assert.equal(hasWhiteBorder(disc([200, 40, 40])), false);
});

test("Passermarken bleiben frei und stehen in beiden Dateien gleich", () => {
  const points = registrationMarks().flat(2);
  for (const spacing of ["normal", "tight"]) {
    for (let w = 10; w <= 194; w += 3.7) {
      for (const [h, round] of [[w * 0.6, false], [w * 1.2, false], [w, true]]) {
        const layout = sheetLayout(w, h, { round, spacing, marks: true });
        assert.ok(layout.cells.length > 0, `${w} x ${h}`);
        const [cw, ch] = layout.rotated ? [h, w] : [w, h];
        for (const c of layout.cells) {
          for (const p of points) {
            const dx = Math.max(c.x - p.x, 0, p.x - c.x - cw);
            const dy = Math.max(c.y - p.y, 0, p.y - c.y - ch);
            const gap = round
              ? Math.hypot(p.x - c.x - w / 2, p.y - c.y - w / 2) - w / 2
              : Math.hypot(dx, dy);
            assert.ok(gap >= 1.4, `Marke zu nah: ${w} x ${h}, ${gap}`);
          }
        }
      }
    }
  }
  const ring = [{ x: 0, y: 0 }, { x: 57, y: 0 }, { x: 57, y: 69 }, { x: 0, y: 69 }];
  const layout = sheetLayout(57, 69, { spacing: "tight", marks: true });
  assert.equal(sheetCutSvg([ring], 69, layout).match(/id="passermarke-/g).length, 4);
  assert.match(sheetContent([ring], 57, 69, 1, layout, false), / S$/);
  const without = sheetLayout(57, 69, { spacing: "tight" });
  assert.doesNotMatch(sheetCutSvg([ring], 69, without), /passermarke/);
});

test("Rote Schnittlinien: Marken bekommen im SVG eine andere Farbe", () => {
  const ring = [{ x: 0, y: 0 }, { x: 57, y: 0 }, { x: 57, y: 69 }, { x: 0, y: 69 }];
  const layout = sheetLayout(57, 69, { spacing: "tight", marks: true });
  const colors = (svg) => {
    const paths = svg.match(/<path[^>]*>/g);
    const of = (list) => [...new Set(list.map((p) => p.match(/stroke="([^"]+)"/)[1]))];
    assert.ok(paths.every((p) => p.includes('fill="none"')));
    return {
      cut: of(paths.filter((p) => !p.includes("passermarke"))),
      marks: of(paths.filter((p) => p.includes("passermarke"))),
    };
  };
  assert.deepEqual(colors(sheetCutSvg([ring], 69, layout)), { cut: ["#000000"], marks: ["#ff0000"] });
  assert.deepEqual(colors(sheetCutSvg([ring], 69, layout, true)), { cut: ["#ff0000"], marks: ["#0000ff"] });
});

test("Passermarken werden im PDF rot gedruckt, Konturen bleiben grau", () => {
  const ring = [{ x: 0, y: 0 }, { x: 57, y: 0 }, { x: 57, y: 69 }, { x: 0, y: 69 }];
  const content = sheetContent([ring], 57, 69, 1, sheetLayout(57, 69, { marks: true }));
  assert.ok(content.indexOf("0.565 G") < content.indexOf("1 0 0 RG"));
  assert.equal(content.split("1 0 0 RG")[1].match(/ S$/gm).length, 12);
});

test("Schnitt-PDF enthaelt dieselben Linien und Farben wie die SVG", async () => {
  const mm = 72 / 25.4;
  const ring = [{ x: 0, y: 0 }, { x: 57, y: 0 }, { x: 50, y: 69 }, { x: 0, y: 60 }];
  const layout = sheetLayout(57, 69, { spacing: "tight", marks: true });
  const fromSvg = [...sheetCutSvg([ring], 69, layout).matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => [+m[1], +m[2]]);
  for (const [redCut, colors] of [[false, ["0 0 0 RG", "1 0 0 RG"]], [true, ["1 0 0 RG", "0 0 1 RG"]]]) {
    const text = await sheetCutPdf([ring], 69, layout, redCut).text();
    assert.deepEqual(text.match(/\d \d \d RG/g), colors);
    assert.match(text, /MediaBox \[0 0 595\.276 841\.890\]/);
    assert.doesNotMatch(text, /Im1/);
    const fromPdf = [...text.matchAll(/(-?[\d.]+) (-?[\d.]+) [ml]\b/g)].map((m) => [m[1] / mm, A4_MM.height - m[2] / mm]);
    assert.equal(fromPdf.length, fromSvg.length);
    fromPdf.forEach(([x, y], i) => {
      near(x, fromSvg[i][0], 0.002);
      near(y, fromSvg[i][1], 0.002);
    });
  }
});
