#!/bin/sh
# app_link.sh: switch one of the TCL Flip 4 5G's stock apps between the patched
# build (tools/build_apps.py <app>) and the original, then reboot.
#
#   tools/app_link.sh <app> patched   push build/<app>/ and point vroot at it
#   tools/app_link.sh <app> stock     point vroot back where it pointed before
#   apps: launcher, gallery, video, clock, callscreen
#   NOREBOOT=1 to skip the reboot (switching several apps at once)
#
# Needs adb root. The phone serves each app from /data/local/webapps/vroot/<app>,
# a link to a folder holding application.zip (and for /system apps a copy of
# manifest.webmanifest). Where the link pointed before is saved on the phone the
# first time (tclpatch/<app>.stock-link): /system/b2g/webapps/<app> for built-in
# apps, /data/local/webapps/installed/<app> for store-updated ones (Video).
# Always a full reboot afterwards: restarting b2g by hand leaves the screen blank.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
APP="${1:-}"
MODE="${2:-}"
case "$APP" in launcher|gallery|video|clock|callscreen) ;; *) echo "usage: $0 launcher|gallery|video|clock|callscreen patched|stock" >&2; exit 2 ;; esac
T=/data/local/webapps/tclpatch
DIR=$T/$APP
LINK=/data/local/webapps/vroot/$APP
SAVED=$T/$APP.stock-link
export ADB_VENDOR_KEYS="${ADB_VENDOR_KEYS:-$HOME/.config/kaios/adbkey}"

adb root >/dev/null
adb wait-for-device

# Where the link pointed before we touched it.
adb shell "mkdir -p $T; if [ ! -f $SAVED ]; then cur=\$(readlink $LINK); case \$cur in $T/*) echo /system/b2g/webapps/$APP ;; *) echo \$cur ;; esac > $SAVED; fi"
STOCK=$(adb shell cat $SAVED | tr -d '\r')
echo "original: $STOCK"

case "$MODE" in
  patched)
    [ -f "$ROOT/build/$APP/application.zip" ] || { echo "run: python3 -I tools/build_apps.py $APP" >&2; exit 1; }
    adb shell "rm -rf $DIR; mkdir -p $DIR"
    adb push "$ROOT/build/$APP/application.zip" "$DIR/" >/dev/null
    [ -f "$ROOT/build/$APP/manifest.webmanifest" ] && adb push "$ROOT/build/$APP/manifest.webmanifest" "$DIR/" >/dev/null
    adb shell "chmod 755 $T $DIR; chmod 644 $DIR/*; chcon -R u:object_r:b2g_data_file:s0 $DIR"
    TARGET=$DIR
    ;;
  stock)
    TARGET=$STOCK
    ;;
  *)
    echo "usage: $0 launcher|gallery|video|clock|callscreen patched|stock" >&2; exit 2 ;;
esac

adb shell "[ -f $TARGET/application.zip ] || { echo 'no $TARGET/application.zip'; exit 1; }; ln -sfn $TARGET $LINK && ls -l $LINK && sha256sum $TARGET/application.zip && rm -rf /data/cache/cache2"
if [ "${NOREBOOT:-}" = 1 ]; then echo ">> not rebooting (NOREBOOT=1): reboot before using it"; else echo ">> rebooting"; adb reboot; fi
