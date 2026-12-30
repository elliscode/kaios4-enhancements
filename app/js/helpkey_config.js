/**
 * helpkey_config.js: the "Quick dial key", "Home screen keys" and "Side menu"
 * sections of config.html, "Browser start page", "Message sent sound" and "Notification tone".
 *
 * Writes the system settings helpkey.action.{single,double,triple,long} and
 * homekey.action.{up,down,left,right} that the patched Launcher
 * (media/helpkey.js) reads; changes apply on the next press. Reads the app
 * list the Launcher publishes in helpkey.apps.
 * Values: "default", "none", "flashlight", "app:<manifest URL or web page>".
 * Star and Messages keys also: "screenshot" (they work in any app; the patched
 * System app takes it).
 * favkey.action.press is the heart key (heartKey in device_info.js), run by the
 * patched System app (media/favkey_system.js); on the TCL it is the star key
 * (favKey in device_info.js renames the section; media/tclkeys_system.js).
 * smskey.action.press is the TCL's Messages key (smsKey), same System patch.
 * homekey.action.softright is the home screen's right soft key (homeSoftRight),
 * run by the patched Launcher (media/tclhome_launcher.js).
 * homekey.action.ok is holding OK (phones with holdOk in device_info.js).
 * Arrows only: "sidemenu" (also OK), and "quicksettings" (run by the patched System app,
 * media/homekey_system.js).
 * See HOMESCREEN.md.
 *
 * Browser start page: writes browser.homepage.url, which the stock System app
 * reads when it starts (no patch). Empty = the browser's pinned sites page.
 * The BLU ships with https://www.google.com/.
 *
 * Message sent sound: writes message.sent-sound.enabled, which the stock
 * Messages app reads and watches (send_normal_manager.js,
 * notification_send.js), so no patch and no reboot. Unset = plays. KaiOS took
 * the switch out of Settings (Sound > Other Sounds).
 *
 * Notification tone: Settings' "None" saves notification.ringtone = null,
 * and the phone puts the default tone back at boot while the name still says
 * "None". "Make silent" sets it to sounds/silent.ogg in this package instead
 * (a real address, so it stays), with the name "Silent".
 *
 * Side menu: writes home.customization.sidemenu, a setting the stock Launcher
 * reads when it starts (so a reboot is needed; no patch). It's a list of
 * {name, manifestUrl}. Always exactly 5: the stock code throws on a 6th.
 *
 * Dialer cooldown: writes dialer.debounce.cooldown, which the patched
 * Launcher's dialer reads (media/dial_debounce.js). It's the keyboard's 123
 * cooldown (0 when the debounce is off), written when the keyboard settings are
 * saved (config.js calls window.__syncDialCooldown) and each time this page
 * connects, so settings saved before this existed reach the dialer too. Nothing
 * saved yet: nothing written, the dialer uses 125 ms.
 *
 * Unlike the rest of the config page this uses the settings service (via
 * libSession + SettingsObserver, as the keyboard's index.html does), because
 * the Launcher can't read the keyboard's localStorage.
 */
