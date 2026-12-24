#!/usr/bin/env python3
"""Build patched copies of the TCL Flip 4 5G's stock Launcher and System apps.

Usage: python3 tools/build_apps.py [launcher] [system]     (default: both)

Reads the stock packages from vendor/stock/<app>/application.zip (copied from
the phone or the eMMC backup; gitignored, KaiOS's code), applies exact-text
edits (each must match exactly once, so a different stock build stops the build
instead of patching the wrong place), prepends our scripts from media/, checks
every edited .js with `node --check`, and writes build/<app>/application.zip.

How each one gets onto the phone differs (README, "Other apps"):
  launcher  served through vroot (/data/local/webapps/vroot/launcher), so it is
            switched by pointing that link at a folder laid out like the stock
            one (application.zip + manifest.webmanifest): tools/launcher_link.sh.
            Not through kaios4-install-app.sh: that copy (signed with the test
            key, origin "launcher") left the home screen blank, as a store app
            without the stock app's standing. So unsigned and stock manifest.
            Rollback: point vroot/launcher back at /system.
  system    Gecko loads its main page straight from
            /system/b2g/webapps/system/application.zip (chrome://system), so it
            is used only while mounted over that file (tools/system_mount.sh).
            Left unsigned and with its stock manifest, like the stock zip.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VENDOR = os.path.join(ROOT, "vendor", "stock")
BUILD = os.path.join(ROOT, "build")
REF = os.path.join(ROOT, "tools", "ref-zigbert.rsa")

APPS = {
    "launcher": {
        "origin": None,
        "sign": False,
        "outer_manifest": True,
        "prepend": [("dist/app.bundle.js", "media/tclhome_launcher.js")],
        "edits": [
            # Right soft key on release: ask tclhome_launcher.js before Contacts.
            ("dist/app.bundle.js",
             'case"SoftRight":if(!n.isValidKeyUp("SoftRight"))return;O.default.launch("manifestUrl",window.AppOrigin.getManifestURL("contact"))',
             'case"SoftRight":if(!n.isValidKeyUp("SoftRight"))return;if(window.__homeSoftRight&&window.__homeSoftRight())return;O.default.launch("manifestUrl",window.AppOrigin.getManifestURL("contact"))'),
            # Arrows Down / Left / Right on keydown: ask tclhome_launcher.js
            # before the stock remap hook and the stock actions.
            ("dist/app.bundle.js",
             'var i=g.default.query("forceSettings"),r=i[I.default[6]];if(!R.customEvtentKey(t,r,O.default)){switch(t){case"ArrowLeft":',
             'var i=g.default.query("forceSettings"),r=i[I.default[6]];if(window.__homeArrow&&window.__homeArrow(t,function(){g.default.query("Sidemenu.itemCount")>0&&g.default.request("openSheet","sidemenu")}))return;if(!R.customEvtentKey(t,r,O.default)){switch(t){case"ArrowLeft":'),
            # The main view's soft key labels: our label for the right one, and
            # a way to change it later (window.__homeSoftRightKeys).
            ("dist/app.bundle.js",
             'window.api.l10n.once(function(){h.default.register({left:"notifications",center:"icon=all-apps",right:"contacts"},e.element)})',
             'window.api.l10n.once(function(){var k={left:"notifications",center:"icon=all-apps",right:"contacts"},r=window.__homeSoftRightLabel&&window.__homeSoftRightLabel();null!=r&&(k.right=r),h.default.register(k,e.element),window.__homeSoftRightKeys=function(t){k.right=null==t?"contacts":t,h.default.register(k,e.element)}})'),
        ],
    },
    "system": {
        "origin": None,
        "sign": False,
        "outer_manifest": False,
        "prepend": [("js/hardware_buttons.js", "media/tclkeys_system.js")],
        "edits": [
            # Star key ("FavoriteContacts"), on release.
            ("js/hardware_buttons.js",
             'case"favoritecontacts-button-release":var s=Service.query("getTopMostWindow").manifestUrl;',
             'case"favoritecontacts-button-release":if(window.__tclKey&&window.__tclKey("fav",this.hardwareButtons))break;var s=Service.query("getTopMostWindow").manifestUrl;'),
            # Messages key ("Message" -> sms-button), on press in the base state...
            ("js/hardware_buttons.js",
             'case"sms-button-press":if("http://mmitest.localhost/manifest.webmanifest"==Service.currentApp.manifestUrl)',
             'case"sms-button-press":if(window.__tclKey&&window.__tclKey("sms",this.hardwareButtons))return;if("http://mmitest.localhost/manifest.webmanifest"==Service.currentApp.manifestUrl)'),
            # ...and on release in the state that handles it there.
            ("js/hardware_buttons.js",
             'case"sms-button-release":if(this.hardwareButtons.shouldLaunchApp()){var t=Service.query("getTopMostWindow").manifestUrl;',
             'case"sms-button-release":if(window.__tclKey&&window.__tclKey("sms",this.hardwareButtons))break;if(this.hardwareButtons.shouldLaunchApp()){var t=Service.query("getTopMostWindow").manifestUrl;'),
            # Down / Left / Right set to "quicksettings": open Instant Settings.
            ("js/homescreen_handler.js",
             'handleKeydown(e){if(this.isInHomescreenMainView()&&!e.defaultPrevented)switch(this.clearHoldkeyTimerHandle(),e.key){',
             'handleKeydown(e){if(this.isInHomescreenMainView()&&!e.defaultPrevented&&!(window.__tclHomeKey&&window.__tclHomeKey(e.key)))switch(this.clearHoldkeyTimerHandle(),e.key){'),
            # --- Browser: no "#" help pages, no shortcut tips (as on KaiOS 3) ---
            # "#" opened the "Shortcut Keys" help pages, in browser windows and
            # in pop-up windows. Now it does nothing there (in a browser window
            # it isn't marked handled, so it goes on to the page like any other
            # key). The shortcuts themselves (1/3 zoom, 2 top, ...) still work.
            ("js/browser_window_navigator.js",
             'case"hash":this.app&&this.app.isBrowser()&&((t=Service.query("getTopMostUI"))&&"AppWindowManager"===t.name&&(i=!0,this.enterModalState(),Service.request("BrowserMenuManager:show","tips")));break;',
             'case"hash":break;'),
            ("js/popup_window.js",
             'case"hash":var o=Service.query("getTopMostUI");o&&"AppWindowManager"===o.name&&(e=!0,Service.request("BrowserTips:show"));break;',
             'case"hash":break;'),
            # The tips icon (pointing at those pages) never shows. Stock asks for
            # it in every new window; "Hide shortcut tips" was only a variable,
            # forgotten at each restart.
            ("js/browser_window_buttons.js",
             's.prototype.showTips=function(e){(this.requestTipsShow=e)?',
             's.prototype.showTips=function(e){(this.requestTipsShow=!1)?'),
            # ...so its options menu item goes too. It was the last item, so
            # "Select & copy" (spliced in before the last item) now comes just
            # before Quit instead of after it.
            ("js/browser_window_navigator.js",
             ',{id:i?"showShortcutTips":"hideShortcutTips",callback:()=>{i=!i,this.app&&this.app.browserWindowButtons.showTips(!i)}}]',
             ']'),
            # Up on the home screen (stock: Instant Settings).
            ("js/homescreen_handler.js",
             'case"ArrowUp":if(-1<Service.query("getTopMostWindow").manifestUrl.indexOf("mmitest")){dump("prevent from mmi ui, key:"+e.key);break}Service.request("InstantSettings:open");break;',
             'case"ArrowUp":if(-1<Service.query("getTopMostWindow").manifestUrl.indexOf("mmitest")){dump("prevent from mmi ui, key:"+e.key);break}if(window.__tclKey&&window.__tclKey("up"))break;Service.request("InstantSettings:open");break;'),
        ],
    },
}


def prepend_after_use_strict(src, code):
    """Insert code after a leading "use strict" directive, if any, so the
    original file keeps strict mode."""
    for d in ('"use strict";', "'use strict';"):
        if src.startswith(d):
            return d + "\n" + code + "\n" + src[len(d):]
    return code + "\n" + src


def apply_edits(work, edits):
    for rel, old, new in edits:
        p = os.path.join(work, rel)
        s = open(p, encoding="utf-8").read()
        n = s.count(old)
        if n != 1:
            sys.exit(f"edit anchor in {rel} matched {n} times (expected 1): {old[:90]!r}")
        open(p, "w", encoding="utf-8").write(s.replace(old, new))


def set_origin(work, origin):
    for f in sorted(os.listdir(work)):
        if f.startswith("manifest") and f.endswith(".webmanifest"):
            p = os.path.join(work, f)
            m = json.load(open(p, encoding="utf-8"))
            m.setdefault("b2g_features", {})["origin"] = origin
            json.dump(m, open(p, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))


def write_zip(work, out):
    """Entries in name order with a fixed date, so the same input gives the same zip."""
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for d, dirs, files in os.walk(work):
            dirs.sort()
            for f in sorted(files):
                full = os.path.join(d, f)
                rel = os.path.relpath(full, work).replace(os.sep, "/")
                info = zipfile.ZipInfo(rel, date_time=(2026, 1, 1, 0, 0, 0))
                info.compress_type = zipfile.ZIP_DEFLATED
                info.external_attr = 0o644 << 16
                z.writestr(info, open(full, "rb").read())


def build(app):
    cfg = APPS[app]
    stock = os.path.join(VENDOR, app, "application.zip")
    if not os.path.exists(stock):
        sys.exit(f"missing {stock}: copy the stock app first (README, vendor/stock)")
    out_dir = os.path.join(BUILD, app)
    os.makedirs(out_dir, exist_ok=True)
    work = tempfile.mkdtemp(prefix=f"build-{app}-")
    try:
        with zipfile.ZipFile(stock) as z:
            z.extractall(work)
        apply_edits(work, cfg["edits"])
        touched = {rel for rel, _, _ in cfg["edits"]}
        for rel, script in cfg["prepend"]:
            p = os.path.join(work, rel)
            code = open(os.path.join(ROOT, script), encoding="utf-8").read()
            # Read before opening for writing: open(p, "w") empties the file at once,
            # so open(p, "w").write(f(open(p).read())) would read an empty file.
            src = open(p, encoding="utf-8").read()
            with open(p, "w", encoding="utf-8") as f:
                f.write(prepend_after_use_strict(src, code))
            touched.add(rel)
        # Every edited file must be exactly the stock file plus what the edits
        # and prepends add or take away: a truncated bundle still passes
        # node --check and leaves a blank screen.
        with zipfile.ZipFile(stock) as z:
            for rel in sorted(touched):
                stock_src = z.read(rel).decode("utf-8")
                expect = len(stock_src)
                expect += sum(len(n) - len(o) for r, o, n in cfg["edits"] if r == rel)
                for r, script in cfg["prepend"]:
                    if r == rel:
                        code = open(os.path.join(ROOT, script), encoding="utf-8").read()
                        expect += len(prepend_after_use_strict(stock_src, code)) - len(stock_src)
                got = len(open(os.path.join(work, rel), encoding="utf-8").read())
                if got != expect:
                    sys.exit(f"{rel}: {got} characters after patching, expected {expect}")
        for rel in sorted(touched):
            if rel.endswith(".js") and shutil.which("node"):
                subprocess.run(["node", "--check", os.path.join(work, rel)], check=True)
        if cfg["origin"]:
            set_origin(work, cfg["origin"])
        out = os.path.join(out_dir, "application.zip")
        if cfg["sign"]:
            plain = os.path.join(out_dir, "application.plain.zip")
            write_zip(work, plain)
            subprocess.run([sys.executable, "-I", os.path.join(ROOT, "tools", "add_meta_inf.py"), plain, REF, out],
                           check=True, stdout=subprocess.DEVNULL)
            os.remove(plain)
        else:
            write_zip(work, out)
        if cfg["outer_manifest"]:
            # The stock folder keeps a copy of the manifest next to the zip.
            shutil.copy(os.path.join(VENDOR, app, "manifest.webmanifest"), out_dir)
        subprocess.run(f'cd "{out_dir}" && shasum -a 256 application.zip > SHA256SUMS.txt', shell=True, check=True)
        print(f"{app}: {out} ({os.path.getsize(out)} bytes), {len(cfg['edits'])} edits, "
              f"{len(cfg['prepend'])} prepended")
    finally:
        shutil.rmtree(work, ignore_errors=True)


def main():
    apps = sys.argv[1:] or list(APPS)
    for a in apps:
        if a not in APPS:
            sys.exit(f"unknown app {a!r} (known: {', '.join(APPS)})")
        build(a)


if __name__ == "__main__":
    main()
