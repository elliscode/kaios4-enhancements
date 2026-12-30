/* tclkeys_system.js: actions for the star ("Favorite contacts") and Messages
 * keys, and Up on the home screen, on the TCL Flip 4 5G (T440W, KaiOS 4).
 *
 * Prepended to the System app's js/hardware_buttons.js by tools/build_apps.py.
 * Stock, from anywhere on the phone: star (key "FavoriteContacts") starts the
 * "favorite" activity (Contacts, favorites page); Messages (key "Message",
 * button "sms") starts "main_sms". Edits there ask window.__tclKey(which,
 * hardwareButtons) first; it returns true when it took the press, false for the
 * stock action. Up on the home screen opens Instant Settings in
 * js/homescreen_handler.js (the Launcher never acts on it); an edit there asks
 * window.__tclKey("up") first. For Down / Left / Right set to "quicksettings"
 * (the Launcher then does nothing for that key), an edit at the top of the same
 * handler asks window.__tclHomeKey(key), which opens Instant Settings.
 *
 * Settings (written by the keyboard's config page, Keys tab):
 *   favkey.action.press  star key
 *   smskey.action.press  Messages key
 *   homekey.action.up    Up on the home screen (Down / Left / Right: the
 *                        Launcher, media/tclhome_launcher.js)
 * Values: "default" (stock), "none", "flashlight", "screenshot" (star and
 * Messages keys only: the event the stock * + # shortcut sends) or
 * "app:<manifest URL or web page>". An app or page opens only when stock would let the key open one
 * (hardwareButtons.shouldLaunchApp(): lid open, not locked, ...).
 *
 * The System app's main page loads from /system/b2g/webapps/system/application.zip
 * (chrome://system), not through vroot: this build only runs while mounted over
 * that file (see README, "System app").
 *
 * Nothing here may throw: a System app that doesn't start leaves no screen. On
 * any error the stock action runs.
 */
(function () {
  try {
    var SETTINGS = { fav: "favkey.action.press", sms: "smskey.action.press", up: "homekey.action.up",
      ArrowDown: "homekey.action.down", ArrowLeft: "homekey.action.left", ArrowRight: "homekey.action.right" };
    var actions = { fav: "default", sms: "default", up: "default",
      ArrowDown: "default", ArrowLeft: "default", ArrowRight: "default" };
    var watching = false;

    var normalize = function (v, k) {
      if (v === "screenshot") return k === "fav" || k === "sms" ? v : "default";
      if (v === "none" || v === "flashlight" || v === "quicksettings") return v;
      if (typeof v === "string" && /^app:(https?|app):\/\/\S+$/.test(v)) return v;
      return "default";
    };

    // SettingsObserver queues observe() until the settings service connects.
    var watch = function () {
      if (watching || typeof SettingsObserver === "undefined") return;
      watching = true;
      Object.keys(SETTINGS).forEach(function (k) {
        SettingsObserver.observe(SETTINGS[k], "default", function (v) {
          actions[k] = normalize(v, k);
        }, false);
      });
    };

    var open = function (url) {
      if (/\/manifest\.webmanifest$/.test(url) && window.AppsManager) {
        if (!(Service.currentApp && Service.currentApp.manifestUrl === url)) window.AppsManager.launch(url);
        return;
      }
      // A web page, the way js/browser.js opens a link from another app.
      window.dispatchEvent(new CustomEvent("webapps-launch", { detail: { url: url, manifestUrl: "" } }));
    };

    var toggleFlashlight = function () {
      if (!navigator.b2g || !navigator.b2g.getFlashlightManager) return;
      navigator.b2g.getFlashlightManager().then(function (m) {
        m.flashlightEnabled = !m.flashlightEnabled;
      }).catch(function () {});
    };

    window.__tclKey = function (which, buttons) {
      try {
        watch();
        var action = actions[which];
        if (!action || action === "default") return false;
        if (action === "flashlight") toggleFlashlight();
        else if (action === "screenshot") window.dispatchEvent(new CustomEvent("screenshot"));
        else if (action !== "none" && (!buttons || buttons.shouldLaunchApp())) {
          if (document.mozFullScreen) document.mozCancelFullScreen();
          open(action.slice(4));
        }
        return true;
      } catch (e) {
        return false;
      }
    };

    // Home screen Down / Left / Right: only "quicksettings" is ours (the Launcher
    // runs the rest). True = handled.
    window.__tclHomeKey = function (key) {
      try {
        watch();
        if (key === "ArrowUp" || actions[key] !== "quicksettings") return false;
        Service.request("InstantSettings:open");
        return true;
      } catch (e) {
        return false;
      }
    };

    watch();
  } catch (e) {}
})();
