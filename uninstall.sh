#!/system/bin/sh
TS=/data/adb/modules/targetedfix
if [ -L "$TS/webroot" ]; then
  tgt=$(readlink "$TS/webroot" 2>/dev/null)
  case "$tgt" in
    */tf_companion/webui) rm -f "$TS/webroot" ;;
  esac
fi
