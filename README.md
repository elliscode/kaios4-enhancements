# KaiOS 4 keyboard debounce (TCL Flip 4 5G / T440W)

> This repo is for KaiOS 4. If you have a KaiOS 3 device, please go to the
> `kaios3-enhancements` repo.

Replaces the stock keyboard on the **TCL Flip 4 5G, model T440W** (KaiOS 4.0,
Gecko 123, Android 14 base) with a patched build that adds a configurable
**same-key debounce/cooldown**, a four-page emoji panel, predictive-mode
next-word rules, voice typing on the Call key, and a tabbed settings page. Nothing under `/system` is modified. The suggestion bar is pink
so it is easy to tell that the patched build is live.

![Animation: typing "Hello, this is KaiOS 4 running with our enhanced keyboard" in predictive mode, with word suggestions in the pink bar](docs/img/keyboard.webp)

The keyboard feature set is the same as `kaios-debounced-keyboard` (now
`kaios3-enhancements`: Nokia 2780, BLU B300V, Iris Flip on KaiOS 3.1), caught
up with it on 2026-12-23. The code is rebuilt on top of the KaiOS 4.0 stock keyboard, because
the T440W ships a different stock keyboard and the 3.1 build cannot be
installed on it as-is.

## What this repo contains

- `app/` — patched keyboard source: the KaiOS 4.0 stock app plus
  `js/debounce*.js`, `js/predict*.js`, `js/voice_*.js`, `js/emoji_data.js`,
  `js/config*.js`, `js/helpkey_config.js`, `js/cache_refresh.js`,
  `js/device_info.js`, `sounds/silent.ogg` and `config.html`.
- `vendor/stock/` (gitignored) — this phone's stock apps (Launcher, System,
  Clock, Gallery, Video, Settings, Messages, …), for planning ports of the
  KaiOS 3 repo's other-app patches. Copied from the eMMC backup's `system_a`
  (`/system/b2g/webapps/`); every zip's SHA-256 matched the phone on
  2026-12-23. `SHA256SUMS.txt` next to each.
- `build/deploy/application.zip` — signed package (`META-INF/zigbert.rsa`,
  `manifest.mf`, `.sf`), with its update manifest `build/deploy/m` and
  `SHA256SUMS.txt`.
- `build/rollback/` — stock keyboard packages for restoring the original.
- `deploy/fs_recover.js` — rollback to the stock keyboard.
- `deploy/probe.js`, `deploy/vroot_list.js` — read-only diagnostics (privileged
  API probe, list of installed app vroots).
- `tools/` — build, packaging, signing, the dev server and unit tests.
- `docs/img/` — the animations in this README.
- `profiles/100ms-cooldown.json` and `profiles/1s-cooldown.json` — reference
  profiles.
- `profiles/predict.json` — example prediction rules (the built-in defaults).

## How the port is built

Only the keyboard changes are carried over from the 3.1 build. Everything else
is the KaiOS 4.0 stock keyboard.

**Added (copied from the 3.1 repo's `app/`):** `config.html`,
`js/config.js`, `js/config_tabs.js`, `js/cache_refresh.js`,
`js/debounce_config.js`, `js/debounce_core.js`, `js/emoji_data.js`,
`js/predict_config.js`, `js/predict_core.js`, `js/predict_rules.js`,
`js/voice_config.js`, `js/voice_typing.js`, `sounds/silent.ogg`.

**Copied, then changed for this phone:**

- `js/debounce.js`: also makes `#candidates-scrollable` transparent. 4.0's
  stock CSS paints that strip (the one holding the suggested words) white, so
  without this the pink only shows to the right of the words.
- `js/keypad_emoji.js`: 4.0 has no `#symbols-content` wrapper and renamed
  `isInSpellMode()` to `isSpellMode()`; different default shortcuts (below).
- `js/helpkey_config.js` and `config.html`: a `homeKeys` flag that hides the
  home screen arrow section; the "Load from URL" default points at this
  repo's `profiles/predict.json` on GitHub (live once pushed).
- `js/device_info.js`: this phone's file (the 3.1 repo keeps one per phone in
  `devices/`). Every Keys-tab section needs a patched Launcher or System app,
  which this phone doesn't have yet, so they are hidden. The Phone tab works
  through stock settings that KaiOS 4 still uses (checked in the stock apps):
  side menu `home.customization.sidemenu`, browser start page
  `browser.homepage.url`, `message.sent-sound.enabled` and
  `notification.ringtone`.
