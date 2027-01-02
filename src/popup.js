import { getSettings, saveSettings, setHidden, STYLE } from './lib/settings.js';
import { flag } from './lib/flags.js';
import { languageName } from './lib/languages.js';
import { toSliders, fromSliders, followPosition } from './lib/position.js';
import { savedKey, savedKeys } from './lib/saved.js';
import { PROVIDERS, hasKey } from './lib/search.js';
import { readLocal } from './lib/local.js';
import { BROWSER, isFirefox } from './lib/browser.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const embedded = params.has('embed'); // inside a player
const forFile = params.has('file'); // a window of its own, see below
const fields = ['title', 'year', 'season', 'episode'];
let tabId;
let media = {};
let applied = null;
let results = [];
let busy = false;
let saved = new Set();
let hidden = [];
let showingHidden = false;
const isHidden = (r) => hidden.includes(r.id);

async function ask(type, extra = {}) {
  const answer = await chrome.runtime.sendMessage({ type, tabId, ...extra });
  if (!answer?.ok) throw new Error(answer?.error || 'Something went wrong. Reload the page and try again.');
  return answer;
}

function say(message, bad = false) {
  $('status').textContent = message;
  $('status').classList.toggle('bad', bad);
}

function setBusy(value) {
  busy = value;
  $('find').disabled = value;
  $('open').disabled = value;
  for (const b of $('results').querySelectorAll('button')) b.disabled = value;
}

/** The form wins over what was detected, and a new title drops the old IMDb match. */
function readForm() {
  const n = (id) => { const v = parseInt($(id).value, 10); return Number.isFinite(v) ? v : null; };
  const title = $('title').value.trim();
  const episode = n('episode');
  const season = n('season') ?? (episode != null ? 1 : null);
  const same = title === (media.title || '');
  return { title, year: n('year'), season, episode, imdbId: same ? media.imdbId : null, fileName: same ? media.fileName : '' };
}

function fillForm() { for (const f of fields) $(f).value = media[f] ?? ''; nameSearch(); }

/** The closed search box shows what is being searched for. */
function nameSearch() {
  const { title, year, season, episode } = readForm();
  const part = episode != null ? `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}` : season != null ? `Season ${season}` : year;
  $('what').textContent = title ? [title, part].filter(Boolean).join(' · ') : 'Choose a movie or series';
}

const tabs = [...document.querySelectorAll('[role=tab]')];
function openTab(tab, focus = false) {
  for (const t of tabs) {
    t.setAttribute('aria-selected', String(t === tab));
    t.tabIndex = t === tab ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = t !== tab;
  }
  if (focus) tab.focus();
}
for (const [i, tab] of tabs.entries()) {
  tab.addEventListener('click', () => openTab(tab));
  tab.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (step) openTab(tabs[(i + step + tabs.length) % tabs.length], true);
  });
}

const nameOf = (r) => r.name || r.title;
const isOff = (r) => ['long', 'short'].includes(r.fit?.state);
const length = (s) => (s < 90 ? `${s} seconds` : `${Math.round(s / 60)} minutes`);