(function () {
  "use strict";

  var OTHER = "__other__";
  var DEVICE = window.KbdDevice; // js/device_info.js, one per phone (devices/)
  var ready = false;

  function addOption(select, value, label) {
    var o = document.createElement("option");
    o.value = value;
    o.textContent = label;
    select.appendChild(o);
  }

  var DIAL_SETTING = "dialer.debounce.cooldown";
  var dialPending = null;

  function dialValue(vals) {
    if (!vals) return null;
    if (vals.enabled === false) return 0;
    var n = parseInt(vals.COOLDOWN_123, 10);
    return isFinite(n) && n >= 0 && n <= 1000 ? n : null;
  }

  // Resolves to the value the dialer now has, or null if nothing was written.
  function syncDial() {
    var v = dialValue(dialPending);
    dialPending = null;
    if (v === null) return Promise.resolve(null);
    return get(DIAL_SETTING).then(function (cur) {
      if (cur === v) return v;
      return Promise.resolve(window.SettingsObserver.setValue([{ name: DIAL_SETTING, value: v }]))
        .then(function () { return v; });
    }).catch(function () { return null; });
  }

  window.__syncDialCooldown = function (vals) {
    dialPending = vals;
    return ready ? syncDial() : Promise.resolve(null);
  };

  function validUrl(u) { return /^(https?|app):\/\/\S+$/.test(u); }

  function get(name) {
    return Promise.resolve(window.SettingsObserver.getValue(name));
  }

  function parseApps(v) {
    try {
      var list = typeof v === "string" ? JSON.parse(v) : v;
      if (!Array.isArray(list)) return [];
      return list.filter(function (a) {
        return a && typeof a.name === "string" && typeof a.manifestUrl === "string" && validUrl(a.manifestUrl);
      });
    } catch (e) { return []; }
  }

  // One section: element ids "<id>-<key>", settings "<prefix><key>".
  // extra: more [value, label] choices for this section.
  function makeSection(id, prefix, PATTERNS, extra) {
    var statusEl = document.getElementById(id + "-status");
    var apps = [];

    function setStatus(text, isError) {
      statusEl.textContent = text;
      statusEl.className = "status" + (isError ? " error" : "");
    }

    function sel(p) { return document.getElementById(id + "-" + p); }
    function urlInput(p) { return document.getElementById(id + "-" + p + "-url"); }

    // Fill one dropdown and select the stored value.
    function fill(p, value) {
      var s = sel(p);
      while (s.firstChild) s.removeChild(s.firstChild);
      addOption(s, "default", "Default (stock)");
      addOption(s, "none", "No action");
      if (DEVICE.flashlight) addOption(s, "flashlight", DEVICE.flashlightLabel || "Flashlight on/off");
      // [value, label] for every key, or [value, label, [keys]] for some.
      extra.forEach(function (x) { if (!x[2] || x[2].indexOf(p) >= 0) addOption(s, x[0], x[1]); });
      apps.forEach(function (a) { addOption(s, "app:" + a.manifestUrl, "Open " + a.name); });
      var known = Array.prototype.some.call(s.options, function (o) { return o.value === value; });
      if (!known && typeof value === "string" && value.indexOf("app:") === 0) {
        addOption(s, value, "Open " + value.slice(4));
      }
      addOption(s, OTHER, "Other app or web page (enter address)…");
      s.value = Array.prototype.some.call(s.options, function (o) { return o.value === value; }) ? value : "default";
      showUrl(p);
    }

    function showUrl(p) {
      urlInput(p).parentNode.style.display = sel(p).value === OTHER ? "" : "none";
    }

    function readOne(p) {
      var v = sel(p).value;
      if (v !== OTHER) return v;
      var u = urlInput(p).value.trim();
      if (!validUrl(u)) throw new Error(labelOf(p) + ": enter a full address, like https://example.com or http://camera.localhost/manifest.webmanifest");
      return "app:" + u;
    }

    function labelOf(p) {
      var l = document.querySelector('label[for="' + id + '-' + p + '"]');
      return l ? l.textContent : p;
    }

    function load() {
      if (!ready) return Promise.resolve();
      setStatus("Reading settings…");
      return Promise.all([get("helpkey.apps")].concat(PATTERNS.map(function (p) {
        return get(prefix + p);
      }))).then(function (vals) {
        apps = parseApps(vals[0]);
        PATTERNS.forEach(function (p, i) { fill(p, vals[i + 1] || "default"); });
        setStatus(apps.length
          ? "Loaded. " + apps.length + " apps listed by the home screen."
          : "Loaded. No app list yet: it appears after the patched home screen (Launcher) has started. " +
            "You can still pick \"Other app or web page\" and enter an address.");
      }).catch(function (e) {
        setStatus("Couldn't read settings: " + (e && (e.message || e)), true);
      });
    }

    function save() {
      if (!ready) { setStatus("The settings service isn't connected yet.", true); return; }
      var list;
      try {
        list = PATTERNS.map(function (p) { return { name: prefix + p, value: readOne(p) }; });
      } catch (e) { setStatus("Not saved: " + e.message, true); return; }
      setStatus("Saving…");
      Promise.resolve(window.SettingsObserver.setValue(list)).then(function () {
        // Read back, so a write that silently did nothing shows up here.
        return Promise.all(list.map(function (s) { return get(s.name); }));
      }).then(function (back) {
        var bad = list.filter(function (s, i) { return back[i] !== s.value; });
        if (bad.length) {
          setStatus("Saved, but reading back gave a different value for " +
            bad.map(function (s) { return s.name; }).join(", "), true);
          return;
        }
        PATTERNS.forEach(function (p, i) { fill(p, list[i].value); });
        setStatus("Saved. Applies on the next press (with the patched " +
          (id === "fk" || id === "mk" ? "System app" : "home screen") + " installed).");
      }).catch(function (e) {
        setStatus("Save failed: " + (e && (e.message || e)), true);
      });
    }

    function allDefault() {
      PATTERNS.forEach(function (p) { sel(p).value = "default"; showUrl(p); });
      setStatus("All set to Default. Press Save to apply.");
    }

    PATTERNS.forEach(function (p) {
      fill(p, "default");
      sel(p).addEventListener("change", function () { showUrl(p); });
    });
    document.getElementById(id + "-save").addEventListener("click", save);
    document.getElementById(id + "-reload").addEventListener("click", load);
    document.getElementById(id + "-defaults").addEventListener("click", allDefault);

    return { load: load, setStatus: setStatus };
  }

  // ------------------------------------------------ side menu (5 apps)
  var SIDE_SETTING = "home.customization.sidemenu";
  var SIDE_STOCK = DEVICE.sideMenu; // the phone's own list, always 5
  // A built-in Launcher item, so it isn't in helpkey.apps.
  var BROWSER = { name: "Browser", manifestUrl: "http://search.localhost/manifest.webmanifest" };

  function makeSideMenu() {
    var statusEl = document.getElementById("sm-status");
    var choices = [];

    function setStatus(text, isError) {
      statusEl.textContent = text;
      statusEl.className = "status" + (isError ? " error" : "");
    }

    function sel(i) { return document.getElementById("sm-" + (i + 1)); }

    // list: 5 {name, manifestUrl}. Anything not among the apps is added, so
    // every slot can show its value.
    function fill(apps, list) {
      choices = apps.slice();
      SIDE_STOCK.concat([BROWSER], list).forEach(function (a) {
        if (!choices.some(function (c) { return c.manifestUrl === a.manifestUrl; })) choices.push(a);
      });
      choices.sort(function (x, y) { return x.name.toLowerCase() < y.name.toLowerCase() ? -1 : 1; });
      SIDE_STOCK.forEach(function (_, i) {
        var s = sel(i);
        while (s.firstChild) s.removeChild(s.firstChild);
        choices.forEach(function (c) { addOption(s, c.manifestUrl, c.name); });
        s.value = list[i].manifestUrl;
      });
    }

    function isStored(v) {
      return Array.isArray(v) && v.length === SIDE_STOCK.length && v.every(function (a) {
        return a && typeof a.manifestUrl === "string" && validUrl(a.manifestUrl);
      });
    }

    function load() {
      if (!ready) return Promise.resolve();
      setStatus("Reading settings…");
      return Promise.all([get("helpkey.apps"), get(SIDE_SETTING)]).then(function (vals) {
        var apps = parseApps(vals[0]);
        var custom = isStored(vals[1]);
        fill(apps, custom ? vals[1].map(function (a) {
          return { name: String(a.name || a.manifestUrl), manifestUrl: a.manifestUrl };
        }) : SIDE_STOCK);
        setStatus((custom ? "Loaded your list." : "Loaded. The phone is using its stock list.") +
          (apps.length ? "" : " No app list yet: it appears after the patched home screen (Launcher) has started."));
      }).catch(function (e) {
        setStatus("Couldn't read settings: " + (e && (e.message || e)), true);
      });
    }

    function save() {
      if (!ready) { setStatus("The settings service isn't connected yet.", true); return; }
      var list = [];
      for (var i = 0; i < SIDE_STOCK.length; i++) {
        var url = sel(i).value;
        var app = choices.filter(function (c) { return c.manifestUrl === url; })[0];
        if (!app) { setStatus("Not saved: pick an app for slot " + (i + 1) + ".", true); return; }
        if (list.some(function (a) { return a.manifestUrl === url; })) {
          setStatus("Not saved: " + app.name + " is in more than one slot.", true);
          return;
        }
        list.push({ name: app.name, manifestUrl: app.manifestUrl });
      }
      setStatus("Saving…");
      Promise.resolve(window.SettingsObserver.setValue([{ name: SIDE_SETTING, value: list }])).then(function () {
        return get(SIDE_SETTING);
      }).then(function (back) {
        var same = isStored(back) && back.every(function (a, n) { return a.manifestUrl === list[n].manifestUrl; });
        if (same) setStatus("Saved. Reboot the phone to see it.");
        else setStatus("Saved, but reading it back gave a different value.", true);
      }).catch(function (e) {
        setStatus("Save failed: " + (e && (e.message || e)), true);
      });
    }

    function stock() {
      SIDE_STOCK.forEach(function (a, i) { sel(i).value = a.manifestUrl; });
      setStatus("Set to the stock list. Press Save to apply.");
    }

    fill([], SIDE_STOCK);
    document.getElementById("sm-save").addEventListener("click", save);
    document.getElementById("sm-reload").addEventListener("click", load);
    document.getElementById("sm-defaults").addEventListener("click", stock);

    return { load: load, setStatus: setStatus };
  }

  // ------------------------------------------------ browser start page
  function makeBrowserHome() {
    var SETTING = "browser.homepage.url";
    var statusEl = document.getElementById("bh-status");
    var page = document.getElementById("bh-page");
    var url = document.getElementById("bh-page-url");

    function setStatus(text, isError) {
      statusEl.textContent = text;
      statusEl.className = "status" + (isError ? " error" : "");
    }

    function showUrl() { url.parentNode.style.display = page.value === OTHER ? "" : "none"; }

    function fill(v) {
      page.value = v ? OTHER : "pinned";
      url.value = v || "";
      showUrl();
    }

    function load() {
      if (!ready) return Promise.resolve();
      setStatus("Reading settings…");
      return get(SETTING).then(function (v) {
        fill(typeof v === "string" ? v : "");
        setStatus("Loaded.");
      }).catch(function (e) {
        setStatus("Couldn't read settings: " + (e && (e.message || e)), true);
      });
    }

    function save() {
      if (!ready) { setStatus("The settings service isn't connected yet.", true); return; }
      var value = page.value === OTHER ? url.value.trim() : "";
      if (page.value === OTHER && !/^https?:\/\/\S+$/.test(value)) {
        setStatus("Not saved: enter a full address, like https://example.com", true);
        return;
      }
      setStatus("Saving…");
      Promise.resolve(window.SettingsObserver.setValue([{ name: SETTING, value: value }])).then(function () {
        return get(SETTING);
      }).then(function (back) {
        if ((back || "") === value) setStatus("Saved. Reboot the phone to use it.");
        else setStatus("Saved, but reading it back gave a different value.", true);
      }).catch(function (e) {
        setStatus("Save failed: " + (e && (e.message || e)), true);
      });
    }

    addOption(page, "pinned", "Pinned sites");
    addOption(page, OTHER, "Web page (enter address)…");
    fill("");
    page.addEventListener("change", showUrl);
    document.getElementById("bh-save").addEventListener("click", save);
    document.getElementById("bh-reload").addEventListener("click", load);

    return { load: load, setStatus: setStatus };
  }

  // ------------------------------------------------ message sent sound
  function makeSentSound() {
    var SETTING = "message.sent-sound.enabled";
    var statusEl = document.getElementById("ms-status");
    var sel = document.getElementById("ms-sound");

    function setStatus(text, isError) {
      statusEl.textContent = text;
      statusEl.className = "status" + (isError ? " error" : "");
    }

    function load() {
      if (!ready) return Promise.resolve();
      setStatus("Reading settings…");
      return get(SETTING).then(function (v) {
        // Unset: Messages' stock default is to play it.
        sel.value = v === false ? "off" : "on";
        setStatus("Loaded.");
      }).catch(function (e) {
        setStatus("Couldn't read settings: " + (e && (e.message || e)), true);
      });
    }

    function save() {
      if (!ready) { setStatus("The settings service isn't connected yet.", true); return; }
      var value = sel.value === "on";
      setStatus("Saving…");
      Promise.resolve(window.SettingsObserver.setValue([{ name: SETTING, value: value }])).then(function () {
        return get(SETTING);
      }).then(function (back) {
        if (back === value) setStatus("Saved. Applies to the next message sent.");
        else setStatus("Saved, but reading it back gave a different value.", true);
      }).catch(function (e) {
        setStatus("Save failed: " + (e && (e.message || e)), true);
      });
    }

    addOption(sel, "on", "On (stock)");
    addOption(sel, "off", "Off");
    sel.value = "on";
    document.getElementById("ms-save").addEventListener("click", save);
    document.getElementById("ms-reload").addEventListener("click", load);

    return { load: load, setStatus: setStatus };
  }

  // ------------------------------------------------ outside screen light
  // extlight.timeout: seconds until the light turns itself off, 0 = never.
  // Unset = 180. Read by the System app's outside page (media/extlight_remote.js).
  function makeExtLight() {
    var SETTING = "extlight.timeout";
    var DEFAULT = 180;
    var CHOICES = [[60, "1 minute"], [180, "3 minutes (default)"], [300, "5 minutes"],
      [600, "10 minutes"], [0, "Never"]];
    var statusEl = document.getElementById("xl-status");
    var sel = document.getElementById("xl-timeout");

    function setStatus(text, isError) {
      statusEl.textContent = text;
      statusEl.className = "status" + (isError ? " error" : "");
    }

    function known(v) {
      return CHOICES.some(function (c) { return c[0] === v; });
    }

    function load() {
      if (!ready) return Promise.resolve();
      setStatus("Reading settings…");
      return get(SETTING).then(function (v) {
        sel.value = String(known(v) ? v : DEFAULT);
        setStatus("Loaded.");
      }).catch(function (e) {
        setStatus("Couldn't read settings: " + (e && (e.message || e)), true);
      });
    }

    function save() {
      if (!ready) { setStatus("The settings service isn't connected yet.", true); return; }
      var value = parseInt(sel.value, 10);
      if (!known(value)) value = DEFAULT;
      setStatus("Saving…");
      Promise.resolve(window.SettingsObserver.setValue([{ name: SETTING, value: value }])).then(function () {
        return get(SETTING);
      }).then(function (back) {
        if (back === value) setStatus("Saved. Applies the next time the light turns on.");
        else setStatus("Saved, but reading it back gave a different value.", true);
      }).catch(function (e) {
        setStatus("Save failed: " + (e && (e.message || e)), true);
      });
    }

    CHOICES.forEach(function (c) { addOption(sel, String(c[0]), c[1]); });
    sel.value = String(DEFAULT);
    document.getElementById("xl-save").addEventListener("click", save);
    document.getElementById("xl-reload").addEventListener("click", load);

    return { load: load, setStatus: setStatus };
  }

  // ------------------------------------------------ notification tone
  // Settings' "None" stores notification.ringtone = null, which the phone
  // replaces with the default tone at boot (the name stays "None"). A real
  // address survives: a silent file shipped in this package.
  var SILENT_TONE = "http://keyboard.localhost/sounds/silent.ogg";

  function makeNotificationTone() {
    var TONE = "notification.ringtone";
    var statusEl = document.getElementById("nt-status");
    var nowEl = document.getElementById("nt-now");

    function setStatus(text, isError) {
      statusEl.textContent = text;
      statusEl.className = "status" + (isError ? " error" : "");
    }

    function describe(v) {
      if (v === SILENT_TONE) return "Now: silent (set here).";
      if (v === null || v === undefined || v === "") {
        return "Now: None, which turns into the default tone at the next reboot.";
      }
      if (typeof v !== "string") return "Now: a tone file picked in Settings.";
      return "Now: " + decodeURIComponent(v.slice(v.lastIndexOf("/") + 1)) + ".";
    }

    function load() {
      if (!ready) return Promise.resolve();
      setStatus("Reading settings…");
      return get(TONE).then(function (v) {
        nowEl.textContent = describe(v);
        setStatus("Loaded.");
      }).catch(function (e) {
        setStatus("Couldn't read settings: " + (e && (e.message || e)), true);
      });
    }

    function silent() {
      if (!ready) { setStatus("The settings service isn't connected yet.", true); return; }
      setStatus("Saving…");
      // Name and id as Settings writes them, so its Tones page shows "Silent"
      // and the picker marks None.
      Promise.resolve(window.SettingsObserver.setValue([
        { name: TONE, value: SILENT_TONE },
        { name: TONE + ".name", value: "Silent" },
        { name: TONE + ".id", value: "none:none" }
      ])).then(function () {
        return get(TONE);
      }).then(function (back) {
        nowEl.textContent = describe(back);
        if (back === SILENT_TONE) setStatus("Saved. Applies right away and stays after a reboot.");
        else setStatus("Saved, but reading it back gave a different value.", true);
      }).catch(function (e) {
        setStatus("Save failed: " + (e && (e.message || e)), true);
      });
    }

    nowEl.textContent = "";
    document.getElementById("nt-silent").addEventListener("click", silent);
    document.getElementById("nt-reload").addEventListener("click", load);

    return { load: load, setStatus: setStatus };
  }

  // ------------------------------------------------ startup carrier setup
  // KaiOS 4 (TCL Flip 4 5G): the System app opens the Customization app at every
  // start while sim.base.customization.enabled is true (system js/sim_config.js).
  // It runs before the SIM is ready, falls back to a profile the phone doesn't
  // ship (profiles/00000), fails, and so never records itself as done.
  function makeCarrierSetup() {
    var SETTING = "sim.base.customization.enabled";
    var statusEl = document.getElementById("cs-status");
    var sel = document.getElementById("cs-enabled");

    function setStatus(text, isError) {
      statusEl.textContent = text;
      statusEl.className = "status" + (isError ? " error" : "");
    }

    function load() {
      if (!ready) return Promise.resolve();
      setStatus("Reading settings…");
      return get(SETTING).then(function (v) {
        sel.value = v === false ? "off" : "on";
        setStatus("Loaded.");
      }).catch(function (e) {
        setStatus("Couldn't read settings: " + (e && (e.message || e)), true);
      });
    }

    function save() {
      if (!ready) { setStatus("The settings service isn't connected yet.", true); return; }
      var value = sel.value === "on";
      setStatus("Saving…");
      Promise.resolve(window.SettingsObserver.setValue([{ name: SETTING, value: value }])).then(function () {
        return get(SETTING);
      }).then(function (back) {
        if (back === value) setStatus("Saved. Applies at the next start.");
        else setStatus("Saved, but reading it back gave a different value.", true);
      }).catch(function (e) {
        setStatus("Save failed: " + (e && (e.message || e)), true);
      });
    }

    document.getElementById("cs-save").addEventListener("click", save);
    document.getElementById("cs-reload").addEventListener("click", load);

    return { load: load, setStatus: setStatus };
  }

  // Texts that differ per phone.
  function describeDevice() {
    if (!DEVICE.heartKey) document.getElementById("fk-section").style.display = "none";
    if (DEVICE.favKey) {
      // Same setting and System hook, different key (the TCL's star key).
      document.getElementById("fk-title").textContent = DEVICE.favKey.name;
      document.getElementById("fk-press-label").textContent = DEVICE.favKey.name;
      document.getElementById("fk-hint").textContent = DEVICE.favKey.hint;
    }
    if (!DEVICE.smsKey) document.getElementById("mk-section").style.display = "none";
    if (!DEVICE.homeSoftRight) document.getElementById("sr-section").style.display = "none";
    if (!DEVICE.holdOk) document.getElementById("ok-section").style.display = "none";
    if (DEVICE.sideKey === false) document.getElementById("hk-section").style.display = "none";
    if (DEVICE.homeKeys === false) document.getElementById("ak-section").style.display = "none";
    if (DEVICE.homeKeysHint) document.getElementById("ak-hint").textContent = DEVICE.homeKeysHint;
    if (!DEVICE.extLight) document.getElementById("xl-section").style.display = "none";
    if (!DEVICE.carrierSetup) document.getElementById("cs-section").style.display = "none";
    document.getElementById("hk-sos").textContent = DEVICE.sosHint;
    document.getElementById("sm-hint").textContent = DEVICE.sideHint;
    Object.keys(DEVICE.arrows).forEach(function (p) {
      document.getElementById("ak-" + p + "-label").textContent += " (stock: " + DEVICE.arrows[p] + ")";
    });
  }

  // Only for keys that work in any app (star key, Messages key).
  var SCREENSHOT = ["screenshot", "Take a screenshot"];

  function start() {
    describeDevice();
    var sections = [
      makeSideMenu(),
      makeBrowserHome(),
      makeSentSound(),
      makeNotificationTone()
    ];
    if (DEVICE.homeKeys !== false) {
      sections.unshift(makeSection("ak", "homekey.action.", ["up", "down", "left", "right"], DEVICE.homeKeyExtras || [
        ["quicksettings", "Open quick settings"],
        ["sidemenu", "Open side menu"]
      ]));
    }
    if (DEVICE.heartKey) {
      sections.push(makeSection("fk", "favkey.action.", ["press"], [["flashlight", "Flashlight on/off"], SCREENSHOT]));
    }
    if (DEVICE.smsKey) {
      sections.push(makeSection("mk", "smskey.action.", ["press"], [["flashlight", "Flashlight on/off"], SCREENSHOT]));
    }
    if (DEVICE.homeSoftRight) sections.push(makeSection("sr", "homekey.action.", ["softright"], []));
    if (DEVICE.extLight) sections.push(makeExtLight());
    if (DEVICE.carrierSetup) sections.push(makeCarrierSetup());
    if (DEVICE.holdOk) {
      sections.push(makeSection("ok", "homekey.action.", ["ok"], [["sidemenu", "Open side menu"]]));
    }
    if (DEVICE.sideKey !== false) {
      sections.unshift(makeSection("hk", "helpkey.action.", ["single", "double", "triple", "long"], []));
    }
    function setStatus(text, isError) {
      sections.forEach(function (s) { s.setStatus(text, isError); });
    }

    if (!window.libSession || !window.SettingsObserver) {
      setStatus("The shared settings scripts didn't load (libSession / SettingsObserver missing).", true);
      return;
    }
    setStatus("Connecting to the settings service…");
    var timedOut = false;
    var timer = setTimeout(function () {
      timedOut = true;
      setStatus("The settings service didn't connect within 10 s. Press Reload to try again.", true);
    }, 10000);
    window.libSession.initService(["settingsService"]).then(function () {
      clearTimeout(timer);
      window.SettingsObserver.init();
      ready = true;
      if (!dialPending) {
        var dc = window.DebounceConfig;
        try { if (dc && dc.readLocal()) dialPending = dc.values; } catch (e) {}
      }
      syncDial();
      if (timedOut) setStatus("Connected late. Press Reload.");
      else sections.forEach(function (s) { s.load(); });
    }).catch(function (e) {
      clearTimeout(timer);
      setStatus("Couldn't connect to the settings service: " + (e && (e.message || e)), true);
    });
  }

  start();
})();