- `index.html` (script tags, voice typing added), every language copy of the
  manifest (`audio-capture` permission for voice typing; version/origin at
  build).

**Kept from 4.0 stock:** `keypad.js`, `keypad_t9.js`, `keypad_maps.js`,
`keypad_symbols.js`, `keypad.json`, `imeconnect_sdk.js`, `keyboard.css`,
locales, and the 4.0-only files (`js/copy_paste.js`, `js/keypad_ftu.js`, the
`ko-KR` / `zh-CN` locales, the extra `style/images/img-input-*` /
`img-keypad-*` icons). The package also keeps 4.0's stock permissions.

Compatibility checks against 4.0:

| Check | Result |
| --- | --- |
| 3.1 stock vs 4.0 stock `keypad_emoji.js` | byte-identical, so the emoji block applies unchanged |
| `Keypad.prototype.handleKeyEvent` (the debounce hook) | present |
| Every `Symbols.prototype.*` hook the emoji block wraps (`_focus`, `_next`, `_sendSymbolByKey`, `_showOrHideEmoji`, `setActive`, `handleKeyup`, `start`, `getPages`) | all present |
| `Emoji.prototype.start` (wrapped by the emoji block) | present |

## Build

```sh
make test                          # every Node test
make build                         # -> build/deploy/application.zip + build/deploy/m
```

The build puts `profiles/predict.json` (the only copy of the built-in rules)
into the packaged `js/predict_core.js`, and writes `files.json` (every file in
the package) for the config page's **Refresh keyboard files** button.

`build_deploy.sh` sets `b2g_features.origin` to `keyboard`, the bare app name.
`kaios4-install-app.sh` derives the app's name from it, and
`http://keyboard.localhost` there fails with `{"error":"Invalid app name"}`.
(The WebSocket `installPackage` path wanted the full origin instead, and
returned `InvalidOrigin` for the bare name, but that path can't replace the
preloaded keyboard anyway.)
The install is treated as an **update of the preloaded `keyboard` app**
rather than a side-by-side `keyboard1`, and the apps service points the
`keyboard` vroot at `/data/local/webapps/installed/keyboard` instead of the
copy in `/system`.

It also stamps every local `js/*.js` and `style/*.css` reference in
`index.html` with `?v=<build timestamp>` (see the cache section below).

## Install

**Everything at once** (keyboard, System app, Launcher, Gallery, Video, Clock,
Call screen), with the phone on USB:

```sh
make build apps          # only if something changed
tools/install.sh t       # installs everything, then reboots once
tools/install.sh check   # what's on the phone; changes nothing
```

It checks the phone, the packages and the stock versions they were built from
before changing anything, skips apps that already match, and doesn't reboot if
one fails. After the reboot, run `check` again and **make and receive a call**
(the call screen is patched too).

One app, and back to stock (same second letters as the KaiOS 3 repo, `t` for
TCL in front):

| App | Install | Back to stock |
|---|---|---|
| Keyboard | `td` | `tr` |
| System | `ts` | `tt` |
| Launcher | `tp` | `tq` |
| Gallery | `tg` | `th` |
| Video | `tv` | `tw` |
| Clock | `ta` | `tu` |
| Call screen | `to` | `tj` |

It needs the `tcl-flip-4-root` repo next to this one (or `TCL_ROOT_REPO=<folder>`)
and, for the System app, that repo's boot hook (below).

### The keyboard on its own

The package is installed with `scripts/kaios4-install-app.sh` from the
`tcl-flip-4-root` repo:

```sh
scripts/kaios4-install-app.sh build/deploy/application.zip
```

That script talks to the api-daemon apps actor over its unix socket
(`/data/local/tmp/apps-uds.sock`). On KaiOS 4 this is the path that can replace
a preloaded app such as `keyboard`; the WebSocket `installPackage(updateUrl)`
path returns `InvalidOrigin` for them. It requires root (`adb root` /
permissive SELinux), and it clears `/data/cache/*` after installing.

Reboot afterwards. Pink bar = patched keyboard live.

