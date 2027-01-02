// The user's own Bazarr+ server (https://github.com/LavX/bazarr). Its Distribution Hub answers
// like OpenSubtitles.com does, and asks every subtitle source that is set up there.
import { request, bytesOf } from './http.js';
import { parseTitle } from '../lib/identify.js';
import { BROWSER } from '../lib/browser.js';

const NAME = 'Bazarr+';
const SEARCH_SECONDS = 15;

export const id = 'bazarr';
export const name = NAME;
export const configured = (s) => Boolean(cleanAddress(s.bazarrUrl) && s.bazarrKey);

/** This computer, the home network, or a private network such as Tailscale. */
function isNearby(host) {
  const [a, b] = /^\d+\.\d+\.\d+\.\d+$/.test(host) ? host.split('.').map(Number) : [];
  if (a !== undefined) return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b < 32) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b < 128);
  if (host.startsWith('[')) return host === '[::1]' || /^\[f(?:[cd]|e[89ab])/.test(host);
  return !host.includes('.') || /\.(?:local|lan|home|internal|localhost|home\.arpa|ts\.net)$/.test(host);
}

/** "192.168.1.5:6767/" becomes "http://192.168.1.5:6767". null if it is not a web address,
 * or would send the key over the internet without encryption. */
export function cleanAddress(raw) {
  const text = (raw || '').trim();
  if (!text) return null;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `http://${text}`);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return null;
    if (url.protocol === 'http:' && !isNearby(url.hostname)) return null;
    return url.origin + url.pathname.replace(/\/+$/, '').replace(/\/api\/v1$/, '');
  } catch { return null; }
}

/** What Chrome has to allow. It takes no port number here. */
export const originOf = (address) => {
  const clean = cleanAddress(address);
  return clean && `${new URL(clean).protocol}//${new URL(clean).hostname}/*`;
};

async function call(settings, path, { headers, timeout, ...init } = {}) {
  const origins = [originOf(settings.bazarrUrl)];
  if (!await chrome.permissions.contains({ origins })) throw new Error(`${BROWSER} does not let SuperSubs reach ${NAME} yet. Click Test ${NAME} in Settings.`);
  const r = await request(NAME, `${cleanAddress(settings.bazarrUrl)}/api/v1/${path}`, {
    ...init, timeout, redirect: 'error', // a redirect could carry the key somewhere else
    headers: { 'Api-Key': settings.bazarrKey, Accept: 'application/json', ...headers }
  });
  if (r.status === 403) throw new Error(`${NAME} did not accept the API key. Use one from Distribution Hub > API Keys.`);
  return r;
}

const json = (r) => r.json().catch(() => null);

// Bazarr+ wants the region in capitals, and plain "pt" for Portugal.
const toBazarr = (code) => (code === 'pt-pt' ? 'pt' : code.replace(/-(\w+)$/, (_m, region) => `-${region.toUpperCase()}`));

export async function search(media, languages, settings) {
  const known = languages.filter((code) => code !== 'me'); // no two-letter standard code, and one unknown code fails the whole search
  if (!known.length || !(media.title || media.imdbId)) return [];
  // A server that is off would hold up the other sources, so knock first.
  await call(settings, 'infos/languages', { timeout: 4000 });
  const isEpisode = media.episode != null;
  const two = (n) => String(n).padStart(2, '0');
  const query = media.title && `${media.title} ${isEpisode ? `S${two(media.season)}E${two(media.episode)}` : media.year || ''}`.trim();
  const params = {
    languages: known.map(toBazarr).join(','), per_page: 100, timeout_seconds: SEARCH_SECONDS, type: isEpisode ? 'episode' : 'movie',
    ...(query ? { query } : {}), ...(media.imdbId ? { imdb_id: media.imdbId } : {}),
    ...(isEpisode ? { season_number: media.season, episode_number: media.episode } : {})
  };
  const r = await call(settings, `subtitles?${new URLSearchParams(params)}`, { timeout: (SEARCH_SECONDS + 5) * 1000 });
  if (r.status === 429) throw new Error(`You have reached the search limit of your ${NAME} key.`);
  const body = await json(r);
  if (!r.ok || !Array.isArray(body?.data)) throw new Error(`${NAME} search failed (error ${r.status}).`);
  return body.data.map((item) => toResult(item, languages)).filter(Boolean);
}

