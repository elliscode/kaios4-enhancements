// test_predict.mjs — plain-Node tests for app/js/predict_core.js.
// Run: node tools/test_predict.mjs
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const Core = require(join(ROOT, "app/js/predict_core.js"));
const { reorder, validate, prevWordFromText, prevWordsFromText, compile, DEFAULTS,
  committedTextBefore, mergeLastCommit } = Core;
// Fixed rule set for the reorder tests (the original built-in defaults), so
// changing DEFAULTS doesn't change what these tests check.
const R = {
  "4":    { "first": "I" },
  "463":  { "first": "god" },
  "9255": { "first": "y'all" },
  "43": {
    "he": ["said", "when", "because", "then", "think", "hope", "until", "and", "but"],
    "if": ["even", "as", "see", "what", "only", "check", "ask", "wonder", "matter"]
  },
  "46": {
    "I'm": ["^", "and", "but", "because", "think", "guess", "hope", "now"],
    "go":  ["to", "let's", "lets", "can", "will", "should", "gotta", "wanna", "must", "i'll", "could"],
    "in":  ["come", "get", "is", "was", "be", "log", "sign", "check", "live", "put", "plug", "all", "back"]
  },
  "4663": {
    "home": ["headed", "heading", "head", "going", "went", "back", "at", "get", "got", "getting", "come", "came", "coming", "walking", "walked", "driving", "drove", "way"],
    "good": ["very", "so", "pretty", "a", "looks", "feel", "feels", "is", "too"]
  },
  "66": {
    "no": ["^", "oh", "say", "said", "says", "there's", "theres", "have", "had", "has", "got", "with", "means", "yes", "or", "absolutely", "definitely", "almost", "no"],
    "on": ["come", "hold", "turn", "turned", "put", "going", "based", "depends", "rely", "count", "log", "logged", "sign", "keep", "go", "goes", "went", "right", "click", "tap", "sit", "work", "working", "focus", "agree", "comment", "catch", "move", "moving", "carry", "and", "so", "early", "later", "out", "back", "it's", "its", "still"]
  },
  "363": {
    "D&D": ["play", "playing", "played", "plays", "our", "run", "running", "ran", "dm", "dming", "love", "about", "weekly", "some", "more", "tonight's"]
  },
  "64448": {
    "might": ["i", "you", "we", "they", "he", "she", "it", "that", "this", "which", "who", "there", "and"],
    "night": ["last", "good", "every", "all", "one", "the", "a", "at", "late", "tomorrow", "date", "movie", "game", "friday", "saturday", "sunday", "monday", "tuesday", "wednesday", "thursday"]
  }
};

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log("ok   " + name); }
  catch (e) { failed++; console.log("FAIL " + name + "\n     " + e.message.split("\n").join("\n     ")); }
}
const ro = (list, digits, prev) => reorder(list, digits, prev, R);

