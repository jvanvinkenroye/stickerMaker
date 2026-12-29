// Text entlang eines Kreisbogens um die Flaechenmitte.
// Fabrics eingebautes "text on path" ist laut Doku unfertig (Bounding-Box, Editieren),
// daher setzen wir jeden Buchstaben als eigenes Textobjekt in eine Gruppe.
const { FabricText, Group } = window.fabric;

export const CURVE_DEFAULTS = {
  side: "top", // "top": Bogen oben, liest im Uhrzeigersinn; "bottom": Bogen unten
  radiusPct: 100, // Prozent des groessten Bogenradius
  offsetDeg: 0, // Drehung um die Flaechenmitte
  spacing: 2, // zusaetzlicher Buchstabenabstand in px
};

// Umrandung aussen um die Schrift. Fabric zeichnet Striche mittig auf die Kante, die
// innere Haelfte verdeckt die Fuellung.
export function outlineProps({ outline = 0, outlineColor = null }) {
  return outline > 0
    ? { stroke: outlineColor, strokeWidth: 2 * outline, paintFirst: "stroke", strokeLineJoin: "round" }
    : { stroke: null, strokeWidth: 0 };
}

// spec: { text, fontFamily, fill, fontSize, outline, outlineColor, side, radiusPct, offsetDeg, spacing }
// center: Mittelpunkt des Kreises in Canvas-Koordinaten, safeRadius: Radius in px
export function buildCurvedText(spec, center, safeRadius) {
  // Ein Bogen hat nur eine Zeile.
  const letters = [...spec.text.trim().replace(/\s*\n\s*/g, " ")];
  const { fontFamily, fontSize, fill } = spec;
  const create = (ch, extra) =>
    new FabricText(ch, {
      fontFamily, fontSize, fill, strokeWidth: 0, originX: "center", originY: "center", ...extra,
    });
  const chars = letters.map((ch) => create(ch));
  if (!chars.length) return null;

  // Aussenkante der Schrift liegt auf dem gewaehlten Radius, damit "100 %" genau
  // dem groessten Bogenradius entspricht; die Buchstabenmitte sitzt eine halbe Hoehe innen.
  const outer = (safeRadius * spec.radiusPct) / 100;
  const charHeight = Math.max(...chars.map((c) => c.height));
  const r = Math.max(outer - charHeight / 2, 1);

  const advances = chars.map((c) => c.width + spec.spacing);
  const total = advances.reduce((a, b) => a + b, 0) - spec.spacing;
  const offset = (spec.offsetDeg * Math.PI) / 180;
  const top = spec.side !== "bottom";

  let run = -total / 2;
  chars.forEach((c, i) => {
    const a = (run + c.width / 2) / r; // Bogenwinkel des Buchstabens, 0 = Mitte des Textes
    run += advances[i];
    // Oben: Winkel von 12 Uhr im Uhrzeigersinn, Buchstaben stehen nach aussen.
    // Unten: Winkel von 6 Uhr gegen den Uhrzeigersinn, Buchstaben stehen nach innen.
    const theta = top ? a + offset : Math.PI - a + offset;
    c.set({
      left: center.x + r * Math.sin(theta),
      top: center.y - r * Math.cos(theta),
      angle: ((top ? theta : theta - Math.PI) * 180) / Math.PI,
    });
  });

  // Alle Umrandungen unter alle Buchstaben, sonst verdecken sie den Nachbarn.
  const outlines = spec.outline > 0
    ? chars.map(({ text, left, top: y, angle }) => create(text, { left, top: y, angle, fill: spec.outlineColor, ...outlineProps(spec) }))
    : [];
  return new Group([...outlines, ...chars], {
    curvedText: { ...spec },
    // Bogentext wird ueber Seitenleiste und Ziehen (= Drehen um die Mitte) bedient;
    // freies Verschieben/Skalieren wuerde ihn vom Kreis loesen.
    lockMovementX: true,
    lockMovementY: true,
    hasControls: false,
    perPixelTargetFind: true,
    hoverCursor: "grab",
    moveCursor: "grabbing",
  });
}
