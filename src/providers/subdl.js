import { request, bytesOf } from './http.js';
import { findQuotas, fieldNames } from '../lib/usage.js';
import { toSubdl } from '../lib/languages.js';

const NAME = 'SubDL';
const API = 'https://api.subdl.com/api/v1/subtitles';

export const id = 'subdl';
export const name = NAME;
export const configured = (s) => Boolean(s.subdlKey);

export async function search(media, languages, settings) {
  const base = { api_key: settings.subdlKey, subs_per_page: '30', releases: '1', hi: '1', client: 'custom_integration' };
  if (media.episode != null) {
    Object.assign(base, { type: 'tv', season_number: media.season, episode_number: media.episode });
  } else if (media.year) base.year = media.year;

  const run = async (language, query) => {
    const r = await request(NAME, `${API}?${new URLSearchParams({ ...base, languages: toSubdl(language), ...query })}`);
    if (r.status === 401 || r.status === 403) throw new Error(`${NAME} did not accept the API key.`);
    if (r.status === 429) throw new Error(`You have reached the ${NAME} request limit.`);
    const body = await r.json().catch(() => null);
    if (!body) throw new Error(`${NAME} search failed (error ${r.status}).`);
    if (!body.status) {
      if (/key|auth/i.test(body.error || '')) throw new Error(`${NAME} did not accept the API key.`);
      return []; // it reports "can't find movie or tv" as an error
    }
    const match = (body.results || [])[0] || {};
    return (body.subtitles || []).filter((s) => s.url).map((s) => toResult(s, match, language));
  };
  const find = async (language) => {
    if (media.imdbId) {
      const found = await run(language, { imdb_id: media.imdbId });
      if (found.length) return found;
    }
    return media.title ? run(language, { film_name: media.title }) : [];
  };
  // One request per language, so a common language cannot crowd out a rare one.
  const settled = await Promise.allSettled(languages.map(find));
  if (settled.every((s) => s.status === 'rejected')) throw settled[0].reason;
  return settled.flatMap((s) => s.value || []);
}

function toResult(s, match, language) {
  return {
    provider: id,
    id: `${id}:${s.url}`,
    url: s.url,
    name: s.release_name || s.name || '',
    language,
    title: match.name || '',
    year: match.year || null,
    season: s.season || null,
    episode: s.full_season ? null : s.episode || null,
    episodeFrom: s.episode_from || null,
    episodeEnd: s.episode_end || null,
    fullSeason: Boolean(s.full_season),
    fps: Number(s.fps) || null,
    downloads: 0,
    hearingImpaired: Boolean(s.hi),
    machine: false,
    trusted: false,
    hashMatch: false
  };
}

/** Used by the test button. */
export async function check(settings) {
  const found = await search({ title: 'The Matrix', year: 1999 }, ['en'], settings);
  if (!found.length) throw new Error(`${NAME} answered, but a test search found nothing.`);
  return 'Connected. The key works.';
}

/** What is left today: { quotas, note }. */
export async function usage(settings) {
  const r = await request(NAME, `https://api.subdl.com/api/v1/me?${new URLSearchParams({ api_key: settings.subdlKey })}`);
  if (r.status === 401 || r.status === 403) throw new Error(`${NAME} did not accept the API key.`);
  const body = await r.json().catch(() => null);
  if (!r.ok || !body) throw new Error(`${NAME} could not show your usage right now (error ${r.status}).`);
  // Its download figure covers downloads made with a key. Ours are made without one.
  const quotas = findQuotas(body).filter((q) => q.what === 'requests');
  if (quotas.length) return { quotas, note: 'A search uses one or two requests for each language. Downloads have their own limit, 300 a day, which is not counted here.' };
  return { quotas: [], note: `${NAME} answered, but SuperSubs could not read the figures. Fields: ${fieldNames(body).join(', ') || 'none'}` };
}

export async function download(result) {
  const url = new URL(result.url, 'https://dl.subdl.com');
  if (url.origin !== 'https://dl.subdl.com') throw new Error(`${NAME} returned an unexpected download address.`);
  return bytesOf(NAME, await request(NAME, url.href));
}
