"""Домашний файлообменник: веб-проводник для локальной сети."""

import argparse
import asyncio
import configparser
import json
import os
import shutil
import stat
import threading
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import quote

import uvicorn
from fastapi import APIRouter, Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.requests import ClientDisconnect
from zipstream import ZIP_STORED, ZipStream

STATIC = Path(__file__).parent / "static"
MARKER = ".fileshare"  # есть только на настоящем диске хранилища
TRASH = ".trash"
TMP = ".tmp"
RESERVED = {MARKER, TRASH, TMP}
# Что можно открыть прямо в браузере; всё остальное только скачивается
VIEW_TYPES = {
    ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif",
    ".bmp": "image/bmp", ".webp": "image/webp", ".svg": "image/svg+xml",
    ".txt": "text/plain", ".md": "text/plain",
}
BAD_CHARS = set('\\/:*?"<>|')  # запрещены в Windows, а клиенты в основном оттуда
SEARCH_LIMIT = 500


def error(status: int, code: str, name: str = "") -> HTTPException:
    """Ошибка для пользователя: текст на нужном языке подставляет страница."""
    return HTTPException(status, {"code": code, "name": name})


class Storage:
    def __init__(self, root: Path, trash_days: int = 30):
        self.root = Path(root)
        self.trash_days = trash_days
        self.lock = threading.RLock()  # выбор свободного имени + переименование

    # ---------- проверки и пути ----------

    def check_ready(self):
        # Без маркера диск не примонтирован: писать на системный диск нельзя.
        if not (self.root / MARKER).is_file():
            raise error(503, "disk_offline")

    def init(self):
        self.root.mkdir(parents=True, exist_ok=True)
        (self.root / MARKER).touch()

    @staticmethod
    def check_name(name: str) -> str:
        if (
            not name
            or name in (".", "..")
            or any(c in BAD_CHARS or ord(c) < 32 for c in name)
            or name[-1] in ". "
            or len(name.encode("utf-8", "replace")) > 240
        ):
            raise error(400, "bad_name", name)
        return name

    def resolve(self, rel: str) -> Path:
        parts = [p for p in rel.split("/") if p]
        if any(p in (".", "..") or "\\" in p or "\0" in p for p in parts):
            raise error(400, "bad_path")
        if parts and parts[0].lower() in RESERVED:
            raise error(403, "reserved")
        path = self.root
        for part in parts:
            path = path / part
            if path.is_symlink():
                raise error(403, "links")
        return path

    def existing(self, rel: str) -> Path:
        path = self.resolve(rel)
        if not path.exists():
            raise error(404, "not_found", rel)
        return path

    def item(self, rel: str) -> Path:
        path = self.existing(rel)
        if path == self.root:
            raise error(400, "root")
        return path

    def directory(self, rel: str) -> Path:
        path = self.existing(rel)
        if not path.is_dir():
            raise error(400, "not_folder")
        return path

    def rel(self, path: Path) -> str:
        return "" if path == self.root else path.relative_to(self.root).as_posix()

    @staticmethod
    def free_name(folder: Path, name: str, is_dir: bool) -> Path:
        """'файл.txt' -> 'файл (2).txt', если имя занято."""
        target = folder / name
        stem, suffix = (name, "") if is_dir else os.path.splitext(name)
        n = 2
        while os.path.lexists(target):
            target = folder / f"{stem} ({n}){suffix}"
            n += 1
        return target

    # ---------- чтение ----------

    def entry(self, path: Path, st: os.stat_result) -> dict:
        is_dir = stat.S_ISDIR(st.st_mode)
        return {
            "name": path.name,
            "path": self.rel(path),
            "dir": is_dir,
            "size": 0 if is_dir else st.st_size,
            "mtime": st.st_mtime,
        }

    def scan(self, folder: Path):
        with os.scandir(folder) as it:
            for e in it:
                if folder == self.root and e.name.lower() in RESERVED:
                    continue
                if e.is_symlink():
                    continue
                try:
                    yield self.entry(Path(e.path), e.stat())
                except OSError:
                    continue  # файл исчез или повреждён

    def search(self, folder: Path, query: str) -> list:
        query = query.casefold()
        found, queue = [], [folder]
        while queue and len(found) < SEARCH_LIMIT:
            try:
                items = list(self.scan(queue.pop(0)))
            except OSError:
                continue
            for item in items:
                if query in item["name"].casefold():
                    found.append(item)
                if item["dir"]:
                    queue.append(self.root / item["path"])
        return found[:SEARCH_LIMIT]

    def tree_info(self, path: Path) -> dict:
        size = files = folders = 0
        if path.is_file():
            return {"size": path.stat().st_size, "files": 1, "folders": 0}
        queue = [path]
        while queue:
            for item in self.scan(queue.pop()):
                if item["dir"]:
                    folders += 1
                    queue.append(self.root / item["path"])
                else:
                    files += 1
                    size += item["size"]
        return {"size": size, "files": files, "folders": folders}

    # ---------- корзина ----------

    def to_trash(self, path: Path):
        item_dir = self.root / TRASH / uuid.uuid4().hex
        (item_dir / "data").mkdir(parents=True)
        info = {"path": self.rel(path), "deleted": time.time(), "dir": path.is_dir()}
        (item_dir / "info.json").write_text(json.dumps(info), encoding="utf-8")
        os.rename(path, item_dir / "data" / path.name)

    def trash_list(self) -> list:
        result = []
        trash = self.root / TRASH
        if not trash.is_dir():
            return result
        for item_dir in trash.iterdir():
            try:
                info = json.loads((item_dir / "info.json").read_text(encoding="utf-8"))
                data = next((item_dir / "data").iterdir())
                size = data.stat().st_size if data.is_file() else 0
            except (OSError, ValueError, StopIteration):
                continue
            result.append({
                "id": item_dir.name,
                "name": data.name,
                "path": info["path"],
                "dir": info["dir"],
                "size": size,
                "mtime": info["deleted"],
            })
        return result

    def trash_item(self, item_id: str) -> Path:
        if len(item_id) != 32 or any(c not in "0123456789abcdef" for c in item_id):
            raise error(400, "bad_id")
        item_dir = self.root / TRASH / item_id
        if not item_dir.is_dir():
            raise error(404, "gone")
        return item_dir

    def restore(self, item_id: str):
        item_dir = self.trash_item(item_id)
        info = json.loads((item_dir / "info.json").read_text(encoding="utf-8"))
        data = next((item_dir / "data").iterdir())
        parent = self.resolve(info["path"]).parent
        try:
            parent.mkdir(parents=True, exist_ok=True)
        except OSError:
            raise error(409, "restore_failed")
        os.rename(data, self.free_name(parent, data.name, data.is_dir()))
        shutil.rmtree(item_dir)

    def cleanup(self):
        """Старое из корзины и брошенные недозагруженные файлы."""
        if not (self.root / MARKER).is_file():
            return
        limit = time.time() - self.trash_days * 86400
        with self.lock:
            for item in self.trash_list():
                if item["mtime"] < limit:
                    shutil.rmtree(self.root / TRASH / item["id"], ignore_errors=True)
        tmp = self.root / TMP
        if tmp.is_dir():
            for f in tmp.iterdir():
                if f.stat().st_mtime < time.time() - 86400:
                    f.unlink(missing_ok=True)

    # ---------- изменения ----------

    def place(self, source: Path, folder: Path, name: str, conflict: str, move) -> str | None:
        """Кладёт source в folder под именем name с учётом политики конфликта."""
        with self.lock:
            target = folder / name
            if os.path.lexists(target):
                if conflict == "skip":
                    return None
                if conflict == "replace":
                    if source == target or target in source.parents:
                        raise error(400, "replace_self")
                    self.to_trash(target)  # замену можно отменить
                elif conflict == "rename":
                    target = self.free_name(folder, name, source.is_dir())
                else:
                    raise error(409, "exists", name)
            move(source, target)
            return self.rel(target)

    def transfer(self, op: str, rel: str, dest: Path, conflict: str):
        source = self.item(rel)
        if source.is_dir() and (dest == source or source in dest.parents):
            raise error(400, "into_self")
        if source.parent == dest:
            if op == "move":
                return
            conflict = "rename"  # копия рядом с оригиналом
        if op == "move":
            self.place(source, dest, source.name, conflict, os.rename)
            return
        if conflict == "skip" and os.path.lexists(dest / source.name):
            return
        tmp = self.tmp_path()
        try:
            if source.is_dir():
                shutil.copytree(source, tmp, ignore=ignore_links)
            else:
                shutil.copy2(source, tmp)
            self.place(tmp, dest, source.name, conflict, os.rename)
        finally:
            remove(tmp)

    def tmp_path(self) -> Path:
        (self.root / TMP).mkdir(exist_ok=True)
        return self.root / TMP / uuid.uuid4().hex


