# SuperSubs

Chrome, Edge, Opera and Firefox extension that finds subtitles in your language and shows them inside a site's own video player.

## Try it

1. Open `chrome://extensions` and turn on Developer mode.
2. Choose **Load unpacked** and pick this folder.
3. Open SuperSubs settings, pick your languages, agree to send searches to your subtitle sources and add a SubDL, SubSource or OpenSubtitles API key.
4. Start a movie or episode, then click the SuperSubs button in the player or the toolbar icon.

### In Firefox

Needs Firefox 153 or newer.

1. Run `npm run firefox`. It writes the Firefox version to `dist/firefox`. Run it again after every change.
2. Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and pick `dist/firefox/manifest.json`. Firefox removes it again when it closes.

To build the package for addons.mozilla.org, zip the contents of `dist/firefox`, with `manifest.json` at the top. The build needs Node 22 or newer and no other packages.

The Firefox version cannot boost the volume of a video file that comes from another server, and does not run in private windows. `build.js` says why.

### In Edge and Opera

Both can load this folder the way Chrome does, from `edge://extensions` or `opera://extensions`.

Their stores get a version of their own, because both ask for one narrow purpose: `npm run edge` and `npm run opera` write it to `dist/edge` and `dist/opera`, without the pop-up blocker (`src/popups.js`, `src/player-click.js` and its switch in Settings). To build a package, zip the contents of that folder, with `manifest.json` at the top.

### One set of files

All browsers run the same files. `build.js` only makes another manifest, and `src/lib/browser.js` tells the browsers apart. In Firefox the menu inside a player can use little more than messages and storage, so anything else goes through `background.js`.

## How it is put together

`src/player-button.js` adds the button to the player's control bar, or to the corner of the video if it finds no bar. Its menu is `popup.html` in a frame.

`src/appearance.js` handles dragging and styles. It sets the cues' own position and `::cue` rules, so the browser still draws them.

`src/shield.js` keeps the site's player from taking over the track and drawing the lines itself.

`src/sync.js` finds the delay by comparing the lines with the voices in the video, or with the site's own subtitles.

`src/boost.js` raises the volume above 100%. `src/buffer.js` asks hls.js players to load further ahead.

`src/keys.js` makes the player's letter shortcuts work on non-Latin keyboard layouts.

`src/shade.js` keeps the player's hover shade from darkening the subtitles.

`src/welcome.html` is the guide that opens after installing. It leads to the first free key, and has the steps for setting up a Bazarr+ server.

`src/lib/local.js` opens a subtitle file from the computer. `src/vendor/unrar` unpacks RAR files. It is an unchanged copy of node-unrar-js 2.0.2 (see its LICENSE.txt), and `src/lib/unrar.js` uses it.

subsunacs.net has no API and its robots.txt keeps programs away from its downloads, so the menu only opens its search page.

Chrome needs no build step. `npm test` runs the unit tests (Node 22 or newer).

## How the search works

1. `src/content.js` reads the page title, metadata and video address in every frame.
2. `src/lib/identify.js` turns that into a title, year, season and episode.
3. `src/lib/search.js` asks every service in `src/providers` at once and ranks the results by language order, then fit.
4. The chosen file is unpacked, decoded and added to the `<video>` element as a text track, which the browser draws.

`src/providers/bazarr.js` talks to the user's own Bazarr+ server (version 2.2 or newer, Distribution Hub turned on). Chrome asks the user to allow that one address when they click the test button.

A new service is one file in `src/providers` with `id`, `name`, `configured`, `search` and `download`.

## Privacy

The privacy policy is `docs/index.html`, shown at https://unholyhub.github.io/supersubs/. Update it when the extension starts to handle data differently.
