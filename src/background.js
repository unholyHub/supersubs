import { identify, looksLikeFilm } from './lib/identify.js';
import { searchAll, fetchCues, hasKey } from './lib/search.js';
import { savedKey, savedKeys, pickOf, keepPick } from './lib/saved.js';
import { lengthFit, isOut } from './lib/fit.js';
import { timingsOf, keepTiming } from './lib/timings.js';
import { withoutAds } from './lib/ads.js';
import { BROWSER } from './lib/browser.js';
import { widen } from './lib/subtitle.js';
import { getSettings, saveSettings, cleanStyle, cleanPosition, CACHE, siteOf, isExcluded } from './lib/settings.js';

// API keys live in storage.local. Keep web pages' content scripts out of it.
chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });

const handlers = { whichTab, detect, search, apply, openFile, openSite, adjust, timing, volume, unlockSound, soundMoved, popups, playerClick, playback, mayFocus, videoStarted, playerButton, openSettings, openWelcome, style, moved, timed, others, fitted };
const FROM_PAGES = ['videoStarted', 'playerButton', 'moved', 'timed', 'playback', 'mayFocus', 'soundMoved', 'popups', 'playerClick', 'others', 'fitted'];

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const handler = Object.hasOwn(handlers, message?.type) ? handlers[message.type] : null;
  if (!handler) return;
  // The menu inside a player is our own page. Anything else in a tab is a content script.
  const ours = sender.url?.startsWith(chrome.runtime.getURL(''));
  if (!ours && !FROM_PAGES.includes(message.type)) return;
  handler(message, sender).then(
    (value) => reply({ ok: true, ...value }),
    (error) => reply({ ok: false, error: error.message || String(error) })
  );
  return true;
});

/** The menu inside a player asks which tab it is in. In Firefox it cannot find out by itself. */
async function whichTab(_message, sender) { return { tabId: sender.tab.id }; }

/** Ask every frame in the tab what it is showing. Players often sit in an iframe. */
async function readTab(tabId) {
  const frames = (await chrome.webNavigation.getAllFrames({ tabId })) || [];
  const answers = await Promise.all(frames.map(async ({ frameId }) => {
    const info = await chrome.tabs.sendMessage(tabId, { type: 'describe' }, { frameId }).catch(() => null);
    return info && { ...info, frameId };
  }));
  const found = answers.filter(Boolean);
  const top = found.find((f) => f.frameId === 0);
  const withVideo = found.filter((f) => f.video).sort((a, b) => b.video.weight - a.video.weight)[0];
  // Frame addresses are readable here without asking for access to every tab.
  if (withVideo) withVideo.url = frames.find((f) => f.frameId === withVideo.frameId)?.url;
  return { top, withVideo, url: frames.find((f) => f.frameId === 0)?.url || '' };
}

/** The one to use without asking: what the user picked for this before, or else the first sure match. Never a hidden one. */
async function bestOf(results, { hidden }, media) {
  const shown = results.filter((r) => !hidden.includes(r.id));
  const picked = await pickOf(media);
  return shown.find((r) => r.id === picked) || shown.find((r) => r.confident) || null;
}

async function detect({ tabId }) {
  const settings = await getSettings();
  const { top, withVideo, url } = await readTab(tabId);
  const site = siteOf(url);
  const media = identify((top || withVideo)?.page || {}, withVideo?.video.src);
  // An embedded player sometimes knows more than the page around it.
  if (withVideo && withVideo.frameId !== 0) {
    const inner = identify(withVideo.page, withVideo.video.src);
    if (!media.title) Object.assign(media, inner);
    else if (media.episode == null && inner.episode != null) Object.assign(media, { season: inner.season, episode: inner.episode });
  }
  const { [`tab:${tabId}`]: last } = await chrome.storage.session.get(`tab:${tabId}`);
  return {
    site,
    excluded: isExcluded(site, settings.excludedSites),
    hasVideo: Boolean(withVideo),
    applied: withVideo?.video.applied || null,
    boost: withVideo?.video.boost || 1,
    sound: await soundOf(withVideo, url),
    media,
    style: settings.style,
    position: settings.position,
    last: last && last.url === url && last.pageTitle === top?.page.documentTitle ? { ...last, bestId: (await bestOf(last.results, settings, last.media))?.id || null } : null
  };
}