// --- reorder ---------------------------------------------------------------
test("4: I first", () => assert.deepEqual(ro(["g", "h", "i"], "4", null), ["I", "g", "h"]));
test("4: no duplicate I/i", () => assert.deepEqual(ro(["g", "h", "i", "I"], "4", "so"), ["I", "g", "h"]));
test("4663 prev headed -> home", () => assert.deepEqual(ro(["good", "home", "gone", "hood"], "4663", "headed"), ["home", "good", "gone", "hood"]));
test("4663 prev very -> good", () => assert.deepEqual(ro(["home", "good", "gone", "hood"], "4663", "very"), ["good", "home", "gone", "hood"]));
// Changed by v2 (B): with no context match the rule's list order applies.
test("4663 prev the -> rule order (home, good)", () => assert.deepEqual(ro(["good", "home", "gone", "hood"], "4663", "the"), ["home", "good", "gone", "hood"]));
test("4663 prev the, already in rule order -> same array", () => {
  const list = ["home", "good", "gone", "hood"];
  assert.equal(ro(list, "4663", "the"), list);
});
test("463 -> god", () => assert.deepEqual(ro(["hoe", "god", "ice"], "463", null), ["god", "hoe", "ice"]));
test("9255 -> y'all inserted", () => assert.deepEqual(ro(["walk", "wall"], "9255", "a"), ["y'all", "walk", "wall"]));
test("46 no prev (^) -> I'm inserted, then rule order", () => assert.deepEqual(ro(["in", "go", "im"], "46", null), ["I'm", "go", "in", "im"]));
test("46 no prev (^) -> I'm moved, TouchPal i'm deduped", () => assert.deepEqual(ro(["in", "i'm", "go"], "46", "^"), ["I'm", "go", "in"]));
test("46 prev to -> go", () => assert.deepEqual(ro(["in", "go", "im"], "46", "to"), ["go", "I'm", "in", "im"]));
test("46 prev come -> in", () => assert.deepEqual(ro(["go", "in", "im"], "46", "come"), ["in", "I'm", "go", "im"]));
test("46 prev the -> rule order", () => assert.deepEqual(ro(["in", "go"], "46", "the"), ["I'm", "go", "in"]));
test("43 prev said -> he", () => assert.deepEqual(ro(["if", "he", "id"], "43", "said"), ["he", "if", "id"]));
test("43 prev even -> if", () => assert.deepEqual(ro(["he", "if", "id"], "43", "even"), ["if", "he", "id"]));
test("363 prev play -> D&D", () => assert.deepEqual(ro(["end", "doe"], "363", "play"), ["D&D", "end", "doe"]));
test("363 prev the -> D&D still shown first", () => assert.deepEqual(ro(["end", "doe"], "363", "the"), ["D&D", "end", "doe"]));
test("66 start (^) -> no", () => assert.deepEqual(ro(["on", "no", "mo"], "66", null), ["no", "on", "mo"]));
test("66 prev there's -> no", () => assert.deepEqual(ro(["on", "no"], "66", "there's"), ["no", "on"]));
test("66 prev come -> on", () => assert.deepEqual(ro(["no", "on"], "66", "come"), ["on", "no"]));
test("64448 prev I (capital) -> might", () => assert.deepEqual(ro(["night", "might"], "64448", "I"), ["might", "night"]));
test("64448 prev last -> night", () => assert.deepEqual(ro(["might", "night"], "64448", "last"), ["night", "might"]));
test("no rule -> same array", () => { const l = ["in", "go"]; assert.equal(ro(l, "4466", "x"), l); assert.deepEqual(l, ["in", "go"]); });
test("input is never mutated", () => { const l = ["g", "h", "i"]; ro(l, "4", null); assert.deepEqual(l, ["g", "h", "i"]); });
test("idempotent (arrow keys re-run it)", () => {
  for (const [list, d, p] of [[["g", "h", "i", "I"], "4", null], [["good", "home"], "4663", "headed"], [["walk"], "9255", null], [["end"], "363", "play"], [["in", "go"], "46", null]]) {
    const once = ro(list, d, p);
    const twice = ro(once, d, p);
    assert.deepEqual(twice, once, d);
    assert.equal(twice, once, d + " (already ordered -> same array)");
  }
});
test("first beats context rules", () => {
  const rules = { "46": { first: "go", "in": ["come"] } };
  assert.deepEqual(reorder(["in", "go"], "46", "come", rules), ["go", "in"]);
});
test("several matches, same length -> rule order", () => {
  const rules = { "46": { "go": ["x"], "in": ["x"] } };
  assert.deepEqual(reorder(["in", "go"], "46", "x", rules), ["go", "in"]);
});
test("lowercase rule word keeps TouchPal casing", () => {
  assert.deepEqual(reorder(["hoe", "God"], "463", null, R), ["God", "hoe"]);
});
test("prev word punctuation / curly apostrophe", () => {
  assert.deepEqual(ro(["on", "no"], "66", "There’s"), ["no", "on"]);
  assert.deepEqual(ro(["no", "on"], "66", "\"come,"), ["on", "no"]);
});

