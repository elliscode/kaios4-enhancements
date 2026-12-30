// test_helpkey_config.mjs: runs app/js/helpkey_config.js (Keys and Phone tabs)
// against the ids in app/config.html and this phone's app/js/device_info.js,
// with a stubbed DOM and settings service. Run: node tools/test_helpkey_config.mjs
//
// The KaiOS 3 repo has the full version of this test for its three phones. This
// one covers what differs on the TCL Flip 4 5G: the star key, Messages key and
// home right soft key (patched System app / Launcher, tools/build_apps.py), and
// the stock-setting sections (side menu, browser start page, message sent sound,
// notification tone, startup carrier setup).
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const HTML = read("app/config.html");
const SRC = read("app/js/helpkey_config.js");
const DEV = read("app/js/device_info.js");
const settle = () => new Promise((r) => setTimeout(r, 5));
const m = (h) => `http://${h}.localhost/manifest.webmanifest`;
const SIDE = "home.customization.sidemenu";
const STOCK = [m("whatsapp"), m("facebook"), m("youtube"), "http://cached.localhost/maps/manifest.webmanifest", m("assistant")];

async function page(store, extra = {}) {
  const els = {};
  for (const [, id] of HTML.matchAll(/id="([^"]+)"/g)) {
    assert.ok(!els[id], "duplicate id " + id);
    els[id] = {
      options: [], value: "", textContent: "", listeners: {}, style: {}, parentNode: { style: {} },
      addEventListener(e, f) { this.listeners[e] = f; },
      appendChild(c) { this.options.push(c); },
      removeChild() { this.options.shift(); },
      get firstChild() { return this.options[0]; },
    };
  }
  const writes = [];
  const window = {
    libSession: { initService: async () => {} },
    SettingsObserver: {
      init() {},
      getValue: async (n) => store[n],
      setValue: async (l) => { l.forEach((x) => { writes.push(x.name); store[x.name] = JSON.parse(JSON.stringify(x.value)); }); },
    },
    ...extra,
  };
  vm.runInNewContext(DEV + SRC, {
    window, setTimeout: () => 0, clearTimeout() {},
    document: { getElementById: (i) => els[i] || null, createElement: () => ({}), querySelector: () => null },
  });
  await settle();
  const slots = () => [1, 2, 3, 4, 5].map((i) => els["sm-" + i].value);
  const click = async (id) => { els[id].listeners.click(); await settle(); };
  return { els, window, slots, click, writes, status: (p) => els[p + "-status"].textContent };
}

let n = 0;
async function test(name, fn) { try { await fn(); } catch (e) { console.error("FAIL: " + name); throw e; } n++; }

await test("keys this phone doesn't have (or not ported) are hidden", async () => {
  const p = await page({});
  for (const id of ["hk-section", "ok-section", "xl-section"]) {
    assert.equal(p.els[id].style.display, "none", id);
  }
  // ...and never write their settings.
  for (const id of ["hk-save", "ok-save"]) assert.equal(p.els[id].listeners.click, undefined, id);
});

await test("home screen arrows: per-key options, stock names, save", async () => {
  const store = { "helpkey.apps": JSON.stringify([{ name: "Camera", manifestUrl: m("camera") }]) };
  const p = await page(store);
  assert.notEqual(p.els["ak-section"].style.display, "none");
  assert.match(p.els["ak-hint"].textContent, /Up needs the patched System app/);
  assert.match(p.els["ak-right-label"].textContent, /\(stock: Camera\)/);
  const vals = (id) => p.els[id].options.map((o) => o.value);
  // Flashlight only on Up (System app); side menu and Instant settings only on
  // Down / Left / Right (Up is Instant settings already).
  assert.ok(vals("ak-up").includes("flashlight"));
  assert.ok(!vals("ak-up").includes("sidemenu"));
  for (const k of ["down", "left", "right"]) {
    assert.ok(vals("ak-" + k).includes("sidemenu"), k);
    assert.ok(!vals("ak-" + k).includes("flashlight"), k);
  }
  assert.ok(!vals("ak-up").includes("quicksettings"));
  for (const k of ["down", "left", "right"]) assert.ok(vals("ak-" + k).includes("quicksettings"), k);
  p.els["ak-down"].value = "app:" + m("camera");
  p.els["ak-up"].value = "flashlight";
  await p.click("ak-save");
  assert.equal(store["homekey.action.down"], "app:" + m("camera"));
  assert.equal(store["homekey.action.up"], "flashlight");
  assert.equal(store["homekey.action.left"], "default");
});

