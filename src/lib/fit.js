// Whether a subtitle can belong to this cut of the film, going by its length alone.
const SHORTEST = 300; // seconds. Anything shorter is an advert or a trailer, and says nothing

/** state: 'fits', 'long', 'short' or 'unknown'. by: seconds past the end, or missing before it. */
export function lengthFit(cues, duration) {
  if (!(duration >= SHORTEST && duration < 86400) || cues.length < 10) return { state: 'unknown', by: 0 };
  // The very last lines are often a signature of the translator, placed anywhere.
  const last = cues.map((c) => c.end).sort((a, b) => a - b).at(-3);
  if (last > duration + 20) return { state: 'long', by: Math.round(last - duration) };
  // The credits at the end seldom take more than a tenth of a film.
  if (last < duration * 0.78) return { state: 'short', by: Math.round(duration - last) };
  return { state: 'fits', by: 0 };
}

/** European discs and TV run films 4% faster. Those can be stretched, so they stay in the running. */
export const isOut = (fit, duration) => fit.state === 'short' || (fit.state === 'long' && fit.by > duration * 0.05);