// --- v2: phrases, rule words always shown, multi-match ---------------------
const P733 = { "733": { see: ["to", "need"], pee: ["had to", "go"] } };
test("733 prev 'I had to' (array) -> pee", () => assert.equal(reorder(["see", "pee"], "733", ["to", "had", "I"], P733)[0], "pee"));
test("733 prev 'I need to' (array) -> see", () => assert.equal(reorder(["pee", "see"], "733", ["to", "need", "I"], P733)[0], "see"));
test("733 prev string 'had to' -> pee", () => assert.deepEqual(reorder(["see", "pee"], "733", "had to", P733), ["pee", "see"]));
test("733 prev string 'to' -> see", () => assert.deepEqual(reorder(["pee", "see"], "733", "to", P733), ["see", "pee"]));
test("733 prev ['to'] only -> see (short history)", () => assert.deepEqual(reorder(["pee", "see"], "733", ["to"], P733), ["see", "pee"]));
test("733 phrase from text 'Done. Had to ' -> pee", () =>
  assert.equal(reorder(["see", "pee"], "733", prevWordsFromText("Done. Had to "), P733)[0], "pee"));
test("phrase entry is normalized (case, spaces, curly quote)", () => {
  const r = { "733": { see: ["x"], pee: ["  Had   To, "] } };
  assert.deepEqual(reorder(["see", "pee"], "733", ["to", "had"], r), ["pee", "see"]);
  const q = { "733": { see: ["x"], pee: ["there’s"] } };
  assert.deepEqual(reorder(["see", "pee"], "733", ["there's"], q), ["pee", "see"]);
});

const M = { "6333673": { Medford: ["in", "to"], offense: ["on", "no"] } };
test("6333673 prev Evesboro -> Medford inserted, list order", () =>
  assert.deepEqual(reorder(["offense", "nope"], "6333673", "Evesboro", M), ["Medford", "offense", "nope"]));
test("6333673 prev on -> offense, Medford", () =>
  assert.deepEqual(reorder(["offense", "nope"], "6333673", "on", M), ["offense", "Medford", "nope"]));
test("6333673 no prev, no ^ entries -> list order", () => {
  assert.deepEqual(reorder(["offense", "nope"], "6333673", null, M), ["Medford", "offense", "nope"]);
  assert.deepEqual(reorder(["offense", "nope"], "6333673", [], M), ["Medford", "offense", "nope"]);
});

const C227 = { "227": { car: ["sports", "my"], bar: ["sports", "at the"], cap: ["no"], abs: ["x"], BBQ: ["x"], CBS: ["x"] } };
const tp227 = ["bar", "cap", "car", "abs", "acs"];
test("227 prev sports -> car, bar, then the rest in order", () =>
  assert.deepEqual(reorder(tp227, "227", "sports", C227), ["car", "bar", "cap", "abs", "BBQ", "CBS", "acs"]));
test("227 prev no -> cap first, then rule order", () =>
  assert.deepEqual(reorder(tp227, "227", "no", C227), ["cap", "car", "bar", "abs", "BBQ", "CBS", "acs"]));
test("227 prev 'at the' -> bar (k=2) first", () =>
  assert.deepEqual(reorder(tp227, "227", ["the", "at"], C227).slice(0, 3), ["bar", "car", "cap"]));
