// Runs in the page's own world, before the page's scripts. Many players open an advertisement in
// a new tab when the user clicks play or the timeline. After a click on a player, scripts of the
// page cannot open tabs or windows. Links the user can see and clicks on, sign-in and sharing
// windows, and clicks anywhere else on the page work as always.
// background.js closes what still gets through. See player-click.js for the switch.
(() => {
  if (window.superSubsPopups) return;
  Object.defineProperty(window, 'superSubsPopups', { value: true });
  let on = true;
  let blocked = false; // the last thing the user did was a click on a player
  addEventListener('super-subs-popups', (e) => { on = e.detail !== 'off'; }, true);
  addEventListener('super-subs-player-click', (e) => { blocked = e.detail === 'player'; }, true);

  const KNOWN = /(^|\.)(accounts\.google\.com|appleid\.apple\.com|facebook\.com|twitter\.com|x\.com|t\.me|telegram\.me|wa\.me|whatsapp\.com|reddit\.com|pinterest\.com|youtube\.com|vimeo\.com|discord\.com|paypal\.com)$/;
  const stop = (url) => {
    if (!on || !blocked) return false;
    try { return !KNOWN.test(new URL(url, document.baseURI).hostname); } catch { return true; }
  };
  const newTab = (el) => /^(?:_blank|_new|[^_].*)$/i.test(el.target || document.querySelector('base[target]')?.target || '');

  // Looks like a window that opened, so the page does not try again in some other way.
  function pretend() {
    const w = { closed: false, opener: null, name: '', length: 0, innerWidth: 800, innerHeight: 600, location: { href: 'about:blank', assign() {}, replace() {}, reload() {} },
      document: document.implementation.createHTMLDocument(''), focus() {}, blur() {}, postMessage() {}, moveTo() {}, resizeTo() {}, addEventListener() {}, removeEventListener() {}, close() { w.closed = true; } };
    w.window = w.self = w.top = w.parent = w;
    return w;
  }
  function wrap(owner, name, replace) {
    const real = owner[name];
    const fake = { [name](...args) { return replace.call(this, real, args); } }[name];
    Object.defineProperty(owner, name, { ...Object.getOwnPropertyDescriptor(owner, name), value: fake });
  }
  const SAME = /^_(?:self|top|parent)$/i;
  wrap(window, 'open', function open(real, args) {
    return stop(args[0] ?? '') && !SAME.test(args[1] || '') ? pretend() : real.apply(this === undefined ? window : this, args);
  });
  // A script that makes a link and clicks it, on the page or never put on it.
  wrap(HTMLElement.prototype, 'click', function click(real, args) {
    if (this instanceof HTMLAnchorElement && this.href && newTab(this) && stop(this.href)) return undefined;
    return real.apply(this, args);
  });
  wrap(EventTarget.prototype, 'dispatchEvent', function dispatchEvent(real, args) {
    const e = args[0];
    if (this instanceof HTMLAnchorElement && e instanceof MouseEvent && e.type === 'click' && !e.isTrusted && this.href &&
      (newTab(this) || e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1) && stop(this.href)) return true;
    return real.apply(this, args);
  });
  wrap(HTMLFormElement.prototype, 'submit', function submit(real, args) {
    if (newTab(this) && stop(this.action)) return undefined;
    return real.apply(this, args);
  });
})();
