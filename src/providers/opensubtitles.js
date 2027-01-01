import { request, bytesOf } from './http.js';
import { toTime } from '../lib/usage.js';
import { toOpenSubtitles, fromOpenSubtitles } from '../lib/languages.js';

const NAME = 'OpenSubtitles';
const API = 'https://api.opensubtitles.com/api/v1';

export const id = 'opensubtitles';
export const name = NAME;
export const configured = (s) => Boolean(s.opensubtitlesKey);

// Chrome does not let extensions set User-Agent on fetch.
const headers = (s) => ({
  'Api-Key': s.opensubtitlesKey,
  'X-User-Agent': `SuperSubs v${chrome.runtime.getManifest().version}`,
  Accept: 'application/json'
});

/** The API asks for sorted, lower case parameters with + for spaces. */
export function searchUrl(params) {
  const q = Object.entries(params)
    .filter(([, v]) => v != null && v !== '')
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v).toLowerCase()).replace(/%20/g, '+').replace(/%2C/g, ',')}`);
  return `${API}/subtitles?${q.join('&')}`;
}

export async function search(media, languages, settings) {
  const isEpisode = media.episode != null;
  const common = { languages: languages.flatMap(toOpenSubtitles).sort().join(',') };
  const episode = isEpisode ? { season_number: media.season, episode_number: media.episode } : {};
  const run = async (params) => {
    const r = await request(NAME, searchUrl({ ...common, ...params }), { headers: headers(settings) });
    if (r.status === 401 || r.status === 403) throw new Error(`${NAME} did not accept the API key.`);
    if (r.status === 429) throw new Error(`${NAME} is busy. Try again in a few seconds.`);
    if (!r.ok) throw new Error(`${NAME} search failed (error ${r.status}).`);
    return ((await r.json()).data || []).map(toResult).filter(Boolean);
  };

  const byHash = media.movieHash ? run({ moviehash: media.movieHash }) : Promise.resolve([]);
  const byDetails = (async () => {
    if (media.imdbId) {
      const number = String(Number(media.imdbId.replace(/\D/g, '')));
      const found = await run(isEpisode ? { parent_imdb_id: number, ...episode } : { imdb_id: number });
      if (found.length) return found;
    }
    if (!media.title) return [];
    return run({ query: media.title, year: isEpisode ? null : media.year, ...episode });
  })();
  const [hash, details] = await Promise.allSettled([byHash, byDetails]);
  if (hash.status === 'rejected' && details.status === 'rejected') throw details.reason;
  if (details.status === 'rejected' && !hash.value.length) throw details.reason;
  return [...(hash.value || []).map((r) => ({ ...r, hashMatch: true })), ...(details.value || [])];
}

function toResult(item) {
  const a = item.attributes || {};
  const file = (a.files || [])[0];
  if (!file) return null;
  const f = a.feature_details || {};
  return {
    provider: id,
    id: `${id}:${file.file_id}`,
    fileId: file.file_id,
    name: a.release || file.file_name || f.movie_name || '',
    language: fromOpenSubtitles((a.language || '').toLowerCase()),
    title: f.parent_title || f.title || '',
    year: f.year || null,
    season: f.season_number ?? null,
    episode: f.episode_number ?? null,
    downloads: a.download_count || 0,
    hearingImpaired: Boolean(a.hearing_impaired),
    machine: Boolean(a.ai_translated || a.machine_translated),
    trusted: Boolean(a.from_trusted),
    hashMatch: Boolean(a.moviehash_match)
  };
}

// Signing in is optional and raises the daily download limit.
async function token(settings) {
  if (!settings.opensubtitlesUser || !settings.opensubtitlesPassword) return null;
  const { osToken } = await chrome.storage.session.get('osToken');
  if (osToken && osToken.user === settings.opensubtitlesUser && osToken.expires > Date.now()) return osToken.token;
  return signIn(settings);
}

async function signIn(settings) {
  const r = await request(NAME, `${API}/login`, {
    method: 'POST',
    headers: { ...headers(settings), 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: settings.opensubtitlesUser, password: settings.opensubtitlesPassword })
  });
  if (r.status === 429) throw new Error(`${NAME} is busy. Try again in a few seconds.`);
  if (r.status >= 500) throw new Error(`${NAME} sign-in is not working right now (error ${r.status}).`);
  if (!r.ok) throw new Error(`${NAME} sign-in failed. Check the user name and password in Settings.`);
  const value = (await r.json()).token;
  await chrome.storage.session.set({
    osToken: { user: settings.opensubtitlesUser, token: value, expires: Date.now() + 12 * 3600 * 1000 }
  });
  return value;
}

/**
 * Used by the test button. Searching does not use up downloads. Common searches are
 * answered from a shared cache that ignores the key, so ask for something nobody has.
 */
export async function check(settings) {
  await search({ title: `supersubs test ${crypto.randomUUID()}` }, ['en'], settings);
  if (!settings.opensubtitlesUser && !settings.opensubtitlesPassword) return 'Connected. The key works.';
  if (!settings.opensubtitlesUser || !settings.opensubtitlesPassword) {
    throw new Error('The key works. To sign in, fill in both the user name and the password.');
  }
  await signIn(settings).catch((e) => { throw new Error(`The key works, but: ${e.message}`); });
  return 'Connected. The key and the sign-in both work.';
}

/** Every download answer says how many are left. Without an account nothing else does. */
async function remember({ remaining, requests, allowed, reset_time_utc: reset }, signedIn) {
  if (!Number.isFinite(remaining)) return;
  const left = Math.max(0, remaining);
  const limit = allowed ?? (Number.isFinite(requests) ? requests + left : null);
  await chrome.storage.local.set({ osUsage: { left, limit, resets: toTime(reset), at: Date.now(), signedIn } });
}

/** What is left today: { quotas, note }. */
export async function usage(settings) {
  const signedIn = Boolean(settings.opensubtitlesUser && settings.opensubtitlesPassword);
  if (signedIn) {
    const r = await request(NAME, `${API}/infos/user`, {
      headers: { ...headers(settings), Authorization: `Bearer ${await token(settings)}` }
    });
    if (r.status === 401) await chrome.storage.session.remove('osToken');
    if (!r.ok) throw new Error(`${NAME} could not show your usage right now (error ${r.status}).`);
    const user = (await r.json()).data || {};
    if (Number.isFinite(user.remaining_downloads)) {
      return { quotas: [{ what: 'downloads', left: Math.max(0, user.remaining_downloads), limit: user.allowed_downloads ?? null, resets: toTime(user.reset_time_utc) }] };
    }
  }
  const { osUsage: last } = await chrome.storage.local.get('osUsage');
  const over = !last || last.signedIn !== signedIn || Date.now() > (last.resets || last.at + 24 * 3600 * 1000);
  if (over) return { quotas: [], note: 'Shown after your next download. Without signing in, the limit is about 5 a day.' };
  return { quotas: [{ what: 'downloads', ...last }], note: 'As of your last download. Searching is not limited.' };
}

export async function download(result, settings) {
  const bearer = await token(settings);
  const r = await request(NAME, `${API}/download`, {
    method: 'POST',
    headers: {
      ...headers(settings),
      'Content-Type': 'application/json',
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {})
    },
    body: JSON.stringify({ file_id: result.fileId })
  });
  if (r.status === 406) await remember({ remaining: 0, ...(await r.json().catch(() => ({}))) }, Boolean(bearer));
  if (r.status === 406 || r.status === 429) throw new Error(`You have reached today's ${NAME} download limit.`);
  if (r.status === 401) await chrome.storage.session.remove('osToken');
  if (!r.ok) throw new Error(`${NAME} could not send that subtitle (error ${r.status}).`);
  const answer = await r.json();
  await remember(answer, Boolean(bearer));
  const { link } = answer;
  if (!/^https:\/\//.test(link || '')) throw new Error(`${NAME} did not return a download link.`);
  return bytesOf(NAME, await request(NAME, link));
}