function render() {
  $('sync').hidden = $('remove').hidden = !applied;
  $('noSync').hidden = Boolean(applied);
  if (applied) $('offset').textContent = `${applied.offset > 0 ? '+' : ''}${applied.offset.toFixed(1)} s`;
  renderTiming();
  const wanted = readForm();
  // Downloading one shows whether its length suits this video. Those that do not go last.
  results = [...results].sort((a, b) => Number(isOff(a)) - Number(isOff(b)));
  const names = results.map(nameOf);
  const gone = results.filter(isHidden).length;
  if (!gone) showingHidden = false;
  $('showHidden').hidden = !gone;
  $('showHidden').textContent = showingHidden ? 'Done' : `${gone} hidden ${gone === 1 ? 'subtitle' : 'subtitles'}. Show`;
  $('showHidden').setAttribute('aria-expanded', String(showingHidden));
  $('results').replaceChildren(...results.filter((r) => showingHidden || !isHidden(r)).map((r) => {
    const name = Object.assign(document.createElement('span'), { className: 'name', textContent: nameOf(r) });
    const notes = [[PROVIDERS.find((p) => p.id === r.provider)?.name, r.via && `(${r.via})`].filter(Boolean).join(' ')];
    if (r.details && names.indexOf(nameOf(r)) !== names.lastIndexOf(nameOf(r))) notes.push(...r.details);
    if (r.hashMatch) notes.push('exact file match');
    if (r.fit?.state === 'long') notes.push(`runs ${length(r.fit.by)} past the end of this video`);
    if (r.fit?.state === 'short') notes.push(`stops ${length(r.fit.by)} before the end of this video`);
    if (r.cinema) notes.push('made for a cinema recording');
    if (r.part) notes.push(`part ${r.part} of the movie only`);
    if (r.fullSeason) notes.push('season pack');
    if (r.hearingImpaired) notes.push('with sound descriptions');
    if (r.machine) notes.push('machine translated');
    const meta = Object.assign(document.createElement('span'), { className: 'meta', textContent: notes.filter(Boolean).join(' · ') });
    const button = Object.assign(document.createElement('button'), { type: 'button', className: 'pick', disabled: busy });
    button.setAttribute('aria-pressed', String(applied?.id === r.id));
    const have = saved.has(savedKey(r, wanted));
    button.classList.toggle('saved', have);
    meta.prepend(Object.assign(document.createElement('span'), { className: 'state', textContent: have ? 'Downloaded' : 'Not downloaded' }), flag(r.language), `${languageName(r.language)} · `);
    button.append(name, meta);
    button.addEventListener('click', () => { Object.assign(meta.firstElementChild, { className: 'state adding', textContent: 'Adding' }); use(r); });
    const li = document.createElement('li');
    const off = isHidden(r);
    const hide = Object.assign(document.createElement('button'), { type: 'button', className: 'hide', disabled: busy, textContent: off ? 'Bring back' : '×' });
    if (!off) hide.title = 'Hide this subtitle from now on';
    hide.setAttribute('aria-label', `${off ? 'Bring back' : 'Hide'} ${nameOf(r)}`);
    hide.addEventListener('click', () => toggleHidden(r));
    li.classList.toggle('gone', off);
    li.append(button, hide);
    return li;
  }));
}

async function toggleHidden(r) {
  const hide = !isHidden(r);
  const buttons = () => [...$('results').querySelectorAll('.hide')];
  const at = buttons().indexOf(document.activeElement);
  const top = $('panels').scrollTop;
  hidden = await setHidden(r.id, hide);
  let message = hide ? 'Hidden from now on. You can bring it back at the end of the list.' : 'It is back in the list.';
  if (hide && applied?.id === r.id) {
    try { ({ applied } = await ask('adjust', { off: true })); message = `Hidden and turned off.${results.some((x) => !isHidden(x)) ? ' Pick another one.' : ''}`; } catch (e) { message = e.message; }
  }
  say(message);
  render();
  $('panels').scrollTop = top;
  if (at >= 0) (buttons()[Math.min(at, buttons().length - 1)] || $('showHidden')).focus({ preventScroll: true });
}
$('showHidden').addEventListener('click', () => { showingHidden = !showingHidden; render(); });

const seconds = (n) => `${Math.abs(n).toFixed(1)} s`;
let following;

/** Says how the delay check is going, and keeps asking while it listens. */
function renderTiming() {
  const t = applied?.timing;
  const by = t?.moved ? applied.offset - t.from : 0;
  const quiet = 'Use −0.5 s and +0.5 s instead.';
  $('timing').textContent = !t ? '' : {
    listening: `${t.others ? `Comparing ${t.others + 1} subtitles` : 'Comparing the subtitles'} with the voices. Keep watching, it usually takes one to two minutes of talking.${t.heard ? ` Listened for ${t.heard} s.` : ''}`,
    saved: 'Using the timing from last time.',
    kept: 'Saved for this subtitle.',
    done: t.swapped ? 'The first subtitles did not fit this video, so SuperSubs turned on others that do.'
      : (t.moved ? `${Math.abs(by) >= 0.1 ? `Moved the subtitles ${seconds(by)} ${by > 0 ? 'later' : 'earlier'} to match.` : ''}${applied.rate !== t.fromRate ? ' Changed their speed to match this version of the movie.' : ''}`.trim() : 'The subtitles are in time.'),
    unsure: `Could not find the delay with certainty, so nothing was changed. ${t.others ? `None of the ${t.others + 1} subtitles surely fits.` : 'These subtitles may be for another version.'} ${quiet}`,
    silent: `SuperSubs cannot hear any sound in this video. ${quiet}`,
    blocked: `This site does not let SuperSubs listen to the video. ${quiet}`
  }[t.state] || '';
  $('detect').disabled = t?.state === 'listening';
  $('findFit').disabled = t?.state === 'listening' && t.tries;
  $('findFit').hidden = !results.some((r) => r.id === applied?.id) || results.length < 2;
  $('undo').hidden = !t?.moved;
  clearTimeout(following);
  if (t?.state === 'listening') following = setTimeout(() => timing(false), 2000);
}

