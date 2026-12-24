/**
 * predict_core.js — pure, testable next-word rules for predictive (T9) mode.
 *
 * Shared by:
 *   - predict_rules.js        (the live wrapper around T9Mode)
 *   - js/config.js            (the test box on config.html)
 *   - tools/test_predict.mjs  (Node tests)
 *
 * A rule set maps a digit sequence to a rule:
 *   { "4":    { "first": "I" },
 *     "4663": { "home": ["headed", "going"], "good": ["very", "so"] } }
 *   - "first": always put that word at the front (inserted if TouchPal lacks it).
 *   - any other key: a candidate word -> list of "before words". A before-word
 *     is one word or a phrase of up to 3 words ("had to"); it matches when the
 *     words just before the cursor end with it.
 *   - before-word "^" means "no previous word" (start of the field, or a
 *     . ! ? or newline between the previous word and the cursor).
 *
 * Resulting order: "first"; then the rule's words whose context matches,
 * longest phrase first, then in rule order; then the rule's other words in
 * rule order (always shown, inserted if TouchPal lacks them); then the rest of
 * TouchPal's list. Rules are compiled once per rule object (compile()).
 *
 * No DOM, no timers, no globals here. Works in the browser and in Node.
 */

(function (root) {
  "use strict";

  // Built-in defaults. The only copy is profiles/predict.json: make build
  // (tools/build_deploy.sh) puts that file's JSON in place of the null on the
  // next line in the packaged copy of this file. In Node (tests) the file is
  // read directly. If neither happened, there are no default rules.
  var DEFAULTS = /*@predict-defaults@*/ null;
  if (!DEFAULTS && typeof module !== "undefined" && module.exports && typeof require === "function") {
    try { DEFAULTS = require("../../profiles/predict.json"); } catch (e) {}
  }
  if (!DEFAULTS) DEFAULTS = { enabled: true, rules: {} };

  var NONE = "^";
  var hasOwn = Object.prototype.hasOwnProperty;


  function fixQuotes(s) { return String(s).replace(/[‘’]/g, "'"); }

  /** Case-insensitive key for a candidate word ("I'm" -> "i'm", "D&D" -> "d&d"). */
  function wordKey(w) { return fixQuotes(w).toLowerCase(); }

  /**
   * Normalize a previous word / before-word for comparison: lowercase, outer
   * punctuation stripped, inner apostrophes kept. Empty / null / "^" -> "^".
   */
  function prevKey(p) {
    if (p == null) return NONE;
    var s = fixQuotes(p).toLowerCase()
      .replace(/^[^a-z0-9À-ɏ']+|[^a-z0-9À-ɏ']+$/g, "")
      .replace(/^'+|'+$/g, "");
    return s || NONE;
  }

    /**
   * Up to `max` words before the cursor (default 3), most recent first:
   * "I had to " -> ["to", "had", "I"]. The text must not include the word
   * being composed. Stops at a sentence boundary (. ! ? or newline between two
   * words); a boundary right before the cursor gives [] ("^", no previous
   * word). Commas and other punctuation don't break a phrase.
   */
  function prevWordsFromText(text, max) {
    if (max == null) max = 3;
    var out = [];
    if (!text) return out;
    var s = fixQuotes(text);
    // Words: letters (ASCII + Latin-1/Latin Extended, for Spanish etc.) and apostrophes.
    var re = /[A-Za-zÀ-ɏ']+/g, m, words = [];
    while ((m = re.exec(s))) words.push({ w: m[0], start: m.index, end: m.index + m[0].length });
    var after = s.length;
    for (var i = words.length - 1; i >= 0 && out.length < max; i--) {
      if (/[.!?\n]/.test(s.slice(words[i].end, after))) break;
      var w = words[i].w.replace(/^'+|'+$/g, "");
      if (!w) break;               // a lone apostrophe, as prevWordFromText always did
      out.push(w);
      after = words[i].start;
    }
    return out;
  }

  /**
   * The committed text before the cursor, without the word being composed.
   * The keyboard's text-before-cursor copy is updated asynchronously, so while
   * composing it may hold the composition ("Then tell Th" for "th"), an older
   * one from a previous key (in T9 that can be a different word: "Then tell to"
   * seen on a phone), or none yet ("Then tell "). Committed text ends with a
   * space or punctuation before a composition, so while composing any word at
   * the very end is the composition and is removed. No composition (null /
   * "") -> text unchanged.
   */
  function committedTextBefore(text, composing) {
    if (typeof text !== "string") return "";
    if (!composing) return text;
    return text.replace(/[A-Za-zÀ-ɏ'0-9]+$/, "");
  }

  /**
   * Backup for a stale text copy: `words` (from the text, most recent first)
   * get `lastWord` (the word just committed) in front, unless they already
   * start with it or the text ends at a sentence boundary (. ! ? or newline,
   * then only spaces). Capped at 3. Returns `words` itself when unchanged.
   */
  function mergeLastCommit(words, lastWord, textTail) {
    words = words || [];
    if (!lastWord) return words;
    var lw = String(lastWord).toLowerCase();
    if (words.length && String(words[0]).toLowerCase() === lw) return words;
    if (/[.!?\n][ \t\u00a0]*$/.test(textTail || "")) return words;
    return [lw].concat(words).slice(0, 3);
  }

  /** The single word before the cursor, or null ("^"). See prevWordsFromText. */
  function prevWordFromText(text) {
    return prevWordsFromText(text, 1)[0] || null;
  }

  /**
   * Normalize reorder()'s previous-word argument to prevKey'ed words, most
   * recent first. null / "" / "^" / [] -> []. An array is already most recent
   * first (the keyboard). A string is what a person typed in a test box, in
   * reading order: "had to" -> ["to", "had"].
   */
  function normalizePrev(prev) {
    var list;
    if (prev == null) return [];
    if (Array.isArray(prev)) list = prev;
    else list = String(prev).trim().split(/\s+/).reverse();
    var out = [];
    for (var i = 0; i < list.length; i++) {
      if (typeof list[i] !== "string") continue;
      var k = prevKey(list[i]);
      if (k !== NONE) out.push(k);
    }
    return out;
  }

  /**
   * Normalized key for a before-word entry: "^" stays "^", otherwise each word
   * through prevKey, joined with one space ("Had  To," -> "had to"). null when
   * nothing is left.
   */
  function phraseKey(entry) {
    var t = String(entry).trim();
    if (t === NONE) return NONE;
    var parts = t.split(/\s+/), out = [];
    for (var i = 0; i < parts.length; i++) {
      var k = prevKey(parts[i]);
      if (k !== NONE) out.push(k);
    }
    return out.length ? out.join(" ") : null;
  }

  /**
   * One rule -> { first, order, index }. order: the rule's words as listed.
   * index: phrase key -> [{ word, k, pos }], k = words in the phrase ("^" = 1),
   * pos = the word's place in order.
   */
  function compileRule(rule) {
    var first = (typeof rule.first === "string" && rule.first) ? rule.first : null;
    var order = [];
    var index = Object.create(null);
    for (var word in rule) {
      if (!hasOwn.call(rule, word) || word === "first") continue;
      var list = rule[word];
      if (!Array.isArray(list)) continue;
      var pos = order.length;
      order.push(word);
      for (var i = 0; i < list.length; i++) {
        if (typeof list[i] !== "string") continue;
        var key = phraseKey(list[i]);
        if (key === null) continue;
        var k = key === NONE ? 1 : key.split(" ").length;
        (index[key] || (index[key] = [])).push({ word: word, k: k, pos: pos });
      }
    }
    return { first: first, order: order, index: index };
  }

  // Compiled rules, keyed by the rule object itself. predict_config.js builds a
  // new rules object whenever the saved text changes, and the test boxes parse
  // the editor's JSON on every run, so a new rule is never served from cache.
  var cache = typeof WeakMap === "function" ? new WeakMap() : null;
  function compiled(rule) {
    if (!cache) return compileRule(rule);
    var c = cache.get(rule);
    if (!c) { c = compileRule(rule); cache.set(rule, c); }
    return c;
  }

  /** Compile a whole rule set: digits -> { first, order, index }. */
  function compile(rules) {
    var out = {};
    for (var d in rules) {
      if (hasOwn.call(rules, d) && rules[d] && typeof rules[d] === "object") out[d] = compiled(rules[d]);
    }
    return out;
  }

  /**
   * The rule's words whose context matches the previous words, best first:
   * longest matching phrase, then the word's place in the rule.
   * prevs: normalized, most recent first (see normalizePrev).
   */
  function pickTargets(c, prevs) {
    var keys = [];
    if (!prevs.length) keys.push(NONE);
    for (var n = 1; n <= 3 && n <= prevs.length; n++) {
      keys.push(prevs.slice(0, n).reverse().join(" "));
    }
    var best = Object.create(null), hits = [];
    for (var i = 0; i < keys.length; i++) {
      var list = c.index[keys[i]];
      if (!list) continue;
      for (var j = 0; j < list.length; j++) {
        var h = list[j];
        var cur = best[h.word];
        if (!cur) { cur = best[h.word] = { word: h.word, k: 0, pos: h.pos }; hits.push(cur); }
        if (h.k > cur.k) cur.k = h.k;
      }
    }
    hits.sort(function (a, b) { return (b.k - a.k) || (a.pos - b.pos); });
    return hits.map(function (h) { return h.word; });
  }

  /**
   * Reorder TouchPal's candidate list for the given digit sequence:
   *   1. rule.first, if set;
   *   2. words whose context matches (longest phrase first, then rule order);
   *   3. the rest of the rule's words, in rule order (inserted if missing);
   *   4. everything else TouchPal offered, in its order.
   * Case-insensitive duplicates are dropped (earliest kept).
   * prev: previous words (array, most recent first), a typed string in
   * reading order ("had to"), or null / "^" for none.
   * Returns the SAME array when no rule exists or the result is identical,
   * else a new array (the input is never mutated). Idempotent.
   */
  function reorder(candidates, digits, prev, rules) {
    if (!rules || !Array.isArray(candidates) || !hasOwn.call(rules, digits)) return candidates;
    var rule = rules[digits];
    if (!rule || typeof rule !== "object") return candidates;

    var c = compiled(rule);
    var want = (c.first ? [c.first] : []).concat(pickTargets(c, normalizePrev(prev)), c.order);

    var offered = Object.create(null);
    for (var i = 0; i < candidates.length; i++) {
      var cand = candidates[i];
      if (typeof cand !== "string") continue;
      var ck = wordKey(cand);
      if (!(ck in offered)) offered[ck] = cand;
    }

    var out = [], seen = Object.create(null);
    for (i = 0; i < want.length; i++) {
      var w = want[i], key = wordKey(w);
      if (key in seen) continue;
      seen[key] = true;
      // A rule word written with capitals ("I", "I'm", "D&D") is deliberate and
      // wins; an all-lowercase rule word keeps TouchPal's casing when offered.
      out.push((w !== w.toLowerCase() || !(key in offered)) ? w : offered[key]);
    }
    for (i = 0; i < candidates.length; i++) {
      cand = candidates[i];
      if (typeof cand === "string") {
        ck = wordKey(cand);
        if (ck in seen) continue;
        seen[ck] = true;
      }
      out.push(cand);
    }

    if (out.length === candidates.length) {
      for (i = 0; i < out.length && out[i] === candidates[i]; i++) {}
      if (i === out.length) return candidates;
    }
    return out;
  }

  /**
   * Check a { enabled, rules } object. Returns null when valid, otherwise a
   * human-readable error string.
   */
  function validate(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return "top level must be an object like {\"enabled\": true, \"rules\": {...}}";
    if (hasOwn.call(obj, "enabled") && typeof obj.enabled !== "boolean") return "\"enabled\" must be true or false";
    var rules = obj.rules;
    if (!rules || typeof rules !== "object" || Array.isArray(rules)) return "\"rules\" must be an object mapping digits to rules";
    for (var digits in rules) {
      if (!hasOwn.call(rules, digits)) continue;
      var where = "rules[\"" + digits + "\"]";
      if (!/^[0-9]+$/.test(digits)) return where + ": the key must be digits only (0-9)";
      var rule = rules[digits];
      if (!rule || typeof rule !== "object" || Array.isArray(rule)) return where + " must be an object";
      var n = 0;
      for (var word in rule) {
        if (!hasOwn.call(rule, word)) continue;
        n++;
        var v = rule[word];
        if (word === "first") {
          if (typeof v !== "string" || !v.trim()) return where + ".first must be a non-empty string";
          continue;
        }
        if (!word.trim()) return where + ": candidate words must not be empty";
        if (!Array.isArray(v)) return where + "[\"" + word + "\"] must be an array of previous words, e.g. [\"very\", \"so\"]";
        for (var i = 0; i < v.length; i++) {
          if (typeof v[i] !== "string" || !v[i].trim()) return where + "[\"" + word + "\"][" + i + "] must be a non-empty string (use \"^\" for no previous word)";
          var parts = v[i].trim().split(/\s+/);
          if (parts.length > 3) return where + "[\"" + word + "\"][" + i + "] \"" + v[i] + "\": previous words can be at most 3 words";
          if (parts.length > 1 && parts.indexOf(NONE) !== -1) return where + "[\"" + word + "\"][" + i + "] \"" + v[i] + "\": \"^\" (no previous word) must be on its own, not inside a phrase";
        }
      }
      if (!n) return where + " is empty";
    }
    return null;
  }

  var api = {
    DEFAULTS: DEFAULTS,
    NONE: NONE,
    reorder: reorder,
    validate: validate,
    compile: compile,
    prevWordFromText: prevWordFromText,
    prevWordsFromText: prevWordsFromText,
    committedTextBefore: committedTextBefore,
    mergeLastCommit: mergeLastCommit,
    prevKey: prevKey,
    phraseKey: phraseKey,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;            // Node (tests)
  } else {
    root.PredictCore = api;          // browser
  }
})(typeof window !== "undefined" ? window : this);
