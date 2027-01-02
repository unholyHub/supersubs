import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { guessLanguage, readLocal } from '../src/lib/local.js';
import { identify, looksLikeFilm, parseTitle } from '../src/lib/identify.js';
import { decode, parseSubtitle } from '../src/lib/subtitle.js';
import { rank, chooseEntry, isCinema } from '../src/lib/search.js';
import { lengthFit, isOut } from '../src/lib/fit.js';
import { searchUrl } from '../src/providers/opensubtitles.js';
import { defaultLanguages, toOpenSubtitles, fromOpenSubtitles } from '../src/lib/languages.js';
import { cleanStyle, cleanPosition } from '../src/lib/settings.js';
import { findQuotas, fieldNames } from '../src/lib/usage.js';
import { toSliders, fromSliders } from '../src/lib/position.js';
import { withTiming } from '../src/lib/timings.js';
import { cleanAddress, originOf, toResult } from '../src/providers/bazarr.js';
import { toSubsource, bestTitle } from '../src/providers/subsource.js';

const p = (s, h) => { const { title, year, season, episode } = parseTitle(s, h); return [title, year, season, episode]; };

test('titles', () => {
  assert.deepEqual(p('Breaking Bad S05E14 - Ozymandias | MyFlix', 'myflix.com'), ['Breaking Bad', null, 5, 14]);
  assert.deepEqual(p('Watch Dune: Part Two (2024) Online Free - StreamHub', 'streamhub.to'), ['Dune: Part Two', 2024, null, null]);
  assert.deepEqual(p('The.Matrix.1999.1080p.BluRay.x264-GROUP'), ['The Matrix', 1999, null, null]);
  assert.deepEqual(p('Watch Home Alone (1990) Full Movie Online', 'movies.test'), ['Home Alone', 1990, null, null]);
  assert.ok(looksLikeFilm(parseTitle('Home Alone (1990)')) && !looksLikeFilm(parseTitle('My holiday clip')));
  assert.deepEqual(p('1917 (2019)'), ['1917', 2019, null, null]);
  assert.deepEqual(p('Blade Runner 2049 (2017) - Site'), ['Blade Runner 2049', 2017, null, null]);
  assert.deepEqual(p('Dark - Season 1 Episode 3'), ['Dark', null, 1, 3]);
  assert.deepEqual(p('Игра на тронове Сезон 2 Епизод 4'), ['Игра на тронове', null, 2, 4]);
  assert.deepEqual(p('MyFlix | Dark 1x03', 'www.myflix.com'), ['Dark', null, 1, 3]);
  assert.deepEqual(p('Spider-Man: No Way Home'), ['Spider-Man: No Way Home', null, null, null]);
  assert.deepEqual(p('Season 2 Episode 1 - Severance'), ['Severance', null, 2, 1]);
});

test('identify prefers metadata, unless it is left over from another page', () => {
  const page = { host: 'x.com', documentTitle: 'Dark S01E03 - X', jsonLd: { title: 'Dark', season: 1, episode: 3 }, imdbId: 'tt5753856' };
  assert.deepEqual(identify(page), { title: 'Dark', year: null, season: 1, episode: 3, imdbId: 'tt5753856', fileName: '' });
  const stale = identify({ ...page, documentTitle: 'Severance S02E01 - X' });
  assert.deepEqual([stale.title, stale.season, stale.imdbId], ['Severance', 2, null]);
  assert.equal(identify({ host: 'x.com' }, 'https://cdn/a/The.Matrix.1999.1080p.mp4').title, 'The Matrix');
  assert.equal(identify({ host: 'x.com', documentTitle: 'Alien (1979)' }, 'https://cdn/a/index.m3u8').title, 'Alien');
});

test('subtitle formats', () => {
  const srt = '1\r\n00:00:01,500 --> 00:00:03,000\r\n<font color="red">Hi</font> <i>Tom</i> & 1 < 2\r\n\r\n2\r\n00:00:04,000 --> 00:00:05,000\r\n{\\an8}Top\r\nline\r\n';
  assert.deepEqual(parseSubtitle(srt), [
    { start: 1.5, end: 3, text: 'Hi <i>Tom</i> &amp; 1 &lt; 2' }, { start: 4, end: 5, text: 'Top\nline', top: true }]);
  assert.deepEqual(parseSubtitle('WEBVTT\n\nintro\n00:01.000 --> 00:02.000 align:start\nHey\n\nx\n00:03.000 --> 00:04.000\nYou'), [
    { start: 1, end: 2, text: 'Hey' }, { start: 3, end: 4, text: 'You' }]);
  const ass = '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.50,0:00:02.00,D,,0,0,0,,{\\i1}Yes, I am\\Nhere';
  assert.deepEqual(parseSubtitle(ass), [{ start: 1.5, end: 2, text: 'Yes, I am\nhere' }]);
});

