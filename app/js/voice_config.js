/**
 * voice_config.js — the "Voice typing" login on config.html.
 *
 * Phone code login against the keyboard server (POST /voice/otp, /voice/login,
 * /voice/check, /voice/logout; see voice_typing.js). The token goes into
 * localStorage keyboard.voice.v1, which the keyboard reads (same origin).
 * The last phone number typed is kept in keyboard.voice.phone.v1.
 *
 * Voice server: empty = the default (the author's personal server). Saving a
 * different one logs out on this phone, since a login belongs to the server
 * that issued it; logging in stores the server with the token.
 */
(function () {
  "use strict";

  var VT = window.VoiceTyping;
  var PHONE_KEY = "keyboard.voice.phone.v1";
  function $(id) { return document.getElementById(id); }

  function setStatus(id, text, isError) {
    var el = $(id);
    el.textContent = text;
    el.className = "status" + (isError ? " error" : "");
  }

  function fmtDate(secs) {
    var d = new Date(secs * 1000);
    return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
  }

  function renderState() {
    var s = VT.readSession();
    if (!s) setStatus("vt-state", "Not logged in.", true);
    else if (s.expiresAt * 1000 <= Date.now()) setStatus("vt-state", "Login expired on " + fmtDate(s.expiresAt) + ". Log in again.", true);
    else setStatus("vt-state", "Logged in until " + fmtDate(s.expiresAt) + ".");
  }

  function phone() {
    var p = $("vt-phone").value.replace(/\D/g, "");
    if (p.length === 11 && p[0] === "1") p = p.slice(1);
    return p;
  }

  function netError(e) {
    setStatus("vt-status", "Couldn't reach " + VT.apiBase() + " after 3 tries (network or CORS): " +
      (e && e.message || e), true);
  }

  function sendCode() {
    var p = phone();
    if (!/^\d{10}$/.test(p)) { setStatus("vt-status", "Enter a 10 digit phone number.", true); return; }
    try { localStorage.setItem(PHONE_KEY, p); } catch (e) {}
    setStatus("vt-status", "Sending…");
    VT.postRetry("/voice/otp", { phone: p }).then(function (r) {
      if (r.status === 200) { setStatus("vt-status", (r.json.message || "Code sent") + ". Enter it below."); $("vt-code").focus(); }
      else setStatus("vt-status", (r.json.message || "Failed") + " (HTTP " + r.status + ")", true);
    }).catch(netError);
  }

  function login() {
    var p = phone();
    var code = $("vt-code").value.replace(/\D/g, "");
    if (!/^\d{10}$/.test(p)) { setStatus("vt-status", "Enter a 10 digit phone number.", true); return; }
    if (!/^\d{6}$/.test(code)) { setStatus("vt-status", "Enter the 6 digit code.", true); return; }
    setStatus("vt-status", "Logging in…");
    VT.postRetry("/voice/login", { phone: p, otp: code }).then(function (r) {
      if (r.status === 200 && r.json.token) {
        VT.writeSession({ token: r.json.token, expiresAt: r.json.expiresAt, apiBase: VT.configuredServer() });
        $("vt-code").value = "";
        renderState();
        setStatus("vt-status", "Logged in. Press Call in any text field to try it.");
      } else {
        setStatus("vt-status", (r.json.message || "Failed") + " (HTTP " + r.status + ")", true);
      }
    }).catch(netError);
  }

  function check() {
    var s = VT.readSession();
    if (!s) { renderState(); setStatus("vt-status", ""); return; }
    setStatus("vt-status", "Checking…");
    VT.postRetry("/voice/check", { token: s.token }).then(function (r) {
      if (r.status === 200) {
        VT.writeSession({ token: s.token, expiresAt: r.json.expiresAt || s.expiresAt, apiBase: s.apiBase });
        renderState();
        setStatus("vt-status", "The server accepts this login.");
      } else if (r.status === 401) {
        VT.writeSession(null);
        renderState();
        setStatus("vt-status", "The server no longer accepts this login. Log in again.", true);
      } else {
        setStatus("vt-status", (r.json.message || "Failed") + " (HTTP " + r.status + ")", true);
      }
    }).catch(netError);
  }

  function logout() {
    var s = VT.readSession();
    VT.writeSession(null);
    renderState();
    if (!s) { setStatus("vt-status", "Already logged out."); return; }
    setStatus("vt-status", "Logging out…");
    VT.post("/voice/logout", { token: s.token }).then(function () {
      setStatus("vt-status", "Logged out.");
    }, function () {
      setStatus("vt-status", "Logged out on this phone (the server couldn't be reached; the token expires on its own).");
    });
  }

  function showServer() {
    var cur = VT.configuredServer();
    $("vt-server").value = cur === VT.API_BASE ? "" : cur;
  }

  function saveServer(value) {
    var before = VT.configuredServer();
    var now = VT.setServer(value);
    if (!now) { setStatus("vt-server-status", "Not saved: enter a full address, like https://voice.example.com", true); return; }
    showServer();
    var s = VT.readSession();
    var msg = now === VT.API_BASE ? "Using the default server." : "Using " + now + ".";
    if (s && (s.apiBase || VT.API_BASE) !== now) {
      VT.writeSession(null);
      renderState();
      msg += " Logged out: log in again on this server.";
    } else if (before === now) {
      msg = "No change. " + msg;
    }
    setStatus("vt-server-status", msg);
  }

  function start() {
    if (!VT || !$("vt-state")) return;
    showServer();
    $("vt-server").placeholder = VT.API_BASE;
    $("vt-server-save").addEventListener("click", function () { saveServer($("vt-server").value); });
    $("vt-server-default").addEventListener("click", function () { saveServer(""); });
    try { $("vt-phone").value = localStorage.getItem(PHONE_KEY) || ""; } catch (e) {}
    $("vt-send").addEventListener("click", sendCode);
    $("vt-login").addEventListener("click", login);
    $("vt-check").addEventListener("click", check);
    $("vt-logout").addEventListener("click", logout);
    renderState();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
