#!/bin/bash
# install.sh: install everything on the TCL Flip 4 5G (T440W) at once.
#
#   tools/install.sh t        everything below, then one reboot
#   tools/install.sh check    show what's on the phone; changes nothing
#
# One app (then a reboot), and back to stock. Same second letters as the
# KaiOS 3 repo's addresses, with t for TCL in front:
#   td  tr   keyboard           ts  tt   System app
#   tp  tq   Launcher           to  tj   Call screen
#   tg  th   Gallery            tv  tw   Video
#   ta  tu   Clock
#
# Installs what's in build/ (make build apps). Everything is checked before the
# first change. Apps that already match are skipped. If one fails, the phone is
# not rebooted. NOREBOOT=1 never reboots.
# Uses tools/app_link.sh, tools/system_patch.sh and, for the keyboard,
# scripts/kaios4-install-app.sh from the tcl-flip-4-root repo (next to this one,
# or TCL_ROOT_REPO=<folder>).
set -u
ROOT=$(cd "$(dirname "$0")/.." && pwd)
KBD_INSTALL="${TCL_ROOT_REPO:-$ROOT/../tcl-flip-4-root}/scripts/kaios4-install-app.sh"
VROOT=/data/local/webapps/vroot
LINKS=/data/local/webapps/tclpatch
PATCH=/data/local/tclpatch
SYSTEM=/system/b2g/webapps/system/application.zip
export ADB_VENDOR_KEYS="${ADB_VENDOR_KEYS:-$HOME/.config/kaios/adbkey}"

usage() { sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }
die() { echo "error: $*" >&2; exit 1; }

undo=
case "${1:-}" in
  # The call screen goes last: nothing after it can fail.
  t|check) APPS="keyboard system launcher gallery video clock callscreen" ;;
  td) APPS=keyboard ;;   tr) APPS=keyboard undo=1 ;;
  ts) APPS=system ;;     tt) APPS=system undo=1 ;;
  tp) APPS=launcher ;;   tq) APPS=launcher undo=1 ;;
  tg) APPS=gallery ;;    th) APPS=gallery undo=1 ;;
  tv) APPS=video ;;      tw) APPS=video undo=1 ;;
  ta) APPS=clock ;;      tu) APPS=clock undo=1 ;;
  to) APPS=callscreen ;; tj) APPS=callscreen undo=1 ;;
  *) usage ;;
esac

phone() { adb shell "$@" </dev/null 2>/dev/null | tr -d '\r'; }
sha_there() { phone "sha256sum $1 2>/dev/null" | cut -d' ' -f1; }
sha_here() { shasum -a 256 "$1" 2>/dev/null | cut -d' ' -f1; }
package() { # the built package of an app
  case "$1" in keyboard) echo "$ROOT/build/deploy/application.zip" ;; *) echo "$ROOT/build/$1/application.zip" ;; esac
}
on_phone() { # the file that has to match it
  case "$1" in system) echo "$PATCH/system.zip" ;; *) echo "$VROOT/$1/application.zip" ;; esac
}
matches() { [ -n "$(sha_here "$(package "$1")")" ] && [ "$(sha_here "$(package "$1")")" = "$(sha_there "$(on_phone "$1")")" ]; }

# --- the phone
command -v adb >/dev/null || die "adb isn't installed"
count=$(adb devices | awk 'NR > 1 && $2 == "device"' | wc -l | tr -d ' ')
[ "$count" = 1 ] || die "$count phones connected and authorized; need exactly 1 (adb devices)"
model=$(phone getprop ro.product.model)
[ "$model" = T440W ] || die "this phone is a '$model', not the TCL Flip 4 5G (T440W)"
adb root >/dev/null 2>&1
adb wait-for-device
for _ in 1 2 3 4 5 6 7 8 9 10; do
  uid=$(phone id -u); [ "$uid" = 0 ] && break; sleep 1
done
[ "$uid" = 0 ] || die "no root: adb root didn't work"

