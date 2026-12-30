/* callscreen_fix.js — prepended to the call screen's js/index.js (from the KaiOS 3 repo).
 *
 * The call screen bug: a call shows only the blank page (grey person icon, no
 * number, no soft keys), and no key works, not even answering, until a reboot.
 *
 * Why: the System app loads this page once at startup, keeps it hidden and
 * reuses it for every call (a new call only changes the #hash, which doesn't
 * reload the page). All of the page's setup (keys, soft keys, settings) runs
 * only after libSession.initService() connects to api-daemon. If that never
 * finishes, or api-daemon later drops the connection, the page stays broken:
 * the shared code that closes and restarts an app after a lost connection
 * skips the call screen on purpose (lib_session.js, closeApp).
 *
 * The fix: reload the page when it is broken.
 * - When a call arrives (hashchange): reload if the setup never finished (and
 *   the page is old enough that it should have) or the connection was lost.
 *   A fresh load during a call is a stock path: the System app frees this
 *   page under memory pressure and loads it again for the next call.
 * - While idle and hidden: the same checks, on a timer that backs off.
 * index.js's setup sets window.__csReady when it finishes (one edit in
 * tools/build_apps.py).
 *
 * NO STORAGE, NOTHING SYNCHRONOUS. This page runs inside the System app's
 * main process (the parent b2g process), not in its own. The first version
 * read sessionStorage at load, which in Gecko 84 is a blocking call to
 * another thread there: boots froze on the splash screen with the main thread
 * stuck (KaiOS 3, BLU B300V, 2026-12-24). This file uses only listeners, timers,
 * one async XHR and location.reload(), all of which the stock code also uses.
 *
 * Logging: this page's dump() and console.log don't reach logcat, but
 * api-daemon logs every request with its query string, so each reload first
 * requests /manifest.webmanifest?csfix=<reason>. Find them with:
 *   adb logcat -d | grep csfix
 */
(function () {
  "use strict";
  var LOADED = Date.now();
  var SETTLE_MS = 15000;          // a fresh page gets this long to finish setup
  var IDLE_FIRST_MS = 60000;      // first idle check after load
  var IDLE_MAX_MS = 600000;       // idle checks back off up to 10 minutes
  var lost = false;
  var reloading = false;

  function mark(reason, then) {
    var done = false;
    function finish() { if (!done) { done = true; then(); } }
    try {
      var x = new XMLHttpRequest();
      x.open("GET", "/manifest.webmanifest?csfix=" + reason + "&_=" + Date.now());
      x.onloadend = finish;
      x.send();
    } catch (e) {}
    setTimeout(finish, 1000);
  }

  function noCalls() {
    try {
      var t = navigator.b2g.telephony;
      return !t.calls.length && !t.conferenceGroup.calls.length && !t.conferenceGroup.state;
    } catch (e) {
      return true;
    }
  }

  // Why the page needs a reload, or "" if it is fine.
  function broken() {
    if (lost) return "lost";
    if (!window.__csReady && Date.now() - LOADED >= SETTLE_MS) return "notready";
    return "";
  }

  function reload(reason) {
    if (reloading) return;
    reloading = true;
    mark(reason, function () { location.reload(); });
  }

  // A call is arriving or starting: the System app changed the hash.
  window.addEventListener("hashchange", function () {
    var why = broken();
    if (why) reload(why + "-call");
  });

  // api-daemon dropped this page's connection (lib_session.js). A reconnect
  // runs the services setup again and fires services-load-complete.
  window.addEventListener("session-disconnected", function () { lost = true; });
  window.addEventListener("services-load-complete", function () { lost = false; });

  // While idle: check now and then (1, 2, 4, 8, then every 10 minutes).
  var wait = IDLE_FIRST_MS;
  function idleCheck() {
    var why = broken();
    if (why && document.hidden && noCalls()) {
      reload(why + "-idle");
      return;
    }
    wait = Math.min(wait * 2, IDLE_MAX_MS);
    setTimeout(idleCheck, wait);
  }
  setTimeout(idleCheck, wait);
})();
