// Runs in the page's own world. Asks the site's player to load further ahead, so that short
// dips in the connection go unnoticed. Works for players built on hls.js that can be found
// from the page. Nothing else about the player is changed.
(() => {
  const AHEAD = { maxBufferLength: 120, maxMaxBufferLength: 600, maxBufferSize: 100e6 }; // seconds, seconds, bytes
  const BEHIND = 30; // seconds kept for skipping back, so that the rest can hold what is ahead

  function raise(config) {
    for (const [name, value] of Object.entries(AHEAD)) if (config[name] < value) config[name] = value;
    if (config.backBufferLength > BEHIND) config.backBufferLength = BEHIND;
  }

  const isHls = (o) => typeof o?.loadSource === 'function' && typeof o.config?.maxBufferLength === 'number';

  /** Plain values only: running a page's getters could have effects of its own. */
  function values(o) {
    const out = [];
    for (const name of Object.getOwnPropertyNames(o)) {
      const v = Object.getOwnPropertyDescriptor(o, name)?.value;
      if (v && typeof v === 'object' && v !== window && !(v instanceof Node)) out.push(v);
    }
    return out;
  }

  addEventListener('super-subs-buffer', (e) => {
    const video = e.composedPath()[0];
    if (!(video instanceof HTMLVideoElement)) return;
    const defaults = window.Hls?.DefaultConfig;
    if (defaults?.maxBufferLength) raise(defaults); // for the next episode
    const places = [window];
    for (let el = video; el && places.length < 8; el = el.parentElement) places.push(el);
    const seen = new Set();
    for (const place of places) {
      try {
        for (const a of values(place)) {
          for (const o of [a, ...values(a).slice(0, 200)]) {
            if (seen.has(o)) continue;
            seen.add(o);
            if (isHls(o) && (!o.media || o.media === video)) raise(o.config);
          }
        }
      } catch { /* an object that does not like being looked at */ }
    }
  }, true);
})();