Tune it at `http://keyboard.localhost/config.html`. Changes apply without a
redeploy and survive a reboot. The default is a 125 ms same-key cooldown in
every input mode, with the gap rules off, and a 500 ms Select cooldown; the
page also has 100 ms, 1 s and defaults buttons.

### Updating the build: the cache trap

Installing a new package is **not enough** on its own. Gecko caches app
documents and scripts **by URL**, and a reinstall keeps the same URLs, so the
phone keeps running the old JS. This fails silently: the server sends the new
bytes, `curl` shows the new bytes, and nothing on screen changes.

To diagnose it, compare the file the server sends against the URL the keyboard
actually requests (the api-daemon logs each request):

```
"GET /js/keypad_emoji.js HTTP/1.1" keyboard.localhost 200 7358
```

If that request has **no query string**, the phone is running a cached
`index.html` and never sees a versioned `<script src>`.

Two defences are in place:

1. `tools/build_deploy.sh` adds `?v=<build timestamp>` to every local script
   and stylesheet, so each new package uses new URLs.
2. `kaios4-install-app.sh` wipes `/data/cache/*` after installing, so a cached
   `index.html` cannot survive.

When a change appears to do nothing, check the cache before the code.

## How the settings work

A **bounce** is the key contact chattering and producing a ghost repeat of the
same key: one press of 4 gives "44". Every rule compares a press only with the
previous *kept* press of the **same key**, so typing different keys quickly is
never affected.

Only `0`–`9`, `*`, `#`, Backspace, the arrows and the soft keys are filtered.
Select has its own simpler cooldown (below). Call, End and everything else are
never touched.

The soft keys, and Backspace on an empty field (where it works as Back), get
the cooldown and the hard gap but never the soft window, so a real press is
never delayed. That stops a bounced right soft key from skipping past the
intended symbols page, and a bounce on the Backspace that deletes the last
character from leaving the app as Back.

| Setting | Default | What it does |
| --- | --- | --- |
| Enabled | on | Master switch for the whole filter. |
| Hard gap | 0 ms (off) | A press that comes less than this long after the same key is **released** is always dropped. |
| Soft gap | 0 ms (off) | Between hard gap and soft gap the press is held back for *Short hold* to decide. |
| Short hold | 0 ms (off) | In the soft window: released within *Short hold* → bounce, dropped. Still held → real, delivered *Short hold* ms late. |
| Cooldown: T9 / Abc / abc / ABC / 123 | 125 ms each | A press that comes less than this long after the last kept **press** of the same key is dropped. One value per input mode. |
| Select cooldown | 500 ms | A second Select within this long after the last one is dropped. `0` turns it off. |
| Show JS marker | off | A 10 px bar left of the suggestion strip: green if the current mode's cooldown is > 0, yellow if it is 0. |
| Debug console log | off | Logs every decision (`[debounce] …`, `[predict] …`) to the console / `adb logcat`. |

**Recommended: cooldown only, 125 ms** (the defaults). On the Nokia 2780 a
120 ms cooldown alone gave 40/40 rapid presses on 3 and 6 with no doubles,
and holding a key about 0.5 s and letting go gave no doubled character
either. The gap settings are still there if your phone needs them.

The multi-tap modes (Abc / abc / ABC) depend on fast repeats of the same key
(2-2-2 = "c"), so their cooldown should stay short. 123 and T9 can go higher,
since the same key is rarely needed twice in quick succession there.

**Select cooldown.** In predictive mode, the first Select commits the
highlighted word. If that press bounces, the second Select is no longer
committing a word, so it goes to the app, and in Messages that sends the text.
The Select cooldown drops that ghost. To send on purpose, wait at least **0.5 s**
after the Select that picked the word.

### Do they override each other?

