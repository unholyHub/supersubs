import { request, bytesOf } from './http.js';
import { LANGUAGES } from '../lib/languages.js';
import { overlap, parseTitle } from '../lib/identify.js';

const NAME = 'SubSource';
const API = 'https://api.subsource.net/api/v1';
const FREE_DAILY = 7200;

// It names languages in words. These differ from our own names.
const NAMES = {
  'pt-br': 'brazilian_portuguese', 'pt-pt': 'portuguese', fa: 'farsi_persian', eo: 'espranto',
  ps: 'pushto', 'zh-cn': 'chinese_bg_code', 'zh-tw': 'chinese_bg_code'
};
export const toSubsource = (code) => NAMES[code] || LANGUAGES[code].toLowerCase();
const same = (a, b) => a.toLowerCase().replace(/\W/g, '_') === b;

export const id = 'subsource';
export const name = NAME;
export const configured = (s) => Boolean(s.subsourceKey);

async function call(path, params, settings) {
  await count();
  const r = await request(NAME, `${API}/${path}${params ? `?${new URLSearchParams(params)}` : ''}`, {
    headers: { 'X-API-Key': settings.subsourceKey }
  });
  if (r.status === 401 || r.status === 403) throw new Error(`${NAME} did not accept the API key.`);
  if (r.status === 429) throw new Error(`${NAME} is busy or you have reached its limit. Try again in a minute.`);
  return r;
}

async function list(path, params, settings) {
  const r = await call(path, params, settings);
  if (r.status === 404) return [];
  const body = await r.json().catch(() => null);
  if (!r.ok || !body || body.success === false) throw new Error(`${NAME} search failed (error ${r.status}).`);
  return Array.isArray(body.data) ? body.data : [];
}

export async function search(media, languages, settings) {
  const season = media.episode != null ? { season: media.season } : {};
  let titles = media.imdbId ? await list('movies/search', { searchType: 'imdb', imdb: media.imdbId, ...season }, settings) : [];
  let match = titles[0];
  if (!match && media.title) {
    titles = await list('movies/search', { searchType: 'text', q: media.title.toLowerCase(), ...season }, settings);
    match = bestTitle(titles, media);
  }
  if (!match) return [];

  const found = await list('subtitles', {
    movieId: match.movieId, language: [...new Set(languages.map(toSubsource))].join(','), limit: '100', page: '1',
    ...(media.episode != null ? { seasonNumber: media.season, episodeNumber: media.episode } : {})
  }, settings);
  return found.filter((s) => s.subtitleId && !s.foreignParts).map((s) => toResult(s, match, languages)).filter(Boolean);
}

export function bestTitle(titles, media) {
  const fit = (t) => Math.max(...[t.title, t.alternateTitle].filter(Boolean)
    .map((n) => Math.min(overlap(media.title, n), overlap(n, media.title))), 0);
  const yearOff = (t) => (media.year && t.releaseYear && media.episode == null ? Math.abs(media.year - Number(t.releaseYear)) : 0);
  return titles.filter((t) => fit(t) >= 0.5 && yearOff(t) <= 1).sort((a, b) => fit(b) - fit(a) || yearOff(a) - yearOff(b))[0] || null;
}

function toResult(s, match, languages) {
  const language = languages.find((code) => same(s.language || '', toSubsource(code)));
  if (!language) return null;
  const names = [].concat(s.releaseInfo || []).filter((n) => typeof n === 'string' && n);
  const episode = names.map((n) => parseTitle(n)).find((p) => p.episode != null);
  const pack = episode ? null : names.map((n) => /(?:^|[\W_])(?:s|season[\W_]*)(\d{1,2})(?![\da-z])/i.exec(n)).find(Boolean);
  return {
    provider: id,
    id: `${id}:${s.subtitleId}`,
    subtitleId: s.subtitleId,
    name: names[0] || match.title,
    language,
    title: match.title,
    year: Number(match.releaseYear) || null,
    season: episode?.season ?? (pack ? Number(pack[1]) : null),
    episode: episode?.episode ?? null,
    fullSeason: Boolean(pack),
    downloads: Number(s.downloads) || 0,
    fps: Number(s.framerate) || null,
    hearingImpaired: Boolean(s.hearingImpaired),
    machine: false,
    trusted: false,
    hashMatch: false
  };
}

/** Used by the test button. */
export async function check(settings) {
  const found = await list('movies/search', { searchType: 'text', q: 'the matrix' }, settings);
  if (!found.length) throw new Error(`${NAME} answered, but a test search found nothing.`);
  return 'Connected. The key works.';
}

export async function download(result, settings) {
  return bytesOf(NAME, await call(`subtitles/${encodeURIComponent(result.subtitleId)}/download`, null, settings));
}

// It only reports what is left for the current minute, so count the day here.
const today = () => new Date().toISOString().slice(0, 10);
let counting = Promise.resolve();
function count() {
  counting = counting.then(async () => {
    const { subsourceUsage: u } = await chrome.storage.local.get('subsourceUsage');
    await chrome.storage.local.set({ subsourceUsage: { day: today(), used: (u?.day === today() ? u.used : 0) + 1 } });
  }).catch(() => {});
  return counting;
}

export async function usage() {
  const { subsourceUsage: u } = await chrome.storage.local.get('subsourceUsage');
  const used = u?.day === today() ? u.used : 0;
  return {
    quotas: [{ what: 'requests', left: Math.max(0, FREE_DAILY - used), limit: FREE_DAILY }],
    note: 'Counted in this browser, for the free plan. A search uses two or three requests and a download uses one.'
  };
}
