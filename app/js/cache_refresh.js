/**
 * cache_refresh.js — "Refresh keyboard files" on config.html.
 *
 * The keyboard app loads its files from Gecko's HTTP cache without asking
 * api-daemon whether they changed (api-daemon sends an ETag but no
 * Cache-Control), so after a deploy + reboot it can keep running old code.
 * Pages in the browser share that cache. This button re-downloads every file
 * in the package (the list is files.json, written by the build) with
 * fetch(..., { cache: "reload" }), which replaces each cached copy. The
 * keyboard picks them up after the next reboot.
 */
(function () {
  "use strict";

  function $(id) { return document.getElementById(id); }
  function setStatus(text, isError) {
    var el = $("cr-status");
    el.textContent = text;
    el.className = "status" + (isError ? " error" : "");
  }

  function reload(path) {
    return fetch("/" + path, { cache: "reload" }).then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.arrayBuffer();   // read the whole body so the cache entry is complete
    });
  }

  function refresh() {
    var btn = $("cr-refresh");
    btn.disabled = true;
    setStatus("Reading the file list…");
    reload("files.json").then(function (buf) {
      var list = JSON.parse(new TextDecoder().decode(buf));
      var files = list.files || [];
      var done = 0, failed = [];
      setStatus("Refreshing 0/" + files.length + "…");
      // A few at a time: api-daemon is slow per request.
      var queue = files.slice();
      function next() {
        var f = queue.shift();
        if (!f) return Promise.resolve();
        return reload(f).catch(function (e) { failed.push(f + " (" + (e && e.message || e) + ")"); })
          .then(function () { done++; setStatus("Refreshing " + done + "/" + files.length + "…"); return next(); });
      }
      return Promise.all([next(), next(), next(), next()]).then(function () {
        btn.disabled = false;
        if (failed.length) {
          setStatus("Refreshed " + (files.length - failed.length) + " of " + files.length + " files (build " + list.built + "). Failed: " +
            failed.join(", ") + ". Reboot the phone to use them.", true);
        } else {
          setStatus("Refreshed all " + files.length + " files (build " + list.built + "). Reboot the phone to use them.");
        }
      });
    }).catch(function (e) {
      btn.disabled = false;
      setStatus("Refresh failed: " + (e && e.message || e), true);
    });
  }

  function start() {
    if (!$("cr-refresh")) return;
    $("cr-refresh").addEventListener("click", refresh);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
