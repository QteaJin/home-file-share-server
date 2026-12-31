import io
import zipfile

import pytest
from fastapi.testclient import TestClient

from server import Storage, create_app

HEADERS = {"X-FileShare": "1"}


@pytest.fixture
def storage(tmp_path):
    s = Storage(tmp_path / "files")
    s.init()
    return s


@pytest.fixture
def client(storage):
    with TestClient(create_app(storage), headers=HEADERS) as c:
        yield c


def put(client, name, data=b"x", path="", **params):
    return client.put("/api/upload", params={"path": path, "name": name, **params}, content=data)


def names(client, path=""):
    return sorted(i["name"] for i in client.get("/api/list", params={"path": path}).json()["items"])


def mkdir(client, name, path=""):
    assert client.post("/api/mkdir", json={"path": path, "name": name}).status_code == 200


def transfer(client, op, source, dest, conflict="error"):
    body = {"op": op, "dest": dest, "items": [{"path": source, "conflict": conflict}]}
    return client.post("/api/transfer", json=body)


def test_upload_download_and_conflicts(client, storage):
    assert put(client, "отчёт.txt", b"one").status_code == 200
    assert put(client, "отчёт.txt", b"two").status_code == 409
    assert put(client, "отчёт.txt", b"two", conflict="rename").json()["path"] == "отчёт (2).txt"
    assert put(client, "отчёт.txt", b"three", conflict="replace").status_code == 200
    r = client.get("/api/download", params={"path": "отчёт.txt"})
    assert r.content == b"three"
    assert r.headers["content-disposition"].startswith("attachment")
    assert len(client.get("/api/trash").json()["items"]) == 1  # старая версия
    assert not list((storage.root / ".tmp").iterdir())


@pytest.mark.parametrize("path", ["..", "../x", "a/../..", ".trash", ".TRASH/x", "a\\..\\b"])
def test_bad_paths(client, path):
    assert client.get("/api/list", params={"path": path}).status_code in (400, 403, 404)


@pytest.mark.parametrize("name", ["..", "a/b", "a\\b", "con:", "x.", "", ".trash"])
def test_bad_names(client, name):
    assert put(client, name).status_code == 400


def test_header_required(client):
    r = client.post("/api/mkdir", json={"path": "", "name": "x"}, headers={"X-FileShare": "0"})
    assert r.status_code == 403


def test_missing_disk(client, storage):
    (storage.root / ".fileshare").unlink()
    assert client.get("/api/list").status_code == 503
    assert put(client, "a.txt").status_code == 503
    assert not (storage.root / "a.txt").exists()


def test_folders_zip(client):
    mkdir(client, "Фото")
    client.post("/api/makedirs", json={"path": "Фото", "names": ["2026/пусто"]})
    put(client, "a.jpg", b"img", path="Фото/2026")
    put(client, "b.txt", b"b")
    r = client.get("/api/zip", params=[("path", "Фото"), ("path", "b.txt")])
    z = zipfile.ZipFile(io.BytesIO(r.content))
    assert sorted(z.namelist()) == ["b.txt", "Фото/2026/a.jpg", "Фото/2026/пусто/"]
    assert z.read("Фото/2026/a.jpg") == b"img"


def test_copy_move_rename(client):
    mkdir(client, "a")
    mkdir(client, "a", path="a")
    put(client, "f.txt", path="a")
    assert transfer(client, "copy", "a", "a/a").status_code == 400  # внутрь себя
    assert transfer(client, "move", "a/a", "", "replace").status_code == 400  # замена родителя
    assert transfer(client, "copy", "a/f.txt", "a").status_code == 200
    assert names(client, "a") == ["a", "f (2).txt", "f.txt"]
    assert transfer(client, "move", "a/f.txt", "").status_code == 200
    assert names(client) == ["a", "f.txt"]
    assert client.post("/api/rename", json={"path": "f.txt", "name": "a"}).status_code == 409
    assert client.post("/api/rename", json={"path": "f.txt", "name": "F.txt"}).status_code == 200
    assert names(client) == ["F.txt", "a"]


def test_trash(client):
    mkdir(client, "d")
    put(client, "f.txt", path="d")
    client.post("/api/delete", json={"paths": ["d/f.txt"]})
    client.post("/api/delete", json={"paths": ["d"]})
    items = client.get("/api/trash").json()["items"]
    file_id = next(i["id"] for i in items if i["name"] == "f.txt")
    client.post("/api/trash/restore", json={"ids": [file_id]})
    assert names(client, "d") == ["f.txt"]  # папка воссоздана
    client.post("/api/delete?permanent=true", json={"paths": ["d"]})
    assert names(client) == []
    assert client.post("/api/delete", json={"paths": [""]}).status_code == 400


def test_old_trash_is_purged(client, storage):
    put(client, "f.txt")
    client.post("/api/delete", json={"paths": ["f.txt"]})
    storage.trash_days = -1
    storage.cleanup()
    assert client.get("/api/trash").json()["items"] == []


def test_view(client):
    put(client, "a.SVG", b"<svg/>")
    put(client, "page.html", b"<script></script>")
    r = client.get("/api/view", params={"path": "a.SVG"})
    assert r.headers["content-type"].startswith("image/svg+xml")
    assert r.headers["content-security-policy"].startswith("sandbox")
    assert "content-disposition" not in r.headers
    assert client.get("/api/view", params={"path": "page.html"}).status_code == 400
