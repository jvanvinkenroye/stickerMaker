"""Statische Fassung fuer GitHub Pages: python -m stickermaker.build ZIEL"""

import shutil
import sys
from pathlib import Path

from flask import render_template

from stickermaker.app import create_app


def build(target: Path) -> None:
    app = create_app()
    target.mkdir(parents=True, exist_ok=True)
    for page in ("index.html", "anleitung.html"):
        with app.test_request_context():
            html = render_template(page)
        # Pages liefert unter /<repo>/ aus, deshalb relative statt absoluter Pfade.
        html = (
            html.replace('"/static/', '"static/')
            .replace('href="/anleitung"', 'href="anleitung.html"')
            .replace('href="/"', 'href="./"')
        )
        (target / page).write_text(html, encoding="utf-8")
    shutil.copytree(
        Path(app.root_path) / "static", target / "static", dirs_exist_ok=True
    )


if __name__ == "__main__":
    build(Path(sys.argv[1]))