test('older .sub formats', () => {
  assert.deepEqual(parseSubtitle('{1}{1}25.000\n{25}{75}Hi|{y:i}there\n{100}{}Open end\n{150}{175}Next'), [
    { start: 1, end: 3, text: 'Hi\n<i>there</i>' }, { start: 4, end: 6, text: 'Open end' }, { start: 6, end: 7, text: 'Next' }]);
  assert.equal(parseSubtitle('{50}{100}Hi', 25)[0].start, 2);
  assert.equal(parseSubtitle('{24000}{24100}Hi')[0].start.toFixed(3), '1001.000');
  assert.deepEqual(parseSubtitle('[10][25]/Hi|you'), [{ start: 1, end: 2.5, text: '<i>Hi</i>\nyou' }]);
  assert.deepEqual(parseSubtitle('[INFORMATION]\n[TITLE]x\n[SUBTITLE]\n00:00:01.50,00:00:03.00\nHi[br]you\n\n00:00:04.00,00:00:05.00\nBye'), [
    { start: 1.5, end: 3, text: 'Hi\nyou' }, { start: 4, end: 5, text: 'Bye' }]);
});

test('films split over two discs', () => {
  const out = rank([r({ name: 'Die.Hard.1995.XviD.CD1-WAF', title: 'Die Hard' }), r({ name: 'Die Hard 1080p', title: 'Die Hard', hearingImpaired: true })], { title: 'Die Hard' }, ['en']);
  assert.deepEqual(out.map((x) => [x.name, x.part, x.confident]), [['Die Hard 1080p', null, true], ['Die.Hard.1995.XviD.CD1-WAF', 1, false]]);
  const pick = (...n) => chooseEntry(n.map((name) => ({ name })), { name: 'Die.Hard.CD2' }, { title: 'Die Hard' }).name;
  assert.equal(pick('Die.Hard.CD2.sub', 'Die.Hard.CD1.sub'), 'Die.Hard.CD1.sub');
  assert.equal(pick('a.idx', 'a.sub', 'b.sub'), 'b.sub');
  assert.throws(() => pick('a.rar'), /contains: a.rar/);
});

test('old Bulgarian files decode', () => {
  assert.equal(decode(new Uint8Array([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]), 'bg'), 'Привет');
  assert.equal(decode(new TextEncoder().encode('Привет'), 'bg'), 'Привет');
});

test('style values are checked before they reach a stylesheet', () => {
  const s = cleanStyle({ size: '999', color: 'red} *{display:none', font: 'x', edge: 'outline', opacity: '0', bold: 1 });
  assert.deepEqual(s, { size: 250, opacity: 0, color: '#ffffff', background: '#000000', font: 'sans', edge: 'outline', bold: true });
  assert.deepEqual([cleanPosition({ x: 0.2, y: 0.5, z: 1 }), cleanPosition({ x: '1', y: 0 }), cleanPosition(null)], [{ x: 0.2, y: 0.5 }, null, null]);
});

test('usage figures', () => {
  const q = (b) => findQuotas(b).map((x) => [x.what, x.left, x.limit]);
  assert.deepEqual(q({ status: true, user: { id: 7 }, quota: { requests: { used: 40, limit: 2000 }, downloads: { remaining: 290, limit: 300 }, translation: { used: 1, limit: 5 } } }),
    [['requests', 1960, 2000], ['downloads', 290, 300]]);
  assert.deepEqual(q({ requests_today: 12, daily_request_limit: 2000, translation_requests_used: 3 }), [['requests', 1988, 2000]]);
  assert.deepEqual(q({ api_keys: [{ requestsUsed: 1, requestsLimit: 9 }], account: { requestsUsed: 5, requestsLimit: 2000 } }), [['requests', 1995, 2000]]);
  assert.deepEqual(q({ plan: 'free', email: 'a@b.c' }), []);
  assert.deepEqual(fieldNames({ plan: 'free', user: { email: 'a@b.c' } }), ['plan', 'user.email']);
});

test('position sliders', () => {
  assert.deepEqual(toSliders(null), { across: 50, up: 7 });
  assert.deepEqual(toSliders(fromSliders('30', '80')), { across: 30, up: 80 });
  assert.ok(cleanPosition(fromSliders('90', '0')) && cleanPosition(fromSliders('10', '90')));
});

