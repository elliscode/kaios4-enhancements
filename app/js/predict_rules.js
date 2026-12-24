/**
 * predict_rules.js — apply the user's next-word rules in predictive (T9) mode.
 *
 * Wraps three T9Mode methods (keypad_t9.js is minified stock code; not edited):
 *   - process(t, i): tracks the digits of the word being composed on the
 *     instance (__prDigits), and up to 3 previous words (__prPrev, most recent
 *     first), re-read on every digit and Backspace. Flags __prFromProcess so
 *     _render knows the call came from a key.
 *   - _endComposing(i, s): remembers the word just committed (__prLastCommit).
 *     The stock copy of the text before the cursor is updated asynchronously,
 *     so a fast next key can still see the text without that word ("Then "
 *     instead of "Then tell "); the remembered word fills in for 1.5 s.
 *   - _render(): when a rule exists for __prDigits, replaces candidates.data
 *     with PredictCore.reorder(...) before the stock _render, which then
 *     dedupes, capitalizes, and makes data[0] the composed default.
 *
 * Arrow keys call process() too (with adaptor.pagination) and re-copy the
 * engine's order, so the reorder runs on every process-driven _render; it is
 * idempotent, so the stock "list unchanged" check still holds and scrolling
 * keeps working. If an arrow brings back a different page, it is left alone.
 *
 * Loaded after keypad_t9.js, predict_core.js and predict_config.js and before
 * keyboard_app.js. On any missing dependency or error it does nothing.
 */