async function search({ tabId, media, searchId }) {
  const settings = await getSettings();
  if (!hasKey(settings)) return { results: [], errors: [], needsSetup: true };
  if (!settings.consent) return { results: [], errors: [], needsConsent: true };
  const { top, withVideo, url } = await readTab(tabId);
  if (isExcluded(siteOf(url), settings.excludedSites)) throw new Error('SuperSubs is turned off on this site.');
  const full = { ...media };
  if (withVideo) {
    full.movieHash = await chrome.tabs.sendMessage(tabId, { type: 'hash' }, { frameId: withVideo.frameId }).catch(() => null);
  }
  const answer = await searchAll(full, settings, (sources, results) => {
    // For the menu that asked. It may have been closed meanwhile.
    if (searchId) chrome.runtime.sendMessage({ type: 'progress', searchId, sources, results: results.slice(0, 100) }).catch(() => {});
  });
  const best = await bestOf(answer.results, settings, media);
  const last = { url, pageTitle: top?.page.documentTitle, media: full, ...answer, results: answer.results.slice(0, 100), bestId: best?.id || null };
  if (!answer.needsSetup) await chrome.storage.session.set({ [`tab:${tabId}`]: last });
  return last;
}

/** Others to fall back on when a file turns out to be unreadable. Each try can cost a download. */
const backups = (results, best, { hidden }) => results.filter((r) => r !== best && r.confident && !hidden.includes(r.id) && r.language === best.language).slice(0, 2);

async function apply({ tabId, result: wanted, media, auto }) {
  const settings = await getSettings();
  if (!settings.consent) throw new Error('Agree to the search notice first.');
  const { withVideo } = await readTab(tabId);
  if (!withVideo) throw new Error('There is no video on this page yet. Start it, then try again.');
  const key = `tab:${tabId}`;
  const { [key]: last } = await chrome.storage.session.get(key);
  const tries = [wanted, ...(auto ? backups(last?.results || [], last?.results.find((r) => r.id === wanted.id) || wanted, settings) : [])];
  let result;
  let cues;
  let problem;
  const { duration } = withVideo.video;
  const fits = {};
  let spare; // readable, but too long or too short for this video
  for (result of tries) {
    if (spare && !await isFree(result, media)) continue;
    try { cues = await cachedCues(result, media, settings); } catch (e) { problem ||= e; continue; }
    fits[result.id] = lengthFit(withoutAds(cues), duration);
    if (!auto || !['long', 'short'].includes(fits[result.id].state)) break;
    spare ||= { result, cues };
    cues = null;
  }
  if (!cues && spare) ({ result, cues } = spare);
  if (!cues) throw problem;
  const picked = await pickOf(media) === result.id;
  const shown = await show(tabId, withVideo, settings, cues, result, savedKey(result, media), auto && !picked && settings.tryOthers);
  if (!auto) await keepPick(media, result.id);
  return { ...shown, fits: await keepFits(tabId, fits) };
}

/** OpenSubtitles allows few downloads a day, so nothing is fetched from there just to compare it. */
async function isFree(result, media) {
  return !/opensubtitles/i.test(`${result.provider} ${result.via || ''}`) || (await savedKeys()).has(savedKey(result, media));
}

/** What downloading showed about the length of each subtitle, for the list in the menu. */
async function keepFits(tabId, fits) {
  const key = `tab:${tabId}`;
  const { [key]: last } = await chrome.storage.session.get(key);
  if (!last) return fits;
  for (const r of last.results) if (fits[r.id]) r.fit = fits[r.id];
  await chrome.storage.session.set({ [key]: last });
  return fits;
}

