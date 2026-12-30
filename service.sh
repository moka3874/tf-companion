#!/system/bin/sh
MODDIR=${0%/*}
TS=/data/adb/modules/targetedfix

[ -d "$TS" ] || exit 0
[ -f "$MODDIR/webui/index.html" ] || exit 0

if [ -e "$TS/webroot" ] && [ ! -L "$TS/webroot" ]; then
  exit 0
fi

ln -sfn "$MODDIR/webui" "$TS/webroot"
