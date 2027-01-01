// SuperSubs language code -> name, and the code each service uses for it.
// OpenSubtitles codes: https://api.opensubtitles.com/api/v1/infos/languages
// SubDL uses upper case codes from https://subdl.com/api-files/language_list.json
export const LANGUAGES = {
  af: 'Afrikaans', sq: 'Albanian', am: 'Amharic', ar: 'Arabic', hy: 'Armenian', az: 'Azerbaijani',
  eu: 'Basque', be: 'Belarusian', bn: 'Bengali', bs: 'Bosnian', bg: 'Bulgarian', my: 'Burmese',
  ca: 'Catalan', 'zh-cn': 'Chinese (Simplified)', 'zh-tw': 'Chinese (Traditional)', hr: 'Croatian',
  cs: 'Czech', da: 'Danish', nl: 'Dutch', en: 'English', eo: 'Esperanto', et: 'Estonian',
  fi: 'Finnish', fr: 'French', gl: 'Galician', ka: 'Georgian', de: 'German', el: 'Greek',
  he: 'Hebrew', hi: 'Hindi', hu: 'Hungarian', is: 'Icelandic', id: 'Indonesian', ga: 'Irish',
  it: 'Italian', ja: 'Japanese', kn: 'Kannada', kk: 'Kazakh', km: 'Khmer', ko: 'Korean',
  ku: 'Kurdish', lv: 'Latvian', lt: 'Lithuanian', mk: 'Macedonian', ms: 'Malay', ml: 'Malayalam',
  mr: 'Marathi', mn: 'Mongolian', ne: 'Nepali', no: 'Norwegian', fa: 'Persian', pl: 'Polish',
  'pt-pt': 'Portuguese', 'pt-br': 'Portuguese (Brazil)', ro: 'Romanian', ru: 'Russian',
  sr: 'Serbian', si: 'Sinhala', sk: 'Slovak', sl: 'Slovenian', so: 'Somali', es: 'Spanish',
  sw: 'Swahili', sv: 'Swedish', tl: 'Tagalog', ta: 'Tamil', te: 'Telugu', th: 'Thai',
  tr: 'Turkish', uk: 'Ukrainian', ur: 'Urdu', uz: 'Uzbek', vi: 'Vietnamese', cy: 'Welsh',
  ab: 'Abkhazian', an: 'Aragonese', as: 'Assamese', br: 'Breton', gd: 'Gaelic', ig: 'Igbo',
  me: 'Montenegrin', oc: 'Occitan', ps: 'Pashto', sd: 'Sindhi', tk: 'Turkmen'
};

const SUBDL = { 'zh-cn': 'ZH', 'zh-tw': 'ZH_BG', 'pt-pt': 'PT', 'pt-br': 'BR_PT', me: 'CNR' };
// Spanish is also split into Spain (sp) and Latin America (ea) there.
const OPENSUBTITLES = { az: ['az-az'], es: ['es', 'sp', 'ea'] };

export const toOpenSubtitles = (code) => OPENSUBTITLES[code] || [code];
export const fromOpenSubtitles = (code) =>
  Object.keys(OPENSUBTITLES).find((k) => OPENSUBTITLES[k].includes(code)) || code;

export const toSubdl = (code) => SUBDL[code] || code.toUpperCase();
export const languageName = (code) => LANGUAGES[code] || code;

/** The browser's own languages, as a first guess at what the user wants. */
export function defaultLanguages(browserLanguages = []) {
  const out = [];
  for (const tag of browserLanguages) {
    const low = tag.toLowerCase();
    let code = low;
    if (!LANGUAGES[code]) code = low.split('-')[0];
    if (code === 'pt') code = 'pt-pt';
    if (code === 'zh') code = /tw|hk|hant/.test(low) ? 'zh-tw' : 'zh-cn';
    if (code === 'nb' || code === 'nn') code = 'no';
    if (LANGUAGES[code] && !out.includes(code)) out.push(code);
  }
  return out.length ? out : ['en'];
}

// Encodings that older subtitle files use when they are not Unicode.
const LEGACY = {
  'windows-1251': ['bg', 'ru', 'uk', 'be', 'mk', 'sr', 'mn', 'kk'],
  'windows-1250': ['cs', 'sk', 'pl', 'hu', 'ro', 'hr', 'sl', 'bs', 'sq'],
  'windows-1253': ['el'], 'windows-1254': ['tr', 'az'], 'windows-1255': ['he'],
  'windows-1256': ['ar', 'fa', 'ur'], 'windows-1257': ['et', 'lv', 'lt'], 'windows-1258': ['vi'],
  'windows-874': ['th'], gb18030: ['zh-cn'], big5: ['zh-tw'], shift_jis: ['ja'], 'euc-kr': ['ko']
};
export const legacyEncoding = (code) =>
  Object.keys(LEGACY).find((enc) => LEGACY[enc].includes(code)) || 'windows-1252';