async function timing(start, swap = false) {
  const id = applied?.id;
  try {
    const answer = await ask('timing', { start, swap });
    if (applied?.id !== id || busy) return;
    const other = answer.applied.id !== id;
    const finished = applied.timing?.state === 'listening' && answer.applied.timing?.state !== 'listening';
    applied = answer.applied;
    if (other || finished) { // others were downloaded meanwhile, and one of them may be on now
      const { last } = await ask('detect');
      if (last) for (const r of results) r.fit = last.results.find((x) => x.id === r.id)?.fit || r.fit;
      saved = await savedKeys();
      if (other) say(`Turned on one that fits this video: ${nameOf(results.find((r) => r.id === applied.id) || {}) || 'another subtitle'}`);
      render();
    }
  } catch { return; } // turned off meanwhile
  $('offset').textContent = `${applied.offset > 0 ? '+' : ''}${applied.offset.toFixed(1)} s`;
  renderTiming();
}

// What a search is doing: each source, and then turning on the best match.
let newest; // id of the last search
let searching = null; // { id, sources, results, started, adds, adding }
const EARLY = 2500; // ms before offering what has been found so far

function renderProgress() {
  const s = searching;
  $('progress').hidden = !s;
  $('results').hidden = Boolean(s);
  if (!s) return;
  $('showHidden').hidden = true;
  const waiting = s.sources.filter((x) => x.state === 'searching');
  const rows = s.sources.map((x) => [x.state, x.name, {
    searching: x.id === 'bazarr' ? 'Searching, can take 20 seconds' : 'Searching',
    done: x.found ? `${x.found} found` : 'Nothing found',
    failed: x.error
  }[x.state]]);
  if (s.adds) rows.push([s.adding ? 'searching' : 'waiting', 'Turn on the best match', s.adding ? 'Adding' : '']);
  $('steps').replaceChildren(...rows.map(([state, name, text]) => {
    const li = Object.assign(document.createElement('li'), { className: state });
    li.append(Object.assign(document.createElement('b'), { textContent: name }), Object.assign(document.createElement('span'), { textContent: text }));
    return li;
  }));
  // Every part of the bar is a step that has really ended. The first one is reading the video.
  const part = Math.round(100 * (Number(s.begun) + s.sources.length - waiting.length) / (1 + s.sources.length + Number(s.adds)));
  $('bar').setAttribute('aria-valuenow', part);
  $('bar').firstElementChild.style.width = `${part}%`;
  const found = s.results.filter((r) => !isHidden(r)).length;
  $('early').hidden = s.adding || !waiting.length || !found || Date.now() - s.started < EARLY;
  $('early').textContent = `Show the ${found} found so far`;
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type !== 'progress' || message.searchId !== searching?.id) return;
  Object.assign(searching, { sources: message.sources, results: message.results, begun: true });
  const left = message.sources.filter((x) => x.state === 'searching').map((x) => x.name);
  if (left.length) say(left.length === 1 && message.sources.length > 1 ? `Waiting for ${left[0]}…` : `Searching ${left.length} ${left.length === 1 ? 'source' : 'sources'}…`);
  renderProgress();
});

/** Stop waiting. What the slow sources find is added below later, so that the list does not jump. */
$('early').addEventListener('click', () => {
  const slow = searching.sources.filter((x) => x.state === 'searching').map((x) => x.name).join(' and ');
  results = searching.results;
  searching = null;
  setBusy(false);
  renderProgress();
  render();
  say(`Pick a subtitle. ${slow} will be added when ready.`);
});

/** auto: nobody picked this one, so another good match may take its place. */
async function use(result, auto = false) {
  setBusy(true);
  say(saved.has(savedKey(result, readForm())) ? 'Adding subtitles…' : `Downloading from ${PROVIDERS.find((p) => p.id === result.provider)?.name || 'the source'}…`);
  try {
    const answer = await ask('apply', { result, media: readForm(), auto });
    ({ applied } = answer);
    for (const r of results) r.fit = answer.fits[r.id] || r.fit;
    const fit = answer.fits[applied.id];
    say(fit?.state === 'long' ? `Subtitles are on, but they run ${length(fit.by)} past the end of this video. They are probably for another version.`
      : fit?.state === 'short' ? `Subtitles are on, but they stop ${length(fit.by)} before the end of this video. They are probably for another version.`
        : `${languageName(result.language)} subtitles are on.`);
  } catch (e) { say(e.message, true); }
  saved = await savedKeys();
  setBusy(false);
  render();
}

