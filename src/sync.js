// Finds how late or early subtitles are by comparing when lines are on screen with when people
// speak. Speech makes the loudness of the voice range jump several times a second, music and
// noise much less. Sound is measured on this computer as it plays; nothing is recorded or sent.
// Loaded before content.js, which uses superSubsSync.
globalThis.superSubsSync = (() => {
  const BIN = 0.1; // seconds
  const SOUND = { range: 30, minMatch: 0.35, minLead: 0.17, minLines: 10 };
  const TEXT = { range: 60, minMatch: 0.5, minLead: 0.17, minLines: 10 };
  const ENOUGH = 300; // give up after hearing this many seconds
  const TRY_OTHERS = 60; // ask for other subtitles when these have not matched by then
  const QUIET = -83; // dB

  /** Sound effects and lyrics in brackets or notes are not speech. */
  const spoken = (cues) => cues.filter((c) => !c.top && /[\p{L}\p{N}]/u.test(c.text.replace(/<[^>]*>|\[[^\]]*\]|\([^)]*\)|♪[^♪]*♪?/g, '')));

  /**
   * values: Map of time bin -> how much speech there was. Bins nobody heard are left out.
   * Returns the shift that fits best and whether it clearly beats every other shift.
   */
  function match(values, cues, rules = SOUND) {
    const bins = [...values.keys()];
    const lines = spoken(cues);
    if (bins.length < 2 || !lines.length) return { offset: 0, sure: false };
    const last = bins.reduce((a, b) => Math.max(a, b), 0);
    const range = Math.round(rules.range / BIN);
    const on = new Uint8Array(last + range * 2 + 2); // shifted by range, so no index is negative
    for (const c of lines) on.fill(1, Math.max(0, Math.round(c.start / BIN) + range), Math.max(0, Math.round(c.end / BIN) + range));
    const v = Float32Array.from(values.values());
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    const spread = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
    if (!(spread > 0)) return { offset: 0, sure: false };

    const fits = new Float32Array(range * 2 + 1);
    let best = 0;
    for (let i = 0; i < fits.length; i++) {
      const shift = i - range;
      let count = 0;
      let sum = 0;
      for (let b = 0; b < bins.length; b++) if (on[bins[b] - shift + range]) { count++; sum += v[b] - mean; }
      const share = count / bins.length;
      const varied = share * (1 - share);
      fits[i] = varied > 0.06 ? sum / bins.length / (Math.sqrt(varied) * spread) : 0;
      if (fits[i] > fits[best]) best = i;
    }
    let second = 0;
    fits.forEach((f, i) => { if (Math.abs(i - best) > 20) second = Math.max(second, f); });
    const offset = Math.round((best - range) * BIN * 10) / 10;
    const heardLines = lines.filter((c) => values.has(Math.round((c.start + offset) / BIN))).length;
    return {
      offset, fit: fits[best], lead: fits[best] - second,
      sure: fits[best] >= rules.minMatch && fits[best] - second >= rules.minLead && heardLines >= rules.minLines
    };
  }

  /** The site's own subtitles are a faster and more exact guide than the sound, when they can be read. */
  function matchText(reference, cues) {
    const lines = spoken(reference);
    if (lines.length < TEXT.minLines) return { offset: 0, sure: false };
    const values = new Map();
    const from = Math.max(0, Math.floor(lines[0].start / BIN) - 20);
    const to = Math.ceil(lines.at(-1).end / BIN) + 20;
    for (let b = from; b < to; b++) values.set(b, 0);
    for (const c of lines) for (let b = Math.round(c.start / BIN); b < Math.round(c.end / BIN); b++) values.set(b, 1);
    return match(values, cues, TEXT);
  }

  // European discs and TV show films at 25 pictures a second instead of 23.976, so their
  // subtitles run 4% faster. Each subtitle is tried at its own speed and at the other two.
  const RATES = [1, 24000 / 1001 / 25, 25 / (24000 / 1001)];
  const entriesOf = (cues, index) => RATES.map((rate) => ({
    index, rate, cues: rate === 1 ? cues : cues.map((c) => ({ ...c, start: c.start * rate, end: c.end * rate }))
  }));

  /** The entry that fits best, if any surely does. The one on screen stays unless another is clearly better. */
  function pick(entries, compare) {
    const sure = entries.map((e) => ({ index: e.index, rate: e.rate, ...compare(e.cues) })).filter((m) => m.sure).sort((a, b) => b.fit - a.fit);
    if (!sure.length) return null;
    const near = sure.filter((m) => m.fit >= sure[0].fit - 0.03);
    return near.sort((a, b) => a.index - b.index || Number(b.rate === 1) - Number(a.rate === 1))[0];
  }

  /** Collects loudness readings and decides when there is enough to be sure. */
  function collector(entries) {
    const sums = new Map();
    let recent = [];
    let judged = 0;
    let same = [];
    return {
      get heard() { return sums.size * BIN; },
      add(time, level) {
        const before = recent.at(-1);
        if (before && (time <= before.time || time - before.time > 0.3)) recent = []; // a jump or a pause
        recent.push({ time, level: Math.max(level, QUIET) });
        if (recent.length > 10) recent.shift();
        if (recent.length < 10) return;
        const mean = recent.reduce((a, r) => a + r.level, 0) / 10;
        const change = Math.min(12, Math.sqrt(recent.reduce((a, r) => a + (r.level - mean) ** 2, 0) / 10));
        const bin = Math.round((recent[0].time + time) / 2 / BIN);
        const old = sums.get(bin);
        sums.set(bin, old === undefined ? change : (old + change) / 2);
      },
      /** { index, rate, offset }, or null while unsure. It has to come out the same three times. */
      judge() {
        if (sums.size < 400 || sums.size - judged < 50) return null;
        judged = sums.size;
        const m = pick(entries, (cues) => match(sums, cues));
        if (m && same.length && (m.index !== same[0].index || m.rate !== same[0].rate)) same = [];
        same = m ? [...same, m].slice(-3) : [];
        const offsets = same.map((x) => x.offset);
        return same.length === 3 && Math.max(...offsets) - Math.min(...offsets) <= 0.3 ? m : null;
      }
    };
  }

  /**
   * Listens while the video plays. finish(state, match) is called once. askOthers() is called when
   * the subtitles do not seem to fit. Answer it with status.add([cues, ...]), also when there are
   * none. match.index is 0 for the first subtitles, 1 for the first of the others, and so on.
   */
  function listen(video, cues, references, finish, askOthers = null, soon = false) {
    const status = { state: 'listening', heard: 0 };
    let context;
    let stream;
    let timer;
    let loudest = QUIET;
    const stop = () => {
      clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
      context?.close().catch(() => {});
      context = stream = null;
    };
    const end = (state, found) => { stop(); status.state = state; finish(state, found); };
    status.stop = () => { stop(); if (status.state === 'listening') status.state = 'stopped'; };

    const entries = entriesOf(cues, 0);
    const readOwn = (list) => {
      for (const reference of references) {
        const m = pick(list, (c) => matchText(reference, c));
        if (m) return m;
      }
      return null;
    };
    const own = readOwn(entries);
    if (own) { end('done', own); return status; }

    let asked = !askOthers;
    let waiting = false; // for the others, which the site's own subtitles can judge without any sound
    const ask = () => {
      asked = true;
      waiting = references.length > 0;
      setTimeout(() => { if (status.state === 'listening') askOthers(); });
      setTimeout(() => { waiting = false; }, 45000);
    };
    status.add = (others) => {
      waiting = false;
      if (status.state !== 'listening') return;
      const more = others.flatMap((c, i) => entriesOf(c, i + 1));
      entries.push(...more);
      const m = readOwn(more);
      if (m) end('done', m);
    };

    const ears = collector(entries);
    let analyser;
    let samples;
    const connect = () => {
      stream = video.captureStream();
      stream.getVideoTracks().forEach((t) => t.stop());
      if (!stream.getAudioTracks().length) { stream = null; return; }
      context ||= new AudioContext({ latencyHint: 'playback' });
      const low = new BiquadFilterNode(context, { type: 'highpass', frequency: 300 });
      const high = new BiquadFilterNode(context, { type: 'lowpass', frequency: 3400 });
      analyser = new AnalyserNode(context, { fftSize: 2048 });
      samples = new Float32Array(analyser.fftSize);
      context.createMediaStreamSource(stream).connect(low).connect(high).connect(analyser);
    };
    let playing = 0;
    const tick = () => {
      if (!chrome.runtime?.id || !video.isConnected) return status.stop();
      if (video.paused || video.seeking || video.readyState < 3) return;
      playing += 0.05;
      if (!asked && (references.length || ears.heard >= (soon ? 5 : TRY_OTHERS))) ask();
      if (waiting) return;
      try {
        if (!stream || stream.getAudioTracks().every((t) => t.readyState === 'ended')) connect();
      } catch { return end('blocked'); } // protected video, or a file this page may not read
      if (!stream) return playing > 10 ? end('silent') : undefined;
      if (context.state !== 'running') { context.resume().catch(() => {}); return playing > 10 ? end('silent') : undefined; }
      analyser.getFloatTimeDomainData(samples);
      let power = 0;
      for (const x of samples) power += x * x;
      const level = 10 * Math.log10(power / samples.length + 1e-10);
      loudest = Math.max(loudest, level);
      if (loudest <= QUIET) return playing > 20 ? end('silent') : undefined;
      ears.add(video.currentTime, level);
      status.heard = ears.heard;
      const found = ears.judge();
      if (found) end('done', found);
      else if (ears.heard >= ENOUGH) end('unsure');
    };
    timer = setInterval(tick, 50);
    return status;
  }

  return { match, matchText, collector, entriesOf, listen };
})();
