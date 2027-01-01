// Reads "how much is left" out of a service's answer.

const num = (v) => (typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v)) ? Number(v) : null);
const LIMIT = /(?:^|_)(?:limit|allowed|quota|max|total)(?:_|$)/;
const USED = /(?:^|_)(?:used|usage|count|current|today)(?:_|$)/;
const LEFT = /(?:^|_)(?:remaining|left|available)(?:_|$)/;
const RESET = /reset/;
const snake = (k) => k.replace(/([a-z\d])([A-Z])/g, '$1_$2').toLowerCase();
const kindOf = (path) => (/translat/.test(path) ? null : /download/.test(path) ? 'downloads' : /request|search|api_call/.test(path) ? 'requests' : null);

/**
 * SubDL documents its account endpoint but not the names of its fields, so look for a
 * limit next to a used or remaining number, filed under requests or downloads.
 * Returns [{ what, left, limit, resets }], with account-wide figures before per-key ones.
 */
export function findQuotas(body) {
  const found = [];
  const walk = (node, path) => {
    if (!node || typeof node !== 'object') return;
    const groups = {};
    for (const [key, value] of Object.entries(node)) {
      const name = snake(key);
      if (value && typeof value === 'object') { walk(value, `${path}.${name}`); continue; }
      const kind = kindOf(name) || (/translat/.test(name) ? null : kindOf(path));
      if (!kind) continue;
      const g = groups[kind] ||= {};
      if (RESET.test(name)) g.resets = value;
      else if (num(value) === null) continue;
      else if (LEFT.test(name)) g.left = num(value);
      else if (LIMIT.test(name)) g.limit = num(value);
      else if (USED.test(name)) g.used = num(value);
    }
    for (const [what, g] of Object.entries(groups)) {
      const left = g.left ?? (g.limit != null && g.used != null ? Math.max(0, g.limit - g.used) : null);
      if (left === null) continue;
      found.push({ what, left, limit: g.limit ?? (g.used != null ? g.used + left : null), resets: toTime(g.resets), perKey: /(?:^|\.|_)keys?(?:\.|_|$)/.test(path) });
    }
  };
  walk(body, '');
  found.sort((a, b) => Number(a.perKey) - Number(b.perKey));
  return ['requests', 'downloads'].map((what) => found.find((f) => f.what === what)).filter(Boolean)
    .map(({ perKey, ...rest }) => rest);
}

/** Names only, never values: an account answer holds private details. */
export function fieldNames(body, path = '') {
  if (!body || typeof body !== 'object') return [];
  return Object.entries(body).flatMap(([k, v]) =>
    (v && typeof v === 'object' && !Array.isArray(v) ? fieldNames(v, `${path}${k}.`) : [`${path}${k}`])).slice(0, 40);
}

/** A moment in milliseconds, or null when the text is not a date. */
export function toTime(v) {
  if (v == null || v === '') return null;
  const n = num(v);
  const t = n === null ? Date.parse(v) : n > 1e12 ? n : n > 1e9 ? n * 1000 : NaN;
  return Number.isFinite(t) ? t : null;
}
