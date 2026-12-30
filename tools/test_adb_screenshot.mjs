// test_adb_screenshot.mjs: screenshots from the computer.
// media/adb_screenshot_system.js with the phone's own js/screenshot.js (from the
// built System app, skipped when not built), and tools/adb_screenshot.py
// against it over real HTTP with a stand-in `adb`.
// Run: node tools/test_adb_screenshot.mjs
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import vm from "node:vm";

const OURS = readFileSync(new URL("../media/adb_screenshot_system.js", import.meta.url), "utf8");
const TOOL = new URL("./adb_screenshot.py", import.meta.url).pathname;
// 1x1 PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
let n = 0;
const test = async (name, fn) => { try { await fn(); n++; } catch (e) { console.error("FAIL " + name); throw e; } };

// A System page. opts: online (power), blob (what the capture returns), code, XHR.
function page(opts = {}) {
  const o = { online: true, blob: "PNG", code: OURS, sdcard: "available", ...opts };
  const listeners = {}, timers = [], xhrs = [], saved = [], notices = [], vibrations = [];
  class XHR {
    open(method, url, async) { Object.assign(this, { method, url, async }); }
    send(body) { if (o.sendThrows) throw new Error("boom"); this.body = body; xhrs.push(this); }
    answer(status, text = "") { this.status = status; this.responseText = text; this.onload(); }
  }
  const req = (result) => { const r = { result }; queueMicrotask(() => r.onsuccess && r.onsuccess()); return r; };
  const storage = { available: () => req(o.sdcard), freeSpace: () => req(1e9),
    addNamed: (b, name) => { saved.push(name); return req(name); } };
  const ctx = {
    console, Date, Math, innerWidth: 240, innerHeight: 320, devicePixelRatio: 1,
    XMLHttpRequest: o.XHR || XHR,
    CustomEvent: class { constructor(type, i) { this.type = type; this.detail = i && i.detail; }
      stopImmediatePropagation() { this.stopped = true; } },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    addEventListener: (t, l) => (listeners[t] = listeners[t] || []).push(l),
    dispatchEvent: (e) => { for (const l of listeners[e.type] || []) {
      if (e.stopped) break;
      typeof l === "function" ? l(e) : l.handleEvent(e);
    } },
    navigator: { vibrate: (v) => vibrations.push(v), b2g: {
      powerSupplyManager: { get powerSupplyOnline() { return o.online; } }, getDeviceStorage: () => storage } },
    Service: { request() {} }, AppOrigin: { getOrigin: () => "" }, DUMP() {},
    api: { l10n: { get: (k) => k } }, NotificationService: { send: (t) => notices.push(t) },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  // js/embedding.js answers "take-screenshot" later (drawSnapshot is async);
  // o.hold collects the answers instead, for a test to send.
  ctx.addEventListener("take-screenshot", () => {
    if (o.captureThrows) throw new Error("boom");
    const blob = o.blob;
    const answer = () => ctx.dispatchEvent(new ctx.CustomEvent("take-screenshot-finished", { detail: blob }));
    o.hold ? o.hold.push(answer) : queueMicrotask(answer);
  });
  vm.runInContext(o.code, ctx);
  const tick = () => { const t = timers.shift(); t.fn(); return t.ms; };
  return { o, ctx, timers, xhrs, saved, notices, vibrations, tick };
}
const settle = () => new Promise((r) => setTimeout(r, 5));

await test("nothing at startup, no request while unplugged", () => {
  const p = page({ online: false });
  assert.equal(p.xhrs.length, 0);
  assert.equal(p.tick(), 30000);
  for (let i = 0; i < 5; i++) assert.equal(p.tick(), 5000);
  assert.equal(p.xhrs.length, 0);
  p.o.online = true;
  p.tick();
  assert.equal(p.xhrs.length, 1);
  assert.equal(p.timers.length, 0, "one request at a time");
});

await test("no tool, timeouts, junk answers, a throwing XHR: one slow retry each", () => {
  for (const fail of [(x) => x.onerror(), (x) => x.ontimeout(), (x) => { x.onerror(); x.onabort(); },
    (x) => x.answer(200, "shot"), (x) => x.answer(200, "shot ../x"), (x) => x.answer(200, ""), (x) => x.answer(500, "shot ab")]) {
    const p = page();
    p.tick();
    fail(p.xhrs[0]);
    assert.deepEqual(p.timers.map((t) => t.ms), [3000]);
    assert.equal(p.xhrs.length, 1);
  }
  const p = page({ sendThrows: true });
  p.tick();
  assert.deepEqual(p.timers.map((t) => t.ms), [3000]);
});

await test("shot: captured, sent, next poll; a failed capture sends an empty body", async () => {
  for (const [opts, body] of [[{}, "PNG"], [{ blob: null }, ""], [{ captureThrows: true }, ""]]) {
    const p = page(opts);
    p.tick();
    p.xhrs[0].answer(200, "shot ab12");
    assert.equal(p.xhrs.length, 1, "waits for the picture");
    await settle();
    if (opts.captureThrows) assert.equal(p.tick(), 7000);
    assert.equal(p.xhrs[1].method, "POST");
    assert.equal(p.xhrs[1].url, "http://127.0.0.1:18765/shot?id=ab12");
    assert.equal(p.xhrs[1].body, body);
    if (!opts.captureThrows) p.tick(); // the 7 s limit, too late: nothing
    assert.equal(p.xhrs.length, 2);
    p.xhrs[1].onerror(); // the tool is gone: keep going
    assert.deepEqual(p.timers.map((t) => t.ms), [3000]);
  }
});

await test("only async XHR, no storage, no throw without the page's APIs", () => {
  const code = OURS.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(code, /sessionStorage|localStorage|indexedDB/);
  const p = page();
  p.tick();
  assert.equal(p.xhrs[0].async, true);
  vm.runInNewContext(OURS, {});
});

const DEVICES = { "tcl-flip-4": "build" };
for (const [device, dir] of Object.entries(DEVICES)) {
  const zip = new URL(`../${dir}/system/application.zip`, import.meta.url).pathname;
  const code = existsSync(zip) ? execFileSync("unzip", ["-p", zip, "js/screenshot.js"], { encoding: "utf8" }) : "";
  if (!code.includes("adb_screenshot_system.js")) { console.log(`skip ${device}: System not built with adb_screenshot_system.js`); continue; }
  await test(`${device}: ours stays off the SD card, the phone's own still saves`, async () => {
    const p = page({ code, sdcard: "unavailable" });
    p.tick();
    p.xhrs[0].answer(200, "shot ab");
    await settle();
    assert.equal(p.xhrs[1].body, "PNG", "works without an SD card");
    assert.deepEqual([p.saved, p.notices, p.vibrations], [[], [], []]);
    p.o.sdcard = "available";
    p.ctx.dispatchEvent(new p.ctx.CustomEvent("screenshot"));
    await settle();
    assert.equal(p.saved.length, 1);
    assert.deepEqual(p.notices, ["screenshotSaved"]);
    assert.equal(p.xhrs.length, 2, "not sent to the computer");
  });
  await test(`${device}: a phone screenshot and ours at the same time each get one picture`, async () => {
    for (const phoneFirst of [true, false]) {
      const hold = [];
      const p = page({ code, hold });
      const onPhone = () => p.ctx.dispatchEvent(new p.ctx.CustomEvent("screenshot"));
      p.tick();
      if (phoneFirst) { onPhone(); await settle(); }
      p.xhrs[0].answer(200, "shot ab");
      if (!phoneFirst) { onPhone(); await settle(); }
      assert.equal(hold.length, 2);
      hold.forEach((answer) => answer());
      await settle();
      assert.equal(p.saved.length, 1);
      assert.equal(p.xhrs.length, 2);
      assert.equal(p.xhrs[1].body, "PNG");
    }
  });
  await test(`${device}: a late picture isn't saved on the phone; a lost one doesn't eat a later screenshot`, async () => {
    const hold = [];
    const p = page({ code, hold });
    p.tick();
    p.xhrs[0].answer(200, "shot ab");
    p.tick(); // 7 s: gave up
    assert.equal(p.xhrs[1].body, "");
    hold[0]();
    await settle();
    assert.equal(p.saved.length, 0);
    // The next one is never answered at all.
    p.xhrs[1].answer(200);
    p.tick();
    p.xhrs[2].answer(200, "shot cd");
    const real = p.ctx.Date.now;
    p.ctx.Date.now = () => real() + 61000;
    try {
      p.ctx.dispatchEvent(new p.ctx.CustomEvent("screenshot"));
      await settle();
      hold[2]();
      await settle();
    } finally { p.ctx.Date.now = real; }
    assert.equal(p.saved.length, 1);
  });
}

// ------------------------------------------------ the real tool
const dir = mkdtempSync(path.join(tmpdir(), "adbshot-"));
try {
  const log = path.join(dir, "adb.log");
  writeFileSync(path.join(dir, "adb"), `#!/bin/sh
echo "$@" >> "${log}"
[ "$1" = devices ] && printf 'List of devices attached\\n%b\\n' "$FAKE_DEVICES"
exit 0
`);
  chmodSync(path.join(dir, "adb"), 0o755);
  const run = (args, env = {}) => {
    rmSync(log, { force: true });
    const p = spawn("python3", [TOOL, ...args], { env: { ...process.env, PATH: dir + ":" + process.env.PATH, FAKE_DEVICES: "S1\\tdevice", ...env } });
    let out = "";
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
    return new Promise((r) => p.on("close", (code) => r({ code, out })));
  };
  const port = async () => {
    for (let i = 0; i < 200; i++) {
      const m = existsSync(log) && /reverse tcp:18765 tcp:(\d+)/.exec(readFileSync(log, "utf8"));
      if (m) return m[1];
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error("the tool never ran adb reverse");
  };
  // XMLHttpRequest over fetch, sent to the port `adb reverse` was given.
  const phone = (to, blob) => {
    const p = page({ blob, XHR: class {
      open(method, url) { this.method = method; this.url = url.replace(":18765", ":" + to); }
      send(body) {
        fetch(this.url, { method: this.method, body: this.method === "POST" ? body : undefined })
          .then(async (r) => { this.status = r.status; this.responseText = await r.text(); this.onload(); }, () => this.onerror());
      }
    } });
    p.tick();
  };
  const out = path.join(dir, "shot.png");

  await test("tool: saves the picture byte for byte and removes adb reverse", async () => {
    const done = run(["--out", out]);
    phone(await port(), PNG);
    const r = await done;
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /1x1/);
    assert.deepEqual(readFileSync(out), PNG);
    assert.match(readFileSync(log, "utf8"), /-s S1 reverse --remove tcp:18765/);
    rmSync(out);
  });
  await test("tool: cut-off picture, failed capture and wrong id are errors, no file", async () => {
    for (const [blob, msg] of [[PNG.subarray(0, 60), /complete PNG/], [null, /couldn't take/]]) {
      const done = run(["--out", out]);
      phone(await port(), blob);
      const r = await done;
      assert.equal(r.code, 1);
      assert.match(r.out, msg);
    }
    const done = run(["--out", out, "--timeout", "1"]);
    const res = await fetch(`http://127.0.0.1:${await port()}/shot?id=ff`, { method: "POST", body: PNG });
    assert.equal(res.status, 409);
    assert.equal((await done).code, 1);
    assert.ok(!existsSync(out));
  });
  await test("tool: no phone, no answer, several phones", async () => {
    assert.match((await run(["--out", out], { FAKE_DEVICES: "" })).out, /no phone connected/);
    assert.match((await run(["--out", out], { FAKE_DEVICES: "S1\\tdevice\\nS2\\tdevice" })).out, /--serial: S1, S2/);
    assert.match((await run(["--out", out, "--timeout", "0.5"])).out, /didn't ask for a command/);
  });
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log(`test_adb_screenshot: ${n} tests passed`);
process.exit(0);
