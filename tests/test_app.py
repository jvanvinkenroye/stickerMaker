import re
from pathlib import Path

import pytest
from flask.testing import FlaskClient

from stickermaker import create_app
from stickermaker.build import build


@pytest.fixture
def client() -> FlaskClient:
    return create_app().test_client()


def test_index_assets_exist(client: FlaskClient) -> None:
    resp = client.get("/")
    assert resp.status_code == 200
    assets = re.findall(r'(?:src|href)="(/static/[^"]+)"', resp.text)
    assert len(assets) == 3
    for asset in assets:
        assert client.get(asset).status_code == 200, asset


def test_every_id_used_in_js_exists(client: FlaskClient) -> None:
    js = "".join(client.get(f"/static/js/{m}.js").text for m in ("tools", "crop"))
    html = client.get("/").text
    for element_id in set(re.findall(r'\$\("([\w-]+)"\)', js)):
        assert f'id="{element_id}"' in html, element_id


def test_healthz(client: FlaskClient) -> None:
    assert client.get("/healthz").get_json() == {"status": "ok"}


def test_static_build_uses_relative_paths(tmp_path: Path) -> None:
    build(tmp_path)
    html = (tmp_path / "index.html").read_text(encoding="utf-8")
    assert not re.findall(r'(?:src|href)="/', html)
    assets = re.findall(r'(?:src|href)="(static/[^"]+)"', html)
    assert len(assets) == 3
    for asset in assets:
        assert (tmp_path / asset).is_file(), asset
