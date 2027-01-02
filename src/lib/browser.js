// The same files run in Chrome, Edge, Opera and Firefox. This tells them apart where it matters.
export const isFirefox = Boolean(globalThis.chrome?.runtime?.getURL('').startsWith('moz-extension:'));
const agent = globalThis.navigator?.userAgent || '';
/** The name to show. The stores of Edge and Opera do not want to read about another browser. */
export const BROWSER = isFirefox ? 'Firefox' : /\bEdg\//.test(agent) ? 'Edge' : /\bOPR\//.test(agent) ? 'Opera' : 'Chrome';
