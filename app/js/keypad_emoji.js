"use strict";!function(t){function e(){this.recentEmoji=null,this.needShowFTU=!1}e.prototype.EMOJI_RECENT_STORE_KEY="emojiRecentUsedKeys",e.prototype.start=function(){var t=localStorage.getItem(this.EMOJI_RECENT_STORE_KEY);this.recentEmoji=JSON.parse(t),this.recentEmoji||(this.needShowFTU=!0,this.recentEmoji=["😃","😂","😡","👍","❤️","💯"])},e.prototype.getAllEmoji=function(){return["😃","😄","😆","😅","😂","😉","😇","😍","😷","🤮","😎","🙁","😨","😰","😭","😱","😡","💋","👋","👌","🤘","👍","🙏","🤷","🐶","🐱","🦄","🐷","🐸","🐟","🐌","🦋","🌸","🌹","🌴","🍀","🍋","🍎","🍒","🍓","🎂","🍰","☕️","🍾","🍷","🍺","🥂","🔪","🌎","🚗","🚀","🌙","🌞","⭐️","🎁","🏆","💍","🎵","❤️","💯"]},e.prototype.getRecentEmoji=function(){return this.recentEmoji},e.prototype.updateRecentEmoji=function(t){var e;t&&0<t.length&&(0<=(e=this.recentEmoji.indexOf(t))?this.recentEmoji.splice(e,1):this.recentEmoji.pop(),this.recentEmoji.unshift(t));t=JSON.stringify(this.recentEmoji);try{localStorage.setItem(this.EMOJI_RECENT_STORE_KEY,t)}catch(t){}},e.prototype.emojiTag="😃❤️👍",t.Emoji=e}(window);
/* ==========================================================================
 * Emoji pages (added; everything above this line is the stock file).
 *
 * The emoji side of the star-key panel becomes four pages:
 *   1. Page 1    — stock emoji 1-12
 *   2. Page 2    — stock emoji 13-24
 *   3. Search    — multi-tap search over js/emoji_data.js (loaded on first
 *                  use): 2-9 letters, 0 space, # clear, Backspace delete,
 *                  arrows + OK pick. Down/Up past the edge pages the results.
 *   4. Shortcuts — up to 12 saved texts (localStorage keyboard.shortcuts.v1,
 *                  edited on config.html). Key 1-9, *, 0, # or OK inserts the
 *                  whole text. The bar above the grid shows the full text.
 * The row of recent emoji above the grid shows the 6 most recent (12 are
 * kept in emojiRecentUsedKeys; the stock list was 6).
 * EmojiPanel (pure helpers) is exported for tools/test_emoji.mjs.
 * ========================================================================== */
