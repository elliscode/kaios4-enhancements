#!/bin/sh
# system_patch.sh: put the patched System app (star key, Messages key) on the
# TCL Flip 4 5G, or turn it off. Takes effect at the next reboot.
#
#   tools/system_patch.sh install   push build/system/application.zip + boot.sh
#   tools/system_patch.sh off       skip it at boot (touch .../disable)
#   tools/system_patch.sh on        undo "off"
#   tools/system_patch.sh status    boot log, and whether it is mounted now
#
# Needs adb root and the boot hook in odm (tcl-flip-4-root: TCLPATCH=1
# scripts/patch-odm.sh, then the flash). Without the hook this does nothing.
# Never restart b2g by hand to apply it: that leaves the screen blank. Reboot.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
D=/data/local/tclpatch
export ADB_VENDOR_KEYS="${ADB_VENDOR_KEYS:-$HOME/.config/kaios/adbkey}"

adb root >/dev/null
adb wait-for-device

case "${1:-}" in
  install)
    Z="$ROOT/build/system/application.zip"
    [ -f "$Z" ] || { echo "run: python3 -I tools/build_apps.py system" >&2; exit 1; }
    STOCK_SHA=$(cut -d' ' -f1 "$ROOT/vendor/stock/system/SHA256SUMS.txt" | head -1)
    PHONE_SHA=$(adb shell "sha256sum /system/b2g/webapps/system/application.zip 2>/dev/null; true" | cut -d' ' -f1)
    adb shell "mkdir -p $D"
    adb push "$Z" "$D/system.zip" >/dev/null
    adb push "$ROOT/tools/tclpatch_boot.sh" "$D/boot.sh" >/dev/null
    adb shell "echo $STOCK_SHA > $D/system.stock.sha256; chmod 755 $D; chmod 644 $D/system.zip $D/system.stock.sha256; chmod 755 $D/boot.sh; chcon u:object_r:system_file:s0 $D/system.zip"
    echo "stock System app on the phone: $PHONE_SHA"
    echo "built from:                    $STOCK_SHA"
    adb shell "ls -l $D; sha256sum $D/system.zip"
    echo "Reboot to apply (adb reboot)."
    ;;
  off) adb shell "touch $D/disable" && echo "Off from the next reboot." ;;
  on) adb shell "rm -f $D/disable" && echo "On from the next reboot." ;;
  status)
    adb shell "cat $D/boot.log 2>/dev/null || echo 'no boot log: the hook has not run'; grep -q tclpatch /proc/self/mountinfo && echo 'mounted now' || echo 'not mounted now'"
    ;;
  *) echo "usage: $0 install|off|on|status" >&2; exit 2 ;;
esac