# --- check everything before changing anything
bad=
problem() { echo "  PROBLEM $1: $2"; bad=1; }
for app in $APPS; do
  if [ -z "$undo" ]; then
    zip=$(package "$app")
    if ! unzip -tq "$zip" >/dev/null 2>&1; then
      problem "$app" "no good package at $zip (make build apps)"; continue
    fi
    if [ "$app" = keyboard ]; then newer=$(find "$ROOT/app" "$ROOT/profiles/predict.json" "$ROOT/tools/build_deploy.sh" -type f -newer "$zip" | head -1)
    else newer=$(find "$ROOT/media" "$ROOT/tools/build_apps.py" -type f -newer "$zip" | head -1); fi
    [ -z "$newer" ] || echo "  warning $app: ${newer#"$ROOT"/} changed after the build (make build apps)"
  fi
  case "$app" in
    keyboard)
      [ -x "$KBD_INSTALL" ] || problem keyboard "no $KBD_INSTALL (set TCL_ROOT_REPO)" ;;
    system)
      [ -n "$undo" ] && continue
      [ -n "$(phone "ls /odm/etc/init/tclpatch.rc")" ] ||
        problem system "the phone has no boot hook (tcl-flip-4-root: TCLPATCH=1 scripts/patch-odm.sh, then flash)"
      # While ours is mounted the stock file is hidden; boot.sh checked it then.
      if [ -z "$(phone "grep ' $SYSTEM ' /proc/self/mountinfo")" ]; then
        want=$(cut -d' ' -f1 "$ROOT/vendor/stock/system/SHA256SUMS.txt" | head -1)
        [ "$(sha_there $SYSTEM)" = "$want" ] || problem system "the phone's stock System app isn't the one this was built from"
      fi ;;
    *)
      # The original this app's link goes back to must be what we patched.
      stock=$(phone "cat $LINKS/$app.stock-link 2>/dev/null || readlink $VROOT/$app")
      # Switched before that was recorded: a built-in app (as app_link.sh).
      case "$stock" in "$LINKS"/*) stock=/system/b2g/webapps/$app ;; esac
      [ -n "$stock" ] || { problem "$app" "no $VROOT/$app on the phone"; continue; }
      if [ -z "$undo" ]; then
        from=$app; [ "$app" = video ] && from=video-installed
        want=$(awk '/application\.zip/ {print $1}' "$ROOT/vendor/stock/$from/SHA256SUMS.txt" 2>/dev/null | head -1)
        [ -n "$want" ] || want=$(sha_here "$ROOT/vendor/stock/$from/application.zip")
        [ "$(sha_there "$stock/application.zip")" = "$want" ] ||
          problem "$app" "the original on the phone ($stock) isn't the one this was built from"
      fi ;;
  esac
done

if [ "$1" = check ]; then
  for app in $APPS; do
    if matches "$app"; then state="this build"; else state="something else (stock or an older build)"; fi
    if [ "$app" = system ]; then
      if [ "$(sha_there $SYSTEM)" = "$(sha_here "$(package system)")" ]; then state="$state, running"; else state="$state, NOT running this build"; fi
      [ -z "$(phone "ls $PATCH/disable")" ] || state="$state, turned off"
    fi
    printf '  %-11s %s\n' "$app" "$state"
  done
  [ -z "$bad" ] && echo "Ready: tools/install.sh t" || exit 1
  exit 0
fi
[ -z "$bad" ] || die "nothing was changed"

# --- install (or put back)
log=$(mktemp -t tcl-install)
one() {
  case "$1$undo" in
    keyboard) "$KBD_INSTALL" "$(package keyboard)" ;;
    keyboard1) "$KBD_INSTALL" "$ROOT/build/rollback/kbstock-origin-keyboard.zip" ;;
    system) "$ROOT/tools/system_patch.sh" install && "$ROOT/tools/system_patch.sh" on ;;
    system1) "$ROOT/tools/system_patch.sh" off ;;
    *1) NOREBOOT=1 "$ROOT/tools/app_link.sh" "$1" stock ;;
    *) NOREBOOT=1 "$ROOT/tools/app_link.sh" "$1" patched ;;
  esac
}
changed= failed= summary=
for app in $APPS; do
  if [ -z "$undo" ] && matches "$app" && { [ "$app" != system ] || [ -z "$(phone "ls $PATCH/disable")" ]; }; then
    result="up to date"
  else
    echo ">> $app"
    # The scripts can end well without the file having landed: compare it.
    if one "$app" </dev/null >"$log" 2>&1 && { [ -n "$undo" ] || matches "$app"; }; then
      result=$([ -n "$undo" ] && echo "back to stock" || echo installed); changed=1
    else
      result=FAILED; failed=1; sed 's/^/   /' "$log"
    fi
  fi
  summary="$summary$(printf '  %-11s %s' "$app" "$result")
"
done
rm -f "$log"
echo "DONE:"
printf '%s' "$summary"
[ -z "$failed" ] || die "not rebooting. What did install applies at the next reboot."
if [ -z "$changed" ]; then
  echo "Nothing to do. (Not rebooted since the last install? adb reboot)"
elif [ "${NOREBOOT:-}" = 1 ]; then
  echo "Reboot to apply (adb reboot)."
else
  phone sync
  echo "Rebooting. When it's back up: tools/install.sh check"
  adb reboot
fi