test('SubSource', () => {
  assert.deepEqual(['bg', 'pt-br', 'zh-cn'].map(toSubsource), ['bulgarian', 'brazilian_portuguese', 'chinese_bg_code']);
  const titles = [{ movieId: 1, title: 'Home Alone 2', releaseYear: 1992 }, { movieId: 2, title: 'Home Alone', releaseYear: 1990 }];
  assert.equal(bestTitle(titles, { title: 'Home Alone', year: 1990 }).movieId, 2);
  assert.equal(bestTitle(titles, { title: 'Alien', year: 1979 }), null);
});

test('OpenSubtitles is kept for when it is the better match', () => {
  const both = [r({ name: 'os', title: 'Dark', provider: 'opensubtitles', downloads: 90000, trusted: true }), r({ name: 'ss', title: 'Dark', provider: 'subsource' })];
  assert.equal(rank(both, { title: 'Dark' }, ['en'])[0].name, 'ss');
  assert.equal(rank([{ ...both[0], hashMatch: true }, both[1]], { title: 'Dark' }, ['en'])[0].name, 'os');
});

test('cinema recordings go below proper releases, unless that is what plays', () => {
  const names = ['Inception.TS.XviD-KiK', 'Inception.2010.1080p.BluRay.x265-RARBG', 'Inception TS READNFO V2 XViD - IMAGiNE'];
  const list = names.map((name) => r({ name, title: 'Inception' }));
  const out = rank(list, { title: 'Inception' }, ['en']);
  assert.equal(out[0].name, names[1]);
  assert.deepEqual(out.map((x) => x.cinema), [false, true, true]);
  assert.equal(rank(list, { title: 'Inception', fileName: 'Inception.TS.XviD-KiK.avi' }, ['en'])[0].name, names[0]);
  assert.ok(!isCinema('Cam.2018.1080p', 'Cam') && !isCinema('Film.2010.ts') && !isCinema('Film.TS.and.BluRay'));
});

test('the length of a subtitle tells another cut of the film', () => {
  const upTo = (end) => Array.from({ length: 100 }, (_, i) => ({ start: (end * i) / 100, end: (end * (i + 1)) / 100, text: 'x' }));
  assert.equal(lengthFit(upTo(8400), 8880).state, 'fits');
  assert.equal(lengthFit(upTo(9600), 8880).state, 'long');
  assert.equal(lengthFit(upTo(4400), 8880).state, 'short');
  assert.equal(lengthFit(upTo(8400), 30).state, 'unknown');
  assert.equal(isOut(lengthFit(upTo(9100), 8880), 8880), false); // could be the 4% slower one
});

test('the voices choose between subtitles and find a different speed', async () => {
  await import('../src/sync.js');
  const { collector, entriesOf } = globalThis.superSubsSync;
  const make = (seed) => { let at = 20; return Array.from({ length: 900 }, (_, i) => { const start = at + ((i * seed) % 50) / 10; at = start + 1 + ((i * (seed % 97)) % 25) / 10; return { start, end: at, text: 'Hi' }; }); };
  const right = make(7919);
  const wrong = make(6133);
  const hear = (voices, others, from, seconds) => {
    const ears = collector(others.flatMap((c, i) => entriesOf(c, i)));
    for (let t = from; t < from + seconds; t += 0.05) {
      const talking = voices.some((c) => t >= c.start && t < c.end);
      ears.add(t, talking ? -30 + 14 * Math.sin(t * 23) + 5 * Math.sin(t * 71) : -50 + Math.sin(t * 31));
      const m = ears.judge();
      if (m) return m;
    }
    return null;
  };
  assert.equal(hear(right, [wrong], 1000, 200), null);
  const a = hear(right, [wrong, right.map((c) => ({ ...c, start: c.start + 3, end: c.end + 3 }))], 1000, 200);
  assert.ok(a.index === 1 && a.rate === 1 && Math.abs(a.offset + 3) < 0.4, JSON.stringify(a));
  const slow = right.map((c) => ({ ...c, start: c.start * 25 / (24000 / 1001), end: c.end * 25 / (24000 / 1001) }));
  const b = hear(right, [slow], 1000, 200);
  assert.ok(b.rate < 1 && Math.abs(b.offset) < 0.4, JSON.stringify(b));
});

