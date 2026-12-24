#!/system/bin/sh
# tclpatch_boot.sh: installed on the phone as /data/local/tclpatch/boot.sh.
#
# Run as root by init early in boot (post-fs-data: /data mounted, b2g not
# started yet) through /odm/etc/init/tclpatch.rc, which the tcl-flip-4-root
# repo's scripts/patch-odm.sh adds with TCLPATCH=1.
#
# Bind-mounts the patched System app (tools/build_apps.py system) over the stock
# one, which Gecko loads from /system when b2g starts. Read-only, gone at the
# next boot if this script doesn't run again. Skips when:
#   /data/local/tclpatch/disable exists       (touch it to turn this off)
#   the stock file isn't the one it was built from (a system update)
#   the patched file isn't there
# Log: /data/local/tclpatch/boot.log. Keep it short: init waits for it.
D=/data/local/tclpatch
STOCK=/system/b2g/webapps/system/application.zip
exec >"$D/boot.log" 2>&1
echo "tclpatch boot $(date)"

if [ -e "$D/disable" ]; then echo "disabled ($D/disable)"; exit 0; fi
if [ ! -f "$D/system.zip" ]; then echo "no $D/system.zip"; exit 0; fi

want=$(cat "$D/system.stock.sha256" 2>/dev/null)
have=$(sha256sum "$STOCK" | cut -d' ' -f1)
if [ -z "$want" ] || [ "$want" != "$have" ]; then
  echo "stock System app changed ($have, built from $want): not mounting"
  exit 0
fi

if mount -o bind,ro "$D/system.zip" "$STOCK"; then
  echo "mounted $D/system.zip over $STOCK"
else
  echo "mount failed"
fi
exit 0
