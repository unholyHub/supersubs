// Many players darken the whole picture while their controls show. Subtitles that the browser
// draws are part of the picture, so they go dark as well. While SuperSubs' subtitles are on,
// swap such a shade for one that only darkens the edges, where the controls are.
// Loaded before content.js, which calls superSubsShade().
globalThis.superSubsShade = function superSubsShade() {
  const MARK = 'data-super-subs-shade';
  const sheet = new CSSStyleSheet();
  const EDGES = 'linear-gradient(to top, rgba(0,0,0,.75), transparent 28%, transparent 84%, rgba(0,0,0,.5))';
  sheet.replaceSync(`
    [${MARK}~=self] { background:${EDGES} !important; backdrop-filter:none !important; }
    [${MARK}~=before]::before, [${MARK}~=after]::after { background:none !important; backdrop-filter:none !important; }
    [${MARK}~=video] { filter:none !important; opacity:1 !important; }`);

  const alphas = (css) => [...css.matchAll(/rgba?\(([^)]+)\)/g)].map((m) => {
    const [r, g, b, a = 1] = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return Math.max(r, g, b) < 60 ? a : a ? -1 : 0; // -1: a color, not a shade
  });
  // Fully black covers are left alone: those hide the picture on purpose.
  const isShade = (a) => a >= 0.2 && a <= 0.92;

  function darkens(style) {
    if (/brightness\(0?\.\d/.test(style.backdropFilter)) return true;
    if (isShade(alphas(style.backgroundColor)[0])) return true;
    if (!style.backgroundImage.includes('gradient') || style.backgroundImage.includes('url(')) return false;
    const stops = alphas(style.backgroundImage);
    return stops.length > 1 && stops.every((a) => a >= 0.2) && stops.some(isShade);
  }

  function covers(el, v) {
    const r = el.getBoundingClientRect();
    return r.width >= v.width * 0.9 && r.height >= v.height * 0.7 && r.width <= v.width * 1.3 && r.height <= v.height * 1.3 &&
      r.left < v.left + v.width / 2 && r.right > v.left + v.width / 2 && r.top < v.top + v.height / 2 && r.bottom > v.top + v.height / 2;
  }

  function mark(el, what) {
    const now = new Set((el.getAttribute(MARK) || '').split(' ').filter(Boolean));
    if (now.has(what)) return;
    el.setAttribute(MARK, [...now, what].join(' '));
  }

  function lighten(video) {
    const v = video.getBoundingClientRect();
    if (!v.width || !v.height) return;
    const root = video.getRootNode();
    if (!root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    const own = getComputedStyle(video);
    if (/brightness\(0?\.\d/.test(own.filter) || (own.opacity < 0.95 && own.opacity > 0.1)) mark(video, 'video');
    // The player is the largest box around the video that is about as big as the video.
    let player = video;
    while (player.parentElement && player.parentElement !== document.body && covers(player.parentElement, v)) player = player.parentElement;
    if (player === video) player = video.parentElement || video;
    let left = 1500;
    for (const el of player.querySelectorAll('*')) {
      if (!left--) return;
      if (el === video || el.contains(video) || !(el instanceof HTMLElement) || !covers(el, v)) continue;
      if (darkens(getComputedStyle(el))) mark(el, 'self');
      for (const side of ['before', 'after']) {
        const style = getComputedStyle(el, `::${side}`);
        if (style.content !== 'none' && style.position === 'absolute' && parseFloat(style.height) >= v.height * 0.7 && darkens(style)) mark(el, side);
      }
    }
  }

  function restore(video) {
    for (const el of video.getRootNode().querySelectorAll(`[${MARK}]`)) el.removeAttribute(MARK);
  }
  return { lighten, restore };
};
