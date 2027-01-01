// The delay of each subtitle, so that it has to be set or found only once. Two releases of a film
// can need different delays, so each one is kept together with the length of the video.
const NAME = 'timings';
const SUBTITLES = 1000;
const VIDEOS = 5; // for each subtitle
let queue = Promise.resolve();

const read = async () => (await chrome.storage.local.get(NAME))[NAME] || {};

/** [{ duration, offset, hand }], newest first. hand: the user set it, so no check may change it. */
export const timingsOf = async (key) => (await read())[key] || [];

/** One at a time, since quick clicks on −0.5 s and +0.5 s arrive close together. */
export function keepTiming(key, timing) {
  const job = queue.then(async () => chrome.storage.local.set({ [NAME]: withTiming(await read(), key, timing) }));
  queue = job.catch(() => {});
  return job;
}

export function withTiming(all, key, timing) {
  const { [key]: old = [], ...rest } = all;
  const others = old.filter((t) => Math.abs(t.duration - timing.duration) >= 2);
  const entries = [...Object.entries(rest), [key, [timing, ...others].slice(0, VIDEOS)]];
  return Object.fromEntries(entries.slice(-SUBTITLES));
}
