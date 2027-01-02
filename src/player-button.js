// Puts a SuperSubs button in the player's own control bar and opens the menu from it.
// The menu is the extension's popup page in a frame, so the site cannot read or click it.
// Loaded before content.js, which calls superSubsButton().
globalThis.superSubsButton = function superSubsButton({ mainVideo }) {
  const WIDTH = 380;
  const HEIGHT = 540;
  const FULLSCREEN = /full[\s_-]?screen|(?:^|[\s_-])fs(?:$|[\s_-])|цял екран|vollbild|plein écran|pantalla completa/i;
  let host = null;
  let button = null;
  let menu = null;
  let allowed = null; // null until the background has answered for this page
  let asking = false;
  let count = 0;
  let ready = true; // false until the user has added a key
  let hideTimer;
  let lastPlaced = 0;
  const life = new AbortController();

  const rect = (el) => el.getBoundingClientRect();
  const usable = (video) => {
    if (!video) return false;
    const r = rect(video);
    return r.width >= 300 && r.height >= 160 && video.readyState > 0 && !(video.duration < 60);
  };

  function build() {
    host = document.createElement('super-subs-button');
    const root = host.attachShadow({ mode: 'closed' });
    // Not a <style> element: in Firefox, a site's own security rules can block that.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`
      button { all:unset; box-sizing:border-box; display:flex; align-items:center; justify-content:center; position:relative;
        width:100%; height:100%; cursor:pointer; color:#fff; border-radius:6px; }
      button:hover { background:rgba(255,255,255,.16); }
      button:focus-visible { outline:2px solid #8aa6ff; }
      svg { width:min(30px,84%); height:min(30px,84%); }
      i { position:absolute; top:4%; right:2%; width:9px; height:9px; border-radius:50%; background:#3ddc84; box-shadow:0 0 0 2px #111; }
      i.todo { background:#ff8a3d; }
      i[hidden] { display:none; }`);
    root.adoptedStyleSheets = [sheet];
    root.innerHTML = `<button type="button"><svg viewBox="0 0 128 128" aria-hidden="true"><rect x="4" y="4" width="120" height="120" rx="26" fill="#2f5bea"/><path d="M50 28v44l38-22z" fill="#fff"/><rect x="20" y="84" width="55" height="11" rx="5.5" fill="#fff"/><rect x="81" y="84" width="27" height="11" rx="5.5" fill="#aebffa"/><rect x="34" y="102" width="60" height="11" rx="5.5" fill="#fff"/></svg><i hidden></i></button>`;
    button = root.querySelector('button');
    label();
    for (const type of ['keydown', 'keyup']) host.addEventListener(type, (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
  }

  // See press.js. Heard here as well, for pages that rewrite themselves and lose its listeners.
  function ours(e) {
    if (!host || !e.composedPath().includes(host)) return;
    e.stopImmediatePropagation();
    if (e.type === 'mousedown') e.preventDefault(); // the player keeps the keyboard
    if (e.type === 'click' && e.isTrusted) toggleMenu();
  }

  function label() {
    if (!button) return;
    const text = !ready ? 'SuperSubs: finish setting up' : count ? `SuperSubs: ${count} subtitles found` : 'SuperSubs: find subtitles';
    button.title = text;
    button.setAttribute('aria-label', text);
    button.querySelector('i').hidden = ready && !count;
    button.querySelector('i').classList.toggle('todo', !ready);
  }

  /** The player's own buttons along the bottom edge of the video. */
  function controls(video) {
    const v = rect(video);
    const found = new Map();
    for (const el of video.getRootNode().querySelectorAll('button, [role="button"], svg')) {
      let target = el;
      if (el instanceof SVGElement) {
        if (el.closest('button, [role="button"]')) continue;
        target = el.parentElement;
        if (!target || getComputedStyle(target).cursor !== 'pointer') continue;
      }
      if (target === host || found.has(target)) continue;
      const r = rect(target);
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      if (r.width < 14 || r.width > 90 || r.height < 14 || r.height > 90) continue;
      if (x < v.left + v.width / 2 || x > v.right || y < v.bottom - 110 || y > v.bottom + 60) continue;
      found.set(target, { el: target, r, x, y });
    }
    return [...found.values()];
  }

  const describe = (el) => [el.getAttribute('aria-label'), el.title, el.getAttribute('class'), el.id,
    el.dataset.testid, el.dataset.tooltip, el.querySelector('use')?.getAttribute('href')].join(' ');

  function findSlot(video) {
    const all = controls(video);
    const named = all.find((c) => FULLSCREEN.test(describe(c.el)));
    const last = named || [...all].sort((a, b) => b.x - a.x)[0];
    if (!last) return null;
    const row = all.filter((c) => Math.abs(c.y - last.y) < 12);
    if (!named && row.length < 2) return null;
    // Step out of wrappers that hold only this button.
    let anchor = last.el;
    while (anchor.parentElement && anchor.parentElement !== document.body &&
      [...anchor.parentElement.children].every((c) => c === anchor || c === host) &&
      rect(anchor.parentElement).width <= last.r.width * 1.8) anchor = anchor.parentElement;
    if (!anchor.parentElement || getComputedStyle(anchor).position === 'absolute' || getComputedStyle(anchor).position === 'fixed') return null;
    return { anchor, size: last.r, y: last.y };
  }

  /** The full screen element, if it can hold our elements. Seen from the player's own shadow root. */
  function fullscreenBox(near) {
    const full = near.getRootNode().fullscreenElement;
    return full && full.localName !== 'video' ? full : null;
  }

  const important = (styles) => {
    host.removeAttribute('style');
    for (const [k, v] of Object.entries(styles)) host.style.setProperty(k, v, 'important');
  };

  function placeInBar(video) {
    const slot = findSlot(video);
    if (!slot) return false;
    if (slot.anchor.previousElementSibling === host) return true;
    const near = getComputedStyle(slot.anchor);
    important({
      all: 'initial', display: 'inline-block', position: 'relative', flex: '0 0 auto', 'vertical-align': near.verticalAlign,
      width: `${Math.max(28, Math.round(slot.size.width))}px`, height: `${Math.max(28, Math.round(slot.size.height))}px`,
      margin: near.margin, order: near.order, float: near.float, 'align-self': near.alignSelf,
      'pointer-events': 'auto', 'z-index': '1'
    });
    slot.anchor.before(host);
    // Undo it if the bar had no room or laid the button out somewhere else.
    const r = rect(host);
    const a = rect(slot.anchor);
    const v = rect(video);
    if (r.width && Math.abs(r.top + r.height / 2 - a.top - a.height / 2) < 16 && a.right <= v.right + 2 && r.left >= v.left) return true;
    host.remove();
    return false;
  }

  // Without a control bar to join, sit in the corner while the mouse is moving.
  function placeInCorner(video) {
    const v = rect(video);
    const parent = fullscreenBox(video) || document.body;
    important({
      all: 'initial', display: 'block', position: 'fixed', width: '40px', height: '40px',
      left: `${Math.min(innerWidth, v.right) - 54}px`, top: `${Math.max(0, v.top) + 14}px`,
      background: 'rgba(0,0,0,.6)', 'border-radius': '8px', 'z-index': '2147483647', transition: 'opacity .2s'
    });
    if (host.parentNode !== parent) parent.append(host);
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (!menu) host.style.setProperty('opacity', '0', 'important'); }, 3000);
  }

  /**
   * Reloading or updating the extension cuts off scripts in tabs that are already open,
   * and every chrome.* call then throws. Leave the page until it is refreshed.
   */
  function stopIfCutOff() {
    if (chrome.runtime?.id) return false;
    life.abort();
    clearInterval(timer);
    clearTimeout(hideTimer);
    clearTimeout(restTimer);
    menu?.remove();
    menu = null;
    host?.remove();
    return true;
  }

  function place(moved = false) {
    if (stopIfCutOff()) return;
    const video = mainVideo();
    if (!usable(video)) { host?.remove(); closeMenu(); return; }
    if (allowed === null) return askAllowed();
    if (!allowed) { host?.remove(); return; }
    if (!host) build();
    if (host.isConnected && host.style.position === 'relative' && rect(host).width) return;
    // A hidden control bar measures as nothing. Wait for it, unless the mouse just moved.
    if (host.isConnected && host.style.position === 'relative' && !moved) return;
    if (!placeInBar(video) && moved) placeInCorner(video);
  }

  async function askAllowed() {
    if (asking) return;
    asking = true;
    const answer = await chrome.runtime.sendMessage({ type: 'playerButton' }).catch(() => null);
    asking = false;
    allowed = Boolean(answer?.show);
    ready = answer?.ready !== false;
    label();
    place();
  }

  function toggleMenu() {
    if (stopIfCutOff()) return;
    if (menu) return closeMenu();
    menu = document.createElement('iframe');
    menu.src = chrome.runtime.getURL('src/popup.html?embed=1');
    menu.title = 'SuperSubs';
    menu.setAttribute('popover', 'manual'); // the top layer stays visible in full screen
    sizeMenu();
    // Chrome does not scroll anything outside the full screen element, top layer or not.
    (fullscreenBox(host) || document.body || document.documentElement).append(menu);
    menu.showPopover();
    menu.addEventListener('load', () => menu?.focus());
  }

  /** A site can forbid a player in a frame to take the keyboard by itself. Chrome reports every try as an error. */
  function mayTakeFocus() {
    const NAME = 'focus-without-user-activation';
    const policy = document.featurePolicy;
    return navigator.userActivation.isActive || !policy?.features().includes(NAME) || policy.allowsFeature(NAME);
  }

  /** Many players only hear keys while their own box has the focus. */
  function focusPlayer(video) {
    const el = keyBox(video);
    if (!mayTakeFocus()) return; // passKey() does without it
    if (!el || holders.has(el)) return window.focus();
    el.focus({ preventScroll: true });
    lent = el;
    watchRest();
  }

  function keyBox(video) {
    let el = video;
    while (el && !(el.tabIndex >= 0 && el.hasAttribute('tabindex'))) el = el.parentElement;
    return el;
  }

  /*
   * Some players keep their controls on screen for as long as something in them has the focus.
   * If the controls are still there when the mouse has rested, take back the focus given above.
   * If that hides them, the player does without it and gets its keys from passKey() instead.
   */
  const holders = new WeakSet(); // players that do that
  const innocent = new WeakSet(); // players whose controls stay for another reason
  let lent = null; // the player that has the focus because of us
  let restTimer;

  function controlsShown(video) {
    const el = host?.isConnected && host.style.position === 'relative' ? host : controls(video)[0]?.el;
    if (!el?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = rect(el);
    const v = rect(video);
    return r.width > 0 && r.top < Math.min(v.bottom + 60, innerHeight);
  }

  function watchRest() {
    clearTimeout(restTimer);
    if (!lent || innocent.has(lent)) return;
    restTimer = setTimeout(() => {
      const el = lent;
      const video = mainVideo();
      if (menu || !video || video.paused || !el.matches(':focus') || !controlsShown(video)) return;
      holders.add(el);
      el.blur();
      restTimer = setTimeout(() => {
        if (video.paused || !controlsShown(video)) return;
        holders.delete(el);
        innocent.add(el);
        if (document.activeElement === document.body && mayTakeFocus()) el.focus({ preventScroll: true });
      }, 4000);
    }, 5000);
  }

  function passKey(e) {
    if (!e.isTrusted || menu || e.ctrlKey || e.altKey || e.metaKey || e.target !== document.body) return;
    const video = mainVideo();
    const el = video && keyBox(video);
    if (!el || (!holders.has(el) && mayTakeFocus())) return;
    e.stopImmediatePropagation();
    const copy = new KeyboardEvent(e.type, {
      key: e.key, code: e.code, keyCode: e.keyCode, which: e.which, charCode: e.charCode, location: e.location, repeat: e.repeat,
      shiftKey: e.shiftKey, modifierCapsLock: e.getModifierState('CapsLock'), bubbles: true, cancelable: true, composed: true
    });
    if (!el.dispatchEvent(copy)) e.preventDefault();
  }

  /**
   * The menu is a page of its own, so the player is not told that the mouse left its control bar
   * for the menu. It would keep the controls on screen, waiting for that. Tell it.
   */
  function leaveBar() {
    const video = mainVideo();
    if (!host?.isConnected || !menu || !video) return;
    const at = { clientX: -1, clientY: -1, relatedTarget: menu, composed: true };
    const mouse = { ...at, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    host.dispatchEvent(new PointerEvent('pointerout', { ...mouse, bubbles: true }));
    host.dispatchEvent(new MouseEvent('mouseout', { ...at, bubbles: true }));
    for (let el = host; el && !el.contains(menu) && !el.contains(video); el = el.parentElement) {
      el.dispatchEvent(new PointerEvent('pointerleave', mouse));
      el.dispatchEvent(new MouseEvent('mouseleave', at));
    }
    // Players decide to hide the controls some time after the last movement over the picture.
    const v = rect(video);
    const over = { clientX: v.left + v.width / 2, clientY: v.top + v.height / 2, bubbles: true, composed: true };
    video.dispatchEvent(new PointerEvent('pointermove', { ...over, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    video.dispatchEvent(new MouseEvent('mousemove', over));
  }

  function sizeMenu() {
    const b = rect(host);
    const width = Math.min(WIDTH, innerWidth - 16);
    const above = b.top - 16;
    const below = innerHeight - b.bottom - 16;
    const up = above > below;
    const h = Math.min(HEIGHT, Math.max(up ? above : below, 160), innerHeight - 16);
    const top = Math.max(8, Math.min(up ? b.top - 8 - h : b.bottom + 8, innerHeight - h - 8));
    const left = Math.max(8, Math.min(b.right - width, innerWidth - width - 8));
    menu.style.cssText = Object.entries({
      all: 'initial', position: 'fixed', inset: 'auto', left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${h}px`,
      margin: '0', padding: '0', border: '0', 'border-radius': '10px', background: '#2b2e35', 'color-scheme': 'dark',
      'box-shadow': '0 8px 30px rgba(0,0,0,.5)', 'z-index': '2147483647'
    }).map(([k, v]) => `${k}:${v} !important`).join(';');
  }

  function closeMenu() {
    if (!menu) return;
    menu.remove();
    menu = null;
    focusPlayer(mainVideo());
    allowed = null; // the site may have just been turned off in the menu
    place();
  }

  addEventListener('message', (e) => {
    if (!menu || e.source !== menu.contentWindow) return;
    if (e.data?.superSubs === 'close') closeMenu();
    if (e.data?.superSubs === 'inside') leaveBar();
  });
  document.addEventListener('pointerdown', (e) => { if (menu && e.target !== host) closeMenu(); }, true);
  document.addEventListener('keydown', (e) => { if (menu && e.key === 'Escape') closeMenu(); }, true);
  document.addEventListener('fullscreenchange', () => { closeMenu(); setTimeout(() => place(true), 300); }, { signal: life.signal });
  addEventListener('resize', closeMenu, { signal: life.signal });
  globalThis.superSubsPress = ours;
  for (const type of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend']) {
    addEventListener(type, ours, { capture: true, signal: life.signal });
  }
  for (const type of ['keydown', 'keypress', 'keyup']) addEventListener(type, passKey, { capture: true, signal: life.signal });
  document.addEventListener('mousemove', (e) => {
    if (!e.isTrusted) return;
    watchRest();
    if (Date.now() - lastPlaced < 500) return;
    lastPlaced = Date.now();
    place(true);
  }, { capture: true, passive: true, signal: life.signal });
  const timer = setInterval(() => { if (!document.hidden) place(); }, 2000);

  return {
    focusPlayer,
    mayTakeFocus,
    isOpen: () => Boolean(menu),
    refresh: () => { allowed = null; place(); },
    found: (n) => { count = n; label(); }
  };
};
