// Erzeugt die Screenshots der Anleitung: npm run shots [Name ...]
// Jedes Bild laedt den Editor neu und stellt per helper.js einen Zustand her.
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { serve } from "../../scripts/serve.js";

const HELPER = fileURLToPath(new URL("helper.js", import.meta.url));
const OUT = fileURLToPath(new URL("../../site/tutorial/", import.meta.url));
const PARALLEL = 3;
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

// area: Bild umfasst alle genannten Elemente samt `padding`, sonst das ganze Fenster.
const SHOTS = [
  { name: "01-uebersicht", step: "start" },
  { name: "02-bild", step: "upload" },
  { name: "03-ausschnitt", step: "crop", area: ["#crop-dialog"], padding: 8 },
  { name: "04-freigestellt", step: "cropped" },
  { name: "05-form", step: "shape", area: ["#sticker-options"], padding: 8 },
  { name: "06-text", step: "text" },
  { name: "07-download", step: "final", area: [".preview .preview-frame", "#download-contour-pdf"], padding: 8 },
  { name: "08-bogen", step: "sheets", area: ["#tutorial-demo"] },
  { name: "09-passermarken", step: "marks", area: ["#tutorial-demo"] },
  { name: "10-handy", step: "final", viewport: PHONE },
  { name: "11-laser", step: "laser", area: ["#tutorial-demo"] },
];

const boundsOf = (page, selectors, padding) =>
  page.evaluate(([list, pad]) => {
    const r = list.map((s) => document.querySelector(s).getBoundingClientRect());
    const x = Math.min(...r.map((b) => b.left)) - pad;
    const y = Math.min(...r.map((b) => b.top)) - pad;
    return {
      x: x + window.scrollX,
      y: y + window.scrollY,
      width: Math.max(...r.map((b) => b.right)) + pad - x,
      height: Math.max(...r.map((b) => b.bottom)) + pad - y,
    };
  }, [selectors, padding]);

async function take(browser, url, { name, step, area, padding = 0, viewport = DESKTOP }) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2 });
  await page.route("**/tutorial-helper.js", (route) =>
    route.fulfill({ path: HELPER, contentType: "text/javascript" }));
  await page.goto(url);
  await page.evaluate((s) => import("/tutorial-helper.js").then((m) => m.step(s)), step);
  const clip = area && (await boundsOf(page, area, padding));
  // Ein modaler Dialog haengt am Fenster, nicht an der Seite.
  const fullPage = Boolean(area) && step !== "crop";
  await page.screenshot({ path: `${OUT}${name}.png`, clip, fullPage });
  await page.close();
  console.log(name);
}

const wanted = process.argv.slice(2);
const server = await serve(0);
const browser = await chromium.launch();
try {
  const shots = SHOTS.filter((s) => !wanted.length || wanted.includes(s.name));
  for (let i = 0; i < shots.length; i += PARALLEL) {
    await Promise.all(shots.slice(i, i + PARALLEL).map((s) => take(browser, server.url, s)));
  }
} finally {
  await browser.close();
  server.close();
}