def ignore_links(folder, names):
    return [n for n in names if os.path.islink(os.path.join(folder, n))]


def remove(path: Path):
    if path.is_dir():
        shutil.rmtree(path, ignore_errors=True)
    else:
        path.unlink(missing_ok=True)


class PathBody(BaseModel):
    path: str
    name: str


class PathsBody(BaseModel):
    paths: list[str]


class CheckBody(BaseModel):
    path: str
    names: list[str]


class TransferItem(BaseModel):
    path: str
    conflict: str = "error"


class TransferBody(BaseModel):
    op: str
    dest: str
    items: list[TransferItem]


class IdsBody(BaseModel):
    ids: list[str]


def create_app(storage: Storage) -> FastAPI:
    async def cleaner():
        while True:
            try:
                await asyncio.to_thread(storage.cleanup)
            except OSError as e:
                print("Ошибка очистки:", e)
            await asyncio.sleep(3600)

    @asynccontextmanager
    async def lifespan(app):
        task = asyncio.create_task(cleaner())
        yield
        task.cancel()

    def guard(request: Request, x_fileshare: str | None = Header(None)):
        # Чужой сайт в браузере не сможет отправить этот заголовок без CORS.
        if request.method not in ("GET", "HEAD") and x_fileshare != "1":
            raise error(403, "rejected")
        storage.check_ready()

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    api = APIRouter(prefix="/api", dependencies=[Depends(guard)])

    @app.exception_handler(OSError)
    async def os_error(request, exc):
        return JSONResponse({"detail": {"code": "disk_error", "name": exc.strerror or str(exc)}}, 500)

    @api.get("/list")
    def list_dir(path: str = ""):
        folder = storage.directory(path)
        usage = shutil.disk_usage(storage.root)
        return {"items": list(storage.scan(folder)), "free": usage.free, "total": usage.total}

    @api.get("/search")
    def search(q: str, path: str = ""):
        return {"items": storage.search(storage.directory(path), q)}

    @api.get("/info")
    def info(path: str):
        return storage.tree_info(storage.existing(path))

    @api.get("/download")
    def download(path: str):
        target = storage.item(path)
        if not target.is_file():
            raise error(400, "not_file")
        # Всегда attachment: загруженный HTML не должен выполняться на нашем адресе.
        return FileResponse(target, filename=target.name, media_type="application/octet-stream",
                            headers={"X-Content-Type-Options": "nosniff"})

    @api.get("/view")
    def view(path: str):
        target = storage.item(path)
        media_type = VIEW_TYPES.get(target.suffix.lower())
        if not target.is_file() or not media_type:
            raise error(400, "not_viewable")
        # sandbox: скрипты внутри SVG не выполнятся, даже если открыть адрес напрямую
        return FileResponse(target, media_type=media_type, headers={
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
        })

    @api.get("/zip")
    def download_zip(path: list[str] = Query()):
        targets = [storage.item(p) for p in path]
        archive = ZipStream(compress_type=ZIP_STORED)  # без сжатия: быстро на минисервере
        used = set()

        def unique(name):
            stem, suffix = os.path.splitext(name)
            candidate, n = name, 2
            while candidate.casefold() in used:
                candidate, n = f"{stem} ({n}){suffix}", n + 1
            used.add(candidate.casefold())
            return candidate

        def add(source: Path, arcname: str):
            if source.is_file():
                archive.add_path(str(source), arcname)
                return
            children = list(storage.scan(source))
            if not children:
                archive.mkdir(arcname)
            for child in children:
                add(storage.root / child["path"], f"{arcname}/{child['name']}")

        for target in targets:
            add(target, unique(target.name))
        filename = (targets[0].name if len(targets) == 1 else "files") + ".zip"
        return StreamingResponse(
            iter(archive), media_type="application/zip",
            headers={"Content-Disposition": f"attachment; filename*=utf-8''{quote(filename)}"},
        )

    @api.post("/mkdir")
    def mkdir(body: PathBody):
        folder = storage.directory(body.path)
        name = storage.check_name(body.name)
        if folder == storage.root and name.lower() in RESERVED:
            raise error(400, "reserved")
        with storage.lock:
            target = storage.free_name(folder, name, True)
            target.mkdir()
        return {"name": target.name}

    @api.post("/makedirs")
    def makedirs(body: CheckBody):
        """Структура папок перед загрузкой: names — относительные пути."""
        base = storage.directory(body.path)
        for rel in body.names:
            for part in rel.split("/"):
                storage.check_name(part)
            target = storage.resolve(f"{storage.rel(base)}/{rel}")
            try:
                target.mkdir(parents=True, exist_ok=True)
            except (FileExistsError, NotADirectoryError):
                raise error(409, "file_in_way", rel)
        return {}

    @api.post("/check")
    def check(body: CheckBody):
        """Какие из относительных путей уже существуют."""
        base = storage.rel(storage.directory(body.path))
        return {"existing": [n for n in body.names
                             if os.path.lexists(storage.resolve(f"{base}/{n}"))]}

    @api.put("/upload")
    async def upload(request: Request, path: str, name: str, conflict: str = "error"):
        folder = storage.directory(path)
        storage.check_name(name)
        if folder == storage.root and name.lower() in RESERVED:
            raise error(400, "reserved")
        tmp = storage.tmp_path()
        try:
            f = await asyncio.to_thread(open, tmp, "wb")
            try:
                async for chunk in request.stream():
                    await asyncio.to_thread(f.write, chunk)
            finally:
                f.close()
            storage.check_ready()
            saved = await asyncio.to_thread(storage.place, tmp, folder, name, conflict, os.replace)
            return {"path": saved}
        except ClientDisconnect:
            return JSONResponse({"detail": {"code": "aborted"}}, 400)
        finally:
            tmp.unlink(missing_ok=True)

    @api.post("/rename")
    def rename(body: PathBody):
        source = storage.item(body.path)
        name = storage.check_name(body.name)
        if source.parent == storage.root and name.lower() in RESERVED:
            raise error(400, "reserved")
        target = source.parent / name
        with storage.lock:
            # samefile: смена только регистра на exFAT/NTFS — это не конфликт
            if os.path.lexists(target) and not (
                name.casefold() == source.name.casefold() and os.path.samefile(source, target)
            ):
                raise error(409, "exists", name)
            os.rename(source, target)
        return {}

    @api.post("/delete")
    def delete(body: PathsBody, permanent: bool = False):
        for rel in body.paths:
            with storage.lock:
                target = storage.item(rel)
                if permanent:
                    remove(target)
                else:
                    storage.to_trash(target)
        return {}

    @api.post("/transfer")
    def transfer(body: TransferBody):
        if body.op not in ("copy", "move"):
            raise error(400, "bad_operation")
        dest = storage.directory(body.dest)
        for item in body.items:
            storage.transfer(body.op, item.path, dest, item.conflict)
        return {}

    @api.get("/trash")
    def trash():
        return {"items": storage.trash_list()}

    @api.post("/trash/restore")
    def trash_restore(body: IdsBody):
        for item_id in body.ids:
            with storage.lock:
                storage.restore(item_id)
        return {}

    @api.post("/trash/delete")
    def trash_delete(body: IdsBody):
        for item_id in body.ids:
            with storage.lock:
                shutil.rmtree(storage.trash_item(item_id))
        return {}

    app.include_router(api)

    @app.middleware("http")
    async def no_cache(request, call_next):
        response = await call_next(request)
        if not request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-cache"
        return response

    app.mount("/", StaticFiles(directory=STATIC, html=True), name="static")
    return app


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", default=Path(__file__).parent / "config.ini", type=Path)
    parser.add_argument("--init", action="store_true",
                        help="подготовить папку хранилища (диск должен быть примонтирован)")
    args = parser.parse_args()

    config = configparser.ConfigParser(interpolation=None)
    if not config.read(args.config, encoding="utf-8"):
        parser.error(f"не найден файл настроек {args.config}")
    section = config["server"]
    storage = Storage(Path(section["storage"]).expanduser(), section.getint("trash_days", 30))

    if args.init:
        storage.init()
        print(f"Хранилище готово: {storage.root}")
        return
    if not (storage.root / MARKER).is_file():
        print(f"ВНИМАНИЕ: в {storage.root} нет хранилища. Подключите диск или запустите с --init")
    uvicorn.run(create_app(storage), host=section.get("host", "0.0.0.0"),
                port=section.getint("port", 8080))


if __name__ == "__main__":
    main()