await test("star key, Messages key and right soft key: shown, options, save", async () => {
  const store = { "helpkey.apps": JSON.stringify([{ name: "Camera", manifestUrl: m("camera") }]) };
  let p = await page(store);
  for (const id of ["fk-section", "mk-section", "sr-section"]) assert.notEqual(p.els[id].style.display, "none", id);
  assert.equal(p.els["fk-title"].textContent, "Star key");
  const vals = (id) => p.els[id].options.map((o) => o.value);
  // Flashlight once on the System keys, never on the Launcher's soft key.
  assert.equal(vals("fk-press").filter((v) => v === "flashlight").length, 1);
  assert.equal(vals("mk-press").filter((v) => v === "flashlight").length, 1);
  assert.ok(!vals("sr-softright").includes("flashlight"));
  assert.ok(vals("sr-softright").includes("app:" + m("camera")));
  p.els["sr-softright"].value = "app:" + m("camera");
  await p.click("sr-save");
  assert.equal(store["homekey.action.softright"], "app:" + m("camera"));
  assert.match(p.status("sr"), /patched home screen/);
  p.els["fk-press"].value = "flashlight";
  await p.click("fk-save");
  p.els["mk-press"].value = "none";
  await p.click("mk-save");
  assert.equal(store["favkey.action.press"], "flashlight");
  assert.equal(store["smskey.action.press"], "none");
  assert.match(p.status("mk"), /patched System app/);
  p = await page(store);
  assert.equal(p.els["sr-softright"].value, "app:" + m("camera"));
  assert.equal(p.els["mk-press"].value, "none");
});

await test("screenshot: star and Messages keys only", async () => {
  const store = { "favkey.action.press": "screenshot" };
  const p = await page(store);
  const has = (id) => p.els[id].options.some((o) => o.value === "screenshot");
  for (const id of ["fk-press", "mk-press"]) assert.ok(has(id), id);
  for (const id of ["ak-up", "ak-down", "ak-left", "ak-right", "sr-softright"]) assert.ok(!has(id), id);
  assert.equal(p.els["fk-press"].value, "screenshot");
  p.els["mk-press"].value = "screenshot";
  await p.click("mk-save");
  assert.equal(store["smskey.action.press"], "screenshot");
});

await test("dialer cooldown follows the 123 cooldown", async () => {
  const DIAL = "dialer.debounce.cooldown";
  // Nothing saved in the keyboard yet: nothing written.
  let store = {};
  let p = await page(store, { DebounceConfig: { readLocal: () => false, values: { COOLDOWN_123: 99 } } });
  assert.ok(!(DIAL in store));
  // Saved before this existed: written when the page connects, once.
  const cfg = { DebounceConfig: { readLocal: () => true, values: { enabled: true, COOLDOWN_123: 130 } } };
  p = await page(store, cfg);
  assert.strictEqual(store[DIAL], 130);
  p = await page(store, cfg);
  assert.ok(!p.writes.includes(DIAL), "unchanged: not written again");
  // On Save (config.js), and 0 when the debounce is off.
  assert.equal(await p.window.__syncDialCooldown({ enabled: true, COOLDOWN_123: 200 }), 200);
  assert.strictEqual(store[DIAL], 200);
  assert.equal(await p.window.__syncDialCooldown({ enabled: false, COOLDOWN_123: 200 }), 0);
  assert.strictEqual(store[DIAL], 0);
});

await test("side menu: the TCL's stock list, and a saved list loads again", async () => {
  const store = {};
  let p = await page(store);
  assert.deepEqual(p.slots(), STOCK);
  assert.match(p.status("sm"), /stock list/);
  p.els["sm-5"].value = m("search");
  await p.click("sm-save");
  assert.equal(p.status("sm"), "Saved. Reboot the phone to see it.");
  assert.deepEqual(store[SIDE].map((a) => a.manifestUrl), [...STOCK.slice(0, 4), m("search")]);
  p = await page(store);
  assert.deepEqual(p.slots(), [...STOCK.slice(0, 4), m("search")]);
});

await test("browser start page, sent sound and notification tone write their stock settings", async () => {
  const store = {};
  const p = await page(store);
  p.els["ms-sound"].value = "off";
  await p.click("ms-save");
  assert.strictEqual(store["message.sent-sound.enabled"], false);
  await p.click("nt-silent");
  assert.equal(store["notification.ringtone"], "http://keyboard.localhost/sounds/silent.ogg");
  assert.equal(store["notification.ringtone.id"], "none:none");
  assert.match(p.status("nt"), /^Saved/);
  assert.ok(p.els["bh-save"].listeners.click, "browser start page has a Save");
});

await test("startup carrier setup: shown, reads unset as on, saves false", async () => {
  const store = {};
  let p = await page(store);
  assert.notEqual(p.els["cs-section"].style.display, "none");
  assert.equal(p.els["cs-enabled"].value, "on");
  p.els["cs-enabled"].value = "off";
  await p.click("cs-save");
  assert.strictEqual(store["sim.base.customization.enabled"], false);
  assert.equal(p.status("cs"), "Saved. Applies at the next start.");
  p = await page(store);
  assert.equal(p.els["cs-enabled"].value, "off");
  p.els["cs-enabled"].value = "on";
  await p.click("cs-save");
  assert.strictEqual(store["sim.base.customization.enabled"], true);
});

console.log(`test_helpkey_config: ${n} tests passed`);
