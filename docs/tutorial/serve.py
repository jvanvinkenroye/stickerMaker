"""Startet die App fuer die Tutorial-Screenshots, zusaetzlich mit helper.js.

Wird von shots.yml ueber den server:-Eintrag gestartet.
"""

from pathlib import Path

from flask import send_from_directory
from flask.typing import ResponseReturnValue

from stickermaker import create_app

HERE = Path(__file__).resolve().parent
PORT = 5099

app = create_app()


@app.get("/tutorial-helper.js")
def tutorial_helper() -> ResponseReturnValue:
    return send_from_directory(HERE, "helper.js", mimetype="text/javascript")


if __name__ == "__main__":
    app.run(port=PORT)
