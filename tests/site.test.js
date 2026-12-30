import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import { serve } from "../scripts/serve.js";

const SITE = new URL("../site/", import.meta.url);
const read = (path) => readFileSync(new URL(path, SITE), "utf8");
const PAGES = ["index.html", "anleitung.html"];
const matches = (text, pattern) => [...text.matchAll(pattern)].map((m) => m[1]);

test("Verweise sind relativ und zeigen auf vorhandene Dateien", () => {
  // GitHub Pages liefert unter /stickerMaker/ aus, absolute Pfade liefen ins Leere.
  for (const page of PAGES) {
    const links = matches(read(page), /(?:src|href)="([^"#]+)"/g).filter((l) => !/^(data:|https:)/.test(l));
    assert.ok(links.length > 3);
    for (const link of links) {
      assert.ok(!link.startsWith("/"), `${page}: ${link}`);
      assert.ok(existsSync(new URL(link, SITE)), `${page}: ${link}`);
    }
  }
  for (const url of matches(read("fonts/fonts.css"), /url\("([^"]+)"\)/g)) {
    assert.ok(existsSync(new URL(`fonts/${url}`, SITE)), url);
  }
});

test("Jede im Code benutzte id gibt es im HTML", () => {
  const html = read("index.html");
  const js = ["tools", "crop"].map((m) => read(`js/${m}.js`)).join("");
  for (const id of new Set(matches(js, /\$\("([\w-]+)"\)/g))) assert.ok(html.includes(`id="${id}"`), id);
});

test("Anleitung: Sprungmarken stimmen, alle Screenshots werden benutzt", () => {
  const html = read("anleitung.html");
  for (const id of matches(html, /href="#([^"]+)"/g)) assert.ok(html.includes(`id="${id}"`), id);
  const images = matches(html, /src="tutorial\/([^"]+)"/g);
  assert.deepEqual(images.sort(), readdirSync(new URL("tutorial/", SITE)).sort());
});

test("Entwicklungsserver liefert nur Dateien aus site/", async () => {
  const server = await serve(0);
  try {
    const status = async (path) => (await fetch(server.url + path)).status;
    assert.equal(await status(""), 200);
    assert.match((await fetch(`${server.url}js/tools.js`)).headers.get("content-type"), /javascript/);
    for (const path of ["fehlt.html", "..%2fpackage.json", "..%2f..%2f..%2fetc%2fpasswd", "%zz"]) {
      assert.equal(await status(path), 404, path);
    }
  } finally {
    server.close();
  }
});