const r = (o) => ({ id: o.name + o.language, title: '', name: '', language: 'en', downloads: 0, ...o });
test('ranking', () => {
  const media = { title: 'Dark', season: 1, episode: 3 };
  const out = rank([
    r({ name: 'en good', title: 'Dark', season: 1, episode: 3 }),
    r({ name: 'bg other show', title: 'Dark Matter', season: 1, episode: 3, language: 'bg', downloads: 99999 }),
    r({ name: 'bg good', title: 'Dark', season: 1, episode: 3, language: 'bg' }),
    r({ name: 'bg wrong ep', title: 'Dark', season: 1, episode: 4, language: 'bg' }),
    r({ name: 'fr', title: 'Dark', language: 'fr' })
  ], media, ['bg', 'en']);
  assert.deepEqual(out.map((x) => [x.name, x.confident]), [['bg good', true], ['bg other show', false], ['en good', true]]);
});

test('season packs', () => {
  const entries = ['S01/Dark.S01E13.srt', 'S01/Dark.S01E03.srt', '__MACOSX/Dark.S01E03.srt', 'readme.txt'].map((name) => ({ name }));
  const media = { season: 1, episode: 3 };
  assert.equal(chooseEntry(entries, { fullSeason: true, name: 'x' }, media).name, 'S01/Dark.S01E03.srt');
  assert.throws(() => chooseEntry(entries, { fullSeason: true, name: 'x' }, { season: 1, episode: 9 }));
});

test('requests and languages', () => {
  assert.equal(searchUrl({ query: 'The Matrix', languages: 'bg,en', year: 1999, imdb_id: null }),
    'https://api.opensubtitles.com/api/v1/subtitles?languages=bg,en&query=the+matrix&year=1999');
  assert.deepEqual(defaultLanguages(['bg-BG', 'bg', 'en-US', 'pt-BR']), ['bg', 'en', 'pt-br']);
  assert.deepEqual(['es', 'az', 'bg'].flatMap(toOpenSubtitles), ['es', 'sp', 'ea', 'az-az', 'bg']);
  assert.deepEqual(['ea', 'az-az', 'bg'].map(fromOpenSubtitles), ['es', 'az', 'bg']);
});

test('finding the delay', async () => {
  await import('../src/sync.js');
  const { match, matchText } = globalThis.superSubsSync;
  const cues = [];
  let at = 20;
  for (let i = 0; i < 40; i++) { const start = at + (i * 7919 % 50) / 10; cues.push({ start, end: start + 1 + (i * 31 % 25) / 10, text: 'Hi' }); at = cues.at(-1).end; }
  const late = cues.map((c) => ({ ...c, start: c.start + 4.2, end: c.end + 4.2 }));
  const found = matchText(cues, late);
  assert.equal(found.sure, true);
  assert.equal(found.offset, -4.2);
  assert.equal(matchText(cues, late.map((c) => ({ ...c, text: '[music]' }))).sure, false);
  assert.equal(matchText(cues.slice(0, 5), late).sure, false);
  const noise = new Map(Array.from({ length: 900 }, (_, i) => [i, (i * 7919 % 101) / 101]));
  assert.equal(match(noise, cues).sure, false);
});

test('narrow captions become wider', async () => {
  const { widen } = await import('../src/lib/subtitle.js');
  assert.equal(widen("Simon says he sees one kid\nleave the building, boom!\nFine, there's a chance..."),
    "Simon says he sees one kid leave the\nbuilding, boom! Fine, there's a chance...");
  assert.equal(widen('Two lines\nstay'), 'Two lines\nstay');
  assert.equal(widen('- Where are\nyou going?\n- Home.'), '- Where are you going?\n- Home.');
  assert.equal(widen('- One\n- Two\n- Three'), '- One\n- Two\n- Three');
  assert.equal(widen('<i>I came\nI saw\nI won</i>'), '<i>I came I saw I won</i>');
});

