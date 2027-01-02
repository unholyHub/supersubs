import { getSettings, saveSettings, cleanStyle, siteOf, CACHE } from './lib/settings.js';
import { flag } from './lib/flags.js';
import { BROWSER } from './lib/browser.js';
import { LANGUAGES, languageName } from './lib/languages.js';
import { toSliders, fromSliders, followPosition } from './lib/position.js';
import { PROVIDERS, hasKey } from './lib/search.js';
import { cleanAddress, originOf } from './providers/bazarr.js';

const $ = (id) => document.getElementById(id);
const settings = await getSettings();
let timer;

async function save(values) {
  Object.assign(settings, values);
  await saveSettings(values);
  $('saved').textContent = 'Saved';
  clearTimeout(timer);
  timer = setTimeout(() => { $('saved').textContent = ''; }, 1500);
}

function row(label, actions, picture) {
  const li = document.createElement('li');
  if (picture) li.append(picture);
  li.append(Object.assign(document.createElement('span'), { textContent: label }));
  for (const [text, name, disabled, run] of actions) {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: text, disabled });
    b.setAttribute('aria-label', name);
    b.addEventListener('click', run);
    li.append(b);
  }
  return li;
}

function renderLanguages() {
  const list = settings.languages;
  const set = async (next) => { await save({ languages: next }); renderLanguages(); };
  const swap = (i, j) => { const next = [...list]; [next[i], next[j]] = [next[j], next[i]]; set(next); };
  $('languages').replaceChildren(...list.map((code, i) => row(languageName(code), [
    ['↑', `Move ${languageName(code)} up`, i === 0, () => swap(i, i - 1)],
    ['↓', `Move ${languageName(code)} down`, i === list.length - 1, () => swap(i, i + 1)],
    ['Remove', `Remove ${languageName(code)}`, list.length === 1, () => set(list.filter((c) => c !== code))]
  ], flag(code))));
  // Chrome 135 and newer show pictures in a list. Older versions show the names alone.
  const shown = document.createElement('button');
  shown.append(document.createElement('selectedcontent'));
  $('language').replaceChildren(shown, ...Object.entries(LANGUAGES).filter(([c]) => !list.includes(c)).map(([c, n]) => {
    const option = new Option('', c);
    option.append(flag(c), n);
    return option;
  }));
}

function renderSites() {
  $('sites').replaceChildren(...settings.excludedSites.map((site) => row(site, [
    ['Remove', `Remove ${site}`, false, async () => {
      await save({ excludedSites: settings.excludedSites.filter((s) => s !== site) });
      renderSites();
    }]
  ])));
}

