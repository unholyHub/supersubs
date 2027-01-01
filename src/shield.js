// Runs in the page's own world, unlike the other content scripts. Many players collect every
// subtitle track on the video, switch it to hidden and draw the lines themselves, in their own
// style and place. To the page, SuperSubs' track therefore looks like an unused, empty data
// track. Only the page's view of that one track changes: the browser still draws it.
(() => {
  const kept = new Set(); // keeps the changed track objects from being replaced by fresh ones
  const pretend = { kind: 'metadata', mode: 'disabled', cues: null, activeCues: null };

  addEventListener('super-subs-track', (e) => {
    const video = e.composedPath()[0];
    if (!(video instanceof HTMLVideoElement)) return;
    for (const track of video.textTracks) {
      if (track.label !== 'SuperSubs' || kept.has(track)) continue;
      kept.add(track);
      for (const [name, value] of Object.entries(pretend)) {
        Object.defineProperty(track, name, { get: () => value, set() {}, configurable: true });
      }
      track.addEventListener = () => {};
    }
  }, true);
})();
