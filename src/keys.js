// Runs in the page's own world, twice: some player pages rewrite themselves while loading,
// which removes every listener added before. Running twice does no harm. Players listen for letters such as F or M, which never come
// while a Bulgarian, Greek or other non-Latin keyboard layout is on. Give them the letter
// printed on that key instead. Typing in text boxes is left alone.
(() => {
  let on = false;
  const LETTER = /^\p{L}$/u;
  const LATIN = /^\p{Script=Latin}$/u;
  const SYMBOLS = { // code -> plain, with Shift, and the number older players look for
    BracketLeft: ['[', '{', 219], BracketRight: [']', '}', 221], Backslash: ['\\', '|', 220], Semicolon: [';', ':', 186],
    Quote: ["'", '"', 222], Comma: [',', '<', 188], Period: ['.', '>', 190], Slash: ['/', '?', 191], Backquote: ['`', '~', 192]
  };

  // content.js says when a video has started and whether the user wants this.
  addEventListener('super-subs-keys', (e) => { on = e.detail === 'on'; }, true);

  const typing = (e) => document.designMode === 'on' || e.composedPath().some((el) => el instanceof HTMLElement && (
    el.isContentEditable || el.matches('textarea, select, [role=textbox], [role=searchbox], [role=combobox]') ||
    (el.localName === 'input' && !/^(?:button|checkbox|radio|range|submit|reset|color|file|image)$/.test(el.type))));

  function translate(e) {
    if (!on || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
    if (!LETTER.test(e.key) || LATIN.test(e.key) || typing(e)) return;
    const letter = /^Key([A-Z])$/.exec(e.code)?.[1];
    const symbol = SYMBOLS[e.code];
    if (!letter && !symbol) return;
    const key = symbol ? symbol[e.shiftKey ? 1 : 0] : e.shiftKey !== e.getModifierState('CapsLock') ? letter : letter.toLowerCase();
    const number = e.type === 'keypress' ? key.charCodeAt(0) : symbol ? symbol[2] : letter.charCodeAt(0);
    // Changing this event, not sending a new one, keeps it a real key press. Full screen needs that.
    const values = { key, keyCode: number, which: number, ...(e.type === 'keypress' ? { charCode: number } : {}) };
    for (const [name, value] of Object.entries(values)) Object.defineProperty(e, name, { value, configurable: true });
  }
  for (const type of ['keydown', 'keypress', 'keyup']) addEventListener(type, translate, true);
})();
