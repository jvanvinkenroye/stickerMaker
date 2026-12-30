# Sticker-Designer

Browser-Editor für Print-and-Cut-Sticker: Bild oder Text einfügen, die Schnittkontur
entsteht automatisch. Ausgegeben werden ein A4-Druckbogen und die passende
Schnittdatei, gedacht für den Brother ScanNCut und für Lasercutter. Aufbau und Teile des Codes stammen aus
[buttonMaker](https://github.com/jvanvinkenroye/buttonMaker).

**Demo:** <https://jvanvinkenroye.github.io/stickerMaker/> ·
**Anleitung:** <https://jvanvinkenroye.github.io/stickerMaker/anleitung.html>

![Editor mit einem Pilz-Sticker, Bogentext und Schnittkontur](site/tutorial/06-text.png)

## Funktionen

- Bilder zuschneiden und freistellen, auch Zeichnungen auf Papier und Fotos gedruckter Sticker
- Gerader Text und Bogentext mit andersfarbiger Umrandung, fünf mitgelieferte Schriften
- Schnittform als Kontur, eckig oder rund, Maße in mm
- A4-Druckbogen als PDF mit Passermarken, Schnittkonturen als SVG oder PDF
- Rote Schnittlinien und blaue Marken für Lasercutter
- Rückgängig, Projektdateien zum Speichern und Weiterarbeiten
- Läuft am Rechner und auf dem Handy

Die Bilder verlassen den Browser nicht, die Seite besteht nur aus statischen Dateien.

## Starten

```bash
npm start                                    # http://127.0.0.1:5000
```

Braucht nur Node ab Version 20, für den Start muss nichts installiert werden. Ein anderer
Port geht mit `npm start -- 8080`.

## Bedienung

Ausführlich mit Bildern in der [Anleitung](https://jvanvinkenroye.github.io/stickerMaker/anleitung.html),
lokal unter `/anleitung.html`. In Kürze:

1. **Bild** wählen, einen **Ausschnitt** festlegen (Rechteck, Ellipse oder Freihand) und
   bei Bedarf freistellen (Hintergrund, Zeichnung auf Papier oder
   Foto eines Stickers mit weißem Rand), **Text** ergänzen,
   auf Wunsch mit andersfarbiger **Umrandung**.
2. **Form** wählen: Kontur, eckig mit runden Ecken oder rund. Breite und Rand in mm.
   Zerfällt die Kontur in mehrere Teile, „Lücken schließen“ erhöhen.
3. **Druckbogen (PDF)** in Originalgröße (100 %) drucken. Die graue Linie macht die
   Kontur für den Scanner sichtbar und lässt sich abschalten.
   Passermarken in den vier Ecken stehen in Druck- und Schnittdatei an denselben Stellen: Schnittdatei
   verschieben, bis die Marken auf den gedruckten liegen. Oben links ist es ein Quadrat,
   sonst Kreise. Beide Male sind sie rot, in der SVG heißen sie `passermarke-1` bis `-4`.
   „Schnittlinien rot (Laser)“ färbt in den Schnittdateien die Konturen rot und die Marken blau.
4. **Schnittkonturen** (SVG oder PDF) mit denselben Positionen an den Plotter geben, oder den
   gedruckten Bogen direkt am Gerät scannen.

Einzeln gibt es den Sticker als transparentes PNG (300 dpi) und die Kontur als SVG oder PDF.

**Projekt speichern** lädt die Gestaltung samt Originalbildern als `.sticker.json` herunter,
**Projekt öffnen** stellt sie wieder her. Rückgängig (Strg+Z) gilt für die Arbeitsfläche,
nicht für die Regler unter „Sticker“ und „A4-Bogen“.

## Aufbau

`site/` ist die fertige Seite und wird unverändert veröffentlicht, einen Build-Schritt gibt es
nicht. Die Module liegen in `site/js/`:

| Modul | Aufgabe |
| --- | --- |
| `crop.js` | Dialog für den Bildausschnitt |
| `image.js` | Bilder lesen, zuschneiden, verkleinern |
| `cutout.js` | Freistellen auf Pixelebene |
| `contour.js` | Kontur aus der Pixelmaske: Distanzfeld, Isolinie, Knoten ausdünnen |
| `sticker.js` | Schnittform, mm-Maßstab und Druckbild |
| `sheet.js` | A4-Layout, Druck-PDF, Schnittdateien als SVG (absolute mm-Pfade, kein `transform`) und PDF |
| `editor.js`, `curved-text.js` | Fabric-Arbeitsfläche, Gesten, Bogentext, Umrandung |
| `project.js` | Rückgängig-Verlauf, Projektdatei |
| `export.js`, `tools.js` | Downloads, Bedienelemente |

## Prüfen

```bash
npm test                                     # Geometrie und Verweise, braucht nur Node
npm ci && npx playwright install chromium    # einmalig für die nächsten beiden
npm run lint
npm run e2e                                  # Bedienung im Browser, startet die App selbst
```

## Screenshots der Anleitung

Nach Änderungen an der Oberfläche neu erzeugen, braucht dieselbe Einrichtung wie die
Browser-Tests:

```bash
npm run shots                                # alle
npm run shots -- 06-text                     # nur einzelne
```

## Veröffentlichen

Jeder Push auf `main` läuft durch `.github/workflows/ci.yml`: erst alle Prüfungen, dann
geht `site/` auf GitHub Pages.

## Lizenz

[MIT](LICENSE). Fabric.js 6.9.1 (`site/vendor/`) steht ebenfalls unter MIT. Die Schriften
in `site/fonts/` (Arimo, Gelasio, Cousine, Anton, Comic Neue) stehen unter der SIL Open
Font License 1.1, die Lizenztexte liegen daneben.