/** The subtitles on screen do not seem to fit. Get a few others to compare with the voices. */
async function others({ id, duration }, sender) {
  const settings = await getSettings();
  const tabId = sender.tab.id;
  const { [`tab:${tabId}`]: last } = await chrome.storage.session.get(`tab:${tabId}`);
  const now = last?.results.find((r) => r.id === id);
  if (!now || !settings.consent) return { list: [] };
  const names = new Set([now.name.toLowerCase()]);
  const list = [];
  const fits = {};
  let tries = 0;
  for (const r of last.results) {
    if (list.length === 3 || tries === 4) break;
    const name = r.name.toLowerCase();
    if (r.id === id || r.language !== now.language || !r.confident || settings.hidden.includes(r.id) || (names.has(name) && !r.details?.length)) continue;
    if (r.fit && isOut(r.fit, duration) || !await isFree(r, last.media)) continue;
    names.add(name);
    tries++;
    try {
      const cues = await cachedCues(r, last.media, settings);
      fits[r.id] = lengthFit(withoutAds(cues), duration);
      if (!isOut(fits[r.id], duration)) list.push({ id: r.id, key: savedKey(r, last.media), cues: forPlayer(cues, settings) });
    } catch { /* unreadable, so the next one gets a turn */ }
  }
  await keepFits(tabId, fits);
  return { list };
}

/** One of those fitted and is on screen now. It is the one to start with the next time. */
async function fitted({ id }, sender) {
  const { [`tab:${sender.tab.id}`]: last } = await chrome.storage.session.get(`tab:${sender.tab.id}`);
  if (last?.results.some((r) => r.id === id)) await keepPick(last.media, id);
  return {};
}

const forPlayer = (cues, settings) => (settings.hideAds ? withoutAds(cues) : cues).map((c) => ({ ...c, text: widen(c.text) }));

/** A file from the user's computer. The menu has already read it. */
async function openFile({ tabId, cues, id, language }) {
  const settings = await getSettings();
  const { withVideo, url } = await readTab(tabId);
  if (isExcluded(siteOf(url), settings.excludedSites)) throw new Error('SuperSubs is turned off on this site.');
  if (!withVideo) throw new Error('There is no video on this page yet. Start it, then try again.');
  return show(tabId, withVideo, settings, cues, { id, language }, savedKey({ id }));
}

/** Only opens the site's own search page. What is typed there is up to the user. */
async function openSite() {
  await chrome.tabs.create({ url: 'https://subsunacs.net/search.php' });
  return {};
}

async function show(tabId, withVideo, settings, cues, result, key, swap = false) {
  const answer = await chrome.tabs.sendMessage(tabId, {
    type: 'show', cues: forPlayer(cues, settings), swap, id: result.id, language: result.language, label: 'SuperSubs',
    style: settings.style, position: settings.position, autoTiming: settings.autoTiming,
    key, timings: await timingsOf(key)
  }, { frameId: withVideo.frameId });
  if (!answer?.ok) throw new Error('The player did not accept the subtitles.');
  const tab = `tab:${tabId}`;
  const { [tab]: last } = await chrome.storage.session.get(tab);
  if (last) await chrome.storage.session.set({ [tab]: { ...last, used: true } });
  return { applied: answer.applied };
}

async function playerButton(_message, sender) {
  const settings = await getSettings();
  const top = await chrome.webNavigation.getFrame({ tabId: sender.tab.id, frameId: 0 });
  return { ready: hasKey(settings) && settings.consent, show: settings.playerButton && !isExcluded(siteOf(top?.url), settings.excludedSites) };
}

/** Save a new look, a new position, or both. A null position means back to the usual place. */
async function style({ style: wanted, position }) {
  await saveSettings({
    ...(wanted ? { style: cleanStyle(wanted) } : {}),
    ...(position !== undefined ? { position: cleanPosition(position) } : {})
  });
  return {};
}

// Whichever page changed it, every open video follows.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local' || !(changes.style || changes.position)) return;
  const settings = await getSettings();
  for (const tab of await chrome.tabs.query({})) {
    chrome.tabs.sendMessage(tab.id, { type: 'style', style: settings.style, position: settings.position }).catch(() => {});
  }
});

async function moved({ position }) {
  const clean = cleanPosition(position);
  if (clean) await saveSettings({ position: clean });
  return {};
}

/** The delay of a subtitle was set or found. Use it again the next time. */
async function timed({ key, duration, offset, rate, hand }) {
  if (typeof key === 'string' && Number.isFinite(duration) && Number.isFinite(offset)) await keepTiming(key, { duration, offset, hand: Boolean(hand), ...(rate > 0.9 && rate < 1.1 && rate !== 1 ? { rate } : {}) });
  return {};
}

async function openWelcome() {
  await chrome.tabs.create({ url: chrome.runtime.getURL('src/welcome.html') });
  return {};
}

