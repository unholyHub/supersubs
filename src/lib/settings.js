import { defaultLanguages } from './languages.js';

const DEFAULTS = {
  consent: false,         // the user agreed to send titles to the subtitle sources. Nothing is sent before that
  languages: null,        // in order of preference
  applyBest: true,        // one click: add the best match without asking
  autoSearch: true,       // look for subtitles when a movie or episode starts
  automatic: false,       // and turn the best match on without a click
  playerButton: true,     // show the SuperSubs button in the player
  autoTiming: true,       // check the delay after adding subtitles
  tryOthers: true,        // compare more subtitles with the voices when the first does not fit
  smooth: true,           // load further ahead and get stuck videos going
  anyLayout: true,        // player shortcuts work on non-Latin keyboard layouts
  keepBright: true,       // do not let the player's shade darken our subtitles
  blockPopups: true,      // no pop-ups or new tabs from a click on the player
  hideAds: true,          // leave out advertising lines inside subtitle files
  minMinutes: 10,
  style: null,            // see STYLE below
  position: null,         // where the user dragged the subtitles to, or null
  excludedSites: [],
  hidden: [],             // ids of subtitles the user removed from the list, oldest first
  opensubtitlesKey: '', opensubtitlesUser: '', opensubtitlesPassword: '',
  subdlKey: '', subsourceKey: '',
  bazarrUrl: '', bazarrKey: ''   // the user's own Bazarr+ server
};

export const STYLE = { size: 100, color: '#ffffff', font: 'sans', bold: false, edge: 'shadow', background: '#000000', opacity: 60 };

/** These values end up in a stylesheet, so accept only what the controls can produce. */
export function cleanStyle(raw) {
  const s = { ...STYLE, ...raw };
  const number = (v, min, max, or) => (Number.isFinite(Number(v)) ? Math.max(min, Math.min(max, Number(v))) : or);
  const color = (v, or) => (/^#[\da-f]{6}$/i.test(v) ? v : or);
  const one = (v, list, or) => (list.includes(v) ? v : or);
  return {
    size: number(s.size, 50, 250, STYLE.size), opacity: number(s.opacity, 0, 100, STYLE.opacity),
    color: color(s.color, STYLE.color), background: color(s.background, STYLE.background),
    font: one(s.font, ['sans', 'serif', 'mono'], STYLE.font), edge: one(s.edge, ['none', 'shadow', 'outline'], STYLE.edge),
    bold: Boolean(s.bold)
  };
}

/** Where subtitles sit until they are moved: centre and bottom edge. appearance.js has the same values. */
export const HOME = { x: 0.5, y: 0.93 };
export const CACHE = 'subtitles-v1';

export function cleanPosition(p) {
  const ok = (v) => typeof v === 'number' && v >= 0 && v <= 1;
  return p && ok(p.x) && ok(p.y) ? { x: p.x, y: p.y } : null;
}

export async function getSettings() {
  const s = { ...DEFAULTS, ...(await chrome.storage.local.get(Object.keys(DEFAULTS))) };
  if (!s.languages?.length) s.languages = defaultLanguages(navigator.languages);
  s.style = cleanStyle(s.style);
  return s;
}
export const saveSettings = (values) => chrome.storage.local.set(values);

/** Hide a subtitle for good, or bring it back. Returns the new list. */
export async function setHidden(id, hide) {
  const rest = (await getSettings()).hidden.filter((h) => h !== id);
  const hidden = hide ? [...rest, id].slice(-2000) : rest;
  await saveSettings({ hidden });
  return hidden;
}

export const siteOf = (url) => {
  try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; }
};
export const isExcluded = (host, sites) => sites.some((s) => host === s || host.endsWith(`.${s}`));
