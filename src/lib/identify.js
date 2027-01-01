// Works out which movie or episode a page is playing. BSPlayer reads this from
// the video file's name; a web page gives a title, metadata and sometimes a file URL.

const B = '(?<![\\p{L}\\p{N}])';
const SEASON = 'season|сезон|sezon|sezona|staffel|temporada|saison|stagione';
const EPISODE = 'episode|ep|епизод|еп|серия|epizod|epizoda|folge|episodio|episódio|épisode|puntata|bölüm|odcinek';
const EPISODE_PATTERNS = [
  new RegExp(`${B}s(\\d{1,2})[\\s._-]*[ex](\\d{1,3})(?!\\d)`, 'iu'),
  new RegExp(`${B}(?:${SEASON})[\\s.:#]*(\\d{1,2})[\\s,.:|/–—-]*(?:${EPISODE})[\\s.:#]*(\\d{1,3})`, 'iu'),
  new RegExp(`${B}(\\d{1,2})\\.?\\s*(?:${SEASON})[\\s,.:|/–—-]*(\\d{1,3})\\.?\\s*(?:${EPISODE})`, 'iu'),
  new RegExp(`${B}(\\d{1,2})x(\\d{2,3})(?!\\d)`, 'iu')
];
const RELEASE_TAG = /(?<![\p{L}\p{N}])(?:2160p|1080p|1080i|720p|576p|480p|4k|uhd|web[ .-]?dl|web[ .-]?rip|webrip|bluray|blu-ray|brrip|bdrip|dvdrip|hdtv|hdrip|hdcam|x26[45]|h[ .]?26[45]|hevc|xvid|remux|proper|repack)(?![\p{L}\p{N}]).*$/iu;
const NOISE = /^(?:watch|stream|play|free|online|full ?movie|hd|trailer|official|home|video|player|movies?|series|tv shows?|index|master|playlist|untitled)(?:\s+(?:online|free|now|hd|full|movies?|series|tv|shows?|and|&|in|for|streaming|player|stream))*$/i;

const squash = (s) => (s || '').replace(/\s+/g, ' ').trim();

/** Turn one piece of text into { title, year, season, episode }. */
export function parseTitle(raw, host = '') {
  let text = squash(raw);
  const out = { title: '', year: null, season: null, episode: null };
  if (!text) return out;
  // Release names use dots or underscores for spaces.
  if (!/\s/.test(text)) text = squash(text.replace(/[._+]+/g, ' '));

  for (const pattern of EPISODE_PATTERNS) {
    const m = pattern.exec(text);
    if (!m) continue;
    out.season = Number(m[1]);
    out.episode = Number(m[2]);
    const before = text.slice(0, m.index);
    const after = text.slice(m.index + m[0].length);
    text = cleanSegments(before, host) ? before : after;
    break;
  }
  text = text.replace(RELEASE_TAG, '');

  const inBrackets = /[([]((?:19|20)\d{2})[^)\]]*[)\]]/.exec(text);
  const trailing = /\S.*?\s((?:19|20)\d{2})(?!\d)/.exec(text);
  if (inBrackets && inBrackets.index > 0) {
    out.year = Number(inBrackets[1]);
    text = text.slice(0, inBrackets.index);
  } else if (trailing) {
    out.year = Number(trailing[1]);
    text = text.slice(0, trailing.index + trailing[0].length - 4);
  }
  out.title = cleanSegments(text, host);
  return out;
}

function cleanSegments(text, host) {
  const site = host.replace(/^www\./, '').split('.')[0].replace(/[^a-z0-9]/gi, '').toLowerCase();
  const parts = text.split(/\s+[|–—·•»-]\s+|\s*\|\s*/);
  for (const part of parts) {
    const t = squash(part)
      .replace(/^(?:watch|stream|гледай)\s+(?=\S)/i, '')
      .replace(/\s+(?:online free|online|full movie|free)$/i, '')
      .replace(/^[\s:,.()[\]–—-]+|[\s:,([\]–—-]+$/g, '');
    const bare = t.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
    if (!bare || NOISE.test(t)) continue;
    if (site && (bare === site || bare === host.replace(/^www\./, '').replace(/\W/g, ''))) continue;
    return t;
  }
  return '';
}

export function words(s) {
  return (s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
}

/** Share of the words in `a` that also appear in `b`, 0 to 1. */
export function overlap(a, b) {
  const wa = words(a);
  const wb = new Set(words(b));
  return wa.length ? wa.filter((w) => wb.has(w)).length / wa.length : 0;
}

function fileName(url) {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return '';
    const last = decodeURIComponent(u.pathname.split('/').pop() || '');
    return last.replace(/\.(?:mp4|mkv|webm|avi|m4v|mov|m3u8|mpd)$/i, '');
  } catch {
    return '';
  }
}

/**
 * page: what content.js read from the top page. videoSrc: the playing video's URL.
 */
export function identify(page, videoSrc = '') {
  const host = page.host || '';
  const file = fileName(videoSrc);
  // Only a release-style name says anything; most players use names like "index".
  const fileIsRelease = file && (RELEASE_TAG.test(file.replace(/[._]/g, ' ')) ||
    EPISODE_PATTERNS.some((p) => p.test(file.replace(/[._]/g, ' '))));

  const ld = page.jsonLd || null;
  const fromLd = ld && ld.title
    ? { ...parseTitle(ld.title, host), title: ld.title, ...pick(ld, ['year', 'season', 'episode']) }
    : null;
  const fromTab = parseTitle(page.documentTitle, host);
  const fromOg = parseTitle(page.ogTitle, host);
  let order = [
    fileIsRelease ? parseTitle(file, host) : null,
    fromLd, fromOg, fromTab,
    parseTitle(page.mediaTitle, host),
    parseTitle(page.heading, host)
  ].filter(Boolean);

  // Single page apps update the tab title but leave old metadata behind.
  const meta = fromLd || fromOg;
  const stale = meta?.title && fromTab.title &&
    !overlap(meta.title, fromTab.title) && !overlap(fromTab.title, meta.title);
  if (stale) order = order.filter((c) => c !== fromLd && c !== fromOg);

  const best = order.find((c) => c.title);
  if (!best) return { title: '', year: null, season: null, episode: null, imdbId: null, fileName: '' };
  const ep = order.find((c) => c.episode != null) || {};
  const sameTitle = order.filter((c) => overlap(best.title, c.title) >= 0.5);
  return {
    title: best.title,
    year: sameTitle.find((c) => c.year)?.year ?? null,
    season: ep.season ?? null,
    episode: ep.episode ?? null,
    imdbId: stale ? null : page.imdbId || null,
    fileName: fileIsRelease ? file : ''
  };
}

/** Movies and episodes carry a year, an episode number or an IMDb link. Ordinary clips rarely do. */
export const looksLikeFilm = (media) =>
  Boolean(media.title && (media.imdbId || media.year || media.episode != null || media.fileName));

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] != null).map((k) => [k, o[k]]));
