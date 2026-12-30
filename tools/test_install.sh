#!/bin/bash
# test_install.sh: tools/install.sh against a pretend phone (a folder, and a
# stand-in adb that runs the commands in it). Needs the built packages and
# vendor/stock; skipped without them. Run: tools/test_install.sh
set -u
ROOT=$(cd "$(dirname "$0")/.." && pwd)
for a in deploy system launcher gallery video clock callscreen; do
  [ -f "$ROOT/build/$a/application.zip" ] && [ -d "$ROOT/vendor/stock" ] || { echo "test_install: skipped (build/$a or vendor/stock missing)"; exit 0; }
done
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
export P="$T/phone" LOG="$T/log" MODEL=T440W FAIL=
mkdir -p "$T/bin" "$T/root/scripts"
cat > "$T/bin/adb" <<'A'
#!/bin/bash
fix() { printf '%s' "$1" | sed -E "s#(^|[ '=(])/(data|system|odm|proc)/#\1$P/\2/#g"; }
case "$1" in
  devices) printf 'List of devices attached\nS1\tdevice\n' ;;
  root|wait-for-device) ;;
  reboot) echo reboot >> "$LOG" ;;
  push) [ -n "$FAIL" ] && case "$3" in *"$FAIL"*) exit 1 ;; esac
        echo "push $3" >> "$LOG"; cp "$2" "$(fix "$3")" ;;
  shell) shift
    case "$*" in "id -u") echo 0; exit ;; "getprop ro.product.model") echo "$MODEL"; exit ;; esac
    PATH="$(dirname "$0")/phone:$PATH" sh -c "$(fix "$*")" > "$P.out"; rc=$?
    sed "s#$P/#/#g" "$P.out"; exit $rc ;; # links read as on the phone
esac
A
mkdir "$T/bin/phone"
printf '#!/bin/sh\nexit 0\n' > "$T/bin/phone/chcon"
printf '#!/bin/sh\nshasum -a 256 "$@"\n' > "$T/bin/phone/sha256sum"
cat > "$T/root/scripts/kaios4-install-app.sh" <<'A'
#!/bin/bash
[ "$FAIL" = keyboard ] && exit 0   # the real one also ends well when it fails
echo "push keyboard" >> "$LOG"; cp "$1" "$P/data/local/webapps/installed/keyboard/application.zip"
A
chmod +x "$T/bin/adb" "$T/bin/phone/"* "$T/root/scripts/"*
export PATH="$T/bin:$PATH" TCL_ROOT_REPO="$T/root"

fresh() { # a stock phone
  rm -rf "$P"; : > "$LOG"; FAIL=; MODEL=T440W
  mkdir -p "$P/data/local/webapps/vroot" "$P/data/local/webapps/installed/"{keyboard,video} "$P/data/cache" "$P/odm/etc/init" "$P/proc/self" "$P/data/local/tclpatch"
  : > "$P/odm/etc/init/tclpatch.rc"; : > "$P/proc/self/mountinfo"
  for a in system launcher gallery clock callscreen; do
    mkdir -p "$P/system/b2g/webapps/$a"; cp "$ROOT/vendor/stock/$a/application.zip" "$P/system/b2g/webapps/$a/"
    ln -s "$P/system/b2g/webapps/$a" "$P/data/local/webapps/vroot/$a"
  done
  cp "$ROOT/vendor/stock/video-installed/application.zip" "$P/data/local/webapps/installed/video/"
  echo old > "$P/data/local/webapps/installed/keyboard/application.zip"
  for a in keyboard video; do ln -s "$P/data/local/webapps/installed/$a" "$P/data/local/webapps/vroot/$a"; done
}
n=0
ok() { if eval "$2"; then n=$((n + 1)); else echo "FAIL $1"; echo "$out"; exit 1; fi; }
run() { out=$("$ROOT/tools/install.sh" "$@" 2>&1); rc=$?; }
reboots() { grep -c '^reboot' "$LOG"; }

fresh; run check
ok "check: ready, changes nothing" '[ $rc = 0 ] && [ ! -s "$LOG" ] && [[ $out == *Ready* ]]'
run t
ok "t: all 7 installed, one reboot" '[ $rc = 0 ] && [ "$(grep -c " installed$" <<<"$out")" = 7 ] && [ "$(reboots)" = 1 ]'
: > "$LOG"; run t
ok "t again: nothing to do, no reboot" '[ $rc = 0 ] && [ ! -s "$LOG" ] && [ "$(grep -c "up to date$" <<<"$out")" = 7 ]'
run tj
ok "tj: only the call screen back to stock" '[ $rc = 0 ] && [ "$(readlink "$P/data/local/webapps/vroot/callscreen")" = "$P/system/b2g/webapps/callscreen" ] && [[ $(readlink "$P/data/local/webapps/vroot/clock") == */tclpatch/clock ]] && [ "$(reboots)" = 1 ]'
run tt; ok "tt: System app off" '[ $rc = 0 ] && [ -e "$P/data/local/tclpatch/disable" ]'
run ts; ok "ts: on again" '[ $rc = 0 ] && [ ! -e "$P/data/local/tclpatch/disable" ]'

fresh; ln -sfn "$P/data/local/webapps/tclpatch/launcher" "$P/data/local/webapps/vroot/launcher"; run check
ok "Launcher switched before the original was recorded" '[ $rc = 0 ]'
fresh; echo other > "$P/system/b2g/webapps/clock/application.zip"; run t
ok "another stock app: nothing changed" '[ $rc = 1 ] && [ ! -s "$LOG" ]'
fresh; MODEL="Nokia 2780"; run t
ok "another phone: refused" '[ $rc = 1 ] && [ ! -s "$LOG" ]'
fresh; rm "$P/odm/etc/init/tclpatch.rc"; run t
ok "no boot hook: nothing changed" '[ $rc = 1 ] && [ ! -s "$LOG" ]'
for FAILING in keyboard gallery; do
  fresh; FAIL=$FAILING; run t
  ok "$FAILING fails: said so, no reboot" '[ $rc = 1 ] && [[ $out == *FAILED* ]] && [ "$(grep -c " installed$" <<<"$out")" = 6 ] && [ "$(reboots)" = 0 ]'
done
echo "test_install: $n tests passed"
