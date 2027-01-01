// Reads a subtitle file from the user's own computer. Nothing here goes online.
import { openArchive } from './archive.js';
import { chooseEntry, readCues } from './search.js';
import { legacyEncoding } from './languages.js';
import { parseTitle } from './identify.js';

const MAX_SIZE = 20 * 1024 * 1024;
const SCRIPTS = {
  'windows-1251': /\p{Script=Cyrillic}/gu, 'windows-1253': /\p{Script=Greek}/gu, 'windows-1255': /\p{Script=Hebrew}/gu,
  'windows-1256': /\p{Script=Arabic}/gu, 'windows-874': /\p{Script=Thai}/gu, gb18030: /\p{Script=Han}/gu, big5: /\p{Script=Han}/gu,
  shift_jis: /[\p{Script=Hiragana}\p{Script=Katakana}]/gu, 'euc-kr': /\p{Script=Hangul}/gu
};
const scriptOf = (language) => SCRIPTS[legacyEncoding(language)];

/** The file does not say its language. Its letters narrow it down, and the user's own order does the rest. */
export function guessLanguage(bytes, languages) {
  const sample = bytes.subarray(0, 60000);
  const unicode = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
  let text = null;
  if (unicode) text = new TextDecoder(bytes[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(sample);
  else {
    // stream: a letter cut off at the end of the sample is not an error.
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(sample, { stream: true }); } catch { /* an older encoding */ }
  }
  const latin = () => languages.find((l) => !scriptOf(l)) || 'en';
  if (text !== null) {
    const letters = (text.match(/\p{L}/gu) || []).length || 1;
    const fits = (l) => scriptOf(l) && (text.match(scriptOf(l)) || []).length / letters > 0.2;
    return languages.find(fits) || (fits('bg') ? 'bg' : latin());
  }
  // In the older encodings, letters outside A to Z are the bytes from 128 up.
  let high = 0;
  let plain = 0;
  for (const b of sample) {
    if (b >= 0x80) high++;
    else if ((b | 0x20) >= 0x61 && (b | 0x20) <= 0x7a) plain++;
  }
  return high > plain * 0.5 ? languages.find(scriptOf) || 'bg' : latin();
}

export async function readLocal(file, media, languages) {
  if (file.size > MAX_SIZE) throw new Error('That file is too large to be a subtitle.');
  let bytes = new Uint8Array(await file.arrayBuffer());
  let name = file.name;
  const archive = await openArchive(bytes);
  if (archive) {
    const fullSeason = archive.entries.some((e) => parseTitle(e.name.split('/').pop().replace(/\.[^.]*$/, '')).episode != null);
    const entry = chooseEntry(archive.entries, { name, fullSeason }, media);
    bytes = await archive.read(entry);
    name = entry.name.split('/').pop();
  }
  const language = guessLanguage(bytes, languages);
  return { cues: readCues(bytes, language), language, name };
}
