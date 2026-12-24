/* tclhome_launcher.js: home screen right soft key and the app list, for the
 * TCL Flip 4 5G (T440W, KaiOS 4) Launcher.
 *
 * Prepended to the Launcher's dist/app.bundle.js by tools/build_apps.py.
 *
 * Right soft key. Stock: on release it opens Contacts, and the soft key bar
 * says "Contacts". Two edits ask this file first:
 *   window.__homeSoftRight()       true = handled here (skip Contacts)
 *   window.__homeSoftRightLabel()  the label, or null for the stock one
 * Setting homekey.action.softright: "default" (stock), "none" or
 * "app:<manifest URL or web page>". Both apply at once: the edit to the soft
 * key registration also exposes window.__homeSoftRightKeys(label), which this
 * file calls when the setting (or the app list with the name) arrives.
 *
 * Arrows Down / Left / Right (stock: KaiWeather, side menu, Camera), on
 * keydown. An edit in the main view's onKeyDown asks
 * window.__homeArrow(key, openSideMenu) first; true = handled here. Settings
 * homekey.action.{down,left,right}: "default", "none", "sidemenu",
 * "quicksettings" (opened by the System app, media/tclkeys_system.js; here the
 * key just does nothing) or "app:<...>". Up is the System app's.
 *
 * App list. Publishes the launchable apps to the setting helpkey.apps (JSON
 * [{name, manifestUrl}]) so the keyboard's config page can offer them, as the
 * KaiOS 3 repo's media/helpkey.js does.
 *
 * Logs go to console.log ("[tclhome] ..."). Nothing in this file may throw at
 * load time: a Launcher that fails to start leaves no home screen.
 */
