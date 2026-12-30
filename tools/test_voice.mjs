// test_voice.mjs — app/js/voice_typing.js (Call key = voice typing) against a
// fake Keypad, mic, Web Audio and XHR. Nothing leaves the machine.
// Run: node tools/test_voice.mjs
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SRC = fs.readFileSync(path.join(ROOT, "app/js/voice_typing.js"), "utf8");
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
// Run fn with Date.now() moved ahead by ms (the vm context shares this Date).
async function later(ms, fn) {
  const real = Date.now;
  Date.now = () => real() + ms;
  try { return await fn(); } finally { Date.now = real; }
}

function world({ session = { token: "T".repeat(40), expiresAt: Date.now() / 1000 + 3600 }, before = "Hi", isFocus = true, inputMode, mediaRecorder = false } = {}) {
  const listeners = { keydown: [], keypress: [], keyup: [], error: [] };
  const els = {};
  const el = (id) => els[id] || (els[id] = {
    id, textContent: "", style: {}, attrs: {}, children: [{ textContent: "" }, { textContent: "" }, { textContent: "" }],
    classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, contains(c) { return this.set.has(c); } },
    setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; }, appendChild() {},
    getBoundingClientRect() { return { width: 240, height: 294 }; },
  });
  const store = new Map();
  if (session) store.set("keyboard.voice.v1", JSON.stringify(session));
  const xhrs = [];
  const tracks = [];
  let procs = [];
  let gumResult = "ok";
  class FakeXHR {
    constructor() { xhrs.push(this); this.status = 0; }
    open(method, url) { this.method = method; this.url = url; }
    send(body) { this.body = body; }
    abort() { this.aborted = true; }
    reply(status, json) { this.status = status; this.responseText = JSON.stringify(json); this.onload(); }
    fail() { this.status = 0; this.onerror(); }
  }
  class FakeAC {
    constructor() { this.sampleRate = 48000; this.destination = {}; }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createScriptProcessor() { const p = { connect() {}, disconnect() {} }; procs.push(p); return p; }
    close() { this.closed = true; }
  }
  const committed = [];
  const recorders = [];
  class FakeMediaRecorder {
    constructor(stream) { this.stream = stream; this.state = "inactive"; this.mimeType = "audio/ogg; codecs=opus"; recorders.push(this); }
    start() { this.state = "recording"; }
    stop() {
      this.state = "inactive";
      setImmediate(() => {
        if (this.ondataavailable) this.ondataavailable({ data: new Blob([Buffer.from("OggS fake opus")], { type: "audio/ogg; codecs=opus" }) });
        if (this.onstop) this.onstop();
      });
    }
  }
  const ctx = {
    console: { log() {} },
    setTimeout: (f) => setImmediate(f), clearTimeout() {},
    setInterval: () => 1, clearInterval() {},
    Date, JSON, Math, Promise, Float32Array, Uint8Array, ArrayBuffer, DataView, String, Error, Blob,
    ...(mediaRecorder ? { MediaRecorder: FakeMediaRecorder } : {}),
    btoa: (s) => Buffer.from(s, "binary").toString("base64"),
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    XMLHttpRequest: FakeXHR,
    AudioContext: FakeAC,
    navigator: { mediaDevices: { getUserMedia: () => {
      if (gumResult !== "ok") return Promise.reject({ name: gumResult, message: "no" });
      const t = { stopped: false, stop() { this.stopped = true; } };
      tracks.push(t);
      return Promise.resolve({ getTracks: () => [t] });
    } } },
    document: {
      hidden: false, head: { appendChild() {} }, documentElement: { appendChild() {} }, body: { appendChild() {} },
      createElement: () => el("voice-overlay"),
      getElementById: (id) => el(id),
      addEventListener() {},
    },
    innerWidth: 240, innerHeight: 320,
    addEventListener: (type, fn, capture) => { if (type !== "error") assert.equal(capture, true); listeners[type].push(fn); },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(`function Keypad() {} Keypad.prototype._monitor = function () {};`, ctx);
  vm.runInContext(SRC, ctx, { filename: "voice_typing.js" });
  const kp = {
    inputContext: { isFocus, inputMode },
    inputText: { textBeforeCursor: before },
    t9: { isComposing: false, _endComposing() { committed.push("t9"); this.isComposing = false; } },
    _getInputText() { return Promise.resolve(); },
    input(t) { committed.push("input:" + t); return Promise.resolve(true); },
  };
  ctx.Keypad.prototype._monitor.call(kp);   // as on focus: the hook picks up the instance

  const key = (type, k) => {
    const ev = { type, key: k, prevented: false, stopped: false,
      preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; } };
    for (const fn of listeners[type]) fn(ev);
    return ev;
  };
  const press = (k) => ({ down: key("keydown", k), up: key("keyup", k) });
  const speak = (seconds, amp = 0.2) => {
    const p = procs[procs.length - 1];
    const n = 4096;
    for (let done = 0; done < seconds * 48000 && p.onaudioprocess; done += n) {
      const data = new Float32Array(n).map((_, i) => amp * Math.sin(i / 10));
      p.onaudioprocess({ inputBuffer: { getChannelData: () => data } });
    }
  };
  return { ctx, kp, key, press, speak, xhrs, tracks, store, committed, els, recorders,
    overlay: () => els["voice-overlay"], title: () => el("voice-title").textContent, text: () => el("voice-text").textContent,
    shown: () => !!els["voice-overlay"] && els["voice-overlay"].classList.contains("show"),
    state: () => ctx.VoiceTyping._debug.state(),
    setGum: (r) => { gumResult = r; } };
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test("no login: Call shows the login popup (OK only); OK closes it; nothing reaches the app", async () => {
  const w = world({ session: null });
  const { down, up } = w.press("Call");
  assert.ok(down.prevented && down.stopped && up.prevented);
  assert.ok(w.shown());
  assert.equal(w.text(), "To use voice transcription, please log in on the keyboard settings page at http://keyboard.localhost/config.html");
  assert.deepEqual(w.els["voice-keys"].children.map((c) => c.textContent), ["", "OK", ""]);
  const digit = w.press("5");
  assert.ok(digit.down.prevented, "keys are swallowed while the popup is up");
  w.press("Enter");
  assert.equal(w.state(), "idle");
  assert.ok(!w.shown());
  assert.equal(w.xhrs.length, 0);
});

