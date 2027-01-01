// Decodes subtitle files and parses SRT, WebVTT, SSA/ASS and the older .sub formats into plain cues.
import { legacyEncoding } from './languages.js';

export function decode(bytes, language) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder(legacyEncoding(language)).decode(bytes);
  }
}

const seconds = (h, m, s, f) =>
  Number(h || 0) * 3600 + Number(m) * 60 + Number(s) + Number(`0.${f || 0}`);

const TIMING = /^\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})/;

/** fps is only needed for MicroDVD files, which count frames and may not say how fast they go by. */
export function parseSubtitle(text, fps = null) {
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const parse = /^\s*Dialogue:/m.test(src) ? parseAss
    : /^\s*\{\d+\}\{\d*\}/.test(src) ? parseMicroDvd
      : /^\s*\[\d+\]\[\d*\]/.test(src) ? parseMpl2
        : SUBVIEWER.test(src) && !TIMING_LINE.test(src) ? parseSubViewer : parseSrt;
  const cues = parse(src, fps);
  return cues.filter((c) => c.text && c.end > c.start).sort((a, b) => a.start - b.start);
}

const TIMING_LINE = new RegExp(TIMING.source, 'm');
const SUBVIEWER = /^\s*(\d+):(\d{2}):(\d{2})\.(\d{2,3}),(\d+):(\d{2}):(\d{2})\.(\d{2,3})\s*$/m;
const FILM = 24000 / 1001;

/** Lines like {100}{150}Text|second line, timed in frames or, for MPL2, [10][15] in tenths of a second. */
function parseCounted(src, pattern, perSecond) {
  const rows = src.split('\n').map((l) => pattern.exec(l)).filter(Boolean);
  return rows.map((m, i) => {
    const start = Number(m[1]) / perSecond;
    const next = rows[i + 1] ? Number(rows[i + 1][1]) / perSecond : Infinity;
    const end = m[2] ? Number(m[2]) / perSecond : Math.min(next, start + 5);
    const body = m[3].split('|').map((l) => (/^\s*(?:\{y:[^}]*i[^}]*\}|\/)/i.test(l) ? `<i>${l.replace(/^\s*\//, '')}</i>` : l)).join('\n');
    return cue(start, end, body);
  });
}

function parseMicroDvd(src, fps) {
  const pattern = /^\s*\{(\d+)\}\{(\d*)\}(.*)$/;
  // The first line may hold nothing but the frame rate: {1}{1}23.976
  const lines = src.split('\n');
  const at = lines.findIndex((l) => l.trim());
  const first = /^\s*\{[01]\}\{[01]\}\s*(\d{2}(?:[.,]\d+)?)\s*$/.exec(lines[at]);
  const stated = first ? Number(first[1].replace(',', '.')) : Number(fps);
  const rate = stated >= 20 && stated <= 61 ? stated : FILM;
  return parseCounted((first ? lines.slice(at + 1) : lines).join('\n'), pattern, rate);
}

const parseMpl2 = (src) => parseCounted(src, /^\s*\[(\d+)\]\[(\d*)\](.*)$/, 10);

function parseSubViewer(src) {
  const lines = src.split('\n');
  const out = [];
  lines.forEach((line, i) => {
    const m = SUBVIEWER.exec(line);
    if (!m) return;
    const body = [];
    for (let n = i + 1; n < lines.length && lines[n].trim() && !SUBVIEWER.test(lines[n]); n++) body.push(lines[n]);
    out.push(cue(seconds(m[1], m[2], m[3], m[4]), seconds(m[5], m[6], m[7], m[8]), body.join('\n').replace(/\[br\]/gi, '\n')));
  });
  return out;
}

function parseSrt(src) {
  const lines = src.split('\n');
  const starts = [];
  lines.forEach((line, i) => { if (TIMING.test(line)) starts.push(i); });
  return starts.map((at, n) => {
    const m = TIMING.exec(lines[at]);
    const next = starts[n + 1] ?? lines.length;
    let body = lines.slice(at + 1, next);
    // The line before the next timing is that cue's number or id.
    if (n + 1 < starts.length && body.length > 1 && body.at(-1).trim() && !body.at(-2).trim()) body = body.slice(0, -1);
    else if (n + 1 < starts.length && /^\s*\d+\s*$/.test(body.at(-1) || '')) body = body.slice(0, -1);
    return cue(seconds(m[1], m[2], m[3], m[4]), seconds(m[5], m[6], m[7], m[8]), body.join('\n'));
  });
}

function parseAss(src) {
  let order = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
  let inEvents = false;
  const out = [];
  for (const line of src.split('\n')) {
    if (/^\s*\[/.test(line)) inEvents = /\[events\]/i.test(line);
    else if (inEvents && /^\s*Format:/i.test(line)) {
      order = line.replace(/^\s*Format:/i, '').split(',').map((s) => s.trim().toLowerCase());
    } else if (/^\s*Dialogue:/.test(line)) {
      const fields = line.replace(/^\s*Dialogue:/, '').split(',');
      const get = (k) => (fields[order.indexOf(k)] || '').trim();
      const time = (v) => {
        const m = /(\d+):(\d{1,2}):(\d{1,2})(?:[.:](\d+))?/.exec(v);
        return m ? seconds(m[1], m[2], m[3], m[4]) : NaN;
      };
      const body = fields.slice(order.length - 1).join(',');
      if (/\{[^}]*\\p[1-9]/.test(body)) continue; // vector drawing, not text
      out.push(cue(time(get('start')), time(get('end')), body.replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ')));
    }
  }
  return out;
}

function cue(start, end, raw) {
  const top = /\{[^}]*\\an?[789](?!\d)/.test(raw);
  const text = raw
    .replace(/\{[^}]*\}/g, '')
    .replace(/<(?!\/?[ibu]>)[^<>]*>/gi, '')
    .replace(/&(?!(?:amp|lt|gt|nbsp|lrm|rlm|#\d+|#x[\da-f]+);)/gi, '&amp;')
    .replace(/<(?!\/?[ibu]>)/gi, '&lt;')
    .split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
  return top ? { start, end, text, top: true } : { start, end, text };
}

const LINE_LENGTH = 42; // the usual limit for subtitles

/**
 * TV captions come in three or four short lines, which makes a tall, narrow block. Join those
 * into fewer, wider lines of about equal length. A new speaker still starts on a new line.
 */
export function widen(text) {
  const lines = text.split('\n');
  if (lines.length < 3) return text;
  const size = (s) => s.replace(/<[^>]*>/g, '').length;
  const parts = [];
  for (const line of lines) {
    if (!parts.length || /^\s*(?:<[^>]*>)*\s*[-–—♪]/.test(line)) parts.push(line.trim());
    else parts[parts.length - 1] += ` ${line.trim()}`;
  }
  const out = parts.flatMap((part) => {
    const count = Math.ceil(size(part) / LINE_LENGTH);
    const words = part.split(/\s+/);
    const made = [];
    for (let left = count; left > 1; left--) {
      const goal = size(words.join(' ')) / left;
      let line = words.shift();
      while (words.length && size(`${line} ${words[0]}`) - goal <= goal - size(line)) line += ` ${words.shift()}`;
      made.push(line);
    }
    return [...made, words.join(' ')].filter(Boolean);
  });
  return out.length < lines.length ? out.join('\n') : text;
}
