/**
 * voice_typing.js — the Call key records speech and types the transcript.
 *
 * Press Call in any text field: the keyboard records up to 60 s from the mic,
 * sends it to the voice server (POST /voice/transcribe; by default
 * api.keyboard.elliscode.com, which asks Gemini for a verbatim transcript),
 * and inserts the text at the cursor.
 *
 * Server: the default is the author's personal server, not open to others. Another server
 * can be set on config.html (localStorage keyboard.voice.server.v1, a base
 * address; empty = the default). A login belongs to the server that issued
 * it: the session keeps that address (apiBase) and its requests go there.
 *   Call or Select  stop and transcribe      Back  cancel (nothing inserted)
 * Recording stops by itself at 60 s and is transcribed.
 * Opt-out: a field with x-inputmode="no-voice" (reaches us as
 * inputContext.inputMode) gets Call untouched, for pages that use Call.
 *
 * Login: phone code on config.html ("Voice typing"). The server returns a
 * token (4 months) kept in localStorage keyboard.voice.v1 = { token, expiresAt }.
 * No token, an expired one, or a 401 from the server -> a popup telling you to
 * log in on the config page; its only button is OK.
 *
 * Shared by the keyboard (index.html) and config.html: window.VoiceTyping
 * holds the storage and the API calls. The key handling is only installed
 * when Keypad exists (the keyboard page).
 *
 * Keys: a capture-phase listener on window, so it runs before Keypad's own
 * (bubble) listener and before the debounce wrapper, and works even when the
 * phone serves a stale cached index.html and this file is loaded late by
 * debounce.js. The Keypad instance is picked up from Keypad.prototype._monitor,
 * which runs on every focus change.
 *
 * Audio: raw PCM through Web Audio, encoded here as 16 kHz mono 16-bit WAV,
 * like kaios-calorie-counter's Speak screen (MediaRecorder gives ogg/opus on
 * Gecko; WAV is predictable). ~32 KB/s, so 60 s is ~2.6 MB of base64.
 *
 * Network rules (see CLAUDE.md): XHR, not fetch; no request headers (the body
 * is a JSON string sent as text/plain, a CORS-simple POST); retry network
 * errors, never HTTP errors.
 */

// Diagnostics. The keyboard's console.log during page load doesn't reach
// logcat, so: remember any error thrown while this file loads, and log one
// line per Call keydown saying how far things got. Installed first, in its
// own listener, so it reports even when the main code below fails.
(function () {
  "use strict";
  window.__voiceLoadErrors = window.__voiceLoadErrors || [];
  window.addEventListener("error", function (e) {
    if (window.__voiceLoadErrors.length < 5) {
      window.__voiceLoadErrors.push((e.message || "error") + " @" + String(e.filename || "").split("/").pop() + ":" + e.lineno);
    }
  });
  window.addEventListener("keydown", function (ev) {
    if (ev.key !== "Call") return;
    var vt = window.VoiceTyping;
    var d = vt && vt._debug;
    try {
      console.log("[voice] diag Call keydown: api=" + !!vt + " keys=" + !!(window.Keypad && window.Keypad.__voiceInstalled) +
        " state=" + (d ? d.state() : "-") + " keypad=" + (d ? d.hasKeypad() : "-") + " focus=" + (d ? d.focused() : "-") +
        " session=" + (vt && vt.validSession ? !!vt.validSession() : "-") +
        " errors=" + JSON.stringify(window.__voiceLoadErrors));
    } catch (e) { console.log("[voice] diag failed: " + e); }
  }, true);
})();