No. A press has to pass **both** checks, and the cooldown runs first
(`app/js/debounce.js`). They measure from different moments: the cooldown
counts from when a key is **pressed**, the gap rules count from when it is
**released**. After a short tap both windows cover the bounce. After a long
hold the cooldown has already run out by the time the key is released, so only
the gap rules can catch a bounce on release (with the gap rules on; the
defaults have them off, and on the 2780 that didn't produce doubles).

### Profiles

The **100 ms** and **1 s** buttons (and `profiles/*-cooldown.json`) set hard
gap, soft gap and short hold to 0, like the defaults, and set all five
cooldowns to 100 or 1000 ms. The 1 s profile also blocks fast multi-tap:
2-2-2 → "c" becomes impossible.

## Emoji panel

Press `*` for the symbols panel and the left soft key for emoji. The right soft
key steps through four pages:

1. **Page 1:** stock emoji 1–12.
2. **Page 2:** stock emoji 13–24.
3. **Search:** type with multi-tap (2–9 letters, 0 space, `#` clears,
   Backspace deletes), then pick with the arrows and OK. Down/Up past the
   edge of the grid moves through the results. An empty search lists every
   emoji.
4. **Shortcuts:** up to 12 saved texts. Keys 1–9, `*`, 0, `#` insert the
   whole text at once, or move with the arrows and press OK. The bar above
   the grid shows the full text of the one in focus.

The row above the grid shows the 6 most recent emoji on pages 1 and 2 (press
Up to reach it).

![Animation: from the symbols panel through both emoji pages to the search page, typing "heart", then picking the red heart, which lands in the text field](docs/img/emoji-search.webp)

![Animation: in the browser's address bar, through the emoji pages to the shortcuts page, picking the first shortcut, which fills in the settings page's address and opens it](docs/img/shortcuts.webp)

Shortcuts are edited on `config.html` under **Shortcuts**, one per line, and
stored in localStorage `keyboard.shortcuts.v1`. Until custom ones are saved,
the defaults are the config page's address and a line that prints the user
agent to the log (`adb logcat -d | grep -F "[ua]"`):

```
http://keyboard.localhost/config.html
javascript:console.log('[ua] ' + navigator.userAgent)
```

A phone that saved its own list keeps it: **Reset to defaults**, then
**Save**, to get these.

Search covers the 1,805 emoji (Emoji 13.0, no skin-tone variants) that the
phone's Noto Color Emoji font can draw. `app/js/emoji_data.js` is generated by
`tools/gen_emoji_data.py` from Unicode's `emoji-test.txt` 13.0 and the CLDR 38
English names. It loads the first time the search page opens. While typing
there, the debounce filter uses the `abc` cooldown, so multi-tap works as long
as that cooldown is below the tap speed.

## Prediction rules (predictive / T9 mode)

After TouchPal builds its word list, the keyboard puts the words of your rule
at the front, so one of them becomes the default:

- `4` → always **"I"** (instead of "g").
- `4663` → **"good"** after very / so / pretty…, otherwise **"home"** (listed
  first in the rule), then "good".
- `733` → **"pee"** after "had to", **"see"** after "to".

Rules are keyed by the exact digit sequence. Sequences without a rule are not
touched and cost one object lookup per key press.

```json
{
  "enabled": true,
  "rules": {
    "4":    { "first": "I" },
    "9292": { "first": "wawa" },
    "46": {
      "I'm": ["^", "and", "but", "because"],
      "go":  ["to", "let's", "can", "will"]
    },
    "4663": {
      "home": ["headed", "going", "went", "back"],
      "good": ["very", "so", "pretty", "a"]
    },
    "733": {
      "see": ["to", "can't"],
      "pee": ["had to", "gotta go"]
    }
  }
}
```

- `"first"`: always put that word first. It is added even if TouchPal doesn't
  offer it (`9292` → "wawa").
- Any other key is a word, mapped to the previous words that should move it
  ahead. A previous word can be a phrase of up to 3 words (`"had to"`). It
  matches when the words before the cursor end with it. A `.` `!` `?` or new
  line ends a phrase; commas don't.
- A rule's words always show, in the order listed (inserted if TouchPal
  doesn't offer them). Reorder them in the JSON to change that order. Words
  whose previous words match jump ahead of them: the longest matching phrase
  first ("had to" beats "to"), then list order. `"first"` beats them all.
  Words TouchPal offers but the rule doesn't list come after.
- `"^"` means *no previous word* (start of message): the start of the field,
  or after `.` `!` `?` or a new line. It must be on its own, not inside a
  phrase.
- Matching ignores case ("I" matches `"i"`), and apostrophes count as part of
  a word ("there's"). Any characters are allowed in a word ("D&D"). Capitals
  in a rule word are kept ("I", "I'm"). An all-lowercase rule word keeps
  TouchPal's casing if TouchPal offers it.
- Arrow keys still scroll through the whole list after a reorder.

The full default set is in `profiles/predict.json`. There are three ways to
change it, all on `config.html` under **Prediction rules**:

1. **Edit on the phone**: change the JSON, **Validate**, **Save**.
2. **Load from URL** via the dev server: run `python3 tools/serve.py` and
   `tools/reverse-all.sh` (`adb reverse tcp:8088 tcp:8088`), then press
   **Load** with `http://127.0.0.1:8088/profiles/predict.json`, and **Save**.
3. **Load from URL** from this repo's `profiles/predict.json` on GitHub (the
   address the box starts with). Press **Load**, then **Save**. Any other URL
   works if it sends `Access-Control-Allow-Origin`, e.g. a gist, or the
   owner's hosted copy at `https://keyboard.elliscode.com/rules/predict.json`.

