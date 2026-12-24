#!/bin/sh
# launcher_link.sh: switch the TCL Flip 4 5G's home screen (Launcher) between the
# patched build (tools/build_apps.py launcher) and the stock app, then reboot.
#
#   tools/launcher_link.sh patched   push build/launcher/ and point vroot at it
#   tools/launcher_link.sh stock     point vroot back at /system (rollback)
#
# Needs adb root. The phone serves each app from /data/local/webapps/vroot/<app>,
# a link to a folder with application.zip + manifest.webmanifest. Always a full
# reboot afterwards: restarting b2g by hand leaves the screen blank.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
DIR=/data/local/webapps/tclpatch/launcher
LINK=/data/local/webapps/vroot/launcher
export ADB_VENDOR_KEYS="${ADB_VENDOR_KEYS:-$HOME/.config/kaios/adbkey}"

adb root >/dev/null
adb wait-for-device

case "${1:-}" in
  patched)
    [ -f "$ROOT/build/launcher/application.zip" ] || { echo "run: python3 -I tools/build_apps.py launcher" >&2; exit 1; }
    adb shell "mkdir -p $DIR"
    adb push "$ROOT/build/launcher/application.zip" "$ROOT/build/launcher/manifest.webmanifest" "$DIR/" >/dev/null
    adb shell "chmod 755 /data/local/webapps/tclpatch $DIR; chmod 644 $DIR/*; chcon -R u:object_r:b2g_data_file:s0 /data/local/webapps/tclpatch"
    TARGET=$DIR
    ;;
  stock)
    TARGET=/system/b2g/webapps/launcher
    ;;
  *)
    echo "usage: $0 patched|stock" >&2; exit 2 ;;
esac

adb shell "ln -sfn $TARGET $LINK && ls -l $LINK && sha256sum $TARGET/application.zip && rm -rf /data/cache/cache2"
echo ">> rebooting"
adb reboot
