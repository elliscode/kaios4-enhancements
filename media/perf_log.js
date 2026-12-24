/* perf_log.js — startup timing for the stock Gallery / Video apps.
 *
 * tools/build_apps.py prepends this to the app's first local script
 * (gallery: js/globals.js, video: js/db.js) and replaces __PERF_TAG__.
 * Every line goes to dump() (KaiOS 4: an app page's console.log doesn't reach
 * logcat, dump does, as GeckoDump), else console.log:
 *   [gperf] t=1234 <event> ...
 * where t is ms since navigation start (performance.now()).
 *
 * It only observes: each wrapper calls the original and passes results through
 * unchanged. Every hook is in try/catch so a failure here can't stop the app.
 */
(function () {
  "use strict";
  var TAG = "[__PERF_TAG__]";
  var T0 = Date.now() - Math.round(performance.now());

  function now() { return Math.round(performance.now()); }
  function log(msg) {
    var line = TAG + " t=" + now() + " " + msg;
    try {
      if (typeof dump === "function") dump(line + "\n");
      else console.log(line);
    } catch (e) {}
  }
  function safe(name, fn) {
    try { fn(); } catch (e) { log("HOOK-FAIL " + name + ": " + e); }
  }
  window.__perfLog = log;

  log("script start epoch=" + T0 + " href=" + location.href +
      " hidden=" + document.hidden);

  // Navigation timing, relative to navigationStart.
  function navTiming() {
    safe("navTiming", function () {
      var t = performance.timing, n = t.navigationStart;
      log("nav fetchStart=" + (t.fetchStart - n) +
          " responseEnd=" + (t.responseEnd - n) +
          " domInteractive=" + (t.domInteractive - n) +
          " domContentLoaded=" + (t.domContentLoadedEventEnd - n) +
          " loadEnd=" + (t.loadEventEnd - n));
    });
  }

  document.addEventListener("DOMContentLoaded", function () { log("DOMContentLoaded"); });
  window.addEventListener("load", function () {
    log("load");
    setTimeout(navTiming, 0);
  });
  document.addEventListener("visibilitychange", function () {
    log("visibilitychange hidden=" + document.hidden);
  });
  window.addEventListener("pagehide", function () { log("pagehide"); });

  // The app's own milestones (navigationLoaded, visuallyLoaded, fullyLoaded, ...).
  safe("performance.mark", function () {
    var origMark = performance.mark.bind(performance);
    performance.mark = function (name) {
      log("mark " + name);
      return origMark.apply(null, arguments);
    };
  });

  // LazyLoader.load(files, cb): how long each group of scripts takes.
  var lazyId = 0;
  safe("LazyLoader", function () {
    if (!window.LazyLoader || typeof LazyLoader.load !== "function") {
      log("LazyLoader not present yet");
      return;
    }
    var origLoad = LazyLoader.load.bind(LazyLoader);
    LazyLoader.load = function (files, cb) {
      var id = ++lazyId, start = now();
      var list = Array.isArray(files) ? files : [files];
      var names = list.map(function (f) { return String(f).split("/").pop(); });
      log("lazy#" + id + " start n=" + list.length + " [" + names.join(",") + "]");
      var wrapped = function () {
        log("lazy#" + id + " done ms=" + (now() - start));
        hookAppObjects();
        if (typeof cb === "function") return cb.apply(this, arguments);
      };
      var args = Array.prototype.slice.call(arguments);
      if (typeof cb === "function") args[1] = wrapped;
      var p = origLoad.apply(null, args);
      if (typeof cb !== "function" && p && typeof p.then === "function") {
        p.then(function () {
          log("lazy#" + id + " done(promise) ms=" + (now() - start));
          hookAppObjects();
        });
      }
      return p;
    };
  });

  // DeviceStorage.enumerate(): each walk of the storage folder tree.
  var walkId = 0;
  safe("DeviceStorage.enumerate", function () {
    var DS = window.DeviceStorage;
    if (!DS || !DS.prototype || typeof DS.prototype.enumerate !== "function") {
      log("DeviceStorage.prototype.enumerate not found");
      return;
    }
    var origEnum = DS.prototype.enumerate;
    DS.prototype.enumerate = function (path, opts) {
      var it = origEnum.apply(this, arguments);
      var id = ++walkId, start = now();
      var since = opts && opts.since ? " since=" + new Date(opts.since).toISOString() : "";
      var sname = "";
      try { sname = this.storageName; } catch (e) {}
      log("walk#" + id + " start storage=" + sname + since);
      if (!it || typeof it.values !== "function") return it;
      var wrappedIt = {
        values: function () {
          var inner = it.values();
          var count = 0, ended = false;
          var w = {
            next: function () {
              return inner.next().then(function (r) {
                if (r.done) {
                  if (!ended) { ended = true; log("walk#" + id + " done files=" + count + " ms=" + (now() - start)); }
                } else {
                  count++;
                }
                return r;
              }, function (err) {
                if (!ended) { ended = true; log("walk#" + id + " error files=" + count + " ms=" + (now() - start) + " " + (err && err.name)); }
                throw err;
              });
            },
            return: function (v) {
              if (!ended) { ended = true; log("walk#" + id + " stopped files=" + count + " ms=" + (now() - start)); }
              return typeof inner.return === "function" ? inner.return(v) : Promise.resolve({ done: true, value: v });
            },
          };
          w[Symbol.asyncIterator] = function () { return w; };
          return w;
        },
      };
      // Also iterable directly (for await (f of storage.enumerate())).
      wrappedIt[Symbol.asyncIterator] = function () { return wrappedIt.values(); };
      return wrappedIt;
    };
  });

  // MediaDB: catch the constructor whenever mediadb.js assigns window.MediaDB
  // (Video loads it before us, Gallery loads it lazily after us).
  function hookMediaDBClass(MDB) {
    if (!MDB || MDB.__perfHooked) return MDB;
    var P = MDB.prototype;
    function wrapLastCb(method, label) {
      var orig = P[method];
      if (typeof orig !== "function") return;
      P[method] = function () {
        var args = Array.prototype.slice.call(arguments);
        var last = args.length - 1;
        var start = now(), n = 0, id = label + "#" + (++wrapLastCb.ids);
        if (last >= 0 && typeof args[last] === "function") {
          var cb = args[last];
          args[last] = function (rec) {
            if (method === "enumerate" || method === "advancedEnumerate") {
              if (rec === null) log("db." + id + " done records=" + n + " ms=" + (now() - start));
              else n++;
            } else if (method === "getAll") {
              log("db." + id + " done records=" + (rec && rec.length) + " ms=" + (now() - start));
            } else if (method === "count") {
              log("db." + id + " done count=" + rec + " ms=" + (now() - start));
            }
            return cb.apply(this, arguments);
          };
        }
        log("db." + id + " start" + (method === "advancedEnumerate" ? " skip=" + args[3] : ""));
        return orig.apply(this, args);
      };
    }
    wrapLastCb.ids = 0;
    wrapLastCb("enumerate", "enumerate");
    wrapLastCb("advancedEnumerate", "advEnumerate");
    wrapLastCb("count", "count");
    wrapLastCb("getAll", "getAll");
    ["scan", "stopScan", "cancelEnumeration"].forEach(function (m) {
      var orig = P[m];
      if (typeof orig !== "function") return;
      P[m] = function () { log("db." + m + " state=" + this.state + " scanning=" + this.scanning); return orig.apply(this, arguments); };
    });

    var EVENTS = ["upgrading", "enumerable", "ready", "unavailable", "scanstart",
      "scanend", "created", "deleted", "empty", "cardremoved", "nomediastorage",
      "openMediaDBFail"];
    var Wrapped = function (mediaType) {
      var start = now();
      log("MediaDB(" + mediaType + ") construct");
      var db = new (Function.prototype.bind.apply(MDB, [null].concat(Array.prototype.slice.call(arguments))))();
      EVENTS.forEach(function (ev) {
        var key = "on" + ev, handler = db[key];
        Object.defineProperty(db, key, {
          configurable: true, enumerable: true,
          get: function () { return handler; },
          set: function (fn) {
            handler = typeof fn !== "function" ? fn : function (e) {
              var d = e && e.detail, extra = "";
              if (Array.isArray(d)) extra = " n=" + d.length;
              else if (d && typeof d === "object") extra = " " + JSON.stringify(d);
              else if (d !== undefined) extra = " " + d;
              var hs = now();
              log("db.event " + ev + extra + " sinceConstruct=" + (hs - start));
              try { return fn.apply(this, arguments); }
              finally { var ms = now() - hs; if (ms > 20) log("db.event " + ev + " handler ms=" + ms); }
            };
          },
        });
      });
      return db;
    };
    Object.getOwnPropertyNames(MDB).forEach(function (k) {
      if (k === "prototype" || k === "length" || k === "name" || k === "caller" || k === "arguments") return;
      try { Wrapped[k] = MDB[k]; } catch (e) {}
    });
    Wrapped.prototype = P;
    Wrapped.__perfHooked = true;
    return Wrapped;
  }

  safe("MediaDB", function () {
    var current = window.MediaDB ? hookMediaDBClass(window.MediaDB) : undefined;
    if (current) log("MediaDB hooked (already loaded)");
    Object.defineProperty(window, "MediaDB", {
      configurable: true, enumerable: true,
      get: function () { return current; },
      set: function (v) { current = hookMediaDBClass(v); log("MediaDB hooked (on load)"); },
    });
  });

  // App-level objects: wrap methods once they exist. Called after each
  // LazyLoader callback, at DOMContentLoaded, and at startup.
  function wrapMethod(obj, objName, m, describe) {
    if (!obj || typeof obj[m] !== "function" || obj[m].__perf) return;
    var orig = obj[m];
    var w = function () {
      var start = now();
      log(objName + "." + m + (describe ? " " + describe.apply(obj, arguments) : ""));
      var r = orig.apply(this, arguments);
      var ms = now() - start;
      if (ms > 20) log(objName + "." + m + " sync ms=" + ms);
      return r;
    };
    w.__perf = true;
    obj[m] = w;
  }

  function hookAppObjects() {
    safe("Enumerate", function () {
      var E = window.Enumerate;
      if (!E) return;
      ["startTheFirstEnumerate", "startOthersEnumerate", "firstScreenThumbnailsLoaded",
        "continueEnumerate", "stopEnumerate", "startScan"].forEach(function (m) {
        wrapMethod(E, "Enumerate", m);
      });
      wrapMethod(E, "Enumerate", "batchEnumerateHandle", function () {
        return "batch=" + this.currentBatch + " files=" + (this.enumerateFiles && this.enumerateFiles.length) + " end=" + this.enumerateEnd;
      });
      if (typeof E.getDeviceStorageFiles === "function" && !E.getDeviceStorageFiles.__perf) {
        var orig = E.getDeviceStorageFiles;
        E.getDeviceStorageFiles = function (s) {
          var start = now(), top = Array.isArray(s);
          var p = orig.apply(this, arguments);
          if (top && p && p.then) {
            p.then(function (files) { log("Enumerate.getDeviceStorageFiles done files=" + (files && files.length) + " ms=" + (now() - start)); });
          }
          return p;
        };
        E.getDeviceStorageFiles.__perf = true;
      }
    });
    safe("videoMediaDB", function () {
      var V = window.videoMediaDB;
      if (!V) return;
      ["initDB", "startTheFirstEnumerate", "startOthersEnumerate", "continueEnumerate", "stopEnumerate"].forEach(function (m) {
        wrapMethod(V, "videoMediaDB", m);
      });
      wrapMethod(V, "videoMediaDB", "batchEnumerateHandle", function () {
        return "batch=" + this.currentBatch + " files=" + (this.enumerateFiles && this.enumerateFiles.length) + " done=" + this.enumerateDone;
      });
    });
    safe("getMetadata", function () {
      // Video: per-file metadata parse through a hidden <video> element.
      if (typeof window.getMetadata !== "function" || window.getMetadata.__perf) return;
      var orig = window.getMetadata;
      var w = function (file, cb) {
        var start = now();
        var q = (typeof metadataQueue !== "undefined" && metadataQueue) ? metadataQueue.length : "?";
        return orig.call(this, file, function (md) {
          log("video.metadata ms=" + (now() - start) + " queueLeft=" + q + " isVideo=" + (md && md.isVideo));
          return cb.apply(this, arguments);
        });
      };
      w.__perf = true;
      window.getMetadata = w;
    });
  }
  window.__perfHookAppObjects = hookAppObjects;
  document.addEventListener("DOMContentLoaded", hookAppObjects);
})();
