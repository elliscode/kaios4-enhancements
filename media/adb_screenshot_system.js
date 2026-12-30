/* adb_screenshot_system.js: screenshots taken from a computer over USB.
 *
 * `adb shell screencap` fails on this phone ("Failed to get ID for any
 * displays"). This asks tools/adb_screenshot.py on the computer whether it wants
 * a screenshot, takes it with the System app's own capture and sends the PNG
 * back. The phone's port 18765 leads to the computer only while the tool has
 * `adb reverse` set.
 *
 *   GET  /cmd         held by the tool up to 20 s: 204, or "shot <id>"
 *   POST /shot?id=..  the PNG; an empty body = the capture failed
 *
 * From the KaiOS 3 repo, with one difference: there the capture answers before
 * dispatchEvent returns; here (Gecko 123, drawSnapshot) the picture comes later
 * in a "take-screenshot-finished" event. So requests are remembered in order,
 * ours and the phone's own, and each picture goes to the oldest one.
 *
 * Prepended to js/screenshot.js by tools/build_apps.py. It must be that file:
 * its listener has to be added before the stock one, to keep a picture asked
 * for here away from it (no vibration, no file, no notice). Screenshots taken
 * on the phone (* + #, star key, Messages key) are not sent.
 *
 * With no USB power it makes no request at all. Plugged in with no tool
 * running: one refused loopback request every 3 s.
 *
 * Nothing here may throw or block: a System app that doesn't start leaves no
 * screen. Only timers and async XHR; no storage.
 * Test: tools/test_adb_screenshot.mjs.
 */
(function () {
  try {
    var BASE = "http://127.0.0.1:18765";
    var START_MS = 30000;     // leave startup alone
    var RETRY_MS = 3000;      // plugged in, nobody answered
    var UNPLUGGED_MS = 5000;  // look at the power supply again
    var NEXT_MS = 500;        // the tool answered: ask again
    var POLL_TIMEOUT_MS = 30000;
    var SEND_TIMEOUT_MS = 20000;
    var CAPTURE_MS = 7000;    // give up on a picture
    var STALE_MS = 60000;     // forget a request that was never answered
    var requests = [];        // unanswered captures, oldest first: {at, done};
                              // done is null for the phone's own
    var asking = false;       // only true inside capture()'s dispatchEvent

    window.addEventListener("take-screenshot", function () {
      if (!asking) requests.push({ at: Date.now(), done: null });
    });
    window.addEventListener("take-screenshot-finished", function (e) {
      while (requests.length && Date.now() - requests[0].at > STALE_MS) requests.shift();
      var r = requests.shift();
      if (!r || !r.done) return; // taken on the phone: the stock code's
      e.stopImmediatePropagation();
      r.done(e.detail || null);
    });

    // Calls done(picture) once, or done(null) on any failure.
    var capture = function (done) {
      var finished = false;
      var finish = function (p) {
        if (finished) return;
        finished = true;
        done(p);
      };
      // A late picture still finds this entry, so it stays off the stock code.
      requests.push({ at: Date.now(), done: finish });
      asking = true;
      try {
        window.dispatchEvent(new CustomEvent("take-screenshot"));
      } catch (e) {
      } finally {
        asking = false;
      }
      setTimeout(function () { finish(null); }, CAPTURE_MS);
    };

    var pluggedIn = function () {
      try {
        var m = navigator.b2g.powerSupplyManager;
        // Unknown counts as plugged in: the requests are cheap.
        return !m || m.powerSupplyOnline !== false;
      } catch (e) {
        return true;
      }
    };

    // Calls done(xhr) once, or done(null) on any failure.
    var request = function (method, path, body, timeout, done) {
      var finished = false;
      var finish = function (x) {
        if (finished) return;
        finished = true;
        done(x);
      };
      try {
        var x = new XMLHttpRequest();
        x.open(method, BASE + path, true);
        x.responseType = "text";
        x.timeout = timeout;
        x.onload = function () { finish(x); };
        x.onerror = x.ontimeout = x.onabort = function () { finish(null); };
        x.send(body);
      } catch (e) {
        finish(null);
      }
    };

    var again = function (ms) { setTimeout(poll, ms); };

    var poll = function () {
      if (!pluggedIn()) return again(UNPLUGGED_MS);
      request("GET", "/cmd?_=" + Date.now(), null, POLL_TIMEOUT_MS, function (x) {
        if (x && x.status === 204) return again(NEXT_MS);
        var m = x && x.status === 200 && /^shot ([0-9a-f]{1,32})$/.exec(x.responseText);
        if (!m) return again(RETRY_MS);
        capture(function (picture) {
          request("POST", "/shot?id=" + m[1], picture || "", SEND_TIMEOUT_MS, function (r) {
            again(r ? NEXT_MS : RETRY_MS);
          });
        });
      });
    };

    again(START_MS);
  } catch (e) {}
})();