const onText = () => (applied.id.startsWith('file:') ? 'Your subtitle file is on.' : `${languageName(applied.language)} subtitles are on.`);

/** A subtitle file from this computer. It needs no key and no agreement, since nothing is sent. */
async function openFile(file) {
  if (busy || !file) return;
  $('now').hidden = false; // also while the guide is showing
  setBusy(true);
  say('Opening the file…');
  try {
    const { cues, language, name } = await readLocal(file, readForm(), (await getSettings()).languages);
    ({ applied } = await ask('openFile', { cues, language, id: `file:${name}` }));
    $('guide').hidden = $('consent').hidden = true;
    for (const id of ['search', 'tabs']) $(id).hidden = false;
    say(`${name} is on.`);
  } catch (e) { say(e.message, true); }
  setBusy(false);
  render();
}
$('open').addEventListener('click', async () => {
  // Firefox closes the toolbar menu as soon as its window for choosing a file opens, and the file
  // is lost. A small window of our own stays.
  if (isFirefox && !embedded && !params.has('tab')) {
    await chrome.windows.create({ url: chrome.runtime.getURL(`src/popup.html?tab=${tabId}&file`), type: 'popup', width: 420, height: 620 });
    return close();
  }
  $('file').click();
});
$('file').addEventListener('change', () => { openFile($('file').files[0]); $('file').value = ''; });
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => { e.preventDefault(); if (!$('panels').hidden) openFile(e.dataTransfer.files[0]); });

/** subsunacs.net has no way in for programs, so the user searches there and brings the file back. */
$('site-search').addEventListener('click', async () => {
  const { title } = readForm();
  let copied = false;
  if (title) {
    const box = Object.assign(document.createElement('textarea'), { value: title });
    document.body.append(box);
    box.select();
    copied = document.execCommand('copy'); // the newer clipboard call is not allowed in a frame
    box.remove();
  }
  $('now').hidden = false;
  say(`${copied ? `Copied “${title}”. Paste it` : 'Type the name'} in the search on subsunacs.net and download a subtitle. Then come back and click Open subtitle file.`);
  ask('openSite').catch((e) => say(e.message, true));
});

/** Without a key there is nothing to search with, so show only how to get one. */
function showGuide() {
  $('guide').hidden = false;
  for (const id of ['search', 'now', 'tabs']) $(id).hidden = true;
  openTab($('tab-file')); // a file of their own works without a key
}

/** Nothing is sent to a subtitle source before the user agrees. */
function askConsent() {
  $('consent').hidden = false;
  $('tabs').hidden = true;
  openTab($('tab-file')); // needs no agreement, since nothing is sent
}
$('agree').addEventListener('click', async () => {
  await saveSettings({ consent: true });
  $('consent').hidden = true;
  $('tabs').hidden = false;
  find();
});

async function find() {
  const wanted = readForm();
  if (!wanted.title) return say('Type the name of the movie or series first.', true);
  nameSearch();
  openTab(tabs[0]);
  setBusy(true);
  say('Checking what is playing…');
  const settings = await getSettings();
  ({ hidden } = settings);
  const id = newest = crypto.randomUUID();
  searching = {
    id, results: [], begun: false, started: Date.now(), adds: settings.applyBest, adding: false,
    sources: settings.consent ? PROVIDERS.filter((p) => p.configured(settings)).map((p) => ({ id: p.id, name: p.name, state: 'searching', found: 0 })) : []
  };
  if (settings.consent && hasKey(settings)) renderProgress();
  setTimeout(() => { if (searching?.id === id) renderProgress(); }, EARLY);
  try {
    const answer = await ask('search', { media: wanted, searchId: id });
    if (searching?.id !== id) { // the user did not wait for it
      if (newest !== id) return;
      const more = answer.results.filter((r) => !results.some((x) => x.id === r.id));
      results = [...results, ...more];
      if (!busy && !applied) say(['Pick a subtitle.', ...answer.errors].join('\n'));
      return render();
    }
    if (answer.needsConsent) { askConsent(); setBusy(false); return say('One question before the first search.'); }
    if (answer.needsSetup) { setBusy(false); return showGuide(); }
    results = answer.results;
    $('search').open = !results.length; // the name may need correcting
    const best = results.find((r) => r.id === answer.bestId);
    if (!results.length) say([...answer.errors, answer.errors.length ? '' : 'No subtitles found. Check the name, or add another language in Settings.'].filter(Boolean).join('\n'), answer.errors.length > 0);
    else if (settings.applyBest && best) {
      searching.adding = true;
      renderProgress();
      return await use(best, true);
    }
    else if (results.every(isHidden)) say(['You have hidden all subtitles for this. Bring one back below.', ...answer.errors].join('\n'));
    else say([best ? 'Pick a subtitle.' : 'None of these is a sure match. Pick one.', ...answer.errors].join('\n'));
  } catch (e) { if (searching?.id !== id) return; say(e.message, true); } finally {
    if (searching?.id === id) { searching = null; renderProgress(); render(); }
  }
  setBusy(false);
  render();
}

