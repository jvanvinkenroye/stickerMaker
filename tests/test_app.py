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


def test_anleitung_screenshots_exist(client: FlaskClient) -> None:
    html = client.get("/anleitung").text
    images = re.findall(r'src="(/static/tutorial/[^"]+)"', html)
    assert len(images) == 10
    for src in images:
        assert client.get(src).status_code == 200, src
    for anchor in re.findall(r'href="#([^"]+)"', html):
        assert f'id="{anchor}"' in html, anchor


def test_static_build_uses_relative_paths(tmp_path: Path) -> None:
    build(tmp_path)
    for page in ("index.html", "anleitung.html"):
        html = (tmp_path / page).read_text(encoding="utf-8")
        links = re.findall(r'(?:src|href)="([^"#]+)"', html)
        assert links
        for link in links:
            if link.startswith("data:"):
                continue
            assert not link.startswith("/"), link
            assert (tmp_path / link).exists(), link
