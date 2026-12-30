#!/usr/bin/env python3
"""Build patched copies of the TCL Flip 4 5G's stock Launcher, System, Gallery,
Video, Clock and Call screen apps.

Usage: python3 tools/build_apps.py [launcher] [system] [gallery] [video] [clock]
       [callscreen]   (default: all)

Reads the stock packages from vendor/stock/<app>/application.zip (copied from
the phone or the eMMC backup; gitignored, KaiOS's code), applies exact-text
edits (each must match exactly once, so a different stock build stops the build
instead of patching the wrong place), prepends our scripts from media/, checks
every edited file's length and every edited .js with `node --check`, and writes
build/<app>/application.zip.

How each one gets onto the phone (README, "Home screen and phone keys"):
  launcher, gallery, video, clock, callscreen
            served through vroot (/data/local/webapps/vroot/<app>), so they are
            switched by pointing that link at a folder laid out like the one it
            pointed at: tools/app_link.sh <app> patched|stock (reboots).
            Unsigned, stock manifest. Not through kaios4-install-app.sh: that
            copy (signed with the test key, origin "launcher") left the home
            screen blank.
  system    Gecko loads its main page straight from
            /system/b2g/webapps/system/application.zip (chrome://system), so it
            is bind-mounted over that file at boot by the odm boot hook:
            tools/system_patch.sh install, then reboot.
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

# --- Browser Top Sites and home page: the KaiOS 3 repo's edits, unchanged
# (every one matches this phone's System app once).
# Top Sites grow by rows of 3 instead of a fixed 6 slots: the store keeps up to
# 60, trims empty trailing rows, and pads to a multiple of 3. When every slot is
# taken, the "Select a spot" picker offers a new row; Up/Down there move a row
# (with wrap); the picker is at most ~3 rows tall and scrolls.
BROWSER_TOPSITES_EDITS = [
    ('js/browser_pin_sites_store.js',
     '  const MAX_PINSITES_NUM = 6;\n',
     '  const MAX_PINSITES_NUM = 6; // [patched] now the minimum\n  const PINSITES_ROW = 3;\n  const PINSITES_CAP = 60;\n'),
    ('js/browser_pin_sites_store.js',
     '    formatPinSites(sites) {\n      if (sites.length === MAX_PINSITES_NUM) {\n        return sites;\n      }\n\n      const results = new Array(MAX_PINSITES_NUM);\n\n      for (let i = 0; i < results.length; i++) {\n        results[i] = sites[i];\n      }\n\n      return results;\n    }',
     '    // [patched] Whole rows of 3, at least 6 slots, at most 60. Empty slots\n    // are null. Trailing empty rows beyond the first 6 slots are dropped.\n    formatPinSites(sites) {\n      const list = [];\n      const src = sites || [];\n      for (let i = 0; i < src.length && i < PINSITES_CAP; i++) {\n        list.push(src[i] || null);\n      }\n      while (list.length > MAX_PINSITES_NUM &&\n             list.slice(-PINSITES_ROW).every((x) => !x) &&\n             list.length - PINSITES_ROW >= MAX_PINSITES_NUM) {\n        list.length -= PINSITES_ROW;\n      }\n      while (list.length < MAX_PINSITES_NUM || list.length % PINSITES_ROW) {\n        list.push(null);\n      }\n      return list;\n    }'),
    ('dist/app.bundle.js',
     'for(let e=0;e<n.length-i;e++)t.push({type:n[e]?"normal":"empty",num:this.GRID_ROW_ITEMS+t.length+1,pinNum:e,icon:n[e]?n[e].tile:"",data:n[e]});e(t)',
     'for(let e=0;e<n.length-i;e++)t.push({type:n[e]?"normal":"empty",num:this.GRID_ROW_ITEMS+t.length+1,pinNum:e,icon:n[e]?n[e].tile:"",data:n[e]});if(!t.some(x=>"empty"===x.type)&&n.length<60)for(let k=0,b=n.length-i;k<this.GRID_ROW_ITEMS;k++)t.push({type:"empty",num:this.GRID_ROW_ITEMS+t.length+1,pinNum:b+k,icon:"",data:null});e(t)'),
    ('dist/app.bundle.js',
     'case"ArrowDown":case"ArrowUp":this.focusIndex<=this.GRID_ROW_ITEMS-1?this.focusIndex=this.focusIndex+this.GRID_ROW_ITEMS:this.focusIndex=this.focusIndex-this.GRID_ROW_ITEMS,this.updateFocusItem();break;',
     'case"ArrowDown":this.focusIndex=this.focusIndex+this.GRID_ROW_ITEMS<this.candidates.length?this.focusIndex+this.GRID_ROW_ITEMS:this.focusIndex%this.GRID_ROW_ITEMS,this.updateFocusItem();break;case"ArrowUp":this.focusIndex=this.focusIndex-this.GRID_ROW_ITEMS>=0?this.focusIndex-this.GRID_ROW_ITEMS:Math.min(this.candidates.length-1,(Math.ceil(this.candidates.length/this.GRID_ROW_ITEMS)-1)*this.GRID_ROW_ITEMS+this.focusIndex%this.GRID_ROW_ITEMS),this.updateFocusItem();break;'),
    ('dist/app.css',
     '#browser-pin-container .content .grid-wrapper{display:grid;grid-template-columns:repeat(3, 33.33%);margin:1rem 1rem 2.4rem}',
     '#browser-pin-container .content .grid-wrapper{display:grid;grid-template-columns:repeat(3, 33.33%);margin:1rem 1rem 2.4rem;max-height:15rem;overflow-y:auto}'),
]
# No KaiStore apps row on the browser home page (not loaded, not focused,
# hidden); the Top Sites grid scrolls when there are more than 3 rows.
BROWSER_NO_KAISTORE_EDITS = [
    ('browser/js/browser_home.js',
     'await this.loadRecommendedApps(this.isTop),',
     ''),
    ('browser/js/browser_home.js',
     'const t=document.activeElement;this.loadRecommendedApps().then(()=>{t.classList.contains("recommend-app")&&(this.slider.removeBoundaryClass(),this.slider.focus())})',
     ''),
    ('browser/js/browser_home.js',
     ':this.slider.defaultFocus&&(',
     ':!1&&('),
    ('browser/style/home.css',
     '@media (prefers-text-size: large) {',
     '/* [patched] no KaiStore apps row; grid scrolls */\n#recommended {\n  display: none !important;\n}\n\n#tile-grid {\n  overflow-y: auto;\n  min-height: 0;\n  border-bottom: none;\n}\n\n@media (prefers-text-size: large) {'),
]

# --- Clock: our own alarm / timer tone (as on KaiOS 3: media/sounds/nuclear.ogg,
# shipped in the Clock package as /sounds/nuclear.ogg). TCL's Clock has two tone
# lists and shows one, by the ringtoneType setting: "kai" (KaiOS tones, ending
# at Woody) or "tct" (TCL's, ending at Xylo). Ours goes at the end of both, in
# both panels (alarm edit, Clock settings), each a panel.html and the same HTML
# inlined in its main.js. normalizeSound resets a tone it doesn't know to the
# default, so it joins the known-tones table too; the player gets a path in the
# package as is; labels in English and Spanish.
CLOCK_TONES = [("/sounds/nuclear.ogg", "nuclear_ogg", "Nuclear")]


def clock_tone_edits(tones):
    edits = []
    # (panel, label class, li indent, last tone's l10n id, its radio icon)
    lists = []
    for panel, cls in (("alarm_edit", "clsNewSoundLabel"), ("alarm_settings", "clsSoundLabel")):
        lists.append((panel, cls, 4, "ac_woody_ogg", 'class="clsSoundBackIcon soundChecked-kai" data-icon="radio-on"'))
        lists.append((panel, cls, 6 if panel == "alarm_edit" else 4, "Xylo_ogg",
                      'class="clsSoundBackIcon" data-icon="radio-off"'))
    for panel, cls, ind, last_id, last_icon in lists:
        for rel, nl in ((f"js/panels/{panel}/panel.html", "\n"), (f"js/panels/{panel}/main.js", "\\n")):
            li, div = " " * ind, " " * (ind + 2)
            ul = " " * (ind - 2)
            tail = (f'<div class="{cls}" data-l10n-id="{last_id}"></div>{nl}'
                    f'{div}<div {last_icon}></div>{nl}{li}</li>{nl}{ul}</ul>')
            items = ""
            for value, lid, _ in tones:
                if panel == "alarm_edit":
                    items += (f'{nl}{li}<li id="{lid}" class="navigation" value="{value}" role="menuitem" tabindex="1">')
                else:
                    items += (f'{nl}{li}<li class="navigation" value="{value}" tabindex="1" role="menuitem">')
                items += (f'{nl}{div}<div class="{cls}" data-l10n-id="{lid}"></div>'
                          f'{nl}{div}<div class="clsSoundBackIcon" data-icon="radio-off"></div>{nl}{li}</li>')
            head = tail[: -len(f"{nl}{ul}</ul>")]
            edits.append((rel, tail, head + items + f"{nl}{ul}</ul>"))
    known = "".join(f",\n    '{value}': '{lid}'" for value, lid, _ in tones)
    edits.append(("js/startup.js", "    'Xylo.ogg': 'Xylo_ogg'\n  };", "    'Xylo.ogg': 'Xylo_ogg'" + known + "\n  };"))
    edits.append(("js/startup.js",
                  "this._audio.src = 'http://shared.localhost/resources/media/alarms/' + ringtoneName;",
                  "this._audio.src = ringtoneName.charAt(0) === '/' ? ringtoneName : "
                  "'http://shared.localhost/resources/media/alarms/' + ringtoneName; // [patched] our own tones"))
    labels = "".join(',{"$i":"%s","$v":"%s"}' % (lid, label) for _, lid, label in tones)
    for lang in ("en-US", "es-US"):
        edits.append((f"locales-obj/{lang}.json", '{"$i":"Xylo_ogg","$v":"Xylo"}', '{"$i":"Xylo_ogg","$v":"Xylo"}' + labels))
    return edits


# --- Gallery and Video: the KaiOS 3 repo's speed-ups (tools/build_media_apps.py
# there), unchanged: every edit matches this phone's stock code once.
# Rescan when the app comes back to the screen only if the last complete scan
# is older than this (live add/delete events still arrive meanwhile).
RESCAN_MS = 300000
# Each app gets its own patched copy of the shared MediaDB (js/mediadb.js), so
# Music and the other apps keep the stock one. One storage walk per scan
# instead of two: the full walk + diff already finds new and changed files, so
# the "changed since" walk runs only on the very first scan (empty database).
MEDIADB = ("shared", "js/utils/media/mediadb.js")
MEDIADB_EDITS = [
    ('js/mediadb.js',
     'n(c.details.storages,null,t).then(function(t){',
     '(c.details.firstscan?n(c.details.storages,null,t):Promise.resolve([])).then(function(t){'),
]
GALLERY_EDITS = [
    # Load our patched MediaDB. After the first 12 thumbnails: straight to the
    # rest of the list (stock first walked every file to compare a count with
    # the database, then waited a fixed 1 s). Remember when a scan last
    # completed, and only rescan on return to the screen if that was a while ago.
    ('js/startup.js',
     '"http://shared.localhost/js/utils/media/mediadb.js"',
     '"js/mediadb.js"'),
    ('js/enumerate.js',
     "      if (1 === this.currentBatch) {\n        const storages = navigator.b2g.getDeviceStorages(photodb.mediaType);\n        Promise.all([\n          this.getDBFilesCount(),\n          this.getDeviceStorageFiles(storages)\n        ]).then(([dbFilesCount, deviceStorageFiles]) => {\n          const deviceStorageFilesCount = deviceStorageFiles.length;\n          if (\n            deviceStorageFilesCount !== dbFilesCount &&\n            deviceStorageFilesCount < BATCH_SIZE &&\n            dbFilesCount > BATCH_SIZE\n          ) {\n            this.enumerateEnd = true;\n            this.stopEnumerate();\n            this.startScan();\n            return;\n          }\n          setTimeout(() => {\n            if (photodb.state === MediaDB.READY) {\n              this.startOthersEnumerate();\n            } else {\n              photodb.addEventListener(\n                'ready',\n                this.startOthersEnumerate.bind(this)\n              );\n            }\n          }, this.ENUMERATE_INTERVAL);\n        });\n        return;\n      }\n",
     "      if (1 === this.currentBatch) {\n        // [patched] no count-check walk, no 1 s pause. Entries for files\n        // that are gone are removed by the scan that follows.\n        if (photodb.state === MediaDB.READY) {\n          this.startOthersEnumerate();\n        } else {\n          const onReady = () => {\n            photodb.removeEventListener('ready', onReady);\n            this.startOthersEnumerate();\n          };\n          photodb.addEventListener('ready', onReady);\n        }\n        return;\n      }\n"),
    ('js/gallery.js',
     '  photodb.onscanend = (e) => {\n    lock.unlock();',
     '  photodb.onscanend = (e) => {\n    window.__lastScanEnd = Date.now(); // [patched]\n    lock.unlock();'),
    ('js/gallery.js',
     '    if (!document.hidden) {\n      photodb.scan();\n      shareProcess = false;',
     '    if (!document.hidden) {\n      // [patched] throttle the rescan on every return to the screen\n      if (Date.now() - (window.__lastScanEnd || 0) > 300000) {\n        photodb.scan();\n      }\n      shareProcess = false;'),
]
VIDEO_EDITS = [
    # Load our patched MediaDB. No scan at open (it competed with loading the
    # list): scan once the list is complete, 15 s at the latest. Throttle the
    # rescan on return to the screen. No fixed 1 s pause between batches. Bug
    # fix: stock passed the result of calling startOthersEnumerate() instead of
    # the function, so it ran (and threw) before the database was ready and the
    # list stopped at 10 videos.
    ('js/db.js',
     "    videoMediaDB.videodb = new MediaDB('videos', null);\n",
     "    // [patched] scan after the list is loaded (15 s at the latest)\n    videoMediaDB.videodb = new MediaDB('videos', null, { autoscan: false });\n    setTimeout(() => videoMediaDB.scanWhenReady(), 15000);\n"),
    ('js/db.js',
     '  stopEnumerate() {\n',
     "  // [patched]\n  scanWhenReady() {\n    if (videoMediaDB.scanStarted) {\n      return;\n    }\n    videoMediaDB.scanStarted = true;\n    const db = videoMediaDB.videodb;\n    if (db.state === MediaDB.READY) {\n      db.scan();\n      return;\n    }\n    const onReady = () => {\n      db.removeEventListener('ready', onReady);\n      db.scan();\n    };\n    db.addEventListener('ready', onReady);\n  },\n\n  // [patched] rescan on return to the screen only after a while\n  maybeRescan() {\n    if (videoMediaDB.scanStarted &&\n      Date.now() - (videoMediaDB.lastScanEnd || 0) > 300000) {\n      videoMediaDB.videodb.scan();\n    }\n  },\n\n  stopEnumerate() {\n    videoMediaDB.scanWhenReady();\n"),
    ('js/db.js',
     'videoMediaDB.videodb.scan(this);',
     'videoMediaDB.maybeRescan();'),
    ('js/db.js',
     '    videoMediaDB.videodb.onscanend = () => {\n',
     '    videoMediaDB.videodb.onscanend = () => {\n      videoMediaDB.lastScanEnd = Date.now(); // [patched]\n'),
    ('js/db.js',
     'ENUMERATE_INTERVAL: 1000,',
     'ENUMERATE_INTERVAL: 0,'),
    ('js/db.js',
     "        videoMediaDB.videodb.addEventListener(\n          'ready',\n          videoMediaDB.startOthersEnumerate()\n        );\n",
     "        // [patched] pass a function, and run it once\n        const onReady = () => {\n          videoMediaDB.videodb.removeEventListener('ready', onReady);\n          videoMediaDB.startOthersEnumerate();\n        };\n        videoMediaDB.videodb.addEventListener('ready', onReady);\n"),
    ('js/video.js',
     '"http://shared.localhost/js/utils/media/mediadb.js"',
     '"js/mediadb.js"'),
]

APPS = {
    "launcher": {
        "origin": None,
        "sign": False,
        "outer_manifest": True,
        "prepend": [("dist/app.bundle.js", "media/tclhome_launcher.js"),
                    ("dist/app.bundle.js", "media/dial_debounce.js")],
        "edits": [
            # Dialer: the keyboard's same-key cooldown (its 123 value) for the
            # number field, which never goes through the keyboard. A dropped
            # press still calls preventDefault so the field doesn't insert it.
            ("dist/app.bundle.js",
             'case"*":if(e.stopPropagation&&e.stopPropagation(),"0"===n&&void 0!==e.target&&b.isLandscape&&',
             'case"*":if(e.stopPropagation&&e.stopPropagation(),window.__dialBounce&&window.__dialBounce(n,e.timeStamp)){e.preventDefault&&e.preventDefault();break}if("0"===n&&void 0!==e.target&&b.isLandscape&&'),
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
        "prepend": [("js/hardware_buttons.js", "media/tclkeys_system.js"),
                    # Screenshots from the computer (tools/adb_screenshot.py). Must be
                    # this file: its listener has to come before the stock one.
                    ("js/screenshot.js", "media/adb_screenshot_system.js")],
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
            # --- Notification pop-ups: the message text wraps instead of one
            # line cut off with "..." (as on KaiOS 3; 4.0's CSS moved the rule).
            ("dist/app.css",
             '#notification-toaster .container .content .secondary span:first-child{flex:1;overflow:hidden;text-overflow:ellipsis}',
             '#notification-toaster .container .content .secondary span:first-child{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:normal;overflow-wrap:anywhere}'),
            # --- Notices: soft keys ignored for 500 ms after the panel opens
            # (as on KaiOS 3). The home screen's left soft key opens Notices,
            # and there SoftLeft is "Clear" (SoftRight "Clear all"), so a
            # bounced press cleared a notice at once. The open time is stamped
            # when the view takes focus and again when it reaches "opened".
            ("dist/app.bundle.js",
             'setHierarchy(e){if(e){if(this.element.contains(document.activeElement))return;this.element.focus()}else Service.request("NotificationView:close")}',
             'setHierarchy(e){if(e){if(this.__nvOpenedAt=Date.now(),this.element.contains(document.activeElement))return;this.element.focus()}else Service.request("NotificationView:close")}'),
            ("dist/app.bundle.js",
             'this.on("opened",()=>{this.periodicallyUpdateTimestamps(),',
             'this.on("opened",()=>{this.__nvOpenedAt=Date.now(),this.periodicallyUpdateTimestamps(),'),
            ("dist/app.bundle.js",
             'onKeyDown(e){var t=!1,{notificationId:i,grouped:n}=document.activeElement.dataset;const s=document.activeElement.dataset.url;switch(e.key){',
             'onKeyDown(e){var t=!1,{notificationId:i,grouped:n}=document.activeElement.dataset;const s=document.activeElement.dataset.url;if(("SoftLeft"===e.key||"SoftRight"===e.key)&&Date.now()-(this.__nvOpenedAt||0)<500)return e.stopPropagation(),void e.preventDefault();switch(e.key){'),
        ] + BROWSER_TOPSITES_EDITS + BROWSER_NO_KAISTORE_EDITS + [
            # Up on the home screen (stock: Instant Settings).
            ("js/homescreen_handler.js",
             'case"ArrowUp":if(-1<Service.query("getTopMostWindow").manifestUrl.indexOf("mmitest")){dump("prevent from mmi ui, key:"+e.key);break}Service.request("InstantSettings:open");break;',
             'case"ArrowUp":if(-1<Service.query("getTopMostWindow").manifestUrl.indexOf("mmitest")){dump("prevent from mmi ui, key:"+e.key);break}if(window.__tclKey&&window.__tclKey("up"))break;Service.request("InstantSettings:open");break;'),
        ],
    },
    "gallery": {
        "origin": None,
        "sign": False,
        "outer_manifest": True,
        "add": {"js/mediadb.js": MEDIADB},
        # Timing logger: [gperf] lines in logcat. First local, synchronous script.
        "prepend": [("js/globals.js", "media/perf_log.js", {"__PERF_TAG__": "gperf"})],
        "edits": MEDIADB_EDITS + GALLERY_EDITS,
    },
    # Built from the copy the phone runs: KaiStore's 3.2.16 in
    # /data/local/webapps/installed/video (vendor/stock/video-installed), not the
    # factory 3.0.15 in /system. Its KaiStore signature (META-INF) no longer fits
    # once patched and is left out; nothing checks it when served through vroot.
    # A KaiStore update reinstalls Video and points vroot back at its own copy.
    "video": {
        "stock": "video-installed",
        "origin": None,
        "sign": False,
        "outer_manifest": False,
        "drop_meta_inf": True,
        # No KaiAds: without the ad library, getKaiAd is undefined, and the app
        # checks that everywhere (VideoUtils.supportKaiAds, the list's banner,
        # js/ads/fullscreen.js). So no "online suggestion" page of ad
        # categories (an empty list shows the stock "no videos" text instead),
        # no banner in the list, no full-screen ad. As on the BLU.
        "remove": ["js/ads/kaiads.v5.min.js"],
        "add": {"js/mediadb.js": MEDIADB},
        "prepend": [("js/db.js", "media/perf_log.js", {"__PERF_TAG__": "vperf"})],
        "edits": MEDIADB_EDITS + VIDEO_EDITS + [
            ("index.html",
             '    <script defer="" src="js/ads/kaiads.v5.min.js"></script>\n',
             ''),
        ],
    },
    "clock": {
        "origin": None,
        "sign": False,
        "outer_manifest": True,
        "add": {"sounds/nuclear.ogg": "media/sounds/nuclear.ogg"},
        "prepend": [],
        "edits": clock_tone_edits(CLOCK_TONES),
    },
    # A call that shows only the blank page with no working keys until a reboot:
    # media/callscreen_fix.js reloads the page when its api-daemon setup never
    # finished or was lost. This page runs in the parent b2g process: nothing
    # in it may block (tools/test_callscreen_fix.mjs checks).
    "callscreen": {
        "origin": None,
        "sign": False,
        "outer_manifest": True,
        "prepend": [("js/index.js", "media/callscreen_fix.js")],
        "edits": [
            # Mark the end of the page's setup (the fix reads it).
            ("js/index.js",
             "SdnContacts.init()})",
             "SdnContacts.init(),window.__csReady=!0})"),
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


def read_script(entry):
    """A prepend entry: (file, script) or (file, script, {placeholder: value})."""
    code = open(os.path.join(ROOT, entry[1]), encoding="utf-8").read()
    for k, v in (entry[2] if len(entry) > 2 else {}).items():
        code = code.replace(k, v)
    return code


def build(app):
    cfg = APPS[app]
    stock = os.path.join(VENDOR, cfg.get("stock", app), "application.zip")
    if not os.path.exists(stock):
        sys.exit(f"missing {stock}: copy the stock app first (README, vendor/stock)")
    out_dir = os.path.join(BUILD, app)
    os.makedirs(out_dir, exist_ok=True)
    work = tempfile.mkdtemp(prefix=f"build-{app}-")
    try:
        with zipfile.ZipFile(stock) as z:
            z.extractall(work)
            originals = {}  # file -> text before our changes, for the length check
            def original(rel):
                if rel not in originals:
                    originals[rel] = z.read(rel).decode("utf-8")
                return originals[rel]
            for rel, _, _ in cfg["edits"]:
                if rel not in cfg.get("add", {}):
                    original(rel)
            for entry in cfg["prepend"]:
                original(entry[0])
        if cfg.get("drop_meta_inf"):
            shutil.rmtree(os.path.join(work, "META-INF"), ignore_errors=True)
        for rel in cfg.get("remove", []):
            os.remove(os.path.join(work, rel))
        # New files, copied from another stock app (vendor/stock/<app>/application.zip).
        # A string is a file in this repo (copied as is); a pair is
        # (stock app, file in its application.zip), a text file.
        for rel, src in cfg.get("add", {}).items():
            dst = os.path.join(work, rel)
            if os.path.exists(dst):
                sys.exit(f"{rel} is already in {stock}")
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            if isinstance(src, str):
                shutil.copyfile(os.path.join(ROOT, src), dst)
                continue
            src_app, src_rel = src
            with zipfile.ZipFile(os.path.join(VENDOR, src_app, "application.zip")) as z:
                text = z.read(src_rel).decode("utf-8")
            open(dst, "w", encoding="utf-8").write(text)
            originals[rel] = text
        apply_edits(work, cfg["edits"])
        touched = {rel for rel, _, _ in cfg["edits"]}
        for entry in cfg["prepend"]:
            rel = entry[0]
            p = os.path.join(work, rel)
            # Read before opening for writing: open(p, "w") empties the file at once,
            # so open(p, "w").write(f(open(p).read())) would read an empty file.
            src = open(p, encoding="utf-8").read()
            with open(p, "w", encoding="utf-8") as f:
                f.write(prepend_after_use_strict(src, read_script(entry)))
            touched.add(rel)
        # Every edited file must be exactly the original plus what the edits and
        # prepends add or take away: a truncated bundle still passes
        # node --check and leaves a blank screen.
        for rel in sorted(touched):
            before = originals[rel]
            expect = len(before)
            expect += sum(len(n) - len(o) for r, o, n in cfg["edits"] if r == rel)
            for entry in cfg["prepend"]:
                if entry[0] == rel:
                    expect += len(prepend_after_use_strict(before, read_script(entry))) - len(before)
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
            shutil.copy(os.path.join(VENDOR, cfg.get("stock", app), "manifest.webmanifest"), out_dir)
        subprocess.run(f'cd "{out_dir}" && shasum -a 256 application.zip > SHA256SUMS.txt', shell=True, check=True)
        print(f"{app}: {out} ({os.path.getsize(out)} bytes), {len(cfg['edits'])} edits, "
              f"{len(cfg['prepend'])} prepended, {len(cfg.get('add', {}))} added")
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
