/**
 * config_tabs.js: shows one part of config.html at a time. The buttons in
 * <nav class="tabs"> (data-tab="x") switch between <section id="tab-x">.
 * The last tab shown is remembered in localStorage; #x in the address picks
 * a tab too (config.html#rules). Every section stays in the page, hidden or
 * not, so the other scripts work as before.
 */
(function () {
  "use strict";
  var KEY = "config.tab";
  var buttons = Array.prototype.slice.call(document.querySelectorAll("nav.tabs button[data-tab]"));
  if (!buttons.length) return;
  var names = buttons.map(function (b) { return b.getAttribute("data-tab"); });

  function show(name) {
    if (names.indexOf(name) < 0) name = names[0];
    buttons.forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-tab") === name);
    });
    names.forEach(function (n) {
      var sec = document.getElementById("tab-" + n);
      if (sec) sec.classList.toggle("hidden", n !== name);
    });
    try { localStorage.setItem(KEY, name); } catch (e) {}
    return name;
  }

  buttons.forEach(function (b) {
    b.addEventListener("click", function () {
      show(b.getAttribute("data-tab"));
      window.scrollTo(0, 0);
    });
  });

  // "Edit JSON" on the Rules tab: shows / hides the rules JSON box.
  var editToggle = document.getElementById("pr-edit-toggle");
  var editBox = document.getElementById("pr-edit");
  if (editToggle && editBox) {
    editToggle.addEventListener("click", function () {
      var open = editBox.hidden;
      editBox.hidden = !open;
      editToggle.setAttribute("aria-expanded", open ? "true" : "false");
      editToggle.textContent = open ? "Hide JSON ▾" : "Edit JSON ▸";
    });
  }

  var start = (location.hash || "").slice(1);
  if (names.indexOf(start) < 0) {
    try { start = localStorage.getItem(KEY) || ""; } catch (e) { start = ""; }
  }
  show(start);

  // The page's real size in the phone's browser (for screenshots), in logcat:
  // when it opens and whenever it changes (the browser's zoom changes it).
  function logViewport(why) {
    try {
      console.log("[config] viewport " + window.innerWidth + "x" + window.innerHeight +
        " dpr=" + window.devicePixelRatio + " (" + why + ")");
    } catch (e) {}
  }
  logViewport("open");
  window.addEventListener("resize", function () { logViewport("resize"); });
})();