test('ads inside subtitles', async () => {
  const { withoutAds } = await import('../src/lib/ads.js');
  const middle = (text) => withoutAds([...Array(5).fill({ text: 'Hi' }), { text }, ...Array(5).fill({ text: 'Hi' })]).slice(5, -5).map((c) => c.text)[0];
  for (const ad of [
    'Advertise your product or brand here\ncontact www.OpenSubtitles.org today', 'Support us and become VIP member\nto remove all ads from www.OpenSubtitles.org',
    'Please rate this subtitle at www.osdb.link/abcd\nHelp other users to choose the best subtitles', '-=[ ai.OpenSubtitles.com ]=-', 'www.example.com',
    'Watch any video online with Open-SUBTITLES\nFree Browser extension: osdb.link/ext', '<i>subs.sab.bz</i>', 'Use the free code JOINNOW at\nwww.playships.eu',
    'Рекламирайте вашия продукт или марка тук\nсвържете се с www.OpenSubtitles.org днес', 'Подкрепете ни и станете VIP член,\nза да премахнете всички реклами',
    'Моля, оценете тези субтитри на www.osdb.link/x', 'Субтитрите са изтеглени от\nwww.subsunacs.net', '{\\an8}http://zamunda.net'
  ]) assert.equal(middle(ad), undefined, ad);
  for (const line of [
    'I bought it on amazon.com yesterday.', 'Send it to bob at www.fbi.gov, now!', 'We advertise everywhere.', 'Рекламата струва много.', 'Не го оценявай.',
    'Mr. Smith... to me', 'Ok.Me too.', 'Превод: Иван Иванов', 'Subtitles by John', 'The VIP room is full.', 'Гледай филма.', 'He became a VIP member here? No.', 'Сваленото от него знаме.'
  ]) assert.equal(middle(line), line);
  assert.equal(middle('<i>Здравей.\nwww.subs.sab.bz</i>'), '<i>Здравей.</i>');
  assert.equal(middle('Превод: Иван\nsubs.sab.bz'), 'Превод: Иван');
  assert.deepEqual(withoutAds([{ text: 'Превод за www.mysite.bg' }, { text: 'Hi' }, { text: 'Yo' }, { text: 'Hi' }]).map((c) => c.text), ['Hi', 'Yo', 'Hi']);
});

test('files from this computer', async () => {
  const encode = (text) => Uint8Array.from(text, (c) => (c >= 'А' && c <= 'я' ? c.charCodeAt(0) - 0x410 + 0xc0 : c.charCodeAt(0)));
  const srt = (text) => `1\n00:00:01,000 --> 00:00:04,000\n${text}\n`;
  const utf8 = (text) => new TextEncoder().encode(text);
  assert.equal(guessLanguage(encode(srt('Здравей, как си днес')), ['en', 'bg']), 'bg');
  assert.equal(guessLanguage(utf8(srt('Здравей, как си днес')), ['en', 'ru']), 'ru');
  assert.equal(guessLanguage(utf8(srt('Hello there')), ['bg', 'en']), 'en');
  assert.equal(guessLanguage(utf8(srt('Здравей')), ['en']), 'bg');
  const { cues } = await readLocal(new File([encode(srt('Здравей'))], 'a.srt'), {}, ['bg']);
  assert.equal(cues[0].text, 'Здравей');
  await assert.rejects(readLocal(new File(['hi'], 'a.srt'), {}, ['bg']), /no readable subtitles/);
});

const PACK = 'UmFyIRoHAQDz4YLrCwEFBwAGAQGAgIAAwktQZy0CAwvYAAS9AaSDAll12J+AAwEPRGFyay5TMDFFMDMuc3J0CgMTQ5U3axMOxg7FylU1Q1MvkzvEjB3gBEp/4ikoN9MNEKfRCmEX8EdEFJjrdXcuyn2BeTTbr6jsRTPKMd7/QyIhDgYBsdZ3Mq9dt6KOHqzzDfT8pIfqtlxUIQuhup6kKXU02wfKIC0CAwvdAATGAaSDAkMQp8CAAwEPRGFyay5TMDFFMDQuc3J0CgMTQ5U3a7thxw7Dw1o0REMvkznEih/oAaX/4iEgL9KNE0/QyFjXwiRJ0DEOne6LdS2qMyg+Xd0ew7SCY4Gev/yEMoQ2K4NBrO3lXiLdFRy8Z4+1eZN3Pmki+bbLeUAQKQXMdQFClFDKoNEQKAIDC4gABIgApIMCBfjzT4AAAQpyZWFkbWUudHh0CgMTQ5U3a1J8yA52aXNpdCB1cx13VlEDBQQA';

test('RAR archives', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => new Response(await readFile(url)));
  // Two episodes and a readme, packed with RAR 7.
  const bytes = Uint8Array.from(Buffer.from(PACK, 'base64'));
  const { cues, name, language } = await readLocal(new File([bytes], 'Dark.rar'), { season: 1, episode: 4 }, ['bg', 'en']);
  assert.deepEqual([cues.length, cues[0].text, name, language], [3, 'Здравей от четвърти епизод 0', 'Dark.S01E04.srt', 'bg']);
  await assert.rejects(readLocal(new File([bytes], 'Dark.rar'), { season: 1, episode: 9 }, ['bg']), /does not include this episode/);
  await assert.rejects(readLocal(new File([bytes.subarray(0, 150)], 'Dark.rar'), {}, ['bg']), /damaged/);
});