(function () {
  "use strict";
  try {
    var SETTING = "homekey.action.softright";
    var action = "default";
    var ARROWS = { ArrowDown: "homekey.action.down", ArrowLeft: "homekey.action.left", ArrowRight: "homekey.action.right" };
    var arrowActions = { ArrowDown: "default", ArrowLeft: "default", ArrowRight: "default" };
    var label = null;
    var HIDDEN_ROLES = ["system", "input", "theme", "homescreen", "invisible", "carrier"];
    var watching = false;

    var log = function (msg) { try { console.log("[tclhome] " + msg); } catch (e) {} };
    var so = function () { return typeof SettingsObserver !== "undefined" ? SettingsObserver : null; };

    var normalize = function (v, extras) {
      if (v === "none" || (extras && extras.indexOf(v) >= 0)) return v;
      if (typeof v === "string" && /^app:(https?|app):\/\/\S+$/.test(v)) return v;
      return "default";
    };

    var isManifest = function (url) { return /\/manifest\.webmanifest$/.test(url); };

    // The app's name from the home screen's own list, else a short form of the address.
    var nameFor = function (url) {
      var found = null;
      var walk = function (list) {
        (list || []).forEach(function (a) {
          if (found || !a) return;
          if (a.items) walk(a.items);
          if (a.manifestUrl === url) found = a.displayName || (a.manifest && a.manifest.name) || null;
        });
      };
      try { walk(window.AppStore && window.AppStore.apps); } catch (e) {}
      if (found) return String(found);
      var m = /^[a-z]+:\/\/([^/.]+)/.exec(url);
      if (!m) return url;
      var host = m[1].replace(/^www$/, "Web");
      return host.charAt(0).toUpperCase() + host.slice(1);
    };

    var setAction = function (v) {
      action = normalize(v);
      label = action === "default" ? null : action === "none" ? "" : nameFor(action.slice(4));
      log("right soft key -> " + action);
      relabel();
    };

    var relabel = function () {
      try { if (window.__homeSoftRightKeys) window.__homeSoftRightKeys(label); } catch (e) {}
    };

    var watch = function () {
      if (watching || !so()) return;
      watching = true;
      so().observe(SETTING, "default", setAction, false);
      Object.keys(ARROWS).forEach(function (k) {
        so().observe(ARROWS[k], "default", function (v) { arrowActions[k] = normalize(v, ["sidemenu", "quicksettings"]); }, false);
      });
    };

    var open = function (url) {
      if (isManifest(url)) {
        // The same call the Launcher's own launch() uses.
        window.open(url, "_blank", "kind=app,noopener=yes");
      } else {
        // A web page, like the Launcher's bookmarks.
        new WebActivity("view", { url: url, type: "url" }).start().catch(function () {});
      }
    };

    window.__homeSoftRight = function () {
      try {
        watch();
        if (action === "default") return false;
        if (action !== "none") open(action.slice(4));
        return true;
      } catch (e) {
        log("error soft right: " + (e && e.message || e));
        return false;
      }
    };

    window.__homeArrow = function (key, openSideMenu) {
      try {
        watch();
        var a = arrowActions[key];
        if (!a || a === "default") return false;
        if (a === "sidemenu") openSideMenu();
        else if (a !== "none" && a !== "quicksettings") open(a.slice(4));
        return true;
      } catch (e) {
        log("error arrow: " + (e && e.message || e));
        return false;
      }
    };

    window.__homeSoftRightLabel = function () {
      try { watch(); return label; } catch (e) { return null; }
    };

    // ------------------------------------------------ app list for config page
    var lastAppsJson = null;

    var appList = function () {
      var out = [];
      var seen = {};
      var walk = function (list) {
        (list || []).forEach(function (a) {
          if (!a) return;
          if (a.items) walk(a.items);
          if (a.type !== "app" || !a.manifestUrl || seen[a.manifestUrl]) return;
          if (a.enabled === false) return;
          var role = (a.manifest && a.manifest.role) || a.role;
          if (HIDDEN_ROLES.indexOf(role) >= 0) return;
          seen[a.manifestUrl] = true;
          var name = a.displayName || (a.manifest && a.manifest.name) || a.manifestUrl;
          out.push({ name: String(name), manifestUrl: String(a.manifestUrl) });
        });
      };
      walk(window.AppStore && window.AppStore.apps);
      out.sort(function (x, y) { return x.name.toLowerCase() < y.name.toLowerCase() ? -1 : 1; });
      return out;
    };

    var publishApps = function () {
      try {
        var list = appList();
        if (!list.length || !so()) return false;
        var json = JSON.stringify(list);
        if (json === lastAppsJson) return true;
        lastAppsJson = json;
        Promise.resolve(so().setValue([{ name: "helpkey.apps", value: json }])).then(function () {
          log("published " + list.length + " apps");
        }, function (e) {
          lastAppsJson = null;
          log("error publishing apps: " + e);
        });
        // Names are known now: refresh the label for an app action.
        if (action.indexOf("app:") === 0) { label = nameFor(action.slice(4)); relabel(); }
        return true;
      } catch (e) {
        log("error publishing apps: " + (e && e.message || e));
        return false;
      }
    };

    var publishTimer = null;
    var publishSoon = function () {
      clearTimeout(publishTimer);
      publishTimer = setTimeout(publishApps, 3000);
    };

    // AppStore is created by the Launcher's App component and fills in later.
    var tries = 0;
    var startTimer = setInterval(function () {
      tries++;
      try {
        watch();
        if (window.AppStore && window.AppStore.apps && window.AppStore.apps.length) {
          clearInterval(startTimer);
          if (typeof window.AppStore.on === "function") window.AppStore.on("change", publishSoon);
          publishSoon();
        } else if (tries > 60) {
          clearInterval(startTimer);
          log("AppStore not ready after 2 min; no app list");
        }
      } catch (e) {
        clearInterval(startTimer);
        log("error at start: " + (e && e.message || e));
      }
    }, 2000);

    watch();
  } catch (e) {
    try { console.log("[tclhome] error at load: " + (e && e.message || e)); } catch (e2) {}
  }
})();