(function (w) {
  "use strict";

  var RECENT_MAX = 12;
  var RECENT_ROW = 6;          // slots in the row above the grid (CSS: 100%/6)
  var MULTITAP_MS = 1000;
  var PAGE_SEARCH = 2, PAGE_SHORTCUTS = 3;
  var DATA_URL = "js/emoji_data.js";
  var KEY_LETTERS = {
    "1": "1", "2": "abc2", "3": "def3", "4": "ghi4", "5": "jkl5",
    "6": "mno6", "7": "pqrs7", "8": "tuv8", "9": "wxyz9", "0": " 0",
  };

  // ---- pure helpers -------------------------------------------------------

  function Multitap(now) {
    this.now = now || Date.now;
    this.clear();
  }
  Multitap.prototype.clear = function () {
    this.text = ""; this.lastKey = null; this.lastTime = 0; this.idx = 0;
  };
  // Returns true if the key was a typing key.
  Multitap.prototype.press = function (key) {
    var letters = KEY_LETTERS[key];
    if (!letters) return false;
    var t = this.now();
    if (key === this.lastKey && t - this.lastTime < MULTITAP_MS && this.text.length) {
      this.idx = (this.idx + 1) % letters.length;
      this.text = this.text.slice(0, -1) + letters[this.idx];
    } else {
      this.idx = 0;
      this.text += letters[0];
    }
    this.lastKey = key;
    this.lastTime = t;
    return true;
  };
  // Is the last letter still cycling (same key again changes it)?
  Multitap.prototype.pending = function () {
    return this.lastKey !== null && this.now() - this.lastTime < MULTITAP_MS;
  };
  Multitap.prototype.backspace = function () {
    if (!this.text) return false;
    this.text = this.text.slice(0, -1);
    this.lastKey = null;
    return true;
  };

  function words(s) { return s ? s.split(/[^a-z0-9']+/).filter(Boolean) : []; }

  // data: [[emoji, name, keywords], ...] -> index with word lists, built once.
  function buildIndex(data) {
    return data.map(function (d) {
      return { e: d[0], name: d[1], nameWords: words(d[1]), kwWords: words(d[2]) };
    });
  }
  function anyPrefix(list, term) {
    for (var i = 0; i < list.length; i++) if (list[i].lastIndexOf(term, 0) === 0) return true;
    return false;
  }
  // Every term must be the start of a word in the name or keywords. Order:
  // name starts with the query, then all terms in the name, then the rest;
  // Unicode order within each group. Empty query: everything.
  function search(index, query) {
    var q = String(query || "").toLowerCase().trim();
    var terms = words(q);
    if (!terms.length) return index.map(function (x) { return x.e; });
    var t0 = [], t1 = [], t2 = [];
    for (var i = 0; i < index.length; i++) {
      var x = index[i], inName = 0, ok = true;
      for (var j = 0; j < terms.length; j++) {
        if (anyPrefix(x.nameWords, terms[j])) inName++;
        else if (!anyPrefix(x.kwWords, terms[j])) { ok = false; break; }
      }
      if (!ok) continue;
      if (x.name.lastIndexOf(q, 0) === 0) t0.push(x.e);
      else if (inName === terms.length) t1.push(x.e);
      else t2.push(x.e);
    }
    return t0.concat(t1, t2);
  }

  function pad(list, n) {
    var out = list.slice(0, n);
    while (out.length < n) out.push("");
    return out;
  }

  // Shortcuts: a JSON array of strings in localStorage. Missing or invalid =
  // the defaults (the config page and the user agent). KaiOS 4 (TCL Flip 4 5G)
  // installs over adb, so the KaiOS 3 JScalated/dev-server lines aren't here.
  var Shortcuts = {
    KEY: "keyboard.shortcuts.v1",
    MAX: 12,
    DEFAULTS: [
      "http://keyboard.localhost/config.html",
      "javascript:console.log('[ua] ' + navigator.userAgent)",
    ],
    // One shortcut per line; blank lines are dropped, text is kept as typed.
    parse: function (text) {
      return String(text || "").split(/\r?\n/).filter(function (l) { return l.trim().length > 0; });
    },
    format: function (list) { return list.join("\n"); },
    load: function (storage) {
      var raw = null;
      try { raw = storage.getItem(Shortcuts.KEY); } catch (e) {}
      if (raw !== null) {
        try {
          var v = JSON.parse(raw);
          if (Array.isArray(v) && v.every(function (x) { return typeof x === "string"; })) {
            return v.slice(0, Shortcuts.MAX);
          }
        } catch (e) {}
      }
      return Shortcuts.DEFAULTS.slice();
    },
    save: function (storage, list) {
      if (list.length > Shortcuts.MAX) throw new Error("At most " + Shortcuts.MAX + " shortcuts (one per line)");
      storage.setItem(Shortcuts.KEY, JSON.stringify(list));
    },
    // Short text for the grid cell.
    label: function (s) { return s.replace(/^javascript:/i, "").replace(/^https?:\/\//i, ""); },
  };

  w.EmojiPanel = { Multitap: Multitap, search: search, buildIndex: buildIndex, KEY_LETTERS: KEY_LETTERS,
    Shortcuts: Shortcuts };

  // ---- panel overrides ----------------------------------------------------

  var Emoji = w.Emoji, Symbols = w.Symbols;
  if (!Emoji || !Symbols) return;

  // Recents: keep 12. Older stored lists (6) are topped up from the stock set.
  var origStart = Emoji.prototype.start;
  Emoji.prototype.start = function () {
    origStart.call(this);
    if (!Array.isArray(this.recentEmoji)) this.recentEmoji = [];
    var all = this.getAllEmoji();
    for (var i = 0; i < all.length && this.recentEmoji.length < RECENT_MAX; i++) {
      if (this.recentEmoji.indexOf(all[i]) < 0) this.recentEmoji.push(all[i]);
    }
    if (this.recentEmoji.length > RECENT_MAX) this.recentEmoji.length = RECENT_MAX;
  };

  var data = { index: null, loading: false, failed: false, waiters: [] };
  function loadData(cb) {
    if (data.index) { cb(); return; }
    data.failed = false; // retry after an earlier failure
    data.waiters.push(cb);
    if (data.loading) return;
    data.loading = true;
    var done = function (ok) {
      data.loading = false;
      if (ok && Array.isArray(w.EMOJI_DATA)) data.index = buildIndex(w.EMOJI_DATA);
      else data.failed = true;
      var ws = data.waiters; data.waiters = [];
      ws.forEach(function (f) { try { f(); } catch (e) {} });
    };
    if (Array.isArray(w.EMOJI_DATA)) { done(true); return; }
    var s = document.createElement("script");
    s.src = DATA_URL;
    s.onload = function () { done(true); };
    s.onerror = function () { done(false); };
    document.head.appendChild(s);
  }

  function injectStyle() {
    if (document.getElementById("emoji-search-style")) return;
    var st = document.createElement("style");
    st.id = "emoji-search-style";
    st.textContent =
      "#emoji-search-bar{display:none;align-items:center;box-sizing:border-box;height:4.8rem;" +
      "padding:0 1.2rem;background-color:rgba(0,0,0,0.9);color:#fff;font-size:1.8rem;" +
      "white-space:nowrap;overflow:hidden}" +
      "#emoji-search-bar .q{flex:1;overflow:hidden;text-overflow:ellipsis}" +
      "#emoji-search-bar .q u{text-decoration:none;border-bottom:2px solid #c080ff}" +
      "#emoji-search-bar .hint{color:#aaa;font-size:1.5rem}" +
      "#emoji-search-bar .n{color:#aaa;font-size:1.5rem;margin-left:0.8rem}" +
      // KaiOS 4.0 dropped the #symbols-content wrapper (index.html now has
      // #symbols > #recent-emoji + #symbols-container), so the state class has
      // to be generic rather than pinned to #symbols-content - otherwise the
      // bar stays display:none and the recent-emoji row keeps the slot.
      ".emoji-bar #recent-emoji{display:none}" +
      ".emoji-bar #emoji-search-bar{display:flex}" +
      "#emoji-search-bar .full{flex:1;font-size:1.4rem;line-height:1.7rem;white-space:normal;" +
      "word-break:break-all;overflow:hidden;max-height:3.4rem}" +
      ".symbol-frame.shortcut{width:92%;border-radius:0.8rem;padding:0 0.3rem;overflow:hidden}" +
      ".symbol-frame.shortcut .symbol{font-size:1.1rem;line-height:1.3rem;font-weight:400;" +
      "white-space:normal;word-break:break-all;max-height:3.9rem;overflow:hidden}" +
      ".emoji-shortcuts .symbol-area::after{top:0;left:0.6rem;font-size:1.2rem}";
    document.head.appendChild(st);
  }

  Symbols.prototype.isEmojiSearchPage = function () {
    return !!this.emojiShow && this.pageIndex === PAGE_SEARCH;
  };
  Symbols.prototype.isShortcutsPage = function () {
    return !!this.emojiShow && this.pageIndex === PAGE_SHORTCUTS;
  };
  Symbols.prototype._shortcutList = function () {
    if (!this._shortcuts) this._shortcuts = Shortcuts.load(w.localStorage);
    return this._shortcuts;
  };
  // Read by debounce.js: use the multi-tap (abc) cooldown while typing here.
  Object.defineProperty(Symbols.prototype, "emojiSearching", {
    configurable: true,
    get: function () { return !!this._isActive && this.isEmojiSearchPage(); },
  });

  Symbols.prototype._searchState = function () {
    if (!this._es) this._es = { mt: new Multitap(), results: [], offset: 0, timer: null };
    return this._es;
  };
  Symbols.prototype._perPage = function () { return this.isPortrait ? 12 : 10; };

  Symbols.prototype.setEmojiPages = function () {
    var all = this.emoji.getAllEmoji(), n = this._perPage();
    this._emojiFixed = [pad(all.slice(0, n), n), pad(all.slice(n, 2 * n), n)];
    this.emojiPages = null; // pages are built on demand in getPages()
  };

  Symbols.prototype.getPages = function () {
    if (!this.emojiShow) return this.getSymbolsPages();
    var n = this._perPage(), es = this._searchState();
    if (!this._emojiFixed) this.setEmojiPages();
    return [
      this._emojiFixed[0],
      this._emojiFixed[1],
      pad(es.results.slice(es.offset, es.offset + n), n),
      pad(this._shortcutList().slice(0, n).map(Shortcuts.label), n),
    ];
  };

  Symbols.prototype._runSearch = function () {
    var es = this._searchState();
    es.offset = 0;
    es.results = data.index ? search(data.index, es.mt.text) : [];
  };

  Symbols.prototype._renderSearchBar = function () {
    // 4.0 has no #symbols-content; the nearest equivalent ancestor is #symbols.
    var content = document.getElementById("symbols-content") ||
      document.getElementById("symbols");
    var bar = document.getElementById("emoji-search-bar");
    var on = this.isEmojiSearchPage(), sc = this.isShortcutsPage();
    if (content) {
      content.classList.toggle("emoji-bar", on || sc);
      content.classList.toggle("emoji-shortcuts", sc);
    }
    // Inline styles: KaiOS 4.0 dropped #symbols-content, so rely on nothing.
    var recentRow = document.getElementById("recent-emoji");
    if (recentRow) recentRow.style.display = (on || sc) ? "none" : "";
    if (bar) {
      bar.style.display = (on || sc) ? "flex" : "none";
      bar.style.alignItems = "center";
      bar.style.boxSizing = "border-box";
      bar.style.height = "4.8rem";
      bar.style.padding = "0 1.2rem";
      bar.style.backgroundColor = (on || sc) ? "#1b1030" : "rgba(0,0,0,0.9)";
      bar.style.color = "#fff";
      bar.style.fontSize = "1.8rem";
      bar.style.whiteSpace = "nowrap";
      bar.style.overflow = "hidden";
    }
    var esc = function (s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/ /g, "\u00a0"); };
    if (sc && bar) {
      var list = this._shortcutList(), f = this.focusIndex;
      bar.innerHTML = !list.length
        ? '<span class="q hint">No shortcuts. Add them on config.html</span>'
        : '<span class="full">' + esc(list[f] || list[0]) + "</span>";
      return;
    }
    if (!on || !bar) return;
    var es = this._searchState(), t = es.mt.text, html;
    if (!t) {
      html = '<span class="q hint">🔍 Type with 2–9 · 0 space</span>';
    } else {
      var shown = es.mt.pending() ? esc(t.slice(0, -1)) + "<u>" + esc(t.slice(-1)) + "</u>" : esc(t);
      html = '<span class="q">🔍 ' + shown + "</span>";
    }
    var n = data.index ? es.results.length : null;
    var right = data.failed ? "no data" : n === null ? "loading…" : n === 0 ? "no match" :
      (Math.floor(es.offset / this._perPage()) + 1) + "/" + Math.ceil(n / this._perPage()) + " · " + n;
    bar.innerHTML = html + '<span class="n">' + right + "</span>";
  };

  // Stock _grid, but the recent row gets at most 6 slots, plus the search bar.
  Symbols.prototype._grid = function () {
    injectStyle();
    var recent = (this.emoji.getRecentEmoji() || []).slice(0, RECENT_ROW);
    var container = document.getElementById("symbols-container");
    recent.forEach(function (t) {
      var d = document.createElement("div");
      d.classList.add("emoji-area");
      d.setAttribute("tabIndex", "-1");
      d.innerHTML = '<div class="emoji-frame"><span class="emoji"></span></div>';
      d.querySelector(".emoji").textContent = t;
      this.recentEmoji.appendChild(d);
    }, this);
    if (!document.getElementById("emoji-search-bar")) {
      var bar = document.createElement("div");
      bar.id = "emoji-search-bar";
      container.parentNode.insertBefore(bar, container);
    }
    this.PAGES[this.pageIndex].forEach(function (t, e) {
      var s = document.createElement("div");
      s.classList.add("symbol-area");
      s.setAttribute("tabIndex", "-1");
      s.innerHTML = '<div class="symbol-frame"><span class="symbol"></span></div>';
      if (this.isPortrait) s.dataset.number = this.NUMBER_KEYS[e];
      container.appendChild(s);
    }, this);
  };

  // Stock _render, except: recent row limited to its slots, no key-number
  // labels on the search page (the keys type there), and the search bar.
  Symbols.prototype._render = function () {
    var searching = this.isEmojiSearchPage(), sc = this.isShortcutsPage();
    var page = this.PAGES[this.pageIndex] || [];
    page.forEach(function (sym, s) {
      var item = this.items[s];
      if (!item) return;
      var frame = item.getElementsByClassName("symbol-frame")[0];
      item.dataset.symbol = sym;
      frame.classList.toggle("shortcut", sc);
      item.getElementsByClassName("symbol")[0].textContent = sym;
      if (sym.length < 1) {
        frame.classList.add("empty");
        item.dataset.number = "";
      } else {
        frame.classList.remove("empty");
        if (this.isPortrait) item.dataset.number = searching ? "" : this.NUMBER_KEYS[s];
        frame.classList.toggle("emoji", !!this.emojiShow && !sc);
      }
    }, this);
    var recent = this.emoji.getRecentEmoji() || [];
    for (var i = 0; i < this.rEmoji.length && i < recent.length; i++) {
      this.rEmoji[i].dataset.emoji = recent[i];
      this.rEmoji[i].getElementsByClassName("emoji")[0].textContent = recent[i];
    }
    this._renderSearchBar();
  };

  // Focus on the search and shortcuts pages: the grid only (the recent row is
  // hidden there), paging through search results at the edges.
  var origFocus = Symbols.prototype._focus;
  Symbols.prototype._focus = function (key) {
    var sc = this.isShortcutsPage();
    if (!this.isEmojiSearchPage() && !sc) {
      origFocus.call(this, key);
      return;
    }
    var n = this._perPage();
    var es = sc ? { results: this._shortcutList().slice(0, n), offset: 0 } : this._searchState();
    var cols = 3;
    try {
      var c = Math.ceil(this.container.clientWidth / this.items[0].clientWidth);
      if (c > 0 && isFinite(c)) cols = c;
    } catch (e) {}
    var count = Math.max(0, Math.min(n, es.results.length - es.offset));
    var i = typeof this.focusIndex === "number" && this.focusIndex >= 0 ? this.focusIndex : 0;
    var moved = false;
    var go = function (delta) {
      var off = es.offset + delta;
      if (off < 0 || off >= es.results.length) return false;
      es.offset = off;
      moved = true;
      return true;
    };
    switch (key) {
      case "ArrowRight":
        if (i + 1 < count) i++;
        else if (go(n)) i = 0;
        break;
      case "ArrowLeft":
        if (i > 0) i--;
        else if (go(-n)) i = n - 1;
        break;
      case "ArrowDown":
        if (i + cols < count) i += cols;
        else if (go(n)) i = i % cols;
        break;
      case "ArrowUp":
        if (i - cols >= 0) i -= cols;
        else if (go(-n)) i = n - cols + (i % cols);
        break;
      default:
        i = 0; // entering the page, or the results changed
    }
    if (moved) this._render();
    count = Math.max(0, Math.min(n, es.results.length - es.offset));
    if (i >= count) i = Math.max(0, count - 1);
    for (var k = 0; k < this.items.length; k++) this.items[k].classList.remove("current");
    for (var r = 0; r < this.rEmoji.length; r++) this.rEmoji[r].classList.remove("current");
    this.focusRecent = false;
    this.focusIndex = i;
    if (count > 0 && this.items[i]) this.items[i].classList.add("current");
    this._renderSearchBar();
  };

  // Entering the search page: load the data, show everything (empty query).
  var origNext = Symbols.prototype._next;
  Symbols.prototype._next = function (key) {
    // Re-read shortcuts on the way in, so edits on config.html show up.
    if (this.emojiShow && (this.pageIndex + 1) % this.PAGES.length === PAGE_SHORTCUTS) {
      this._shortcuts = null;
    }
    origNext.call(this, key);
    if (this.isEmojiSearchPage()) {
      var self = this;
      loadData(function () {
        if (!self.isEmojiSearchPage()) return;
        self._runSearch();
        self._render();
        self._focus();
      });
    }
  };

  // Shortcuts page: a key inserts the whole saved text (the cell shows a short
  // label). An empty slot does nothing and leaves the panel open. Shortcuts
  // don't go into the recent emoji.
  var origSend = Symbols.prototype._sendSymbolByKey;
  Symbols.prototype._sendSymbolByKey = function (key) {
    if (!this.isShortcutsPage() || key === "Backspace") {
      origSend.call(this, key);
      return;
    }
    var i = key === "Enter" ? this.focusIndex : this.NUMBER_KEYS.indexOf(key);
    var text = i >= 0 && i < this._perPage() ? this._shortcutList()[i] : "";
    if (!text) return;
    var self = this;
    this.app.input(text).then(function () {
      if (!self.pendingDeactivating) self.setActive(false);
    });
    this.pendingDeactivating = true;
  };

  function resetSearch(sym) {
    var es = sym._searchState();
    if (es.timer) { clearTimeout(es.timer); es.timer = null; }
    es.mt.clear();
    es.results = [];
    es.offset = 0;
  }

  var origToggle = Symbols.prototype._showOrHideEmoji;
  Symbols.prototype._showOrHideEmoji = function () {
    resetSearch(this);
    origToggle.call(this);
    this._renderSearchBar();
  };

  var origSetActive = Symbols.prototype.setActive;
  Symbols.prototype.setActive = function (t, e) {
    if (!t) resetSearch(this);
    origSetActive.call(this, t, e);
    if (this.recentEmoji) this._renderSearchBar();
  };

  Symbols.prototype._searchChanged = function () {
    var es = this._searchState(), self = this;
    this._runSearch();
    this._render();
    this._focus();
    // Redraw once the multi-tap window closes, to drop the underline.
    if (es.timer) clearTimeout(es.timer);
    es.timer = setTimeout(function () { es.timer = null; self._renderSearchBar(); }, MULTITAP_MS + 50);
  };

  var origKeyup = Symbols.prototype.handleKeyup;
  Symbols.prototype.handleKeyup = function (key) {
    // KaiOS 4.0 renamed Keypad.isInSpellMode() to isSpellMode(); calling the
    // 3.1 name throws a TypeError here, which aborts handleKeyup and stops the
    // symbols/emoji panel from ever opening. Support both spellings.
    var spellMode = this.app.isSpellMode
      ? this.app.isSpellMode()
      : (this.app.isInSpellMode ? this.app.isInSpellMode() : false);
    var stockWouldSkip = this.app._isAsteriskNeeded(this.app.inputLanguage) ||
      this.disabled || spellMode;
    if (stockWouldSkip || !this._isActive || this.emojiFTUShow || !this.isEmojiSearchPage()) {
      origKeyup.call(this, key);
      return;
    }
    var es = this._searchState();
    if (es.mt.press(key)) { this._searchChanged(); return; }
    if (key === "#") {
      if (es.mt.text) { es.mt.clear(); this._searchChanged(); }
      return;
    }
    if (key === "*") return;
    if (key === "Backspace" && es.mt.backspace()) { this._searchChanged(); return; }
    if (key === "Enter") {
      var item = this.items[this.focusIndex];
      if (!item || !item.dataset.symbol) return; // nothing to insert
    }
    origKeyup.call(this, key); // Enter inserts; Backspace on empty closes
  };
})(window);
