// The two position sliders, shared by the menu and the settings page.
import { HOME } from './settings.js';

export const toSliders = (position) => {
  const { x, y } = position || HOME;
  return { across: Math.round(x * 100), up: Math.round((1 - y) * 100) };
};
export const fromSliders = (across, up) => ({ x: Number(across) / 100, y: 1 - Number(up) / 100 });

/** Keep the sliders in step with drags on a video, and with other open pages. */
export function followPosition(show) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.position) show(changes.position.newValue || null);
  });
}
