// Downloads count against a daily limit, so every subtitle that was used is kept.
import { CACHE } from './settings.js';

export const savedKey = (result, media) =>
  new URL(`https://cache.invalid/${encodeURIComponent(result.id)}/${media?.season ?? ''}/${media?.episode ?? ''}`).href;

export const savedKeys = async () => new Set((await (await caches.open(CACHE)).keys()).map((r) => r.url));
