// Downloads count against a daily limit, so every subtitle that was used is kept.
import { CACHE } from './settings.js';

export const savedKey = (result, media) =>
  new URL(`https://cache.invalid/${encodeURIComponent(result.id)}/${media?.season ?? ''}/${media?.episode ?? ''}`).href;

export const savedKeys = async () => new Set((await (await caches.open(CACHE)).keys()).map((r) => r.url));

// The subtitle picked for each film or episode, so that the same one comes back after a reload.
const PICKS = 'picks';
const filmOf = (media) => [media?.title?.trim().toLowerCase(), media?.year, media?.season, media?.episode].map((v) => v ?? '').join('|');
const picks = async () => (await chrome.storage.local.get(PICKS))[PICKS] || {};

export const pickOf = async (media) => (await picks())[filmOf(media)] || null;

export async function keepPick(media, id) {
  const { [filmOf(media)]: _old, ...rest } = await picks();
  await chrome.storage.local.set({ [PICKS]: Object.fromEntries([...Object.entries(rest), [filmOf(media), id]].slice(-1000)) });
}
