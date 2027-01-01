// Where the subtitles sit and how they look. They stay the browser's own text track:
// dragging changes each cue's position settings, and styles go through ::cue.
// Loaded before content.js, which calls superSubsAppearance().
globalThis.superSubsAppearance = function superSubsAppearance({ shown, onMoved }) {
  const LINE = 1.3;
  const PAD = 0.01;
  const HOME = { x: 0.5, y: 0.93 }; // centre and bottom edge, as shares of the video
  const FONTS = { sans: 'Arial, Helvetica, sans-serif', serif: 'Georgia, "Times New Roman", serif', mono: 'Consolas, "Courier New", monospace' };
  const MARK = 'data-super-subs';
  const sheets = new WeakMap(); // document or shadow root -> stylesheet
  const boxes = new WeakMap(); // VTTCue -> where it is drawn
  const watched = new WeakSet();
  const canvas = document.createElement('canvas').getContext('2d');
  const grab = new CSSStyleSheet();
  let drag = null;
  let moved = false;

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const fontPx = (video, style) => Math.max(8, video.clientHeight * 0.05 * style.size / 100);

  function sheetFor(root) {
    let sheet = sheets.get(root);
    if (!sheet) sheets.set(root, sheet = new CSSStyleSheet());
    if (!root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    return sheet;
  }

  function paint(video, style) {
    const px = fontPx(video, style);
    const rgb = [1, 3, 5].map((i) => parseInt(style.background.slice(i, i + 2), 16)).join(',');
    const e = Math.max(1, px * 0.05).toFixed(1);
    const edge = {
      none: 'none',
      shadow: `0 ${e}px ${e * 2}px #000, 0 0 ${e}px #000`,
      outline: [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]].map(([x, y]) => `${x * e}px ${y * e}px 0 #000`).join(', ')
    }[style.edge];
    video.setAttribute(MARK, '');
    sheetFor(video.getRootNode()).replaceSync(`video[${MARK}]::cue {
      font: ${style.bold ? 700 : 400} ${px.toFixed(1)}px/${LINE} ${FONTS[style.font]} !important;
      color: ${style.color} !important;
      background: rgba(${rgb},${style.opacity / 100}) !important;
      text-shadow: ${edge} !important;
      white-space: pre-line !important;
    }
    video[${MARK}]::-webkit-media-text-track-container {
      display: block !important; visibility: visible !important; opacity: 1 !important; transform: none !important;
    }`);
  }

  /** Size of a cue as shares of the video, counting lines that will wrap. */
  function measure(text, video, widest) {
    let lines = 0;
    let width = 0;
    for (const line of text.replace(/<[^>]*>/g, '').split('\n')) {
      const w = canvas.measureText(line).width / video.clientWidth;
      lines += Math.max(1, Math.ceil(w / widest));
      width = Math.max(width, Math.min(w, widest));
    }
    return { width, lines };
  }

  function settle(cue, video, style, position, lift) {
    const px = fontPx(video, style);
    const x = position.x;
    const room = Math.min(0.94, 2 * Math.min(x, 1 - x));
    const { width, lines } = measure(cue.text, video, room * 0.98);
    const height = lines * px * LINE / video.clientHeight;
    const top = clamp(position.y - lift - height, 0, Math.max(0, 1 - height));
    cue.snapToLines = false;
    cue.align = 'center';
    cue.position = x * 100;
    cue.size = room * 100;
    cue.line = top * 100;
    boxes.set(cue, { left: x - width / 2, right: x + width / 2, top, bottom: top + height, width, height });
    return height;
  }

  /** Place every cue. Lines that are on screen together are stacked. */
  function layout(video, s, only = null) {
    if (!video.clientWidth || !video.clientHeight) return;
    const { style } = s;
    canvas.font = `${style.bold ? 700 : 400} ${fontPx(video, style)}px ${FONTS[style.font]}`;
    const position = s.position || HOME;
    let active = [];
    for (const cue of only || s.track.cues || []) {
      if (s.top.has(cue)) { settle(cue, video, style, { x: 0.5, y: 0 }, 0); continue; }
      active = active.filter((a) => a.end > cue.startTime);
      const lift = active.reduce((sum, a) => sum + a.height, 0);
      active.push({ end: cue.endTime, height: settle(cue, video, style, position, lift) });
    }
  }

  function update(video, s) {
    paint(video, s.style);
    layout(video, s);
    if (watched.has(video)) return;
    watched.add(video);
    new ResizeObserver(() => {
      const now = shown(video);
      if (now) { paint(video, now.style); layout(video, now); }
    }).observe(video);
  }

  function hit(e) {
    for (const { video, s } of shown()) {
      const v = video.getBoundingClientRect();
      const x = (e.clientX - v.left) / v.width;
      const y = (e.clientY - v.top) / v.height;
      for (const cue of s.track.activeCues || []) {
        const b = boxes.get(cue);
        if (b && !s.top.has(cue) && x > b.left - PAD && x < b.right + PAD && y > b.top - PAD && y < b.bottom + PAD) {
          return { video, s, x, y, box: b };
        }
      }
    }
    return null;
  }

  function cursor(kind) {
    const on = document.adoptedStyleSheets.includes(grab);
    if (kind) grab.replaceSync(`* { cursor: ${kind} !important; }`);
    if (kind && !on) document.adoptedStyleSheets = [...document.adoptedStyleSheets, grab];
    if (!kind && on) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== grab);
  }

  const stop = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };

  addEventListener('pointerdown', (e) => {
    moved = false;
    if (!e.isTrusted || e.button !== 0) return;
    if (e.composedPath().some((n) => n.localName === 'super-subs-button')) return;
    const at = hit(e);
    if (!at) return;
    stop(e); // the player must not take this as a click on the video
    const from = at.s.position || HOME;
    drag = { ...at, from, before: at.s.position };
    cursor('grabbing');
  }, true);

  addEventListener('pointermove', (e) => {
    if (!drag) { if (!e.buttons) cursor(hit(e) ? 'grab' : null); return; }
    const { video, s, from, box } = drag;
    const v = video.getBoundingClientRect();
    const dx = (e.clientX - v.left) / v.width - drag.x;
    const dy = (e.clientY - v.top) / v.height - drag.y;
    if (!moved && Math.hypot(dx * v.width, dy * v.height) < 4) return;
    moved = true;
    const half = clamp(box.width / 2 + PAD, 0.1, 0.25); // longer lines wrap near the sides
    let x = clamp(from.x + dx, half, 1 - half);
    if (Math.abs(x - 0.5) < 0.015) x = 0.5; // easy to put back in the middle
    s.position = { x, y: clamp(from.y + dy, box.height, 1) };
    layout(video, s, [...s.track.activeCues]);
    e.stopImmediatePropagation();
  }, true);

  const drop = (e) => {
    if (!drag) return;
    const { video, s } = drag;
    drag = null;
    cursor(null);
    stop(e);
    if (moved) { layout(video, s); onMoved(s.position); }
  };
  addEventListener('pointerup', drop, true);
  addEventListener('pointercancel', drop, true);
  for (const type of ['mousedown', 'mouseup']) addEventListener(type, (e) => { if (drag || moved) stop(e); }, true);
  addEventListener('click', (e) => { if (moved) { moved = false; stop(e); } }, true);

  return { update, clear: (video) => { video.removeAttribute(MARK); cursor(null); } };
};
