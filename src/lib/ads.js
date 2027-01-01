// Leaves out the advertising that subtitle sites and uploaders put between the lines.
// Dialogue must survive, so an ordinary web address alone is only removed when it stands by
// itself, or at the very start or end of the file. Names of translators are not ads and stay.

const SITES = new RegExp([
  'open-?\\s?subtitles', 'osdb\\.link', 'subscene', 'addic7ed', 'podnapisi', 'tvsubtitles', 'titlovi', 'titulky\\.com', 'napisy24', 'napiprojekt',
  'subdl\\.com', 'subsource\\.net', 'getsubtitles', 'yifysubtitles', 'yts\\.[a-z]{2}', 'sab\\.bz', 'subsunacs', 'unacs\\.bg', 'yavka\\.net', 'subs\\.bg',
  'zamunda', 'arenabg', 'zelka\\.org', 'bukvi\\.(?:bg|mmcenter)', 'easternspirit', '1xbet', 'playships\\.eu', 'americascardroom', 'betway'
].join('|'), 'i');

const PHRASES = new RegExp([
  'advertise your (?:product|brand)', 'become (?:a )?vip member', 'remove all ads', 'please rate this subtitle', 'choose the best subtitles',
  'subtitles? (?:were |was )?downloaded from', 'downloaded from www', 'watch (?:any video|online movies)[^.]* (?:online|free)', 'want subtitles for any video',
  'free browser extension', 'use the free code', 'is deprecated, please implement',
  'рекламирайте ваш', 'станете vip', 'vip член', 'премахнете всички реклами', 'оцен(?:ете|и) (?:тези|този|това)? ?субтитр', 'изберат най-добрите субтитри',
  '(?:изтеглен|свален)[а-я]* от (?:www|http|сайт)', 'субтитрите са (?:изтеглен|свален)', 'гледай(?:те)? (?:филми|сериали)[^.]* (?:онлайн|безплатно)',
  'безплатни субтитри', 'най-добрите субтитри'
].join('|'), 'i');

const ADDRESS = /(?:https?:\/\/|www\.)\S+|\b[a-z\d-]+(?:\.[a-z\d-]+)*\.(?:com|net|org|info|bg|bz|eu|tv|me|to|cc|io|link|club|site|online|xyz)\b(?:\/\S*)?/gi;

const plain = (text) => text.replace(/<[^>]*>|\{[^}]*\}/g, '');

function isAdLine(line, atEdge) {
  const text = plain(line);
  if (SITES.test(text)) return true;
  const rest = text.replace(ADDRESS, '');
  if (rest === text) return false;
  return atEdge || !/\p{L}{2}/u.test(rest);
}

/** Closes tags that lost their other half together with a removed line. */
function mend(text) {
  let out = text;
  for (const tag of ['i', 'b', 'u']) {
    const open = out.split(`<${tag}>`).length;
    const close = out.split(`</${tag}>`).length;
    if (open > close) out += `</${tag}>`;
    if (close > open) out = `<${tag}>${out}`;
  }
  return out;
}

export function withoutAds(cues) {
  const out = [];
  cues.forEach((cue, i) => {
    if (PHRASES.test(plain(cue.text).replace(/\s+/g, ' '))) return;
    const atEdge = i < 3 || i >= cues.length - 3;
    const lines = cue.text.split('\n');
    const kept = lines.filter((line) => !isAdLine(line, atEdge));
    if (kept.length === lines.length) out.push(cue);
    else if (/[\p{L}\p{N}]/u.test(plain(kept.join('')))) out.push({ ...cue, text: mend(kept.join('\n')) });
  });
  return out.length ? out : cues;
}
