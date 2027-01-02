// Asks every subtitle service at once, then ranks what comes back.
import * as opensubtitles from '../providers/opensubtitles.js';
import * as subdl from '../providers/subdl.js';
import * as subsource from '../providers/subsource.js';
import * as bazarr from '../providers/bazarr.js';
import { overlap, words } from './identify.js';
import { decode, parseSubtitle } from './subtitle.js';
import { openArchive } from './archive.js';

export const PROVIDERS = [subdl, subsource, bazarr, opensubtitles];
export const hasKey = (settings) => PROVIDERS.some((p) => p.configured(settings));
const SOURCE_WORDS = ['web', 'webdl', 'webrip', 'bluray', 'brrip', 'bdrip', 'hdtv', 'dvdrip', 'hdcam', 'cam', 'telesync'];

/** "CD1" and "CD2" releases split a film in two, and each file covers only its half. */
const partOf = (name) => Number(/(?:^|[\W_])(?:cd|disc|part)[\W_]?([1-9])(?!\d)/i.exec(name || '')?.[1]) || null;

/** Filmed in a cinema. Those are cut and timed in their own way, and streams are seldom made from them. */
const CINEMA = /^(?:(?:hd|hq)?(?:ts|tc|cam)(?:rip)?|telesync|telecine|pdvd|predvd(?:rip)?)$/;
const PROPER = /^(?:web|webdl|webrip|bluray|blu|brrip|bdrip|hdtv|dvdrip|remux)$/;
export function isCinema(name, title = '') {
  const parts = (s) => (s || '').toLowerCase().replace(/\.(?:ts|srt|sub|mkv|mp4|avi|zip|rar)$/, '').split(/[^\p{L}\p{N}]+/u);
  const own = parts(title);
  const found = parts(name).filter((w) => !own.includes(w));
  return found.some((w) => CINEMA.test(w)) && !found.some((w) => PROPER.test(w));
}

/** tell(sources, results) is called at the start and each time a source has answered. */
export async function searchAll(media, settings, tell = () => {}) {
  const active = PROVIDERS.filter((p) => p.configured(settings));
  if (!active.length) return { results: [], errors: [], needsSetup: true };
  const sources = active.map((p) => ({ id: p.id, name: p.name, state: 'searching', found: 0 }));
  let soFar = [];
  const report = () => {
    const results = rank(soFar, media, settings.languages);
    for (const s of sources) s.found = results.filter((r) => r.provider === s.id).length;
    tell(sources, results);
  };
  report();
  const settled = await Promise.allSettled(active.map(async (p, i) => {
    try {
      const found = await p.search(media, settings.languages, settings);
      soFar = [...soFar, ...found];
      sources[i].state = 'done';
      return found;
    } catch (e) {
      Object.assign(sources[i], { state: 'failed', error: e.message });
      throw e;
    } finally { report(); }
  }));
  return {
    results: rank(settled.flatMap((s) => s.value || []), media, settings.languages),
    errors: settled.filter((s) => s.status === 'rejected').map((s) => s.reason.message),
    needsSetup: false
  };
}

/** Sorted by the user's language order first, then by how well each one fits. */
export function rank(results, media, languages) {
  const seen = new Map();
  for (const r of results) {
    if (!languages.includes(r.language)) continue;
    const scored = { ...r, ...score(r, media) };
    const old = seen.get(r.id);
    if (!old || scored.score > old.score) seen.set(r.id, scored);
  }
  return [...seen.values()].filter((r) => !r.wrongEpisode).sort((a, b) =>
    languages.indexOf(a.language) - languages.indexOf(b.language) ||
    Number(b.confident) - Number(a.confident) || b.score - a.score);
}