test("expired login counts as none", async () => {
  const w = world({ session: { token: "T".repeat(40), expiresAt: Date.now() / 1000 - 1 } });
  w.press("Call");
  assert.equal(w.state(), "popup");
});

test("Call when the field isn't focused passes through untouched", async () => {
  const w = world({ isFocus: false });
  const { down, up } = w.press("Call");
  assert.ok(!down.prevented && !up.prevented);
  assert.equal(w.state(), "idle");
});

test("Call in a field with x-inputmode=\"no-voice\" passes through untouched", async () => {
  const w = world({ inputMode: "no-voice" });
  const { down, up } = w.press("Call");
  await flush();
  assert.ok(!down.prevented && !up.prevented);
  assert.equal(w.state(), "idle");
  assert.equal(w.xhrs.length, 0);
});

test("Call while the stock copy/paste menu is open passes through untouched", async () => {
  const w = world();
  w.kp.copyPaste = { shown: true };
  const { down, up } = w.press("Call");
  assert.ok(!down.prevented && !up.prevented);
  assert.equal(w.state(), "idle");
  w.kp.copyPaste.shown = false;
  w.press("Call");
  assert.notEqual(w.state(), "idle");
});

test("full run: record, Call stops, WAV posted with the token, text inserted with a space", async () => {
  const w = world();
  w.press("Call");
  await flush();
  assert.equal(w.state(), "recording");
  w.speak(1.5);
  w.press("Call");
  assert.equal(w.state(), "sending");
  assert.ok(w.tracks[0].stopped, "mic released");
  const x = w.xhrs[0];
  assert.equal(x.method, "POST");
  assert.equal(x.url, "https://api.keyboard.elliscode.com/voice/transcribe");
  const body = JSON.parse(x.body);
  assert.equal(body.token, "T".repeat(40));
  assert.equal(body.mimeType, "audio/wav");
  const wav = Buffer.from(body.audio, "base64");
  assert.equal(wav.toString("latin1", 0, 4), "RIFF");
  assert.equal(wav.readUInt32LE(24), 16000);
  const frames = Math.ceil(1.5 * 48000 / 4096) * 4096;
  assert.equal(wav.length, 44 + Math.floor(frames / 3) * 2);
  x.reply(200, { text: "hello there." });
  await flush();
  assert.deepEqual(w.committed, ["input: hello there."]);
  assert.equal(w.state(), "idle");
  assert.ok(!w.shown());
});