**Load** uses `XMLHttpRequest` rather than `fetch()`, because on KaiOS
`fetch()` GETs from an installed app to CloudFront have failed with
`NetworkError` while XHR to the same URL works. It sends no extra request
headers, so there is no CORS preflight, and it adds a unique `?_=<timestamp>`
to the URL so the phone's HTTP cache is never used. Network errors are retried
up to 3 times. The last URL used with **Load** is remembered (localStorage
`keyboard.predict.url.v1`).

Saved rules apply within about 1 s, with no reboot.

## Voice typing (Call key)

Press **Call** in any text field: the keyboard records up to 60 s, the
keyboard server has Gemini transcribe it, and the text is typed at the
cursor. **Call** or **Select** stops, **Back** cancels. It needs a login
once every 4 months on `config.html` → **Voice**. A page can opt a field out
with `x-inputmode="no-voice"`. Same code as the 3.1 repo (its README has the
details); the 4.0 Keypad has every hook it uses. The mic needs the
`audio-capture` permission: if the popup says the microphone can't be used,
the install kept the stock permissions.

### The voice server

**The default server, `https://api.keyboard.elliscode.com`, is the author's own
and is for personal use only.** It is not a public service, and it only lets in
the phone numbers in its `ADMIN_PHONES`. To use voice typing yourself, run your
own server; writing it is left as an exercise for the reader. The author's
server code is in `elliscode/kaios-debounced-keyboard-server` (`lambda/voice.js`
and `lambda/gemini.js`, plus the voice login in `lambda/auth.js`), as a
reference.

Enter your server's address on the config page: **Voice** tab →
**Voice server**, then **Save server**. **Use default** (or saving the box
empty) goes back to the default. Saving a different server logs you out,
because a login only works on the server that issued it.

The setting is stored in localStorage `keyboard.voice.server.v1`. It must be
a full `http://` or `https://` address; a trailing `/` is dropped. Every
request is a `POST` to `<server>/voice/<route>` from the origin
`http://keyboard.localhost`, so the server must allow that origin (CORS). The
body is JSON sent as `text/plain` with no extra headers, so there is no CORS
preflight. Replies are JSON. On an error, a `message` field is shown to the
user, and a 401 forgets the login.

| Route | Body | Reply |
|---|---|---|
| `/voice/otp` | `{phone}`: 10 digits | 200 once a code has been texted |
| `/voice/login` | `{phone, otp}` | `{token, expiresAt}`: `expiresAt` in Unix seconds |
| `/voice/check` | `{token}` | 200 if the login is still good (optionally `{expiresAt}`), 401 if not |
| `/voice/logout` | `{token}` | 200 |
| `/voice/transcribe` | `{token, audio, mimeType}`: `audio` is base64; `mimeType` is `audio/wav` (16 kHz mono 16-bit) or `audio/ogg` | `{text}` |

## Settings page tabs

`config.html` shows one tab at a time: **Typing** (debounce, Refresh keyboard
files), **Rules**, **Voice**, **Shortcuts**, **Keys** (empty on this phone
for now) and **Phone** (side menu, browser start page, message sent sound,
notification tone, startup carrier setup). `config.html#rules` (etc.) opens a
given tab.