(function () {
  "use strict";

  var STORE_KEY = "keyboard.voice.v1";
  var SERVER_KEY = "keyboard.voice.server.v1";
  // The default server: the author's personal server (README, "Voice typing").
  var API_BASE = "https://api.keyboard.elliscode.com";
  var CONFIG_URL = "http://keyboard.localhost/config.html";
  var MAX_SECONDS = 60;
  var COUNTDOWN_SECONDS = 10;
  var MIN_SECONDS = 0.5;
  var WEB_AUDIO_WAIT_MS = 1500;
  var SAMPLE_RATE = 16000;
  // Loudest buffer's RMS under this = the mic gave silence (same cutoff as the calorie counter).
  var SILENCE_RMS = 0.005;
  var LOGIN_MESSAGE = "To use voice transcription, please log in on the keyboard settings page at " + CONFIG_URL;

  // ------------------------------------------------------------ storage + API
  function readSession() {
    try {
      var s = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
      if (s && typeof s.token === "string" && typeof s.expiresAt === "number") return s;
    } catch (e) {}
    return null;
  }
  function writeSession(s) {
    try {
      if (s) localStorage.setItem(STORE_KEY, JSON.stringify({ token: s.token, expiresAt: s.expiresAt, apiBase: s.apiBase }));
      else localStorage.removeItem(STORE_KEY);
    } catch (e) {}
  }
  function validSession() {
    var s = readSession();
    return s && s.expiresAt * 1000 > Date.now() ? s : null;
  }
  // A server base address: http(s)://host[/path], no trailing slash. null if not one.
  function normalizeServer(u) {
    u = String(u == null ? "" : u).trim().replace(/\/+$/, "");
    return /^https?:\/\/[^\s\/]+(\/\S*)?$/.test(u) ? u : null;
  }
  // The server set on config.html, else the default.
  function configuredServer() {
    try { return normalizeServer(localStorage.getItem(SERVER_KEY)) || API_BASE; } catch (e) { return API_BASE; }
  }
  // Save a server; empty or the default address clears the setting. Returns the
  // server now in effect, or null (nothing saved) if u isn't an address.
  function setServer(u) {
    var blank = u == null || String(u).trim() === "";
    var n = blank ? API_BASE : normalizeServer(u);
    if (!n) return null;
    try {
      if (n === API_BASE) localStorage.removeItem(SERVER_KEY);
      else localStorage.setItem(SERVER_KEY, n);
    } catch (e) {}
    return n;
  }
  // Where requests go: the logged-in session's server, else the configured one.
  function apiBase() {
    var s = readSession();
    return (s && s.apiBase) || configuredServer();
  }

  // POST a JSON body as text/plain. Resolves { status, json } for any HTTP answer;
  // rejects only on a network error (status 0), which is also how a CORS refusal looks.
  function post(path, body, opts) {
    opts = opts || {};
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open("POST", (opts.base || apiBase()) + path, true);
      if (opts.timeoutMs) xhr.timeout = opts.timeoutMs;
      xhr.onload = function () {
        var json = null;
        try { json = JSON.parse(xhr.responseText); } catch (e) {}
        resolve({ status: xhr.status, json: json || {} });
      };
      xhr.onerror = function () { reject(new Error("network error (XHR status " + xhr.status + ")")); };
      xhr.ontimeout = function () { reject(new Error("timed out")); };
      if (opts.onXhr) opts.onXhr(xhr);
      xhr.send(JSON.stringify(body));
    });
  }
  function postRetry(path, body, opts, tries) {
    tries = tries || 3;
    return post(path, body, opts).catch(function (e) {
      if (tries <= 1 || (opts && opts.cancelled && opts.cancelled())) throw e;
      return new Promise(function (r) { setTimeout(r, 1500); }).then(function () {
        return postRetry(path, body, opts, tries - 1);
      });
    });
  }

  window.VoiceTyping = {
    STORE_KEY: STORE_KEY,
    SERVER_KEY: SERVER_KEY,
    API_BASE: API_BASE,
    CONFIG_URL: CONFIG_URL,
    LOGIN_MESSAGE: LOGIN_MESSAGE,
    readSession: readSession,
    writeSession: writeSession,
    validSession: validSession,
    apiBase: apiBase,
    normalizeServer: normalizeServer,
    configuredServer: configuredServer,
    setServer: setServer,
    post: post,
    postRetry: postRetry,
  };

  if (typeof Keypad === "undefined" || !Keypad.prototype || Keypad.__voiceInstalled) return;
  Keypad.__voiceInstalled = true;

  // ------------------------------------------------------------ keypad hooks
  var keypad = null;
  var origMonitor = Keypad.prototype._monitor;
  Keypad.prototype._monitor = function () {
    keypad = this;
    var r = origMonitor.apply(this, arguments);
    if (this.inputContext && !this.inputContext.isFocus && state !== "idle") cancel("blur");
    return r;
  };
  function focused() {
    return !!(keypad && keypad.inputContext && keypad.inputContext.isFocus);
  }

  function log(msg) { try { console.log("[voice] " + msg); } catch (e) {} }

  // ------------------------------------------------------------ overlay
  var STYLE =
    "#voice-overlay{position:absolute;left:0;right:0;top:var(--statusbar-height,2.6rem);bottom:0;z-index:1000;" +
    "display:none;flex-direction:column;background:rgba(0,0,0,.92);color:#fff;font-family:sans-serif}" +
    "#voice-overlay.show{display:flex}" +
    "#voice-body{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:0 1.2rem;text-align:center}" +
    "#voice-mic{width:7rem;height:7rem;border-radius:50%;border:.3rem solid #d98aa8;position:relative;overflow:hidden;margin-bottom:1.2rem}" +
    "#voice-level{position:absolute;left:0;right:0;bottom:0;height:0;background:#d98aa8;transition:height 80ms linear}" +
    "#voice-overlay[data-state=sending] #voice-mic{animation:voice-pulse 1s ease-in-out infinite alternate}" +
    "@keyframes voice-pulse{from{opacity:.35}to{opacity:1}}" +
    "#voice-overlay[data-state=popup] #voice-mic{display:none}" +
    "#voice-title{font-size:2rem;font-weight:600;margin-bottom:.6rem}" +
    "#voice-text{font-size:1.5rem;line-height:1.35;color:#ddd;word-break:break-word}" +
    "#voice-keys{height:var(--softkeybar-height,3rem);display:flex;align-items:center;background:#222;font-size:1.4rem;font-weight:600}" +
    "#voice-keys span{flex:1;padding:0 .5rem}" +
    "#voice-keys span:nth-child(2){text-align:center;font-size:1.6rem;text-transform:uppercase}" +
    "#voice-keys span:nth-child(3){text-align:right}";

  var ui = null;
  function el(id) { return document.getElementById(id); }
  function ensureUi() {
    if (ui) return ui;
    var st = document.createElement("style");
    st.textContent = STYLE;
    (document.head || document.documentElement).appendChild(st);
    var o = document.createElement("div");
    o.id = "voice-overlay";
    o.innerHTML =
      '<div id="voice-body"><div id="voice-mic"><div id="voice-level"></div></div>' +
      '<div id="voice-title"></div><div id="voice-text"></div></div>' +
      '<div id="voice-keys"><span></span><span></span><span></span></div>';
    document.body.appendChild(o);
    ui = o;
    return ui;
  }
  function show(st, title, text, keys) {
    ensureUi();
    if (ui.getAttribute("data-state") !== st) {
      var r = ui.getBoundingClientRect();
      log("show " + st + " overlay=" + Math.round(r.width) + "x" + Math.round(r.height) + " window=" + window.innerWidth + "x" + window.innerHeight);
    }
    ui.setAttribute("data-state", st);
    el("voice-title").textContent = title || "";
    el("voice-text").textContent = text || "";
    var spans = el("voice-keys").children;
    keys = keys || ["", "", ""];
    for (var i = 0; i < 3; i++) spans[i].textContent = keys[i] || "";
    ui.classList.add("show");
  }
  function hide() {
    if (ui) ui.classList.remove("show");
    setLevel(0);
  }
  function setLevel(x) {
    var lv = ui && el("voice-level");
    if (lv) lv.style.height = Math.round(100 * Math.max(0, Math.min(1, x))) + "%";
  }

  // ------------------------------------------------------------ state
  // idle | popup | waiting (for the mic) | recording | sending
  var state = "idle";
  var session = 0;          // bumped on every start/cancel; late callbacks for an old one are ignored
  var rec = null;           // { stream, ctx, source, proc, chunks, inputRate, samples, peakRms, timer, startedAt }
  var xhrInFlight = null;
  var swallowUntilKeyup = {};   // key -> true: keyup/keypress of a press we handled

  function setState(s) { state = s; }

  function popup(title, text) {
    stopRecording();
    setState("popup");
    show("popup", title, text, ["", "OK", ""]);
  }

  function cancel(why) {
    session++;
    stopRecording();
    if (xhrInFlight) { try { xhrInFlight.abort(); } catch (e) {} xhrInFlight = null; }
    setState("idle");
    hide();
    if (why) log("cancel: " + why);
  }

  function start() {
    var s = validSession();
    if (!s) { popup("Voice typing", LOGIN_MESSAGE); return; }
    commitComposition();
    session++;
    var mine = session;
    setState("waiting");
    show("waiting", "Voice typing", "Waiting for the microphone…", ["", "", "Cancel"]);

    var md = navigator.mediaDevices;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!md || !md.getUserMedia || !AC) {
      popup("Voice typing", "The microphone isn't available here (" + (!md ? "no mediaDevices" : !md.getUserMedia ? "no getUserMedia" : "no AudioContext") + ").");
      return;
    }
    md.getUserMedia({ audio: true }).then(function (stream) {
      if (mine !== session || state !== "waiting") { stopTracks(stream); return; }
      beginRecording(stream, AC);
    }).catch(function (e) {
      if (mine !== session) return;
      log("getUserMedia failed: " + (e && (e.name + " " + e.message)));
      popup("Voice typing", "Couldn't use the microphone: " + (e && (e.name || e.message) || e) + ".");
    });
  }

  function stopTracks(stream) {
    try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
  }

  function beginRecording(stream, AC) {
    var ctx;
    try { ctx = new AC(); } catch (e) { stopTracks(stream); popup("Voice typing", "Couldn't start audio: " + (e && e.message)); return; }
    var source = ctx.createMediaStreamSource(stream);
    var proc = ctx.createScriptProcessor(4096, 1, 1);
    rec = { stream: stream, ctx: ctx, source: source, proc: proc, chunks: [], inputRate: ctx.sampleRate,
      samples: 0, peakRms: 0, timer: null, startedAt: Date.now() };
    var r = rec;
    proc.onaudioprocess = function (ev) {
      if (rec !== r) return;
      var data = ev.inputBuffer.getChannelData(0);
      r.chunks.push(new Float32Array(data));
      r.samples += data.length;
      var sum = 0;
      for (var i = 0; i < data.length; i++) sum += data[i] * data[i];
      var rms = Math.sqrt(sum / data.length);
      if (rms > r.peakRms) r.peakRms = rms;
      setLevel(Math.min(1, rms * 6));
      if (r.samples / r.inputRate >= MAX_SECONDS) finish();
    };
    source.connect(proc);
    proc.connect(ctx.destination);   // ScriptProcessor only runs while connected
    setState("recording");
    tick();
    r.timer = setInterval(tick, 250);
    log("recording at " + ctx.sampleRate + " Hz, context " + ctx.state);
    // Gecko starts an AudioContext suspended without a user gesture, and keys
    // forwarded to the keyboard may not count as one. Ask it to run; if no audio
    // arrives anyway, fall back to MediaRecorder on the same stream.
    if (ctx.state === "suspended" && ctx.resume) {
      ctx.resume().then(function () { log("context resumed: " + ctx.state); },
        function (e) { log("context resume failed: " + (e && (e.name || e.message))); });
    }
    r.watchdog = setTimeout(function () {
      if (rec === r && r.samples === 0) startMediaRecorder(r);
    }, WEB_AUDIO_WAIT_MS);
  }

  // Fallback recorder: Ogg/Opus from MediaRecorder (no level meter, no silence check).
  function startMediaRecorder(r) {
    log("no Web Audio samples after " + WEB_AUDIO_WAIT_MS + " ms (context " + r.ctx.state + "), trying MediaRecorder");
    if (typeof MediaRecorder === "undefined") { log("no MediaRecorder"); return; }
    try {
      try { r.proc.onaudioprocess = null; r.source.disconnect(); r.proc.disconnect(); } catch (e) {}
      try { r.ctx.close(); } catch (e) {}
      var mr = new MediaRecorder(r.stream);
      r.mr = mr;
      r.mrChunks = [];
      r.mrStartedAt = Date.now();
      mr.ondataavailable = function (ev) { if (ev.data && ev.data.size) r.mrChunks.push(ev.data); };
      mr.start(1000);
      log("MediaRecorder started, " + (mr.mimeType || "default type"));
    } catch (e) {
      r.mr = null;
      log("MediaRecorder failed: " + (e && (e.name || e.message)));
    }
  }

  function tick() {
    if (!rec || state !== "recording") return;
    var left = Math.max(0, MAX_SECONDS - Math.floor((Date.now() - rec.startedAt) / 1000));
    var text = left <= COUNTDOWN_SECONDS ? "Stopping in " + left + " s" : "Speak now. " + left + " s left";
    show("recording", "Listening…", text, ["", "Done", "Cancel"]);
    if (Date.now() - rec.startedAt >= (MAX_SECONDS + 1) * 1000) finish();   // backstop if audio callbacks stall
  }

  // Stop the mic and Web Audio; returns what was recorded (or null).
  function stopRecording() {
    var r = rec;
    rec = null;
    if (!r) return null;
    clearInterval(r.timer);
    clearTimeout(r.watchdog);
    if (r.mr && r.mr.state !== "inactive") {
      r.mr.ondataavailable = null;
      r.mr.onstop = null;
      try { r.mr.stop(); } catch (e) {}
    }
    try { r.proc.onaudioprocess = null; r.source.disconnect(); r.proc.disconnect(); } catch (e) {}
    stopTracks(r.stream);
    try { r.ctx.close(); } catch (e) {}
    return r;
  }

  function finish() {
    if (state !== "recording") return;
    if (rec && rec.mr && rec.mr.state !== "inactive") { finishMediaRecorder(); return; }
    var ctxState = rec && rec.ctx ? rec.ctx.state : "-";
    var r = stopRecording();
    var seconds = r ? r.samples / r.inputRate : 0;
    log("stop: " + (r ? r.samples : 0) + " samples (" + seconds.toFixed(1) + " s), context " + ctxState);
    if (!r || seconds < MIN_SECONDS) {
      var held = r ? (Date.now() - r.startedAt) / 1000 : 0;
      popup("Voice typing", held >= 2
        ? "The microphone gave no audio (" + (r ? r.samples : 0) + " samples in " + held.toFixed(0) + " s, audio " + ctxState + ")."
        : "That was too short. Press Call and speak, then press Call again.");
      return;
    }
    if (r.peakRms < SILENCE_RMS) { popup("Voice typing", "Didn't hear anything. Check that the microphone isn't covered."); return; }
    var wav = encodeWav(r.chunks, r.inputRate);
    var b64 = toBase64(wav);
    log("recorded " + seconds.toFixed(1) + " s, " + wav.length + " bytes");
    send(b64, "audio/wav");
  }

  function finishMediaRecorder() {
    var r = rec;
    var mr = r.mr;
    var seconds = (Date.now() - r.mrStartedAt) / 1000;
    setState("sending");
    show("sending", "Transcribing…", "", ["", "", "Cancel"]);
    mr.onstop = function () {
      var chunks = r.mrChunks;
      r.mr = null;   // already stopped: stopRecording() mustn't touch it
      stopRecording();
      if (state !== "sending") return;   // cancelled meanwhile
      var blob = new Blob(chunks, { type: chunks.length ? chunks[0].type : "audio/ogg" });
      log("MediaRecorder stop: " + seconds.toFixed(1) + " s, " + blob.size + " bytes, " + (blob.type || "?"));
      if (seconds < MIN_SECONDS || !blob.size) { popup("Voice typing", "That was too short. Press Call and speak, then press Call again."); return; }
      var type = String(blob.type || "audio/ogg").split(";")[0].trim() || "audio/ogg";
      blob.arrayBuffer().then(function (buf) {
        if (state !== "sending") return;
        send(toBase64(new Uint8Array(buf)), type);
      }, function (e) { popup("Voice typing", "Couldn't read the recording: " + (e && e.message)); });
    };
    mr.ondataavailable = function (ev) { if (ev.data && ev.data.size) r.mrChunks.push(ev.data); };
    try { mr.stop(); } catch (e) { mr.onstop(); }
  }

  function send(b64, mimeType) {
    var s = validSession();
    if (!s) { popup("Voice typing", LOGIN_MESSAGE); return; }
    session++;
    var mine = session;
    setState("sending");
    show("sending", "Transcribing…", "", ["", "", "Cancel"]);
    var opts = {
      timeoutMs: 45000,
      onXhr: function (x) { xhrInFlight = x; },
      cancelled: function () { return mine !== session; },
    };
    postRetry("/voice/transcribe", { token: s.token, audio: b64, mimeType: mimeType }, opts, 3).then(function (res) {
      if (mine !== session) return;
      xhrInFlight = null;
      if (res.status === 401) { writeSession(null); popup("Voice typing", LOGIN_MESSAGE); return; }
      if (res.status !== 200) { popup("Voice typing", (res.json.message || "Server error") + " (HTTP " + res.status + ")"); return; }
      var text = String(res.json.text || "").trim();
      if (!text) { popup("Voice typing", "No speech was found in the recording."); return; }
      setState("idle");
      hide();
      insert(text);
    }).catch(function (e) {
      if (mine !== session) return;
      xhrInFlight = null;
      popup("Voice typing", "Couldn't reach the server after 3 tries: " + (e && e.message || e) + ".");
    });
  }

  // ------------------------------------------------------------ text
  // Finish a word that's still being typed, so the transcript goes after it
  // instead of replacing it.
  function commitComposition() {
    if (!keypad) return;
    try {
      if (keypad.t9 && keypad.t9.isComposing && keypad.t9._endComposing) {
        keypad.t9._endComposing();
      } else if (keypad.isComposing && keypad._finish) {
        if (keypad.idleTimer) { clearTimeout(keypad.idleTimer); keypad.idleTimer = null; }
        keypad._finish(keypad.lastKey);
      }
    } catch (e) { log("commit failed: " + e); }
  }

  function insert(text) {
    if (!focused()) { log("field lost focus; transcript dropped"); return; }
    var kp = keypad;
    var refresh = kp._getInputText ? kp._getInputText() : Promise.resolve();
    refresh.catch(function () {}).then(function () {
      var before = (kp.inputText && kp.inputText.textBeforeCursor) || "";
      var out = before && !/\s$/.test(before) ? " " + text : text;
      var im = kp.inputMethod;
      if (kp.input && kp.inputText) return kp.input(out);
      return im.setComposition(out).then(function () { return im.endComposition(out); });
    }).then(function (ok) {
      if (ok === false) popup("Voice typing", "The text doesn't fit in this field.");
      log("inserted " + text.length + " chars");
    }).catch(function (e) { log("insert failed: " + e); });
  }

  // ------------------------------------------------------------ audio encoding
  // Float32 chunks at inputRate -> 16 kHz mono 16-bit PCM WAV (averaging downsample).
  function encodeWav(chunks, inputRate) {
    var total = 0, i, j;
    for (i = 0; i < chunks.length; i++) total += chunks[i].length;
    var all = new Float32Array(total), off = 0;
    for (i = 0; i < chunks.length; i++) { all.set(chunks[i], off); off += chunks[i].length; }
    var ratio = inputRate / SAMPLE_RATE;
    var n = Math.floor(total / ratio);
    var buf = new ArrayBuffer(44 + n * 2);
    var v = new DataView(buf);
    function str(o, s) { for (var k = 0; k < s.length; k++) v.setUint8(o + k, s.charCodeAt(k)); }
    str(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); str(8, "WAVE");
    str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, SAMPLE_RATE, true); v.setUint32(28, SAMPLE_RATE * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, "data"); v.setUint32(40, n * 2, true);
    for (i = 0; i < n; i++) {
      var a = Math.floor(i * ratio), b = Math.min(total, Math.floor((i + 1) * ratio));
      var sum = 0;
      for (j = a; j < b; j++) sum += all[j];
      var x = b > a ? sum / (b - a) : all[a] || 0;
      x = Math.max(-1, Math.min(1, x));
      v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
    }
    return new Uint8Array(buf);
  }

  function toBase64(bytes) {
    var parts = [];
    for (var i = 0; i < bytes.length; i += 0x8000) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)));
    }
    return btoa(parts.join(""));
  }

  // ------------------------------------------------------------ keys
  function eat(ev) {
    ev.preventDefault();
    ev.stopImmediatePropagation();
  }

  function onKey(ev) {
    var key = ev.key;
    if (ev.type !== "keydown") {
      if (swallowUntilKeyup[key]) {
        eat(ev);
        if (ev.type === "keyup") delete swallowUntilKeyup[key];
      } else if (state !== "idle") {
        eat(ev);
      }
      return;
    }

    if (state === "idle") {
      if (key !== "Call" || !focused()) return;
      if (keypad.copyPaste && keypad.copyPaste.shown) return; // the stock copy/paste menu is open
      // x-inputmode="no-voice" on the field: the page uses Call itself, so
      // let the key through untouched (the page can't preventDefault us: the
      // keyboard sees keys first).
      if (keypad.inputContext.inputMode === "no-voice") return;
      eat(ev);
      swallowUntilKeyup[key] = true;
      start();
      return;
    }

    // The overlay is up: every key is ours.
    eat(ev);
    swallowUntilKeyup[key] = true;
    if (key === "Backspace" || key === "SoftRight") { cancel("back"); return; }
    if (state === "popup") {
      if (key === "Enter" || key === "Call") cancel();
      return;
    }
    if (state === "recording" && (key === "Call" || key === "Enter")) finish();
  }

  window.addEventListener("keydown", onKey, true);
  window.addEventListener("keypress", onKey, true);
  window.addEventListener("keyup", onKey, true);
  document.addEventListener("visibilitychange", function () {
    if (document.hidden && state !== "idle") cancel("hidden");
  });

  window.VoiceTyping._debug = { encodeWav: encodeWav, toBase64: toBase64, state: function () { return state; },
    hasKeypad: function () { return !!keypad; }, focused: focused };
  log("installed");
})();