$('add').addEventListener('click', async () => {
  if (!$('language').value) return;
  await save({ languages: [...settings.languages, $('language').value] });
  renderLanguages();
});
$('addSite').addEventListener('click', async () => {
  const value = $('site').value.trim();
  const site = siteOf(/^https?:\/\//.test(value) ? value : `https://${value}`);
  if (!site || settings.excludedSites.includes(site)) return;
  await save({ excludedSites: [...settings.excludedSites, site] });
  $('site').value = '';
  renderSites();
});
for (const id of ['playerButton', 'autoSearch', 'applyBest', 'automatic', 'autoTiming', 'tryOthers', 'smooth', 'anyLayout', 'keepBright', 'blockPopups', 'hideAds']) {
  $(id).checked = settings[id];
  $(id).addEventListener('change', () => save({ [id]: $(id).checked }));
}
// Some stores get a version without the pop-up blocker, see build.js.
$('popupBlocking').hidden = !chrome.runtime.getManifest().content_scripts.some((s) => s.js.includes('src/popups.js'));
$('minMinutes').value = settings.minMinutes;
$('minMinutes').addEventListener('change', () => save({ minMinutes: Math.max(0, Number($('minMinutes').value) || 0) }));
for (const id of ['subdlKey', 'subsourceKey', 'opensubtitlesKey', 'opensubtitlesUser', 'opensubtitlesPassword', 'bazarrKey']) {
  $(id).value = settings[id];
  $(id).addEventListener('change', () => save({ [id]: id.endsWith('Password') ? $(id).value : $(id).value.trim() }));
}
$('bazarrUrl').value = settings.bazarrUrl;
$('bazarrUrl').addEventListener('change', async () => {
  const typed = $('bazarrUrl').value.trim();
  const old = originOf(settings.bazarrUrl);
  await save({ bazarrUrl: cleanAddress(typed) || typed });
  $('bazarrUrl').value = settings.bazarrUrl;
  // Chrome should not keep allowing an address that is no longer used.
  if (old && old !== originOf(settings.bazarrUrl)) chrome.permissions.remove({ origins: [old] }).catch(() => {});
});
// Position, with a sample that is laid out the way appearance.js does it on a video.
const FONTS = { sans: 'Arial, Helvetica, sans-serif', serif: 'Georgia, serif', mono: 'Consolas, monospace' };
function drawSample() {
  const { across, up } = toSliders(settings.position);
  const { style } = settings;
  const height = $('preview').clientHeight;
  const e = Math.max(1, height * 0.0025);
  Object.assign($('sample').style, {
    left: `${across}%`, bottom: `${up}%`, maxWidth: `${Math.min(94, 2 * Math.min(across, 100 - across))}%`,
    font: `${style.bold ? 700 : 400} ${Math.max(8, height * 0.05 * style.size / 100)}px/1.3 ${FONTS[style.font]}`,
    color: style.color, background: `${style.background}${Math.round(style.opacity * 2.55).toString(16).padStart(2, '0')}`,
    textShadow: style.edge === 'none' ? 'none' : style.edge === 'shadow' ? `0 ${e}px ${2 * e}px #000` : `${e}px ${e}px 0 #000, -${e}px -${e}px 0 #000, ${e}px -${e}px 0 #000, -${e}px ${e}px 0 #000`
  });
  $('across').value = across;
  $('up').value = up;
  $('resetPosition').disabled = !settings.position;
}
function move(position) { settings.position = position; drawSample(); }
for (const id of ['across', 'up']) {
  $(id).addEventListener('input', () => move(fromSliders($('across').value, $('up').value)));
  $(id).addEventListener('change', () => save({ position: settings.position }));
}
$('resetPosition').addEventListener('click', () => { move(null); save({ position: null }); });
let grip = null;
$('sample').addEventListener('pointerdown', (e) => {
  const { across, up } = toSliders(settings.position);
  grip = { x: e.clientX, y: e.clientY, across, up };
  $('sample').setPointerCapture(e.pointerId);
});
$('sample').addEventListener('pointermove', (e) => {
  if (!grip) return;
  const box = $('preview').getBoundingClientRect();
  const limit = (v, min, max) => Math.max(min, Math.min(max, v));
  let across = limit(grip.across + (e.clientX - grip.x) / box.width * 100, 10, 90);
  if (Math.abs(across - 50) < 1.5) across = 50;
  move(fromSliders(across, limit(grip.up - (e.clientY - grip.y) / box.height * 100, 0, 90)));
});
for (const type of ['pointerup', 'pointercancel']) {
  $('sample').addEventListener(type, () => { if (grip) { grip = null; save({ position: settings.position }); } });
}
followPosition((position) => { if (!grip) move(position); });
chrome.storage.onChanged.addListener((changes) => {
  if (changes.style) { settings.style = cleanStyle(changes.style.newValue); drawSample(); }
});
addEventListener('resize', drawSample);
drawSample();

async function countSaved() {
  const count = (await (await caches.open(CACHE)).keys()).length;
  $('savedCount').textContent = count === 1 ? '1 subtitle saved' : `${count} subtitles saved`;
  $('clearSaved').disabled = !count;
}
$('clearSaved').addEventListener('click', async () => { await caches.delete(CACHE); countSaved(); });
countSaved();

const typedKeys = () => ({
  ...Object.fromEntries(['subdlKey', 'subsourceKey', 'opensubtitlesKey', 'opensubtitlesUser', 'bazarrUrl', 'bazarrKey'].map((id) => [id, $(id).value.trim()])),
  opensubtitlesPassword: $('opensubtitlesPassword').value
});

function usageRow({ what, left, limit, resets }) {
  const row = document.createElement('div');
  const count = (n) => n.toLocaleString('en');
  const name = left === 1 && limit == null ? what.replace(/s$/, '') : what;
  const text = [limit == null ? `${count(left)} ${name} left today` : `${count(left)} of ${count(limit)} ${name} left today`];
  if (resets > Date.now()) text.push(`resets ${new Date(resets).toLocaleString('en', { weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false })}`);
  row.append(Object.assign(document.createElement('span'), { textContent: text.join(', ') }));
  if (limit > 0) {
    const meter = Object.assign(document.createElement('meter'), { min: 0, max: limit, low: limit * 0.2, high: limit * 0.5, optimum: limit, value: left });
    meter.setAttribute('aria-hidden', 'true');
    row.append(meter);
  }
  return row;
}

async function showUsage(provider) {
  if (!provider.usage) return;
  const box = $(`usage-${provider.id}`);
  const keys = typedKeys();
  const note = (text, kind) => Object.assign(document.createElement('p'), { textContent: text, className: kind });
  if (!settings.consent || !provider.configured(keys)) return box.replaceChildren();
  box.replaceChildren(note('Checking what is left…', 'dim'));
  try {
    const { quotas, note: extra } = await provider.usage(keys);
    box.replaceChildren(...quotas.map(usageRow), ...(extra ? [note(extra, 'dim')] : []));
  } catch (e) { box.replaceChildren(note(e.message, 'bad')); }
}

const showConsent = () => { $('consent').checked = settings.consent; $('sources').disabled = !settings.consent; };
$('consent').addEventListener('change', async () => {
  await save({ consent: $('consent').checked });
  showConsent();
  PROVIDERS.forEach(showUsage);
});
// It may also be given in the menu while this page is open.
chrome.storage.onChanged.addListener((changes) => {
  if (!changes.consent || changes.consent.newValue === settings.consent) return;
  settings.consent = Boolean(changes.consent.newValue);
  showConsent();
});
showConsent();

for (const button of document.querySelectorAll('[data-test]')) {
  const provider = PROVIDERS.find((p) => p.id === button.dataset.test);
  const status = $(`test-${provider.id}`);
  const show = (text, kind = '') => { status.textContent = text; status.className = kind; };
  button.addEventListener('click', async () => {
    // Test what is in the boxes now, even if it is not saved yet.
    const typed = typedKeys();
    if (provider.id === 'bazarr') {
      const origin = originOf(typed.bazarrUrl);
      if (!origin) return show('Type the address of your server first, such as http://localhost:6767. On the internet, it must start with https.', 'bad');
      if (!typed.bazarrKey) return show('Paste a key first.', 'bad');
      // Chrome asks the user. It only does so straight after a click, so nothing may come before this.
      if (!await chrome.permissions.request({ origins: [origin] })) return show(`${BROWSER} needs your permission to reach that address.`, 'bad');
    }
    if (!provider.configured(typed)) return show('Paste a key first.', 'bad');
    button.disabled = true;
    show('Testing…');
    try { show(await provider.check(typed), 'good'); await showUsage(provider); } catch (e) { show(e.message, 'bad'); }
    button.disabled = false;
  });
  // An old result says nothing about a changed key.
  for (const input of document.querySelectorAll(`[id^="${provider.id}"]`)) input.addEventListener('input', () => { show(''); $(`usage-${provider.id}`)?.replaceChildren(); });
  showUsage(provider);
}
// Coming back to this tab after watching something should show fresh numbers.
document.addEventListener('visibilitychange', () => { if (!document.hidden) { PROVIDERS.forEach(showUsage); countSaved(); } });
$('version').textContent = chrome.runtime.getManifest().version;
const showTodo = () => { $('todo').hidden = hasKey(settings); };
$('guide').addEventListener('click', () => { location.href = 'welcome.html'; });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  // A key may also arrive from the guide in another tab.
  for (const id of ['subdlKey', 'subsourceKey', 'opensubtitlesKey', 'bazarrUrl', 'bazarrKey']) {
    if (!changes[id] || changes[id].newValue === settings[id]) continue;
    settings[id] = changes[id].newValue || '';
    $(id).value = settings[id];
  }
  showTodo();
});
showTodo();
renderLanguages();
renderSites();