test("longest match beats rule order", () => {
  const r = { "227": { car: ["the"], bar: ["at the"] } };
  assert.deepEqual(reorder(["car", "bar"], "227", "at the", r), ["bar", "car"]);
  assert.deepEqual(reorder(["car", "bar"], "227", "the", r), ["car", "bar"]);
});
test("^: [] and null both match ^", () => {
  const r = { "66": { on: ["come"], no: ["^"] } };
  assert.deepEqual(reorder(["on", "no"], "66", [], r), ["no", "on"]);
  assert.deepEqual(reorder(["on", "no"], "66", null, r), ["no", "on"]);
  assert.deepEqual(reorder(["on", "no"], "66", "^", r), ["no", "on"]);
  assert.deepEqual(reorder(["no", "on"], "66", "x", r), ["on", "no"]);
});
test("first still beats context matches", () => {
  const r = { "227": { first: "abs", car: ["sports"] } };
  assert.deepEqual(reorder(["car", "abs"], "227", "sports", r), ["abs", "car"]);
});
test("insertion and casing", () => {
  assert.deepEqual(reorder(["end"], "363", "play", R), ["D&D", "end"]);
  assert.deepEqual(reorder(["in", "im"], "46", null, R).slice(0, 1), ["I'm"]);
  const r = { "2665": { cool: ["so"], book: ["x"] } };
  assert.deepEqual(reorder(["Cool", "book"], "2665", "so", r), ["Cool", "book"]);
  assert.deepEqual(reorder(["book"], "2665", "so", r), ["cool", "book"]);
});
test("case-insensitive duplicates dropped throughout", () => {
  const r = { "227": { car: ["x"] } };
  assert.deepEqual(reorder(["Bar", "car", "bar", "CAR"], "227", "y", r), ["car", "Bar"]);
});
test("v2 idempotent / same array when unchanged", () => {
  const cases = [
    [["see", "pee"], "733", ["to", "had", "I"], P733], [["pee", "see"], "733", "to", P733],
    [["offense", "nope"], "6333673", "Evesboro", M], [["offense", "nope"], "6333673", "on", M],
    [tp227, "227", "sports", C227], [tp227, "227", "no", C227], [tp227, "227", ["the", "at"], C227],
  ];
  for (const [list, d, p, rules] of cases) {
    const once = reorder(list, d, p, rules);
    const twice = reorder(once, d, p, rules);
    assert.deepEqual(twice, once, d);
    assert.equal(twice, once, d + " (already ordered -> same array)");
  }
});
test("compile: a new rules object gives new results (no stale cache)", () => {
  const a = { "46": { go: ["x"], in: ["y"] } };
  assert.deepEqual(reorder(["in", "go"], "46", "y", a), ["in", "go"]);
  const b = { "46": { go: ["y"], in: ["x"] } };
  assert.deepEqual(reorder(["in", "go"], "46", "y", b), ["go", "in"]);
  const c = compile(b)["46"];
  assert.deepEqual(c.order, ["go", "in"]);
  assert.deepEqual(c.index["y"], [{ word: "go", k: 1, pos: 0 }]);
  const p = compile(P733)["733"];
  assert.deepEqual(p.index["had to"], [{ word: "pee", k: 2, pos: 1 }]);
});

// --- prevWordFromText ------------------------------------------------------
test("prevWordFromText", () => {
  assert.equal(prevWordFromText(""), null);
  assert.equal(prevWordFromText("headed "), "headed");
  assert.equal(prevWordFromText("I'm headed"), "headed");
  assert.equal(prevWordFromText("there's "), "there's");
  assert.equal(prevWordFromText("Hello, "), "Hello");
  assert.equal(prevWordFromText("Done. "), null);
  assert.equal(prevWordFromText("Really?"), null);
  assert.equal(prevWordFromText("line one\n"), null);
  assert.equal(prevWordFromText("go 123 "), "go");
  assert.equal(prevWordFromText("'quoted' "), "quoted");
});
test("prevWordsFromText", () => {
  assert.deepEqual(prevWordsFromText("I had to "), ["to", "had", "I"]);
  assert.deepEqual(prevWordsFromText("Done. had to "), ["to", "had"]);
  assert.deepEqual(prevWordsFromText("Done. "), []);
  assert.deepEqual(prevWordsFromText(""), []);
  assert.deepEqual(prevWordsFromText("there's "), ["there's"]);
  assert.deepEqual(prevWordsFromText("a, b "), ["b", "a"]);
  assert.deepEqual(prevWordsFromText("one two three four "), ["four", "three", "two"]);
  assert.deepEqual(prevWordsFromText("line one\ngo to "), ["to", "go"]);
  assert.deepEqual(prevWordsFromText("I had to ", 1), ["to"]);
});