// One change at a time, always ending on the newest. The first one also sets up the sound.
let boosting = false;
let sound = { state: 'ok' };
function renderSound() {
  const ask = sound.state === 'server' && !sound.allowed;
  $('unlock').hidden = !ask && !['protected', 'refused', 'locked'].includes(sound.state);
  $('allowSound').hidden = !ask;
  $('boost').disabled = !$('unlock').hidden;
  const hosts = (sound.origins || []).map((o) => o.split('/')[2]).join(' and ');
  $('unlockText').textContent = ask
    ? `${BROWSER} keeps the sound of this video locked, because the file comes from another server. To boost it, ${BROWSER} will ask you to allow SuperSubs on ${hosts}. The video then reloads once, at the same spot.`
    : sound.state === 'protected' ? 'This video is copy protected, so its volume cannot be boosted.'
      : sound.state === 'locked' ? `The file of this video comes from another server, and ${BROWSER} keeps its sound locked. So its volume cannot be boosted.` : sound.why || '';
}
$('allowSound').addEventListener('click', async () => {
  const allowed = await chrome.permissions?.request({ origins: sound.origins }).catch(() => false);
  if (!allowed) return say('Without that permission the volume stays as it is.');
  sound.allowed = true;
  say('Allowed. Move the slider to make the video louder.');
  renderSound();
  $('boost').focus();
});

async function boost() {
  const text = () => { $('boostText').textContent = `${$('boost').value}%`; };
  text();
  if (boosting) return;
  boosting = true;
  try {
    if (sound.state === 'server') {
      say('Getting the sound ready. The video reloads once.');
      await ask('unlockSound').catch((e) => { sound = { state: 'refused', why: e.message }; renderSound(); throw e; });
      sound = { state: 'ok' };
      say('');
    }
    let sent;
    while (sent !== $('boost').value) { sent = $('boost').value; await ask('volume', { boost: sent / 100 }); }
  } catch (e) { $('boost').value = 100; text(); say(sound.state === 'refused' ? '' : e.message, true); }
  boosting = false;
}
$('boost').addEventListener('input', boost);

async function shift(by, rate) {
  if (!applied) return;
  try { ({ applied } = await ask('adjust', { offset: Math.round((applied.offset + by) * 10) / 10, rate })); } catch (e) { say(e.message, true); }
  render();
}

$('form').addEventListener('submit', (e) => { e.preventDefault(); find(); });
$('settings').addEventListener('click', () => ask('openSettings').catch(() => {}));
$('setup').addEventListener('click', () => ask('openWelcome').catch(() => {}));
// Carry on by itself once the guide has been followed in the other tab.
chrome.storage.onChanged.addListener(async (_changes, area) => {
  if (area === 'local' && !$('guide').hidden && hasKey(await getSettings())) location.reload();
});
if (embedded) {
  document.documentElement.classList.add('embedded');
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') parent.postMessage({ superSubs: 'close' }, '*'); });
  document.documentElement.addEventListener('pointerenter', () => parent.postMessage({ superSubs: 'inside' }, '*'));
}
$('earlier').addEventListener('click', () => shift(-0.5));
$('later').addEventListener('click', () => shift(0.5));
$('detect').addEventListener('click', () => timing(true));
$('findFit').addEventListener('click', () => timing(true, true));
$('undo').addEventListener('click', () => shift(applied.timing.from - applied.offset, applied.timing.fromRate));
$('remove').addEventListener('click', async () => {
  try { ({ applied } = await ask('adjust', { off: true })); say('Subtitles are off.'); } catch (e) { say(e.message, true); }
  render();
});

