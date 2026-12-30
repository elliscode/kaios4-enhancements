// Tests for media/dial_debounce.js (the dialer's same-key cooldown) and for
// the built Launcher that carries it. Run: node tools/test_dial_debounce.mjs
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import vm from "node:vm";

const SRC = readFileSync(new URL("../media/dial_debounce.js", import.meta.url), "utf8");
let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (e) { console.error("FAIL " + name); throw e; }
}

function load({ stored, observe, clock = { t: 0 } } = {}) {
  const logs = [], watchers = [];
  const ctx = {
    console: { log: (m) => logs.push(m) },
    performance: { now: () => clock.t },
    Date,
    SettingsObserver: {
      observe: observe || ((name, def, cb, only) => {
        assert.equal(name, "dialer.debounce.cooldown");
        assert.equal(only, false);
        watchers.push(cb);
        cb(stored === undefined ? def : stored);
      }),
    },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  return { bounce: ctx.window.__dialBounce, logs, clock, set: (v) => watchers.forEach((f) => f(v)) };
}

await test("bounces of one key are dropped, a real press and other keys are kept", () => {
  const d = load();
  assert.equal(d.bounce("6", 1000), false);
  for (const t of [1040, 1090, 1124]) assert.equal(d.bounce("6", t), true);
  assert.equal(d.bounce("5", 1050), false); // another key: never blocked
  assert.equal(d.bounce("6", 1300), false); // a real second press
  assert.equal(d.bounce("6", 1425), false); // exactly the cooldown: kept
  assert.ok(d.logs.includes("[ldebounce] drop 6 40ms"));
});

await test("measured from the last kept press, not the last bounce", () => {
  const d = load();
  d.bounce("3", 0);
  assert.equal(d.bounce("3", 100), true);
  assert.equal(d.bounce("3", 200), false); // 200 after the kept one, 100 after the bounce
});

await test("first digit from the home screen (no event): bounces queued before it are dropped", () => {
  const d = load({ clock: { t: 5000 } });
  assert.equal(d.bounce("6", undefined), false); // sendFirstChar: performance.now()
  assert.equal(d.bounce("6", 4960), true);       // bounce queued before it: -40 ms
  assert.equal(d.bounce("6", 5050), true);       // bounce after it
  assert.equal(d.bounce("6", 5400), false);
});

await test("clocks that don't agree (gap below -1 s) keep the press", () => {
  const d = load({ clock: { t: 10 } });
  d.bounce("6", 900000);
  assert.equal(d.bounce("6", undefined), false);
});

await test("setting: number, string, 0 = off, junk = 125, live changes", () => {
  let d = load({ stored: 300 });
  d.bounce("1", 0);
  assert.equal(d.bounce("1", 250), true);
  d = load({ stored: "60" });
  d.bounce("1", 0);
  assert.equal(d.bounce("1", 70), false);
  d = load({ stored: 0 });
  d.bounce("1", 0);
  assert.equal(d.bounce("1", 1), false);
  for (const junk of ["abc", -5, 5000, null]) {
    d = load({ stored: junk });
    d.bounce("1", 0);
    assert.equal(d.bounce("1", 124), true, String(junk));
    assert.equal(d.bounce("1", 125), false, String(junk));
  }
  d = load({ stored: 125 });
  d.set(0);
  d.bounce("9", 0);
  assert.equal(d.bounce("9", 10), false);
  assert.ok(d.logs.includes("[ldebounce] cooldown 0 ms"));
});

await test("never throws: no SettingsObserver, a throwing one", () => {
  const ctx = { console, performance: { now: () => 0 } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  ctx.window.__dialBounce("1", 0);
  assert.equal(ctx.window.__dialBounce("1", 50), true); // default 125 ms
  const d = load({ observe() { throw new Error("boom"); } }); // falls back to 125 ms
  assert.equal(d.bounce("1", 0), false);
  assert.equal(d.bounce("1", 50), true);
  assert.equal(d.bounce("1", 125), false);
});

// The built Launcher: the edit is in DialerInput.onKeyDown, before the key is
// inserted, and the bundle still parses.
const BUILDS = { "tcl-flip-4": "build/launcher" };
for (const [device, dir] of Object.entries(BUILDS)) {
  const zip = new URL("../" + dir + "/application.zip", import.meta.url).pathname;
  if (!existsSync(zip)) { console.log("skip " + device + ": no " + dir); continue; }
  await test(device + " launcher: dialer edit in place, bundle parses", () => {
    const js = execFileSync("unzip", ["-p", zip, "dist/app.bundle.js"], { encoding: "utf8", maxBuffer: 64 << 20 });
    assert.ok(js.includes("window.__dialBounce = function"), "script prepended");
    const call = "window.__dialBounce&&window.__dialBounce(n,e.timeStamp)){e.preventDefault&&e.preventDefault();break}";
    assert.equal(js.split(call).length, 2, "edit once");
    const at = js.indexOf(call);
    const insert = js.indexOf("this.insertKeyAtCaret(n)", at);
    assert.ok(insert > at && insert - at < 2000, "before the key is inserted");
    assert.ok(js.lastIndexOf('{key:"onKeyDown"', at) > js.lastIndexOf("{key:\"onKeyUp\"", at), "inside onKeyDown");
    new vm.Script(js); // syntax only
  });
}

console.log("test_dial_debounce: " + passed + " tests passed");
