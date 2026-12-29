/* CREIGNIFICENT Command Deck - app launch map.
 * One place for every Samsung Tizen app ID. Each entry lists candidate IDs in
 * the order they are tried. "verified" records whether a public source lists the
 * ID; nothing here has been tested on the actual TV yet. See README.md. */
(function (w) {
  "use strict";
  w.COMMAND_DECK_APPS = {
    "Netflix":     { ids: ["3201907018807", "11101200001", "org.tizen.netflix-app"], verified: true },
    "YouTube":     { ids: ["111299001912", "9Ur5IzDKqV.TizenYouTube"], verified: true },
    "Spectrum TV": { ids: ["111299001510", "sNUyBbfvHf.SpectrumTV"], verified: true },
    "HBO Max":     { ids: ["3202301029760", "3201601007230"], verified: true },
    "Disney+":     { ids: ["3201901017640", "MCmYXNxgcu.DisneyPlus", "3202009021709", "3202204027038"], verified: true },
    "Paramount+":  { ids: ["3201710014981", "3202110025305"], verified: true },
    "Spotify":     { ids: ["3201606009684", "rJeHak5zRg.Spotify"], verified: true }
  };
})(window);