test("no leading space after whitespace or in an empty field", async () => {
  for (const before of ["", "Hi "]) {
    const w = world({ before });
    w.press("Call"); await flush(); w.speak(1); w.press("Enter");
    w.xhrs[0].reply(200, { text: "ok" });
    await flush();
    assert.deepEqual(w.committed, ["input:ok"]);
  }
});

test("a T9 word in progress is committed before recording", async () => {
  const w = world();
  w.kp.t9.isComposing = true;
  w.press("Call");
  assert.deepEqual(w.committed, ["t9"]);
});

test("Back while recording cancels: mic off, nothing sent", async () => {
  const w = world();
  w.press("Call"); await flush(); w.speak(1);
  const back = w.press("Backspace");
  assert.ok(back.down.prevented);
  assert.equal(w.state(), "idle");
  assert.ok(w.tracks[0].stopped);
  assert.equal(w.xhrs.length, 0);
});

test("Back while sending aborts the request and ignores a late answer", async () => {
  const w = world();
  w.press("Call"); await flush(); w.speak(1); w.press("Call");
  w.press("Backspace");
  assert.ok(w.xhrs[0].aborted);
  w.xhrs[0].reply(200, { text: "late" });
  await flush();
  assert.deepEqual(w.committed, []);
});

test("60 s cap: recording stops and sends by itself", async () => {
  const w = world();
  w.press("Call"); await flush();
  w.speak(61);
  assert.equal(w.state(), "sending");
  assert.equal(w.xhrs.length, 1);
});