**Startup carrier setup** turns off the "SIM-Based customization is in
progress" screen that flashes up at every start. Why it appears every time
(found 2026-12-23 from a boot log): the System app (`js/sim_config.js`) opens
the stock Customization app at each start while `sim.base.customization.enabled`
is true. It checks for the SIM before the SIM has registered, finds none, and
(a TCL addition) runs anyway. With no SIM it falls back to `profiles/00000/`,
which the Customization app doesn't ship, so the run fails
(`notifyCompleted … resultCode=1`). Only a successful run saves
`offlineApplied`, so the next start tries again. It has never applied anything
on this phone (`offlineApplied` doesn't exist and
`sim.base.customization.completed` is false), so turning it off loses nothing.

## Home screen and phone keys (patched Launcher and System app)

The Keys tab of the settings page sets these; each needs a patched stock app,
built from `vendor/stock/` by `make apps` (`tools/build_apps.py`: exact-text
edits that must each match once, plus a script from `media/` prepended; the
build stops if a patched file comes out smaller than the stock one).

| Key | Setting | Runs in |
|---|---|---|
| Home screen right soft key (stock: Contacts) | `homekey.action.softright` | Launcher, `media/tclhome_launcher.js` |
| Home screen Down / Left / Right (stock: KaiWeather, side menu, Camera) | `homekey.action.{down,left,right}` | Launcher; "Open Instant settings" in the System app |
| Home screen Up (stock: Instant settings) | `homekey.action.up` | System app, `media/tclkeys_system.js` |
| Star key (stock: favorite contacts) | `favkey.action.press` | System app |
| Messages key (stock: Messages) | `smskey.action.press` | System app |

The star and Messages keys can also **take a screenshot** (`screenshot`): the
same as `*` and `#` together (a PNG in `DCIM/screenshots/`), in any app and
during a call.

**Launcher, Gallery, Video, Clock, Call screen.** Each is served through
`/data/local/webapps/vroot/<app>`, a link to a folder. `tools/app_link.sh <app>
patched` pushes `build/<app>/` to `/data/local/webapps/tclpatch/<app>` and
points the link there; `tools/app_link.sh <app> stock` points it back where it
pointed before (saved on the phone the first time: `/system` for built-in
apps, KaiStore's copy for Video). Both reboot (`NOREBOOT=1` skips that). Don't
install them with `kaios4-install-app.sh`: the signed, store-style copy didn't
work as the home screen.

**System app.** Gecko loads it straight from
`/system/b2g/webapps/system/application.zip` when b2g starts, so the patched
copy is bind-mounted over that file at boot, before b2g starts:
`/odm/etc/init/tclpatch.rc` (tcl-flip-4-root: `TCLPATCH=1 scripts/patch-odm.sh`,
then a flash of `odm_a` + `vbmeta_a`) runs `/data/local/tclpatch/boot.sh`
(`tools/tclpatch_boot.sh`). `tools/system_patch.sh install` pushes the patched
zip and that script; `off` / `on` turn it off and on at the next boot;
`status` shows its log. The script skips the mount if the stock file changed
(a system update).

**Gallery and Video** (`tools/app_link.sh gallery|video patched`), the KaiOS 3
repo's speed-ups, unchanged (every edit matches this phone's stock code once):

- one storage walk per scan instead of two (each app gets its own patched copy
  of the shared MediaDB as `js/mediadb.js`; Music and the rest keep the stock
  one);
- a rescan when you come back to the app only if the last one is more than
  5 minutes old;
- no fixed 1 s pauses while loading the list;
- Gallery shows the rest of the list right after the first 12 thumbnails;
- Video doesn't scan while the list loads, and the list no longer stops at
  10 videos (stock passed the result of a function call instead of the
  function).
- Video: no KaiAds. The ad library is left out, so no "online suggestion" page
  of ad categories, no banner in the list and no full-screen ad.

Video is built from KaiStore's 3.2.16, the copy the phone runs
(`/data/local/webapps/installed/video`, saved as
`vendor/stock/video-installed/`), not the factory 3.0.15 in `/system`. Its
KaiStore signature is left out. A KaiStore update to Video would reinstall it
and point the link back at the store copy (ads and all). Both log startup
timings to logcat as `GeckoDump` lines tagged `[gperf]` / `[vperf]`
(`media/perf_log.js`).

