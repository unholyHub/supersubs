// Tells popups.js and background.js whether the user's last click was on a video player.
// Loaded before the page's own scripts. An invisible link laid over the player is taken out of
// the way, so that the click reaches the player.
(() => {
  if (globalThis.superSubsPlayerClick) return;
  globalThis.superSubsPlayerClick = true;
  let on = true;
  const tell = (type, detail) => window.dispatchEvent(new CustomEvent(type, { detail }));
  const big = (r) => r.width >= 300 && r.height >= 160;
  const inside = (r, e, below = 0) => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom + below;
  // A muted, endlessly repeating or very short film is decoration or an advertisement.
  const isFilm = (v) => !(v.muted && v.loop) && !(v.duration < 60);

  /** The player under the mouse: a video, a frame that may go full screen, or this whole page if it is such a frame. */
  function playerAt(e) {
    // Controls can sit just below the picture. So can the page's own buttons, which have words on them.
    const worded = e.composedPath().some((n) => (n.localName === 'button' || n.localName === 'a') && /\p{L}{3}/u.test(n.innerText));
    const below = worded ? 0 : 60;
    const video = [...document.querySelectorAll('video'), ...e.composedPath().filter((n) => n.localName === 'video')]
      .find((v) => isFilm(v) && big(v.getBoundingClientRect()) && inside(v.getBoundingClientRect(), e, below));
    if (video) return video.getBoundingClientRect();
    if (window !== top && document.fullscreenEnabled && big({ width: innerWidth, height: innerHeight })) return { left: 0, top: 0, width: innerWidth, height: innerHeight };
    const frame = [...document.querySelectorAll('iframe')].find((f) => (f.allowFullscreen || /fullscreen/.test(f.allow)) && big(f.getBoundingClientRect()) && inside(f.getBoundingClientRect(), e));
    return frame ? frame.getBoundingClientRect() : null;
  }

  const linkOf = (e) => e.composedPath().find((n) => n.localName === 'a' && n.href);
  /** A link that covers much of the player without showing anything is a trap. */
  function isTrap(link, player) {
    const boxes = [link, ...link.querySelectorAll('*')].map((n) => n.getBoundingClientRect());
    const covers = boxes.some((r) => r.width * r.height > player.width * player.height * 0.3);
    return covers && (!link.innerText?.trim() && !link.querySelector('img, svg, picture, video') || !link.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || Number(getComputedStyle(link).opacity) < 0.1);
  }

  for (const type of ['pointermove', 'pointerdown']) {
    addEventListener(type, (e) => {
      const link = on && e.isTrusted && linkOf(e);
      if (!link || !/^(?:_blank|_new|[^_].*)$/i.test(link.target)) return;
      const player = playerAt(e);
      if (player && isTrap(link, player)) link.style.setProperty('pointer-events', 'none', 'important');
    }, { capture: true, passive: true });
  }

  let last = '';
  function judge(e) {
    if (!e.isTrusted || !chrome.runtime?.id || e.composedPath().some((n) => n.localName === 'super-subs-button')) return;
    const player = on && e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey ? playerAt(e) : null;
    const link = linkOf(e);
    const now = player && !(link && !isTrap(link, player)) ? 'player' : 'page';
    tell('super-subs-player-click', now);
    if (now === 'player' || last !== now) chrome.runtime.sendMessage({ type: 'playerClick', player: now === 'player' }).catch(() => {});
    last = now;
  }
  for (const type of ['pointerdown', 'mousedown', 'click']) addEventListener(type, judge, true);

  const ask = () => chrome.runtime?.id && chrome.runtime.sendMessage({ type: 'popups' }).then((a) => {
    on = a?.block !== false;
    tell('super-subs-popups', on ? 'on' : 'off');
  }).catch(() => {});
  ask();
  addEventListener('DOMContentLoaded', ask, { once: true }); // pages that rewrite themselves lose the first answer
})();
