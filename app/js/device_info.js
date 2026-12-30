// What config.html needs to know about this phone's stock apps (helpkey_config.js).
// Same shape as the per-phone files in the KaiOS 3 repo (devices/<phone>/keyboard/js/).
window.KbdDevice = {
  name: "TCL Flip 4 5G (T440W)",
  // Not ported to KaiOS 4 (or no such key), so their sections on the Keys tab are
  // hidden: the quick dial key, hold OK and the outside screen light.
  sideKey: false,
  holdOk: false,
  extLight: false,
  // Flashlight is offered per section (star and Messages keys, run by the System
  // app), not for the soft key: the Launcher has no flashlight permission.
  flashlight: false,
  // The star key and the Messages key: patched System app (tools/build_apps.py
  // system, media/tclkeys_system.js). heartKey shows the favkey section.
  heartKey: true,
  favKey: {
    name: "Star key",
    hint: "The key with the star. It works everywhere, not only on the home screen. " +
      "Needs the patched System app. Applies on the next press. Default = favorite " +
      "contacts. \"Take a screenshot\" saves the screen to DCIM/screenshots, like * and # together."
  },
  smsKey: true,
  // The home screen's right soft key (stock: Contacts): patched Launcher
  // (tools/build_apps.py launcher, media/tclhome_launcher.js).
  homeSoftRight: true,
  // Home screen arrows: Down / Left / Right in the patched Launcher, Up in the
  // patched System app (it opens Instant Settings before the Launcher sees it).
  homeKeys: true,
  homeKeysHint: "What the arrow keys do on the home screen. Down, Left and Right need the " +
    "patched home screen; Up needs the patched System app. Applies on the next press.",
  homeKeyExtras: [
    ["flashlight", "Flashlight on/off", ["up"]],
    ["sidemenu", "Open side menu", ["down", "left", "right"]],
    // Opened by the System app; the Launcher only skips its own action.
    ["quicksettings", "Open Instant settings (needs the patched System app)", ["down", "left", "right"]]
  ],
  // Phone tab: the switch for the startup "SIM-Based customization" screen.
  carrierSetup: true,
  // Stock actions, shown next to each arrow's name.
  arrows: { up: "Instant settings", down: "KaiWeather", left: "side menu", right: "Camera" },
  sosHint: "",
  // The stock Launcher fills an empty slot with the matching app from its second
  // list: KaiStore, Browser, KaiWeather, KaiNews, Search.
  sideHint: "An app that isn't installed is replaced by the phone: slot 1 KaiStore, 2 Browser, 3 KaiWeather, 4 KaiNews, 5 Search.",
  // The Launcher's own list (firstCarouselApps), in order.
  sideMenu: [
    { name: "WhatsApp", manifestUrl: "http://whatsapp.localhost/manifest.webmanifest" },
    { name: "Facebook", manifestUrl: "http://facebook.localhost/manifest.webmanifest" },
    { name: "YouTube", manifestUrl: "http://youtube.localhost/manifest.webmanifest" },
    { name: "Maps", manifestUrl: "http://cached.localhost/maps/manifest.webmanifest" },
    { name: "Assistant", manifestUrl: "http://assistant.localhost/manifest.webmanifest" }
  ]
};