**Browser (also the System app):** as on KaiOS 3,

- `#` no longer opens the "Shortcut Keys" help pages (browser and pop-up
  windows; in a browser window it goes on to the page), the shortcut tips icon
  never shows, and its "Hide / Show shortcut tips" options menu item is gone.
  The shortcuts themselves (1/3 zoom, 2 top, ...) still work.
- Top Sites grow by rows of 3 instead of a fixed 6 slots (up to 60). When
  every slot is taken, the "Select a spot" picker offers a new row; Up/Down
  move a row there.
- No KaiStore apps row on the browser home page; the Top Sites grid scrolls.

**Notices (System app):** the soft keys do nothing for 500 ms after the panel
opens. The home screen's left soft key opens Notices, where the same key is
"Clear" (right: "Clear all"), so a bouncing key cleared a notice at once.

**Notification pop-ups (System app):** the message text wraps instead of being
cut off after one line.

**Dialer (Launcher):** the keyboard's **123 cooldown** also applies to the
dialer, whose number field never goes through the keyboard: a repeat of the
same key within the cooldown is dropped (`media/dial_debounce.js`). The config
page copies the value to the system setting `dialer.debounce.cooldown` on Save
and each time it opens (0 when the debounce is off; 125 ms if never written).
To see drops: `adb logcat -d | grep ldebounce`.

**Call screen** (`tools/app_link.sh callscreen patched`): the KaiOS 3 repo's fix
for a call that shows only a blank page (no number, no soft keys, can't answer)
until a reboot. The System app loads this page once and reuses it for every
call; if its connection to api-daemon never finished or was lost, nothing
retried. `media/callscreen_fix.js` reloads the page then. This phone's
`js/index.js` has the same setup code as KaiOS 3's, and `lib_session.js` skips
the call screen the same way; the glitch itself hasn't been seen here. Reloads
show up in `adb logcat -d | grep csfix`.

- The page runs in the main b2g process, so **nothing in it may block**: on
  KaiOS 3 a version that read `sessionStorage` froze the phone at the splash
  screen. `tools/test_callscreen_fix.mjs` checks for that.
- A broken call screen means calls can't be answered. Install it on its own,
  and right after the reboot make a call and have someone call you. To undo:
  `tools/app_link.sh callscreen stock`.

The dialer cooldown, screenshot action, wrapped pop-ups and call screen fix were
ported and installed 2026-12-29 (clean boot). **Not tried yet:** a call, a dropped
bounce in the dialer, the screenshot action and a long pop-up.

**Screenshots from the computer (System app):**
`python3 tools/adb_screenshot.py --out shot.png` saves what's on the phone's
inside screen over USB (`--many`: Enter takes one more). `adb shell screencap`
can't: it fails with "Failed to get ID for any displays".

- `media/adb_screenshot_system.js` asks `http://127.0.0.1:18765` whether a
  screenshot is wanted; the tool points that port at itself with `adb reverse`
  and removes it at the end.
- It uses the stock capture, but leaves no file, vibration or notice on the
  phone. `*` + `#` still work, and those pictures aren't sent to the computer.
- It starts 30 s after boot. With no USB power it makes no requests; plugged in
  with no tool running, one refused loopback request every 3 s.
- While the phone is plugged in, anything on it that listens on port 18765
  could ask for a screenshot too.
- Installed 2026-12-29; a screenshot of the home screen worked.

**Not ported from KaiOS 3:** its copy/paste (KaiOS 4 has its own).

**Clock** (`tools/app_link.sh clock patched`): our own alarm and timer tone,
Nuclear (`media/sounds/nuclear.ogg`, in the Clock package as
`/sounds/nuclear.ogg`), at the end of the tone list. TCL's Clock has two
lists (KaiOS tones ending at Woody, TCL's ending at Xylo) and shows one by its
`ringtoneType` setting, so it's added to both.

**Never restart b2g by hand** (`stop b2g; start b2g`): the screen stays blank
until a full reboot, patched or not. Always `adb reboot`.

## Rollback

`build/rollback/` holds the stock keyboard packages, and `deploy/fs_recover.js`
puts the stock keyboard vroot entry back (it renames the current entry to
`keyboard.ours-<time>` and deletes nothing). Reboot afterwards.