test("silence and too-short recordings aren't sent", async () => {
  let w = world();
  w.press("Call"); await flush(); w.speak(2, 0.001); w.press("Call");
  assert.equal(w.state(), "popup");
  assert.match(w.text(), /Didn't hear anything/);
  w = world();
  w.press("Call"); await flush(); w.press("Call");
  assert.match(w.text(), /too short/);
  assert.equal(w.xhrs.length, 0);
});

test("401 from the server: login forgotten, login popup", async () => {
  const w = world();
  w.press("Call"); await flush(); w.speak(1); w.press("Call");
  w.xhrs[0].reply(401, { message: "Not logged in", login: true });
  await flush();
  assert.equal(w.store.has("keyboard.voice.v1"), false);
  assert.match(w.text(), /please log in on the keyboard settings page/);
});

test("network errors retried 3 times, then an error popup; HTTP errors not retried", async () => {
  let w = world();
  w.press("Call"); await flush(); w.speak(1); w.press("Call");
  w.xhrs[0].fail(); await flush();
  w.xhrs[1].fail(); await flush();
  w.xhrs[2].fail(); await flush();
  assert.equal(w.xhrs.length, 3);
  assert.match(w.text(), /after 3 tries/);
  w = world();
  w.press("Call"); await flush(); w.speak(1); w.press("Call");
  w.xhrs[0].reply(429, { message: "Daily limit of 200 transcriptions reached." });
  await flush();
  assert.equal(w.xhrs.length, 1);
  assert.equal(w.text(), "Daily limit of 200 transcriptions reached. (HTTP 429)");
});

test("mic refused: popup with the error name", async () => {
  const w = world();
  w.setGum("NotAllowedError");
  w.press("Call"); await flush();
  assert.match(w.text(), /NotAllowedError/);
});

test("focus lost while recording cancels", async () => {
  const w = world();
  w.press("Call"); await flush(); w.speak(1);
  w.kp.inputContext.isFocus = false;
  w.ctx.Keypad.prototype._monitor.call(w.kp);
  assert.equal(w.state(), "idle");
  assert.ok(w.tracks[0].stopped);
});

test("no Web Audio samples: falls back to MediaRecorder and sends Ogg", async () => {
  const w = world({ mediaRecorder: true });
  w.press("Call"); await flush();          // the 1.5 s watchdog fires (fake timers) with 0 samples
  assert.equal(w.recorders.length, 1);
  assert.equal(w.recorders[0].state, "recording");
  await later(3000, async () => { w.press("Call"); await flush(); });
  assert.equal(w.xhrs.length, 1);
  const body = JSON.parse(w.xhrs[0].body);
  assert.equal(body.mimeType, "audio/ogg");
  assert.equal(Buffer.from(body.audio, "base64").toString(), "OggS fake opus");
  assert.ok(w.tracks[0].stopped);
  w.xhrs[0].reply(200, { text: "hi" });
  await flush();
  assert.deepEqual(w.committed, ["input: hi"]);
});

test("Back while MediaRecorder runs: stopped, nothing sent", async () => {
  const w = world({ mediaRecorder: true });
  w.press("Call"); await flush();
  w.press("Backspace"); await flush();
  assert.equal(w.recorders[0].state, "inactive");
  assert.equal(w.xhrs.length, 0);
  assert.equal(w.state(), "idle");
});

test("no audio at all for a few seconds: says so instead of 'too short'", async () => {
  const w = world();
  w.press("Call"); await flush();
  await later(5000, () => w.press("Call"));
  assert.match(w.text(), /gave no audio/);
});

async function transcribeUrl(w) {
  w.press("Call"); await flush(); w.speak(1); w.press("Call");
  return w.xhrs[w.xhrs.length - 1].url;
}

test("server setting: checked and normalized; blank or the default clears it", async () => {
  const w = world();
  const VT = w.ctx.VoiceTyping;
  assert.equal(VT.configuredServer(), "https://api.keyboard.elliscode.com");
  assert.equal(VT.setServer("  https://voice.example.com/api/  "), "https://voice.example.com/api");
  assert.equal(w.store.get("keyboard.voice.server.v1"), "https://voice.example.com/api");
  assert.equal(VT.configuredServer(), "https://voice.example.com/api");
  for (const bad of ["voice.example.com", "ftp://x.com", "https://", "https://a b.com"]) {
    assert.equal(VT.setServer(bad), null, bad);
  }
  assert.equal(VT.configuredServer(), "https://voice.example.com/api", "a bad value changes nothing");
  assert.equal(VT.setServer(""), "https://api.keyboard.elliscode.com");
  assert.equal(w.store.has("keyboard.voice.server.v1"), false);
  VT.setServer("http://10.0.0.5:8080");
  assert.equal(VT.setServer("https://api.keyboard.elliscode.com/"), "https://api.keyboard.elliscode.com");
  assert.equal(w.store.has("keyboard.voice.server.v1"), false);
});

test("a configured server is used when the login doesn't name one", async () => {
  const w = world();
  w.ctx.VoiceTyping.setServer("https://voice.example.com");
  assert.equal(await transcribeUrl(w), "https://voice.example.com/voice/transcribe");
});

test("the login's own server wins over the setting", async () => {
  const w = world({ session: { token: "T".repeat(40), expiresAt: Date.now() / 1000 + 3600, apiBase: "https://logged-in.example.com" } });
  w.ctx.VoiceTyping.setServer("https://voice.example.com");
  assert.equal(await transcribeUrl(w), "https://logged-in.example.com/voice/transcribe");
});

test("a garbage stored setting falls back to the default", async () => {
  const w = world();
  w.store.set("keyboard.voice.server.v1", "not a url");
  assert.equal(await transcribeUrl(w), "https://api.keyboard.elliscode.com/voice/transcribe");
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log("ok   " + name); }
  catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
}
console.log(`${tests.length - failed}/${tests.length} voice tests passed`);
if (failed) process.exit(1);
