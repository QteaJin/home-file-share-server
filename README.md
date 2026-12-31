# Home File Share

English | [Русский](README.ru.md)

A self-hosted file share for a home network with a web interface that looks and behaves like Windows 11 File Explorer. Open the page, drag in a file or a folder, and anyone else on the network can download it.

> **Warning:** there is no authentication and no HTTPS. Everyone who can reach the server can read, change and delete all files. Use it only on a trusted local network and never expose the port to the internet.

![Home File Share: folder view with the context menu open](docs/screenshot.png)

## Features

- Drag and drop upload of files and whole folders, including empty subfolders
- Right-click menu: open, download, cut, copy, paste, rename, delete, properties, new folder, sort
- Multiple selection with Ctrl, Shift or a selection rectangle
- Double-click opens images and `.md` / `.txt` files in a built-in viewer
- Selected files download as they are; folders download as ZIP archives
- Move by dragging onto a folder, copy by holding Ctrl
- Replace / Skip / Keep both prompt on name conflicts
- Recycle Bin that keeps deleted and replaced items for 30 days (configurable)
- Search by name, sorting by name, date, type or size
- English and Russian interface (English by default)
- Basic touch support for phones

## Requirements

- Python 3.10 or newer
- Server: the installer targets Ubuntu with systemd
- Client: a modern web browser

Backend: [FastAPI](https://fastapi.tiangolo.com/), [Uvicorn](https://www.uvicorn.org/) and [zipstream-ng](https://github.com/pR0Ps/zipstream-ng). Frontend: plain HTML, CSS and JavaScript with no build step and no external CDN.

## Installation on Ubuntu

### 1. Mount the storage drive

Skip this step if you store files on a drive that is already mounted permanently.

```sh
lsblk -f                 # find the drive, its UUID and filesystem type
sudo mkdir -p /mnt/share
sudo nano /etc/fstab     # add one of the lines below
sudo systemctl daemon-reload && sudo mount -a
```

For ext4:

```
UUID=YOUR-UUID /mnt/share ext4 defaults,nofail 0 2
```

For exFAT or NTFS (replace `1000` with the output of `id -u` and `id -g`):

```
UUID=YOUR-UUID /mnt/share exfat defaults,nofail,uid=1000,gid=1000,umask=0002 0 0
```

For NTFS, use `ntfs3` instead of `exfat`.

### 2. Install the service

Clone or copy the repository to the server, set `storage` in `config.ini`, then run from the project folder:

```sh
sudo sh install.sh
```

The script installs the application to `/opt/fileshare`, creates the `fileshare` systemd service running as your user, and prints the address to open.

If `ufw` is enabled, allow the port:

```sh
sudo ufw allow 8080/tcp
```

## Configuration

After installation the settings are in `/etc/fileshare.ini`.

| Option | Default | Description |
|---|---|---|
| `storage` | `/mnt/share/files` | Folder that holds the shared files |
| `host` | `0.0.0.0` | Address to listen on |
| `port` | `8080` | Port to listen on |
| `trash_days` | `30` | How long items stay in the Recycle Bin |

Apply changes with `sudo systemctl restart fileshare`. If you changed `storage`, run `sudo sh install.sh` again instead.

To update the application, get the new code and run `sudo sh install.sh` again. Your settings and files are kept.

Service status and logs:

```sh
systemctl status fileshare
journalctl -u fileshare -f
```

## Usage

| Action | Mouse and keyboard | Phone |
|---|---|---|
| Upload | drag files or folders into the window | **Upload** button (files only) |
| Open a folder, image or text / download another file | double-click | tap a folder; long press a file and choose **Open** |
| Select several items | Ctrl, Shift, selection rectangle | tap a file, then tap more items |
| Context menu | right-click | long press |
| Move / copy | drag onto a folder / with Ctrl | Cut or Copy, then Paste |
| Delete to Recycle Bin / permanently | Del / Shift+Del | context menu |
| Rename | F2 | context menu |

Notes:

- The browser may ask for permission the first time you download several files at once.
- **Replace** moves the old version to the Recycle Bin. When pasting or moving a folder, it is replaced as a whole, not merged.
- The language switch is in the top right corner. The choice is remembered by the browser.

## How files are stored

Files are kept as ordinary files and folders inside the `storage` directory. The application also uses these entries in its root:

| Entry | Purpose |
|---|---|
| `.fileshare` | Marker file. Without it the server assumes the drive is not connected and writes nothing |
| `.trash` | Recycle Bin |
| `.tmp` | Unfinished uploads |

## Development

```sh
python -m venv .venv
. .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

Copy `config.ini` to `my.ini`, point `storage` to a local folder, then:

```sh
python server.py --config my.ini --init   # once, to prepare the storage folder
python server.py --config my.ini
```

Open http://localhost:8080.

Run the tests:

```sh
pip install pytest httpx
pytest
```

## Project structure

```
server.py          HTTP API and file operations
static/            web interface
  app.js           explorer logic
  viewer.js        image and text viewer
  i18n.js          translations
test_server.py     server tests
config.ini         example settings
install.sh         Ubuntu installer
```

## Credits

Markdown rendering: [markdown-it](https://github.com/markdown-it/markdown-it), MIT License.

Toolbar icons: [Fluent UI System Icons](https://github.com/microsoft/fluentui-system-icons) by Microsoft, MIT License.

This project is not affiliated with Microsoft.