/** A mark on the toolbar icon for as long as SuperSubs cannot search yet. */
async function remind() {
  const settings = await getSettings();
  const ready = hasKey(settings) && settings.consent;
  await chrome.action.setBadgeBackgroundColor({ color: '#e8590c' });
  await chrome.action.setBadgeText({ text: ready ? '' : '!' });
  await chrome.action.setTitle({ title: ready ? 'SuperSubs: find subtitles' : 'SuperSubs: finish setting up' });
}
chrome.runtime.onInstalled.addListener(({ reason }) => {
  remind();
  if (reason === 'install') openWelcome();
});
chrome.runtime.onStartup.addListener(remind);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && ['consent', 'subdlKey', 'subsourceKey', 'opensubtitlesKey', 'bazarrUrl', 'bazarrKey'].some((name) => changes[name])) remind();
});

async function openSettings() {
  await chrome.runtime.openOptionsPage();
  return {};
}

async function adjust({ tabId, offset, rate, off }) {
  const { withVideo } = await readTab(tabId);
  if (!withVideo) throw new Error('There is no video on this page.');
  return chrome.tabs.sendMessage(tabId, off ? { type: 'remove' } : { type: 'offset', offset, rate }, { frameId: withVideo.frameId });
}

/** Start checking the delay, or just ask how the check is going. */
async function timing({ tabId, start, swap }) {
  const { withVideo } = await readTab(tabId);
  if (!withVideo) throw new Error('There is no video on this page.');
  return chrome.tabs.sendMessage(tabId, { type: 'timing', start, swap }, { frameId: withVideo.frameId });
}

async function volume({ tabId, boost }) {
  const { withVideo } = await readTab(tabId);
  if (!withVideo) throw new Error('There is no video on this page.');
  return chrome.tabs.sendMessage(tabId, { type: 'volume', boost }, { frameId: withVideo.frameId });
}

const patternOf = (url) => { const { protocol, hostname } = new URL(url); return `${protocol}//${hostname}/*`; };

/** Whether the volume can be boosted, and which two sites Chrome must allow first if the file is not shared. */
async function soundOf(withVideo, url) {
  const state = withVideo?.video.sound || 'ok';
  if (state !== 'server') return { state };
  if (!chrome.declarativeNetRequest) return { state: 'locked' }; // the Firefox version, see build.js
  const page = /^https?:/.test(withVideo.url) ? withVideo.url : url;
  const origins = [...new Set([patternOf(page), patternOf(withVideo.video.src)])];
  return { state, origins, allowed: await chrome.permissions.contains({ origins }) };
}

/**
 * Chrome mutes sound that an extension changes when the file comes from a server that does not
 * share it. Mark that one server's video files as shared, in this tab only, and load the file again.
 */
async function unlockSound({ tabId }) {
  const { withVideo, url } = await readTab(tabId);
  const sound = await soundOf(withVideo, url);
  if (sound.state !== 'server') return {};
  if (!sound.allowed) throw new Error(`${BROWSER} needs your permission first.`);
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [tabId],
    addRules: [{
      id: tabId,
      condition: { tabIds: [tabId], resourceTypes: ['media'], requestDomains: [new URL(withVideo.video.src).hostname] },
      action: { type: 'modifyHeaders', responseHeaders: [{ header: 'access-control-allow-origin', operation: 'set', value: '*' }] }
    }]
  });
  const answer = await chrome.tabs.sendMessage(tabId, { type: 'reopen' }, { frameId: withVideo.frameId });
  if (!answer?.ok) await lockSound(tabId);
  return answer;
}
async function soundMoved(_message, sender) { return unlockSound({ tabId: sender.tab.id }); }
function lockSound(tabId) { return chrome.declarativeNetRequest?.updateSessionRules({ removeRuleIds: [tabId] }); }

/** Whether clicks on a player may open tabs on this site. See popups.js. */
async function popups(_message, sender) {
  return { block: await blocksPopups(sender.tab.id) };
}
async function blocksPopups(tabId) {
  const settings = await getSettings();
  const top = await chrome.webNavigation.getFrame({ tabId, frameId: 0 }).catch(() => null);
  return settings.blockPopups && !isExcluded(siteOf(top?.url), settings.excludedSites);
}

