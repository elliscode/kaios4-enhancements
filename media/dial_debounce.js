/* dial_debounce.js: same-key cooldown for the dialer (same file as the KaiOS 3 repo's).
 *
 * A bouncing key can enter one digit several times in the dialer (one press
 * of 6 gave "666"). The dialer is part of the Launcher and its number field is
 * x-inputmode="native", so keys never pass through the keyboard app and the
 * keyboard's debounce doesn't apply. See README, "Dialer".
 *
 * Prepended to the Launcher's dist/app.bundle.js by tools/build_apps.py.
 * One edit in DialerInput.onKeyDown calls window.__dialBounce(key, timeStamp)
 * before a digit, #, * or + is inserted. It returns true to drop the press
 * (the edit still calls preventDefault, so the field doesn't insert it).
 *
 * The rule is the keyboard's cooldown: a press of the same key that comes
 * less than the cooldown after the last kept press of that key, measured
 * down to down, is dropped. Different keys are never blocked, so a fast "65"
 * still works. The * key's *, +, , cycle runs after this, so a bounce can't
 * advance it.
 *
 * Times are the event's timeStamp (same clock as performance.now() in Gecko), so presses queued while the Launcher is busy keep their real spacing.
 * The first digit typed on the home screen comes from sendFirstChar() with no
 * event; it uses performance.now(). A bounce queued before it then has a small
 * negative gap and is dropped, which is the home screen 6 -> "666" case. A gap
 * below -1 s means the two clocks don't agree: the press is kept.
 *
 * The cooldown is the system setting dialer.debounce.cooldown (ms, 0 = off),
 * written by the keyboard's config page from its 123 cooldown. Missing or
 * unreadable: 125 ms, the keyboard's default.
 *
 * Logs: console.log "[ldebounce] ..." (dump() doesn't reach logcat here).
 * Nothing here may throw: a Launcher that fails to start is hard to roll back.
 * On any error the press is kept.
 */
(function () {
  "use strict";
  try {
    var DEFAULT_MS = 125;
    var MAX_MS = 1000;
    var SETTING = "dialer.debounce.cooldown";
    var cooldown = DEFAULT_MS;
    var kept = {};
    var watching = false;

    var log = function (msg) {
      try { console.log("[ldebounce] " + msg); } catch (e) {}
    };

    var coerce = function (v) {
      var n = typeof v === "number" ? v : parseInt(String(v), 10);
      if (!isFinite(n) || n < 0 || n > MAX_MS) return DEFAULT_MS;
      return Math.round(n);
    };

    // observe() with observeOnly=false reads the stored value first;
    // SettingsObserver queues it until the settings service connects. The
    // bundle defines SettingsObserver after this file, so start on first use.
    var watch = function () {
      if (watching || typeof SettingsObserver === "undefined") return;
      watching = true;
      SettingsObserver.observe(SETTING, DEFAULT_MS, function (v) {
        var ms = coerce(v);
        if (ms !== cooldown) log("cooldown " + ms + " ms");
        cooldown = ms;
      }, false);
    };

    var now = function () {
      try { return performance.now(); } catch (e) { return Date.now(); }
    };

    window.__dialBounce = function (key, timeStamp) {
      try {
        watch();
        var t = typeof timeStamp === "number" && timeStamp > 0 ? timeStamp : now();
        if (cooldown > 0 && Object.prototype.hasOwnProperty.call(kept, key)) {
          var gap = t - kept[key];
          if (gap < cooldown && gap > -1000) {
            log("drop " + key + " " + Math.round(gap) + "ms");
            return true;
          }
        }
        kept[key] = t;
        return false;
      } catch (e) {
        return false;
      }
    };

    watch();
  } catch (e) {}
})();