(function () {
  "use strict";

  if (typeof T9Mode === "undefined" || !T9Mode.prototype || T9Mode.__predictInstalled) return;
  var Core = window.PredictCore;
  var Cfg = window.PredictConfig;
  var P = T9Mode.prototype;
  if (!Core || !Cfg || typeof P.process !== "function" || typeof P._render !== "function") return;
  T9Mode.__predictInstalled = true;

  var origProcess = P.process;
  var origRender = P._render;
  var origEnd = typeof P._endComposing === "function" ? P._endComposing : null;
  var LAST_COMMIT_MS = 1500;
  var hasOwn = Object.prototype.hasOwnProperty;

  function debugOn() {
    try { return !!(window.DebounceConfig && window.DebounceConfig.values.debug); } catch (e) { return false; }
  }
  function log(msg) { if (debugOn()) { try { console.log("[predict] " + msg); } catch (e) {} } }

  // Previous words (most recent first) -> "had to" in reading order, or "^".
  function prevText(words) {
    return words && words.length ? words.slice().reverse().join(" ") : "^";
  }

  function sameWords(a, b) {
    return !!a && !!b && a.length === b.length && a.every(function (w, i) {
      return String(w).toLowerCase() === String(b[i]).toLowerCase();
    });
  }

  // Previous words from the text before the cursor, minus any composition
  // already in it, plus the last committed word if the text hasn't caught up.
  function readPrevWords(t9) {
    var text = t9.inputText && t9.inputText.textBeforeCursor;
    if (typeof text !== "string") text = "";
    var tail = Core.committedTextBefore(text.slice(-80), t9.isComposing ? t9.lastComposingText : "");
    var words = Core.prevWordsFromText(tail, 3);
    var lc = t9.__prLastCommit;
    if (lc && Date.now() - lc.at > LAST_COMMIT_MS) lc = t9.__prLastCommit = null;
    if (lc) {
      var merged = Core.mergeLastCommit(words, lc.word, tail);
      if (merged !== words) {
        log("prev from last commit prev=" + prevText(merged) + " text=" + JSON.stringify(tail.slice(-24)));
        words = merged;
      }
    }
    return words;
  }

  if (origEnd) {
    P._endComposing = function (i, s) {
      var was = false, committed = "";
      try {
        was = !!this.isComposing;
        if (was) committed = s || (this.candidates && this.candidates.current || "") + (i || "");
      } catch (e) {}
      var result = origEnd.apply(this, arguments);
      try {
        if (was) {
          // A committed boundary (".", "?") leaves no word: null clears it.
          var w = Core.prevWordsFromText(String(committed), 1)[0];
          this.__prLastCommit = { word: w ? w.toLowerCase() : null, at: Date.now() };
        }
      } catch (e) {}
      return result;
    };
  }

  // Re-read the previous words; log the start of a word and any change after.
  function updatePrev(t9, newWord) {
    var words = readPrevWords(t9);
    if (newWord) {
      var text = t9.inputText && t9.inputText.textBeforeCursor;
      log("word start prev=" + prevText(words) + " text=" +
          JSON.stringify(typeof text === "string" ? text.slice(-24) : ""));
    } else if (!sameWords(words, t9.__prPrev)) {
      log("prev updated digits=" + t9.__prDigits + " prev=" + prevText(words) +
          " (was " + prevText(t9.__prPrev) + ")");
    }
    t9.__prPrev = words;
  }

  P.process = function (t, i) {
    try {
      var newWord = !this.isComposing || typeof this.__prDigits !== "string";
      if (newWord) {
        this.__prDigits = "";
        this.__prSrc = null;
        this.__prPrev = undefined;
      }
      if (t === 0 && i >= 48 && i <= 57) {
        this.__prDigits += String.fromCharCode(i);
        this.__prNav = false;
        updatePrev(this, newWord);
      } else if (t === 0 && i === 8) {
        // Backspace into committed text: the remembered word may be gone.
        if (newWord) this.__prLastCommit = null;
        this.__prDigits = this.__prDigits.slice(0, -1);
        this.__prNav = false;
        if (!newWord) updatePrev(this, false);
      } else {
        this.__prNav = true;         // arrow keys: same word, maybe a new page
        if (newWord) this.__prLastCommit = null;   // nothing composing: the cursor moved
      }
    } catch (e) {}

    this.__prFromProcess = true;
    try {
      return origProcess.apply(this, arguments);
    } finally {
      this.__prFromProcess = false;
    }
  };

  function needsEscape(list) {
    for (var i = 0; i < list.length; i++) {
      if (typeof list[i] === "string" && /[&<>]/.test(list[i])) return true;
    }
    return false;
  }

  // Stock _render builds the strip with innerHTML, so a word like "D&D" or
  // "<3" is parsed as HTML. Re-set the text of each item from the raw data
  // (the composed/committed text always comes from data, so it is unaffected).
  function fixStripText(t9) {
    var data = t9.candidates.data;
    var sc = t9.scrollable;
    if (!sc || !needsEscape(data)) return;
    var kids = sc.children;
    if (kids.length === data.length) {
      for (var i = 0; i < data.length; i++) {
        if (kids[i].textContent !== data[i]) kids[i].textContent = data[i];
      }
      if (typeof t9._scroll === "function") t9._scroll();
      return;
    }
    // innerHTML produced a different number of items: rebuild, then refocus.
    sc.textContent = "";
    data.forEach(function (w) {
      var span = document.createElement("span");
      span.className = "candidates-item";
      span.textContent = w;
      sc.appendChild(span);
    });
    if (typeof t9._focus === "function") t9._focus();
  }

  P._render = function () {
    var applied = false;
    if (this.__prFromProcess) {
      try {
        var V = Cfg.values;
        var d = this.__prDigits;
        if (V && V.enabled && V.rules && d && hasOwn.call(V.rules, d) &&
            !this.isTwoLevel && !this.needsCombination && !this.isSuggesting) {
          var src = this.candidates.data;
          if (Array.isArray(src) && src.length) {
            var srcKey = JSON.stringify(src);
            if (!this.__prNav) this.__prSrc = srcKey;
            if (!this.__prNav || srcKey === this.__prSrc) {
              var out = Core.reorder(src, d, this.__prPrev, V.rules);
              log("digits=" + d + " prev=" + prevText(this.__prPrev) +
                  " in=" + srcKey + " out=" + (out === src ? "(unchanged)" : JSON.stringify(out)));
              if (out !== src) this.candidates.data = out;   // new array; the adaptor's stays intact
              applied = true;
            }
          }
        }
      } catch (e) {
        log("error " + (e && e.message));
      }
    }

    var result = origRender.apply(this, arguments);

    if (applied && result) {
      try { fixStripText(this); } catch (e) {}
    }
    return result;
  };
})();