function score(r, media) {
  const wantsEpisode = media.episode != null;
  const inPack = r.fullSeason && (r.episodeFrom == null || r.episodeEnd == null ||
    (media.episode >= r.episodeFrom && media.episode <= r.episodeEnd));
  const wrongEpisode = wantsEpisode && !r.hashMatch && (
    (r.season != null && r.season !== media.season) ||
    (r.fullSeason ? !inPack : r.episode != null && r.episode !== media.episode));
  // Compare both ways, so "Alien" does not count as a full match for "Alien Resurrection".
  const title = r.title || r.name;
  const fit = r.title
    ? Math.min(overlap(media.title, title), overlap(title, media.title))
    : overlap(media.title, title);
  const yearOff = media.year && r.year && !wantsEpisode ? Math.abs(media.year - r.year) : 0;

  const part = wantsEpisode || partOf(media.title) ? null : partOf(r.name);

  let s = fit * 40;
  if (part) s -= 30;
  const cinema = !r.hashMatch && isCinema(r.name, media.title);
  if (cinema && !isCinema(media.fileName, media.title)) s -= 35;
  if (r.hashMatch) s += 100;
  if (media.fileName) s += overlap(media.fileName, r.name) * 30;
  else if (words(r.name).some((w) => SOURCE_WORDS.slice(0, 3).includes(w))) s += 6; // streams are web releases
  else if (words(r.name).some((w) => ['bluray', 'brrip', 'bdrip'].includes(w))) s += 4; // or made from a disc
  if (yearOff > 1) s -= 30;
  s += Math.min(10, Math.log10(1 + r.downloads) * 2.5);
  if (r.trusted) s += 3;
  if (r.machine) s -= 15;
  if (r.hearingImpaired) s -= 2;
  if (r.fullSeason) s -= 1;
  // Its free downloads run out first, so use it when the others have nothing as good.
  if (r.provider === opensubtitles.id) s -= 15;
  return {
    score: s, wrongEpisode, part, cinema,
    confident: r.hashMatch || (!part && (Boolean(media.imdbId && !r.title) || (fit >= 0.6 && yearOff <= 1)))
  };
}

/** Download one result and return its cues. */
export async function fetchCues(result, media, settings) {
  const provider = PROVIDERS.find((p) => p.id === result.provider);
  if (!provider) throw new Error('Unknown subtitle service.');
  let bytes = await provider.download(result, settings);
  const archive = await openArchive(bytes);
  if (archive) bytes = await archive.read(chooseEntry(archive.entries, result, media));
  return readCues(bytes, result.language, result.fps);
}

export function readCues(bytes, language, fps) {
  if (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1) throw new Error('That subtitle is made of pictures, not text. Try another one.');
  const cues = parseSubtitle(decode(bytes, language), fps);
  if (!cues.length) throw new Error('That file has no readable subtitles. Try another one.');
  return cues;
}

export function chooseEntry(entries, result, media) {
  const files = entries.filter((e) => !/(?:^|\/)(?:__MACOSX|\._)|\/$/.test(e.name));
  const base = (n) => n.replace(/\.[^.]*$/, '').toLowerCase();
  const pictures = new Set(files.filter((e) => /\.idx$/i.test(e.name)).map((e) => base(e.name)));
  const subs = files.filter((e) => /\.(?:srt|vtt|ass|ssa|sub)$/i.test(e.name) && !(/\.sub$/i.test(e.name) && pictures.has(base(e.name))));
  if (!subs.length) {
    const names = files.slice(0, 3).map((e) => e.name.split('/').pop()).join(', ');
    throw new Error(`That archive has no subtitle file SuperSubs can read. Try another one.\nIt contains: ${names || 'nothing'}`);
  }
  let pool = subs;
  if (media.episode != null && subs.length > 1) {
    const e = media.episode;
    const pattern = new RegExp(`(?:s0?${media.season}[\\s._-]*e0*${e}|(?<!\\d)0?${media.season}x0*${e}|(?<![a-z])e(?:p(?:isode)?)?[\\s._-]*0*${e})(?!\\d)`, 'i');
    const byEpisode = subs.filter((s) => pattern.test(s.name));
    if (byEpisode.length) pool = byEpisode;
    else if (result.fullSeason) throw new Error('That season pack does not include this episode. Try another one.');
  }
  const like = media.fileName || result.name;
  const part = (e) => (media.episode != null ? 0 : partOf(e.name) || 0);
  return [...pool].sort((a, b) =>
    part(a) - part(b) ||
    overlap(like, b.name) - overlap(like, a.name) || /\.srt$/i.test(b.name) - /\.srt$/i.test(a.name))[0];
}
