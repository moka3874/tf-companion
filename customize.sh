SKIPUNZIP=0

ui_print "- TF Companion v1.3.3"

TS=/data/adb/modules/targetedfix

if [ ! -d "$TS" ]; then
  ui_print "  ! TargetedFix module not found"
  ui_print "  ! Install TargetedFix (VisionR1), then reboot"
fi

mkdir -p "$TS/config" 2>/dev/null

if [ -d "$TS" ]; then
  if [ ! -e "$TS/webroot" ] || [ -L "$TS/webroot" ]; then
    ln -sfn /data/adb/modules/tf_companion/webui "$TS/webroot"
  fi
fi

if [ -d "$MODDIR/webroot" ] && [ ! -L "$MODDIR/webroot" ]; then
  rm -rf "$MODDIR/webroot"
fi

set_perm_recursive "$MODDIR" 0 0 0755 0644

ui_print "- Open: KernelSU -> Modules -> TargetedFix -> WebUI"
