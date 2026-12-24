// test_emoji.mjs — multi-tap and search helpers of the emoji search page
// (app/js/keypad_emoji.js, EmojiPanel) against app/js/emoji_data.js.
// Run: node tools/test_emoji.mjs
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ctx = { window: {} };
ctx.window.window = ctx.window;
vm.createContext(ctx);
for (const f of ["app/js/keypad_emoji.js", "app/js/emoji_data.js"]) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: f });
}
const { EmojiPanel, EMOJI_DATA } = ctx.window;

let failed = 0, passed = 0;
function eq(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) passed++;
  else { failed++; console.log(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}
function ok(name, cond, detail) {
  if (cond) passed++;
  else { failed++; console.log(`FAIL ${name}${detail ? ": " + detail : ""}`); }
}

// ---- Multitap ----
let t = 0;
const mt = new EmojiPanel.Multitap(() => t);
const tap = (k, dt = 200) => { t += dt; mt.press(k); };
tap("4"); tap("4"); eq("44 -> h", mt.text, "h");
tap("3", 1500); tap("3"); eq("then 33 -> he", mt.text, "he");
tap("2", 1500); eq("then 2 -> hea", mt.text, "hea");
tap("7", 1500); tap("7"); tap("7"); eq("777 -> r", mt.text, "hear");
tap("8", 1500); eq("8 -> t", mt.text, "heart");
ok("pending right after a tap", mt.pending());
t += 1500; ok("not pending after the window", !mt.pending());
tap("2"); tap("2", 1100); eq("same key after timeout = new letter", mt.text, "heartaa");
mt.backspace(); mt.backspace(); eq("backspace x2", mt.text, "heart");
tap("0", 1500); eq("0 -> space", mt.text, "heart ");
tap("2", 1500); tap("2"); tap("2"); tap("2"); eq("2222 -> digit 2", mt.text, "heart 2");
tap("2"); eq("2 wraps to a", mt.text, "heart a");
eq("* is not a typing key", mt.press("*"), false);
mt.clear(); eq("clear", mt.text, "");
ok("backspace on empty returns false", mt.backspace() === false);

// ---- data ----
ok("data loaded", Array.isArray(EMOJI_DATA) && EMOJI_DATA.length > 1500, String(EMOJI_DATA && EMOJI_DATA.length));
const skin = /[\u{1F3FB}-\u{1F3FF}]/u;
ok("no skin-tone variants", !EMOJI_DATA.some((d) => skin.test(d[0])));
ok("every entry has a name", EMOJI_DATA.every((d) => typeof d[1] === "string" && d[1].length > 0));
ok("no duplicate emoji", new Set(EMOJI_DATA.map((d) => d[0])).size === EMOJI_DATA.length);

// ---- search ----
const idx = EmojiPanel.buildIndex(EMOJI_DATA);
const s = (q) => EmojiPanel.search(idx, q);
eq("empty query = everything", s("").length, EMOJI_DATA.length);
eq("spaces only = everything", s("   ").length, EMOJI_DATA.length);
ok("'heart' finds red heart", s("heart").includes("❤️"));
ok("'heart' puts a name-match first", /heart/.test(EMOJI_DATA.find((d) => d[0] === s("heart")[0])[1]));
ok("prefix: 'hea' finds red heart", s("hea").includes("❤️"));
ok("'pizza' first result is pizza", s("pizza")[0] === "🍕");
ok("'thumbs up' finds 👍", s("thumbs up").includes("👍"));
ok("two words narrow results", s("cat face").length < s("cat").length);
ok("keyword match: 'laugh' finds 😂", s("laugh").includes("😂"));
ok("flags by country: 'canada' finds 🇨🇦", s("canada").includes("🇨🇦"));
eq("no match", s("qqqzzz"), []);
ok("case-insensitive", s("PIZZA")[0] === "🍕");
ok("Emoji 13.0 included: 'smiling face with tear' finds 🥲", s("smiling face with tear").includes("🥲"));
ok("Emoji 14 not included: no 🫠", !EMOJI_DATA.some((d) => d[0] === "🫠"));

// ---- shortcuts ----
const S = EmojiPanel.Shortcuts;
const mem = (init) => { const m = new Map(init); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };
eq("defaults when nothing saved", S.load(mem()), S.DEFAULTS);
eq("defaults when saved value is junk", S.load(mem([[S.KEY, "{oops"]])), S.DEFAULTS);
eq("defaults when saved value isn't a string list", S.load(mem([[S.KEY, "[1,2]"]])), S.DEFAULTS);
eq("an empty saved list stays empty", S.load(mem([[S.KEY, "[]"]])), []);
eq("parse: one per line, blank lines dropped, text kept", S.parse("a b \r\n\n  \nc"), ["a b ", "c"]);
const st = mem(); S.save(st, ["x", "y"]); eq("save then load", S.load(st), ["x", "y"]);
let threw = false; try { S.save(st, new Array(13).fill("z")); } catch (e) { threw = true; }
ok("more than 12 is refused", threw);
eq("format round-trips", S.parse(S.format(S.DEFAULTS)), S.DEFAULTS);
eq("label drops javascript:", S.label("javascript:document.write(name)"), "document.write(name)");
eq("label drops http://", S.label("http://127.0.0.1:8088/"), "127.0.0.1:8088/");

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