export function toResult(item, languages) {
  const a = item.attributes || {};
  const file = (a.files || [])[0];
  if (!file?.file_id || a.foreign_parts_only) return null;
  const said = String(a.language || '').toLowerCase();
  const language = languages.find((code) => toBazarr(code).toLowerCase() === said) || languages.find((code) => code.split('-')[0] === said.split('-')[0]);
  if (!language) return null;
  const via = String(a.uploader?.name || '').split(':')[0];
  const release = String(a.release || file.file_name || '');
  const parsed = parseTitle(release);
  const by = String(a.uploader?.name || '').split(':').slice(1).join(':').trim();
  const number = /(\d{2,})\D*$/.exec(a.url || '')?.[1];
  return {
    provider: id,
    // File numbers start over when the server restarts, so they cannot name a saved subtitle.
    id: `${id}:${via}:${a.subtitle_id || release}`,
    fileId: file.file_id,
    via,
    name: release,
    language,
    // Its own title and year only repeat the question. The release name says what the file is.
    title: '',
    year: parsed.year,
    season: parsed.episode != null ? parsed.season : null,
    episode: parsed.episode,
    fullSeason: false,
    downloads: Number(a.download_count) || 0,
    fps: Number(a.fps) || null,
    hearingImpaired: Boolean(a.hearing_impaired),
    machine: Boolean(a.ai_translated || a.machine_translated),
    trusted: Boolean(a.from_trusted),
    hashMatch: false,
    // Some sites name every file after the movie. These tell such results apart.
    details: [by && by !== via && `by ${by.slice(0, 40)}`, Number(a.fps) && `${Number(a.fps)} fps`, number && `no. ${number}`].filter(Boolean)
  };
}

/** Used by the test button. */
export async function check(settings) {
  const r = await call(settings, 'infos/user', { timeout: 8000 });
  const body = await json(r);
  if (r.status === 404 || r.status === 503) throw new Error(`The server answered, but its Distribution Hub is off. Turn it on in ${NAME} and restart it.`);
  if (!r.ok || !body?.data) throw new Error(`Something answered at that address, but it does not look like ${NAME} 2.2 or newer.`);
  const found = await call(settings, 'providers', { timeout: 8000 }).then(json).catch(() => null); // newer versions only
  if (!Array.isArray(found?.data)) return 'Connected. The key works.';
  const count = found.data.filter((p) => p.name !== 'local').length;
  if (!count) throw new Error(`Connected, but no subtitle providers are turned on in ${NAME}, so it will find nothing.`);
  return `Connected. It searches ${count} subtitle ${count === 1 ? 'provider' : 'providers'}.`;
}

export async function download(result, settings) {
  const login = await call(settings, 'login', { method: 'POST' });
  const { token } = (await json(login)) || {};
  if (!login.ok || !token) throw new Error(`${NAME} sign-in failed (error ${login.status}).`);
  const r = await call(settings, 'download', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ file_id: result.fileId })
  });
  if (r.status === 406 || r.status === 429) throw new Error(`You have reached the download limit of your ${NAME} key.`);
  if (r.status === 404) throw new Error(`${NAME} no longer has that result. Search again.`);
  // The link may name the server the way it knows itself, so keep only the part after the address.
  const path = /\/api\/v1\/(download\/stream\/[^/?#]+)$/.exec((await json(r))?.link || '')?.[1];
  if (!r.ok || !path) throw new Error(`${NAME} did not return a download link (error ${r.status}).`);
  // Its source sends the file now, which can take a while.
  const bytes = await bytesOf(NAME, await call(settings, path, { timeout: 30000, headers: { Accept: '*/*' } }));
  if (!bytes.length) throw new Error(`${NAME} could not get that subtitle from ${result.via || 'its source'}. Try another one.`);
  return bytes;
}