// --- validate --------------------------------------------------------------
test("defaults are valid", () => assert.equal(validate(DEFAULTS), null));
test("defaults come from profiles/predict.json", () => {
  assert.ok(Object.keys(DEFAULTS.rules).length > 0, "no default rules: profiles/predict.json didn't load");
  assert.deepEqual(DEFAULTS, require(join(ROOT, "profiles/predict.json")));
});
test("validate rejects bad input with a message", () => {
  const bad = [
    null, [], { rules: [] }, { enabled: "yes", rules: {} },
    { rules: { "4a": { first: "I" } } },
    { rules: { "4": { first: 1 } } },
    { rules: { "4": { first: "" } } },
    { rules: { "4": "I" } },
    { rules: { "4": {} } },
    { rules: { "46": { go: "to" } } },
    { rules: { "46": { go: ["to", 3] } } },
    { rules: { "46": { go: [""] } } },
  ];
  for (const b of bad) {
    const err = validate(b);
    assert.equal(typeof err, "string", JSON.stringify(b));
    assert.ok(err.length > 5);
  }
  assert.equal(validate({ rules: { "46": { "I'm": ["^"] } } }), null);
  assert.equal(validate({ rules: { "733": { pee: ["had to"] } } }), null);
  assert.match(validate({ rules: { "733": { pee: ["a b c d"] } } }), /at most 3 words/);
  assert.match(validate({ rules: { "733": { pee: ["^ had"] } } }), /on its own/);
});

// The text before the cursor is updated asynchronously (race-condition fix).
test("committedTextBefore strips the word being composed", () => {
  assert.equal(committedTextBefore("Then tell th", "th"), "Then tell ");
  assert.equal(committedTextBefore("Then tell Th", "th"), "Then tell ");
  assert.equal(committedTextBefore("Then tell t", "th"), "Then tell ");   // part of it so far
  assert.equal(committedTextBefore("Then ", "th"), "Then ");             // stale: none yet
  assert.equal(committedTextBefore("Then tell to", "tie"), "Then tell ");  // an older composition (seen on the BLU)
  assert.equal(committedTextBefore("abc", ""), "abc");
  assert.equal(committedTextBefore("abc", null), "abc");
  assert.deepEqual(prevWordsFromText(committedTextBefore("Then tell th", "th")), ["tell", "Then"]);
});
test("mergeLastCommit fills in a word the text doesn't have yet", () => {
  assert.deepEqual(mergeLastCommit(["Then"], "tell", "Then "), ["tell", "Then"]);
  const fresh = ["tell", "Then"];
  assert.equal(mergeLastCommit(fresh, "tell", "Then tell "), fresh);
  const capital = ["Tell"];
  assert.equal(mergeLastCommit(capital, "tell", "Tell "), capital);      // case doesn't matter
  const after = [];
  assert.equal(mergeLastCommit(after, "tell", "Done. "), after);         // boundary: no merge
  assert.equal(mergeLastCommit(after, "tell", "Done.\n"), after);
  assert.deepEqual(mergeLastCommit(["c", "b", "a"], "d", "a b c "), ["d", "c", "b"]);   // capped at 3
  assert.equal(mergeLastCommit(fresh, null, ""), fresh);
});
test("stale text + last commit -> the rule applies (Then tell them)", () => {
  const R8436 = { "8436": { then: ["and"], them: ["tell"] } };
  const staleWords = prevWordsFromText(committedTextBefore("Then ", ""));
  assert.equal(reorder(["them", "then"], "8436", staleWords, R8436)[0], "then");   // the bug
  const merged = mergeLastCommit(staleWords, "tell", "Then ");
  assert.equal(reorder(["then", "them"], "8436", merged, R8436)[0], "them");
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
