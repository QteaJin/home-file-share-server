#!/bin/sh
# Установка на Ubuntu: sudo ./install.sh  (диск уже должен быть примонтирован)
set -eu

[ "$(id -u)" = 0 ] || { echo "Запустите через sudo"; exit 1; }
SRC=$(cd "$(dirname "$0")" && pwd)
APP=/opt/fileshare
CONF=/etc/fileshare.ini
RUN_AS=${SUDO_USER:?запускайте через sudo от обычного пользователя}

apt-get install -y python3-venv
mkdir -p "$APP"
cp -r "$SRC/server.py" "$SRC/requirements.txt" "$SRC/static" "$APP/"
python3 -m venv "$APP/venv"
"$APP/venv/bin/pip" install -q -r "$APP/requirements.txt"

# существующие настройки не перезаписываем
[ -f "$CONF" ] || cp "$SRC/config.ini" "$CONF"
STORAGE=$(python3 -c 'import configparser,sys; c=configparser.ConfigParser(interpolation=None); c.read(sys.argv[1], encoding="utf-8"); print(c["server"]["storage"])' "$CONF")

# родительская папка должна быть на подключённом диске, а не на системном
if [ "$(findmnt -n -o TARGET -T "$(dirname "$STORAGE")" 2>/dev/null)" = "/" ]; then
    echo "ВНИМАНИЕ: $STORAGE находится на системном диске."
    echo "Если нужен внешний диск, примонтируйте его, исправьте $CONF и запустите скрипт снова."
    printf "Продолжить всё равно? [y/N] "
    read -r answer
    [ "$answer" = y ] || exit 1
fi
if [ ! -f "$STORAGE/.fileshare" ]; then
    # на ext4 папку создаёт root и отдаёт пользователю; на exFAT/NTFS права задаются в fstab
    mkdir -p "$STORAGE"
    chown "$RUN_AS" "$STORAGE" 2>/dev/null || true
    sudo -u "$RUN_AS" "$APP/venv/bin/python" "$APP/server.py" --config "$CONF" --init
fi

cat > /etc/systemd/system/fileshare.service <<EOF
[Unit]
Description=Home file share
After=network.target
RequiresMountsFor="$STORAGE"

[Service]
User=$RUN_AS
ExecStart=$APP/venv/bin/python $APP/server.py --config $CONF
Restart=on-failure
AmbientCapabilities=CAP_NET_BIND_SERVICE
NoNewPrivileges=true
UMask=0002

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable fileshare
systemctl restart fileshare
PORT=$(sed -n 's/^port *= *//p' "$CONF")
echo "Готово: http://$(hostname -I | awk '{print $1}'):${PORT:-8080}"
