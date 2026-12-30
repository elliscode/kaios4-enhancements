// test_tclkeys.mjs: media/tclkeys_system.js (star key, Messages key, Up) with a
// stubbed System app: the "screenshot" action, and that nothing else changed
// around it. Run: node tools/test_tclkeys.mjs
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const SRC = readFileSync(new URL("../media/tclkeys_system.js", import.meta.url), "utf8");

function load(settings) {
  const events = [], launched = [];
  let flash = 0;
  const window = {
    AppsManager: { launch: (u) => launched.push(u) },
    dispatchEvent: (e) => { events.push(e.type); return true; },
  };
  const manager = { get flashlightEnabled() { return false; }, set flashlightEnabled(v) { flash++; } };
  vm.runInNewContext(SRC, {
    window, document: {},
    navigator: { b2g: { getFlashlightManager: () => Promise.resolve(manager) } },
    Service: { currentApp: null, request() {} },
    CustomEvent: class { constructor(type) { this.type = type; } },
    SettingsObserver: { observe: (n, def, cb) => cb(n in settings ? settings[n] : def) },
  });
  return { key: window.__tclKey, events, launched, flash: () => flash };
}
// In a call or locked: stock doesn't let a key open an app.
const busy = { shouldLaunchApp: () => false };
const idle = { shouldLaunchApp: () => true };

for (const [which, setting] of [["fav", "favkey.action.press"], ["sms", "smskey.action.press"]]) {
  const s = load({ [setting]: "screenshot" });
  assert.equal(s.key(which, busy), true, which + " taken, during a call too");
  assert.deepEqual(s.events, ["screenshot"]);
  assert.equal(s.key(which === "fav" ? "sms" : "fav", idle), false, "the other key stays stock");
}
{ // Not offered on the home screen's Up: a stray value means stock.
  const s = load({ "homekey.action.up": "screenshot" });
  assert.equal(s.key("up"), false);
  assert.deepEqual(s.events, []);
}
{
  const url = "http://camera.localhost/manifest.webmanifest";
  const s = load({ "favkey.action.press": "app:" + url, "smskey.action.press": "flashlight" });
  assert.equal(s.key("fav", busy), true);
  assert.deepEqual(s.launched, []);
  s.key("fav", idle);
  assert.deepEqual(s.launched, [url]);
  s.key("sms", busy);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(s.flash(), 1);
  assert.deepEqual(s.events, []);
}
console.log("test_tclkeys: all passed");