test('Bazarr+', () => {
  assert.deepEqual(['192.168.1.5:6767/', ' https://subs.example.com/bazarr/api/v1/ ', 'localhost:6767', 'ftp://x', 'http://a:b@x', ''].map(cleanAddress),
    ['http://192.168.1.5:6767', 'https://subs.example.com/bazarr', 'http://localhost:6767', null, null, null]);
  assert.equal(originOf('localhost:6767'), 'http://localhost/*');
  const item = (release, more = {}) => ({ attributes: { language: 'bg', subtitle_id: '9', release, uploader: { name: 'subdl:pesho' }, files: [{ file_id: 1 }], feature_details: { title: 'Dark' }, ...more } });
  const r = toResult(item('Dark.S01E03.1080p.WEB'), ['bg']);
  assert.deepEqual([r.id, r.via, r.season, r.episode], ['bazarr:subdl:9', 'subdl', 1, 3]);
  assert.deepEqual(toResult(item('x', { fps: 23.976, url: 'http://subs.example/index.php?act=download&sid=ab1&attach_id=81234' }), ['bg']).details, ['by pesho', '23.976 fps', 'no. 81234']);
  assert.equal(toResult(item('x', { language: 'pt-BR' }), ['en', 'pt-br']).language, 'pt-br');
  assert.equal(toResult(item('x', { foreign_parts_only: true }), ['bg']), null);
  // Its title repeats the question, so another film must not pass for a sure match.
  const media = { title: 'Dark', season: 1, episode: 3 };
  const ranked = rank([r, toResult(item('Other.Show.S01E03', { subtitle_id: '10' }), ['bg']), toResult(item('Dark.S01E04', { subtitle_id: '11' }), ['bg'])], media, ['bg']);
  assert.deepEqual(ranked.map((x) => [x.name, x.confident]), [['Dark.S01E03.1080p.WEB', true], ['Other.Show.S01E03', false]]);
});

test('the delay is kept for each subtitle and video length', () => {
  let all = withTiming({}, 'a', { duration: 7200, offset: 1.5 });
  all = withTiming(all, 'a', { duration: 7201, offset: 2 }); // the same video
  all = withTiming(all, 'a', { duration: 6900, offset: -3 }); // another release
  assert.deepEqual(all, { a: [{ duration: 6900, offset: -3 }, { duration: 7201, offset: 2 }] });
  for (let i = 0; i < 1000; i++) all = withTiming(all, `b${i}`, { duration: 1, offset: 0 });
  assert.equal(Object.keys(all).length, 1000);
  assert.equal(all.a, undefined);
});

test('the Firefox manifest', async () => {
  const { forFirefox } = await import('../build.js');
  const chrome = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url)));
  const made = forFirefox(chrome);
  assert.equal(made.version, chrome.version);
  assert.deepEqual(made.background, { scripts: ['src/background.js'], type: 'module' });
  assert.ok(!('minimum_chrome_version' in made));
  assert.ok(!made.permissions.includes('declarativeNetRequestWithHostAccess'));
  assert.deepEqual(made.content_scripts, chrome.content_scripts);
});

test('the Edge and Opera manifest has no pop-up blocker', async () => {
  const { withoutBlocker } = await import('../build.js');
  const chrome = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url)));
  const made = withoutBlocker(chrome);
  const files = made.content_scripts.flatMap((s) => s.js);
  assert.ok(!files.includes('src/popups.js') && !files.includes('src/player-click.js'));
  assert.equal(made.content_scripts.length, chrome.content_scripts.length - 2);
  assert.deepEqual(made.permissions, chrome.permissions);
});

test('a server of your own may use http only nearby', () => {
  for (const near of ['localhost:6767', '127.0.0.1:6767', '192.168.1.5:6767/', 'http://10.0.0.2', 'nas:6767', 'http://nas.local', '[::1]:6767', '[fd00::1]:6767', '100.100.1.2', 'https://subs.example.com']) assert.ok(cleanAddress(near), near);
  for (const far of ['http://subs.example.com', 'subs.example.com:6767', 'http://8.8.8.8:6767', 'http://172.32.0.1', 'http://[2001:db8::1]']) assert.equal(cleanAddress(far), null, far);
});
