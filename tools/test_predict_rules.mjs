// test_predict_rules.mjs: runs app/js/predict_rules.js against a fake T9Mode
// whose text-before-cursor copy lags behind, like the stock keyboard's (it is
// updated asynchronously). Run: node tools/test_predict_rules.mjs
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import assert from "node:assert/strict";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DICT = { "8": ["t", "u", "v"], "84": ["th", "ti"], "843": ["the", "tie"], "8436": ["then", "them"] };

function load() {
  const logs = [];
  const ctx = { console: { log: (m) => logs.push(m) }, Date, JSON };
  ctx.window = ctx;
  ctx.DebounceConfig = { values: { debug: true } };
  ctx.PredictConfig = { values: { enabled: true, rules: { "8436": { then: ["and"], them: ["tell"] } } } };
  vm.createContext(ctx);
  // Minimal stand-in for the stock T9Mode: digits compose, _endComposing commits.
  vm.runInContext(`
    function T9Mode() {
      this.isComposing = false; this.digits = ""; this.lastComposingText = null;
      this.candidates = { data: [], current: "" }; this.inputText = { textBeforeCursor: "" };
    }
    T9Mode.prototype.process = function (t, i) {
      if (i >= 48 && i <= 57) {
        this.digits += String.fromCharCode(i);
        this.isComposing = true;
        this.candidates.data = (DICT[this.digits] || []).slice();
      }
      this._render();
      return true;
    };
    T9Mode.prototype._render = function () {
      this.candidates.current = this.candidates.data[0] || "";
      this.lastComposingText = this.candidates.current;
      return true;
    };
    T9Mode.prototype._endComposing = function (i = "", s = null) {
      if (this.isComposing) this.committed = s || (this.candidates.current || "") + i;
      this.isComposing = false; this.digits = ""; this.lastComposingText = null;
    };
  `, Object.assign(ctx, { DICT }));
  for (const f of ["app/js/predict_core.js", "app/js/predict_rules.js"]) {
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: f });
  }
  return { t9: vm.runInContext("new T9Mode()", ctx), logs };
}
const type = (t9, digits) => { for (const d of digits) t9.process(0, d.charCodeAt(0)); return t9.candidates.data[0]; };
// "tell" + space was just committed; the text copy may or may not show it yet.
function commitTell(t9) {
  t9.isComposing = true; t9.candidates.current = "tell"; t9._endComposing(" ");
}

let n = 0;
function test(name, fn) { try { fn(); n++; } catch (e) { console.error("FAIL: " + name); throw e; } }

test("fresh text: the rule applies", () => {
  const { t9 } = load();
  commitTell(t9);
  t9.inputText.textBeforeCursor = "Then tell ";
  assert.equal(type(t9, "8436"), "them");
});

test("stale text, fast key: the last committed word fills in", () => {
  const { t9, logs } = load();
  t9.inputText.textBeforeCursor = "Then ";
  commitTell(t9);
  assert.equal(type(t9, "8436"), "them");
  assert.ok(logs.some((l) => /prev from last commit prev=Then tell/.test(l)));
});

test("stale text on the first key, caught up later: prev is re-read", () => {
  const { t9, logs } = load();
  t9.inputText.textBeforeCursor = "Then ";
  t9.process(0, 56);                                   // "8", no last commit known
  t9.inputText.textBeforeCursor = "Then tell T";       // the copy catches up, composition included
  assert.equal(type(t9, "436"), "them");
  assert.ok(logs.some((l) => /prev updated digits=84 prev=Then tell \(was Then\)/.test(l)));
});

test("an older composition in the text isn't a previous word (seen on the BLU)", () => {
  const { t9, logs } = load();
  commitTell(t9);
  t9.inputText.textBeforeCursor = "Then tell ";
  t9.process(0, 56);
  t9.inputText.textBeforeCursor = "Then tell to";       // lagging, from an earlier key
  assert.equal(type(t9, "436"), "them");
  assert.deepEqual([...t9.__prPrev], ["tell", "Then"]);
  assert.ok(!logs.some((l) => /prev from last commit|prev updated/.test(l)));
});

test("an old commit is ignored; Backspace and arrows clear it", () => {
  let { t9 } = load();
  t9.inputText.textBeforeCursor = "Then ";
  commitTell(t9);
  t9.__prLastCommit.at -= 2000;
  assert.equal(type(t9, "8436"), "then");

  ({ t9 } = load());
  t9.inputText.textBeforeCursor = "Then ";
  commitTell(t9);
  t9.process(0, 8);                                    // Backspace into the committed text
  assert.equal(t9.__prLastCommit, null);

  ({ t9 } = load());
  commitTell(t9);
  t9.process(0, 37);                                   // an arrow key: the cursor moved
  assert.equal(t9.__prLastCommit, null);
});

test("a committed sentence end leaves no word to fill in", () => {
  const { t9 } = load();
  t9.inputText.textBeforeCursor = "Then ";
  t9.isComposing = true; t9.candidates.current = "."; t9._endComposing(" ");
  assert.equal(t9.__prLastCommit.word, null);
  assert.equal(type(t9, "8436"), "then");
});

console.log(`test_predict_rules: ${n} tests passed`);
