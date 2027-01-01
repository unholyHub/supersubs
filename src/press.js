// Presses on the SuperSubs button are ours alone, or the player would pause. Loaded before the
// page's own scripts, so the player sees none of them: one that sees a press but no release
// keeps its controls on screen forever. player-button.js sets superSubsPress().
for (const type of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend']) {
  addEventListener(type, (e) => {
    if (e.composedPath().some((el) => el.localName === 'super-subs-button')) globalThis.superSubsPress?.(e);
  }, true);
}