// popups.js stops most of them before they open. This closes those that found another way.
const clicks = new Map(); // tab -> when its player was last clicked, if that was the last click there
async function playerClick({ player }, sender) {
  if (player) clicks.set(sender.tab.id, Date.now()); else clicks.delete(sender.tab.id);
  return {};
}
const MAY_OPEN = /(^|\.)(accounts\.google\.com|appleid\.apple\.com|facebook\.com|twitter\.com|x\.com|t\.me|telegram\.me|wa\.me|whatsapp\.com|reddit\.com|pinterest\.com|youtube\.com|vimeo\.com|discord\.com|paypal\.com)$/;
chrome.webNavigation.onCreatedNavigationTarget.addListener(async ({ sourceTabId, tabId, url }) => {
  if (!(Date.now() - clicks.get(sourceTabId) < 5000)) return;
  try { if (MAY_OPEN.test(new URL(url).hostname)) return; } catch { /* no address yet */ }
  if (!await blocksPopups(sourceTabId)) return;
  await chrome.tabs.remove(tabId).catch(() => {});
  await chrome.tabs.update(sourceTabId, { active: true }).catch(() => {});
});

/** A content script asks what it may do for this video besides subtitles. */
async function playback(_message, sender) {
  const settings = await getSettings();
  const top = await chrome.webNavigation.getFrame({ tabId: sender.tab.id, frameId: 0 });
  const allowed = !isExcluded(siteOf(top?.url), settings.excludedSites);
  return { smooth: allowed && settings.smooth, anyLayout: allowed && settings.anyLayout, keepBright: settings.keepBright };
}

/** A player in a frame wants the keyboard because the mouse is over it. Not while someone types elsewhere. */
async function mayFocus(_message, sender) {
  const answer = await chrome.tabs.sendMessage(sender.tab.id, { type: 'idle' }, { frameId: 0 }).catch(() => null);
  if (!answer?.idle) return { free: false };
  // From the page inwards, each one hands the keyboard to the frame it holds.
  const frames = (await chrome.webNavigation.getAllFrames({ tabId: sender.tab.id })) || [];
  const way = [];
  for (let f = frames.find((x) => x.frameId === sender.frameId); f && f.parentFrameId >= 0; f = frames.find((x) => x.frameId === f.parentFrameId)) way.unshift(f);
  for (const f of way) await chrome.tabs.sendMessage(sender.tab.id, { type: 'giveFocus', url: f.url }, { frameId: f.parentFrameId }).catch(() => {});
  return { free: true };
}

/** Downloads count against a daily limit, so keep what was already fetched. */
async function cachedCues(result, media, settings) {
  const cache = await caches.open(CACHE);
  const key = savedKey(result, media);
  const hit = await cache.match(key);
  if (hit) return hit.json();
  const cues = await fetchCues(result, media || {}, settings);
  await cache.put(key, new Response(JSON.stringify(cues)));
  const keys = await cache.keys();
  for (const old of keys.slice(0, Math.max(0, keys.length - 200))) await cache.delete(old);
  return cues;
}

async function videoStarted({ duration }, sender) {
  const settings = await getSettings();
  const tabId = sender.tab.id;
  // A fresh page load shows nothing yet, so the next click should add the best match again.
  const { [`tab:${tabId}`]: old } = await chrome.storage.session.get(`tab:${tabId}`);
  if (old?.used) await chrome.storage.session.set({ [`tab:${tabId}`]: { ...old, used: false } });
  if (!settings.consent) return {};
  if (!(settings.autoSearch || settings.automatic) || !(duration >= settings.minMinutes * 60)) return {};
  const now = await detect({ tabId });
  if (now.excluded || now.applied || !looksLikeFilm(now.media)) return {};
  const { results, bestId } = now.last || await search({ tabId, media: now.media });
  const best = results.find((r) => r.id === bestId);
  if (settings.automatic && best) await apply({ tabId, result: best, media: now.media, auto: true });
  return { count: results.filter((r) => !settings.hidden.includes(r.id)).length };
}

chrome.tabs.onRemoved.addListener((tabId) => { clicks.delete(tabId); chrome.storage.session.remove(`tab:${tabId}`); lockSound(tabId); });
