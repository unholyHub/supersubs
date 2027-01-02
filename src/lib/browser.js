// The same files run in Chrome and in Firefox. This tells them apart where it matters.
export const isFirefox = Boolean(globalThis.chrome?.runtime?.getURL('').startsWith('moz-extension:'));
export const BROWSER = isFirefox ? 'Firefox' : 'Chrome';