const controls = ['size', 'font', 'edge', 'bold', 'color', 'background', 'opacity'];
let sending = false;
let waiting = null;

function fillPosition(position) {
  const { across, up } = toSliders(position);
  $('across').value = across;
  $('up').value = up;
  $('resetPosition').disabled = !position;
}
function fillStyle(style) {
  for (const id of controls) {
    if (id === 'bold') $(id).checked = style[id];
    else $(id).value = style[id];
  }
  labelStyle();
}
function labelStyle() {
  $('sizeText').textContent = `${$('size').value}%`;
  $('opacityText').textContent = `${$('opacity').value}%`;
}

/** Sliders fire many times a second. Send one change at a time and always end on the newest. */
async function send(change) {
  waiting = { ...waiting, ...change };
  if (sending) return;
  sending = true;
  try {
    while (waiting) { const next = waiting; waiting = null; await ask('style', next); }
  } catch (e) { say(e.message, true); }
  sending = false;
}
const sendStyle = () => send({ style: Object.fromEntries(controls.map((id) => [id, id === 'bold' ? $(id).checked : $(id).value])) });
for (const id of controls) $(id).addEventListener('input', () => { labelStyle(); sendStyle(); });
for (const id of ['across', 'up']) {
  $(id).addEventListener('input', () => {
    $('resetPosition').disabled = false;
    send({ position: fromSliders($('across').value, $('up').value) });
  });
}
followPosition((position) => { if (!sending) fillPosition(position); });
$('resetStyle').addEventListener('click', () => { fillStyle(STYLE); sendStyle(); });
$('resetPosition').addEventListener('click', () => { fillPosition(null); send({ position: null }); });

async function start() {
  // ?tab= lets the popup page be opened on its own for testing.
  tabId = Number(params.get('tab')) ||
    (embedded ? (await ask('whichTab')).tabId : (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id);
  let now;
  try { now = await ask('detect'); } catch { now = { site: '', media: {}, hasVideo: false }; }
  ({ media, applied } = now);
  saved = await savedKeys();
  sound = now.sound || sound;
  renderSound();
  $('volume').hidden = !now.hasVideo || now.excluded;
  $('boost').value = Math.round((now.boost || 1) * 100);
  $('boostText').textContent = `${$('boost').value}%`;
  const isSite = now.site.includes('.') || now.site === 'localhost';
  document.querySelector('footer').hidden = !isSite;
  $('site').textContent = now.site;
  $('exclude').checked = now.excluded;
  $('exclude').addEventListener('change', async (e) => {
    const { excludedSites } = await getSettings();
    const rest = excludedSites.filter((s) => now.site !== s && !now.site.endsWith(`.${s}`));
    if (e.target.checked && applied) await ask('adjust', { off: true }).catch(() => {});
    await saveSettings({ excludedSites: e.target.checked ? [...rest, now.site] : rest });
    location.reload();
  });
  for (const id of ['search', 'tabs', 'panels']) $(id).hidden = now.excluded;
  if (now.style) { fillStyle(now.style); fillPosition(now.position); }
  ({ hidden } = await getSettings());
  $('other-site').hidden = !(await getSettings()).languages.includes('bg');
  if (now.excluded) return say('SuperSubs is turned off on this site.');
  if (!applied && !hasKey(await getSettings())) { fillForm(); return showGuide(); }
  if (now.last) { media = { ...media, ...now.last.media }; results = now.last.results; }
  fillForm();
  $('search').open = !media.title;
  render();
  $('results').querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
  if (forFile) { openTab($('tab-file')); return say('Click Open subtitle file and choose your file.'); }
  if (!now.hasVideo) return say('No video found on this page yet. Start the video, then open SuperSubs again.');
  if (applied) return say(onText());
  if (now.last && results.length) {
    // Found in the background but not used yet: this click is the one that adds it.
    const best = results.find((r) => r.id === now.last.bestId);
    if (best && !now.last.used && (await getSettings()).applyBest) return use(best, true);
    return say(results.every(isHidden) ? 'You have hidden all subtitles for this. Bring one back below.' : 'Pick a subtitle.');
  }
  if (media.title) return find();
  say('Type the name of the movie or series.');
}
start();
