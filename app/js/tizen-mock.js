/* Mock Tizen shim - used ONLY for desktop/headless testing.
 * It does nothing when the real window.tizen exists (i.e. on the TV).
 * Test switches (URL query): ?mockUsb=1  simulate a USB drive with sample tracks
 *                           ?mockLaunch=ok  make app launches report success
 * It never touches HDMI, sources, or settings. */
(function (w) {
  "use strict";
  if (w.tizen) return;
  if (!/[?&]mock=1/.test(String(w.location.search || ""))) return;
  var q = String(w.location.search || "");
  var usb = /[?&]mockUsb=1/.test(q);
  var launchOk = /[?&]mockLaunch=ok/.test(q);
  w.__TIZEN_MOCK__ = { launches: [], registeredKeys: [], exited: false };

  function wavDataUri(seconds, freq) {
    var rate = 8000, n = rate * seconds, buf = new ArrayBuffer(44 + n), v = new DataView(buf);
    function str(o, s) { for (var i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); }
    str(0, "RIFF"); v.setUint32(4, 36 + n, true); str(8, "WAVE"); str(12, "fmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
    str(36, "data"); v.setUint32(40, n, true);
    for (var i = 0; i < n; i++) v.setUint8(44 + i, 128 + Math.round(20 * Math.sin(2 * Math.PI * freq * i / rate)));
    var bin = "", bytes = new Uint8Array(buf);
    for (var j = 0; j < bytes.length; j++) bin += String.fromCharCode(bytes[j]);
    return "data:audio/wav;base64," + btoa(bin);
  }

  function file(name, dir, uri) {
    return { name: name, isDirectory: !!dir, isFile: !dir, toURI: function () { return uri || ""; } };
  }
  var tree = {
    "removable_sda1": [
      file("Music", true),
      file("Sample Track 01.mp3", false, wavDataUri(6, 440)),
      file("Sample Track 02.wav", false, wavDataUri(6, 523)),
      file("cover.jpg", false),
      file("notes.txt", false)
    ],
    "removable_sda1/Music": [
      file("Sample Track 03.flac", false, wavDataUri(6, 659)),
      file("Sample Track 04.m4a", false, wavDataUri(6, 392))
    ]
  };

  w.tizen = {
    __mock: true,
    application: {
      launch: function (id, ok, err) {
        w.__TIZEN_MOCK__.launches.push(id);
        setTimeout(function () {
          if (launchOk) { if (ok) ok(); }
          else if (err) err({ name: "NotFoundError", message: "Mock: application not installed" });
        }, 10);
      },
      getCurrentApplication: function () {
        return { exit: function () { w.__TIZEN_MOCK__.exited = true; } };
      }
    },
    tvinputdevice: {
      registerKey: function (k) { w.__TIZEN_MOCK__.registeredKeys.push(k); },
      getSupportedKeys: function () { return []; }
    },
    filesystem: {
      listStorages: function (ok) {
        setTimeout(function () {
          var list = [{ label: "internal", type: "INTERNAL", state: "MOUNTED" }, { label: "wgt-package", type: "INTERNAL", state: "MOUNTED" }];
          if (usb) list.push({ label: "removable_sda1", type: "EXTERNAL", state: "MOUNTED" });
          ok(list);
        }, 10);
      },
      resolve: function (path, ok, err, mode) {
        setTimeout(function () {
          if (!usb || !tree[path]) { if (err) err({ name: "NotFoundError" }); return; }
          ok({
            listFiles: function (lok) {
              setTimeout(function () { lok(tree[path].slice()); }, 5);
            }
          });
        }, 10);
      }
    }
  };
})(window);
