#!/usr/bin/env bash
# build_deploy.sh — build the package that replaces the stock keyboard entry
# through the apps service (installed with kaios4-install-app.sh, as root).
#
# The trick: the apps service derives an install's name from
# b2g_features.origin when present (apps_registry::get_unique_name). Setting
# `"origin": "keyboard"` makes installPackage treat the package as an UPDATE of
# the preloaded `keyboard` app instead of deduping it to keyboard1. The
# service then removes the vroot/keyboard symlink into /system and points it at
# the newly installed copy under /data/local/webapps/installed/keyboard.
#
# Produces:
#   build/deploy/application.zip        our patched keyboard (pink marker build)
#   build/deploy/m                      update manifest (absolute package_path)
#   build/deploy_selfcontained.js is generated separately by
#   tools/build_selfcontained_deploy.py from build/deploy/application.zip.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REF="$ROOT/tools/ref-zigbert.rsa"
BASE_URL="${BASE_URL:-http://127.0.0.1:8088}"

[ -f "$REF" ] || { echo "error: missing $REF"; exit 1; }

# KaiOS 4 validates the declared origin against the app's real origin URL; the
# 3.1 build used the bare app name here, which 4.0 rejects as InvalidOrigin.
# That is the WebSocket installPackage path. kaios4-install-app.sh (the apps-uds
# socket, the path that works) derives the app name from this value and needs
# the bare name: "http://keyboard.localhost" -> {"error":"Invalid app name"}
# (2026-12-23); the Nov 29 build installed with "keyboard".
ORIGIN="${ORIGIN:-keyboard}"; export ORIGIN
inject_origin() {
  python3 -I - "$1" <<'PY'
import json, os, sys
p = sys.argv[1]
m = json.load(open(p))
b = m.setdefault("b2g_features", {})
b["origin"] = os.environ.get("ORIGIN", "keyboard")
json.dump(m, open(p, "w"), separators=(",", ":"))
PY
}

# Put profiles/predict.json (the only copy of the built-in prediction rules)
# into the packaged predict_core.js, in place of its placeholder.
inject_predict_defaults() {
  python3 -I - "$ROOT/profiles/predict.json" "$1" <<'PY'
import json, sys
src, target = sys.argv[1], sys.argv[2]
d = json.load(open(src, encoding="utf-8"))
if not isinstance(d, dict) or not isinstance(d.get("rules"), dict) or not d["rules"]:
    sys.exit(f"{src}: expected an object with a non-empty \"rules\" object")
marker = "/*@predict-defaults@*/ null"
s = open(target, encoding="utf-8").read()
if s.count(marker) != 1:
    sys.exit(f"{target}: expected the placeholder {marker!r} once, found {s.count(marker)}")
s = s.replace(marker, json.dumps(d, ensure_ascii=True, separators=(",", ":")))
open(target, "w", encoding="utf-8").write(s)
print(f"predict defaults: {len(d['rules'])} rules from {src}")
PY
}

# files.json: every file in the package, for the config page's "Refresh keyboard
# files" button (it re-downloads each one with cache: "reload"; see NOTES.md).
write_file_list() {
  python3 -I - "$1" <<'LIST'
import hashlib, json, os, sys
root = sys.argv[1]
files = sorted(
    os.path.relpath(os.path.join(d, f), root).replace(os.sep, "/")
    for d, _, fs in os.walk(root) for f in fs
)
# "built": a hash of the contents, not a time, so the same sources give the
# same zip (deploys skip a build the phone already has).
h = hashlib.sha256()
for f in files:
    h.update(f.encode() + b"\0" + open(os.path.join(root, f), "rb").read() + b"\0")
json.dump({"built": h.hexdigest()[:12], "files": files + ["files.json"]},
          open(os.path.join(root, "files.json"), "w"), separators=(",", ":"))
print(f"files.json: {len(files) + 1} files")
LIST
}

build_one() {
  local name="$1" src="$2" out="$ROOT/build/$3"
  local work="$ROOT/build/.work-$name"

  rm -rf "$out" "$work"
  mkdir -p "$out" "$work"
  cp -R "$src"/. "$work"/
  find "$work" -name '.DS_Store' -delete
  inject_origin "$work/manifest.webmanifest"

  # Cache-bust local asset URLs. Gecko caches JS/CSS by URL, and a reinstall
  # keeps the same URLs, so changed files are served from cache (observed: a
  # "304 Not Modified" for emoji_data.js, and three rounds of patches that had
  # no visible effect). Stamping the query string forces a fresh fetch.
  local stamp; stamp=$(date +%Y%m%d%H%M%S)
  python3 -I - "$work/index.html" "$stamp" <<'PYCB'
import re, sys
p, ver = sys.argv[1], sys.argv[2]
s = open(p).read()
s = re.sub(r'(src=")(js/[^"?]+\.js)(")',
           lambda m: f'{m.group(1)}{m.group(2)}?v={ver}{m.group(3)}', s)
s = re.sub(r'(href=")(style/[^"?]+\.css)(")',
           lambda m: f'{m.group(1)}{m.group(2)}?v={ver}{m.group(3)}', s)
open(p, 'w').write(s)
print("cache-busted local assets with v=" + ver)
PYCB

  inject_predict_defaults "$work/js/predict_core.js"
  write_file_list "$work"
  if command -v node >/dev/null; then node --check "$work/js/predict_core.js"; fi

  ( cd "$work" && zip -r -X -q "$out/application.plain.zip" . )
  python3 -I "$ROOT/tools/add_meta_inf.py" \
    "$out/application.plain.zip" "$REF" "$out/application.zip" >/dev/null

  local size
  size=$(stat -f %z "$out/application.zip" 2>/dev/null || stat -c %s "$out/application.zip")
  cat > "$out/m" <<JSON
{
  "name": "Keyboard",
  "version": "1.0",
  "package_path": "$BASE_URL/${out#$ROOT/}/application.zip",
  "size": $size,
  "developer": { "name": "local" }
}
JSON

  ( cd "$out" && shasum -a 256 application.zip m > SHA256SUMS.txt )
  echo "$name: $out/application.zip ($size bytes)"
  unzip -p "$out/application.zip" manifest.webmanifest | head -c 400; echo
}

build_one ours "$ROOT/app" deploy

rm -rf "$ROOT/build/.work-ours" "$ROOT/build/.work-stock"
echo
echo "Install (phone rooted, from the tcl-flip-4-root repo):"
echo "  scripts/kaios4-install-app.sh $ROOT/build/deploy/application.zip"
echo "then reboot."
