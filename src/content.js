// Runs in every frame. Reports what is playing, and adds subtitles to the <video>
// element's own text tracks so the browser draws them as part of the player.
(() => {
  if (window.__superSubs) return;
  window.__superSubs = true;

  const state = new WeakMap(); // video -> { track, tracks, silenced, cues, offset, id, language, src, duration }

  const appearance = superSubsAppearance({
    // With a video: its subtitles if they are showing. Without: every video that has some.
    shown: (video) => {
      if (video) return state.get(video)?.cues.length ? state.get(video) : null;
      return [...live].filter((v) => v.isConnected && state.get(v).cues.length && state.get(v).track.mode === 'showing')
        .map((v) => ({ video: v, s: state.get(v) }));
    },
    onMoved: (position) => {
      if (chrome.runtime?.id) chrome.runtime.sendMessage({ type: 'moved', position }).catch(() => {});
    }
  });
  const shade = superSubsShade();
  let wants = {}; // what the settings allow on this page, from the background
  const live = new Set(); // videos SuperSubs has added subtitles to

  function findVideos(root = document, out = []) {
    for (const el of root.querySelectorAll('*')) {
      if (el instanceof HTMLVideoElement) out.push(el);
      // Chrome throws here for anything but HTML elements, such as an icon's <svg>.
      // Firefox has it on the element itself.
      const shadow = el instanceof HTMLElement && (chrome.dom?.openOrClosedShadowRoot?.(el) || el.openOrClosedShadowRoot);
      if (shadow) findVideos(shadow, out);
    }
    return out;
  }

  function weight(video) {
    const box = video.getBoundingClientRect();
    const area = Math.max(1, box.width * box.height);
    return area * (video.paused ? 1 : 4) * (video.duration > 600 ? 4 : 1) * (video.readyState ? 2 : 1);
  }

  const mainVideo = () => findVideos().sort((a, b) => weight(b) - weight(a))[0] || null;

  const text = (selector, attribute) => {
    const el = document.querySelector(selector);
    return ((attribute ? el?.getAttribute(attribute) : el?.textContent) || '').trim().slice(0, 300);
  };
  const number = (v) => (Number.isFinite(parseInt(v, 10)) ? parseInt(v, 10) : null);
  const first = (v) => (Array.isArray(v) ? v[0] : v);

  function readJsonLd() {
    const nodes = [];
    const walk = (n) => {
      if (Array.isArray(n)) n.forEach(walk);
      else if (n && typeof n === 'object') { nodes.push(n); if (n['@graph']) walk(n['@graph']); }
    };
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
      try { walk(JSON.parse(s.textContent)); } catch { /* broken metadata is common */ }
    }
    const is = (n, type) => [].concat(n['@type'] || []).includes(type);
    const imdb = (n) => /tt\d{7,}/.exec(JSON.stringify(n?.sameAs || ''))?.[0] || null;
    const ep = nodes.find((n) => is(n, 'TVEpisode') && (n.partOfSeries || n.partOfTVSeries));
    if (ep) {
      const series = first(ep.partOfSeries || ep.partOfTVSeries);
      return {
        title: String(series?.name || ''), imdbId: imdb(series),
        season: number(first(ep.partOfSeason)?.seasonNumber), episode: number(ep.episodeNumber)
      };
    }
    const movie = nodes.find((n) => is(n, 'Movie')) || nodes.find((n) => is(n, 'TVSeries'));
    if (!movie) return null;
    return { title: String(movie.name || ''), imdbId: imdb(movie), year: number(movie.datePublished || movie.dateCreated) };
  }

  function readPage() {
    const jsonLd = readJsonLd();
    const inUrl = /tt\d{7,}/.exec(location.href)?.[0];
    const links = new Set([...document.querySelectorAll('a[href*="imdb.com/title/tt"]')]
      .map((a) => /tt\d{7,}/.exec(a.href)?.[0]).filter(Boolean));
    return {
      host: location.hostname,
      documentTitle: document.title.slice(0, 300),
      ogTitle: text('meta[property="og:title"]', 'content'),
      mediaTitle: navigator.mediaSession?.metadata?.title || '',
      heading: text('h1'),
      jsonLd,
      // Several different links means a list of titles, so none can be trusted.
      imdbId: inUrl || jsonLd?.imdbId || (links.size === 1 ? [...links][0] : null)
    };
  }

  function applied(video) {
    const s = state.get(video);
    return s?.cues.length ? { id: s.id, language: s.language, offset: s.offset, rate: s.rate, timing: s.timing } : null;
  }

  function describe() {
    const video = mainVideo();
    return {
      page: readPage(),
      video: video && { src: video.currentSrc || video.src || '', duration: lengthOf(video), weight: weight(video), applied: applied(video), boost: superSubsBoost.get(video), sound: superSubsBoost.status(video) }
    };
  }

  // OpenSubtitles' file fingerprint: size plus the 64-bit sums of the first and last 64 KB.
  // It only works when the page plays a plain file that this page is allowed to read.
  async function movieHash() {
    const src = mainVideo()?.currentSrc || '';
    if (!/^https?:/.test(src) || /\.(?:m3u8|mpd)(?:$|\?)/i.test(src)) return null;
    const CHUNK = 65536;
    const part = async (range) => {
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), 4000);
      try {
        const r = await fetch(src, { headers: { Range: `bytes=${range}` }, signal: abort.signal });
        if (r.status !== 206) { abort.abort(); return null; }
        const size = Number(/\/(\d+)$/.exec(r.headers.get('Content-Range') || '')?.[1]);
        return { size, data: new DataView(await r.arrayBuffer()) };
      } finally { clearTimeout(timer); }
    };
    try {
      const head = await part(`0-${CHUNK - 1}`);
      if (!head?.size || head.size < CHUNK * 2) return null;
      const tail = await part(`${head.size - CHUNK}-${head.size - 1}`);
      if (head.data.byteLength !== CHUNK || tail?.data.byteLength !== CHUNK) return null;
      let sum = BigInt(head.size);
      for (const { data } of [head, tail]) {
        for (let i = 0; i < CHUNK; i += 8) sum += data.getBigUint64(i, true);
      }
      return BigInt.asUintN(64, sum).toString(16).padStart(16, '0');
    } catch { return null; }
  }

  function draw(s, video) {
    s.top = new Set();
    for (const cue of [...(s.track.cues || [])]) s.track.removeCue(cue);
    for (const c of s.cues) {
      const end = c.end * s.rate + s.offset;
      if (end <= 0) continue;
      const cue = new VTTCue(Math.max(0, c.start * s.rate + s.offset), end, c.text);
      if (c.top) s.top.add(cue);
      s.track.addCue(cue);
    }
    if (s.cues.length) appearance.update(video, s);
    else { appearance.clear(video); shade.restore(video); }
  }

  /** Check the delay. s.timing tells the menu how it is going. */
  function checkTiming(video, s, byHand, soon = false) {
    s.listener?.stop();
    const own = Object.values(s.tracks);
    const references = [...video.textTracks]
      .filter((t) => !own.includes(t) && /^(?:subtitles|captions)$/.test(t.kind) && t.cues?.length)
      .map((t) => [...t.cues].map((c) => ({ start: c.startTime, end: c.endTime, text: c.text || '' })));
    s.timing = { state: 'listening', byHand, tries: Boolean(s.swap) };
    let others = [];
    const askOthers = async () => {
      const mine = s.listener;
      const answer = await chrome.runtime.sendMessage({ type: 'others', id: s.id, duration: lengthOf(video) }).catch(() => null);
      if (s.listener !== mine || mine.state !== 'listening') return;
      others = answer?.list || [];
      s.timing.others = others.length;
      mine.add(others.map((o) => o.cues));
    };
    const mine = superSubsSync.listen(video, s.cues, references, (state, found) => {
      const from = s.offset;
      const fromRate = s.rate;
      const other = others[found?.index - 1];
      if (other) {
        Object.assign(s, { cues: other.cues, id: other.id, key: other.key, offset: found.offset, rate: found.rate, swap: false });
        s.timing = { state, byHand, swapped: true };
        draw(s, video);
        chrome.runtime.sendMessage({ type: 'fitted', id: s.id }).catch(() => {});
      } else {
        // A few tenths is within the error of the check, so leave good timing alone.
        const moved = state === 'done' && (Math.abs(found.offset - from) >= 0.4 || found.rate !== s.rate);
        s.timing = { state, byHand, moved, from, fromRate, others: others.length };
        if (moved) { s.offset = found.offset; s.rate = found.rate; draw(s, video); }
      }
      if (state === 'done') keepTiming(video, s);
    }, s.swap ? askOthers : null, soon);
    s.listener = mine;
  }
  const lengthOf = (video) => (Number.isFinite(video.duration) ? Math.round(video.duration) : 0);

  /** The delay is right now. Remember it for this subtitle and this length of video. */
  function keepTiming(video, s, hand = false) {
    if (chrome.runtime?.id) chrome.runtime.sendMessage({ type: 'timed', key: s.key, duration: lengthOf(video), offset: s.offset, rate: s.rate, hand }).catch(() => {});
  }
  /**
   * The delay from last time. The length of a stream can change a little from one load to the next,
   * or not be known yet, so a near match is used as well. sure: there is no need to check it again.
   */
  function timingFrom(timings, video) {
    const length = lengthOf(video);
    const away = (t) => (length ? Math.abs(t.duration - length) : 0);
    const [nearest] = [...timings].sort((a, b) => away(a) - away(b));
    if (!nearest || away(nearest) > 15) return null;
    return { offset: nearest.offset, rate: nearest.rate || 1, sure: nearest.hand || (length > 0 && away(nearest) < 2) };
  }
  function stopTiming(s) {
    s.listener?.stop();
    s.listener = s.timing = null;
  }

  function show(message) {
    const video = mainVideo();
    if (!video) return { ok: false };
    let s = state.get(video);
    if (!s) {
      s = { tracks: {}, silenced: [] };
      state.set(video, s);
      live.add(video);
      video.addEventListener('loadedmetadata', () => followSource(video));
    }
    // A track's language is fixed and tracks cannot be removed, so keep one for each language.
    stopTiming(s);
    if (s.track) { s.cues = []; draw(s, video); s.track.mode = 'disabled'; }
    if (!s.tracks[message.language]) {
      s.tracks[message.language] = video.addTextTrack('subtitles', message.label, message.language);
      // Before the page hears of the new track, so that its player leaves it alone. See shield.js.
      video.dispatchEvent(new CustomEvent('super-subs-track', { composed: true }));
    }
    s.track = s.tracks[message.language];
    s.track.mode = 'hidden'; // cues are only readable while a track is not disabled
    const before = timingFrom(message.timings, video);
    Object.assign(s, {
      cues: message.cues, offset: before?.offset || 0, rate: before?.rate || 1, swap: message.swap, key: message.key, id: message.id, language: message.language,
      src: video.currentSrc, duration: video.duration, style: message.style, position: message.position
    });
    draw(s, video);
    for (const t of video.textTracks) {
      if (t !== s.track && t.mode === 'showing') { t.mode = 'hidden'; s.silenced.push(t); }
    }
    s.track.mode = 'showing';
    s.autoTiming = message.autoTiming;
    if (before && (before.sure || !s.autoTiming)) s.timing = { state: 'saved' };
    else if (s.autoTiming) checkTiming(video, s, false);
    return { ok: true, applied: applied(video) };
  }

  // The same player often loads an advert or the next episode. Hide the subtitles
  // while something else plays, and bring them back when the original returns.
  function followSource(video) {
    const s = state.get(video);
    if (!s?.cues.length) return;
    const same = video.currentSrc === s.src || !Number.isFinite(s.duration) || Math.abs(video.duration - s.duration) < 2;
    s.track.mode = same ? 'showing' : 'hidden';
    if (!same && s.timing?.state === 'listening') { stopTiming(s); s.resumeTiming = true; }
    else if (same && s.resumeTiming) { s.resumeTiming = false; checkTiming(video, s, false); }
  }

  function change(fn) {
    const video = findVideos().find((v) => state.get(v)?.cues.length);
    if (!video) return { ok: false, error: 'No SuperSubs subtitles are showing.' };
    fn(state.get(video), video);
    const { listener, timing } = state.get(video);
    if (timing?.state === 'listening') timing.heard = Math.round(listener.heard);
    return { ok: true, applied: applied(video) };
  }

  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    switch (message?.type) {
      case 'describe': reply(describe()); break;
      case 'idle': reply({ idle: document.hasFocus() && !isTyping(document.activeElement) && !/^i?frame$/i.test(document.activeElement?.localName || '') }); break;
      case 'giveFocus': {
        // The page around a player may hand it the keyboard, also where the player may not take it.
        const frames = [...document.querySelectorAll('iframe')].map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => r.width >= 300 && r.height >= 160);
        const frame = frames.find(({ el }) => el.src === message.url) || frames.sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height)[0];
        if (frame && playerButton.mayTakeFocus()) frame.el.focus({ preventScroll: true });
        reply({});
        break;
      }
      case 'hash': movieHash().then(reply); return true;
      case 'show': reply(show(message)); break;
      case 'offset': reply(change((s, video) => {
        stopTiming(s); // the user's own choice wins
        s.offset = message.offset;
        if (message.rate) s.rate = message.rate;
        s.timing = { state: 'kept' };
        draw(s, video);
        keepTiming(video, s, true);
      })); break;
      case 'timing': reply(change((s, video) => { if (message.start) { s.swap ||= message.swap; checkTiming(video, s, true, message.swap); } })); break;
      case 'style': reply(change((s, video) => {
        s.style = message.style;
        s.position = message.position;
        appearance.update(video, s);
      })); break;
      case 'volume': {
        const video = mainVideo();
        if (!video) { reply({ ok: false, error: 'There is no video on this page.' }); break; }
        superSubsBoost.set(video, message.boost)
          .then((boost) => reply({ ok: true, boost }), (e) => reply({ ok: false, error: e.message }));
        return true;
      }
      case 'reopen': {
        const video = mainVideo();
        if (!video) { reply({ ok: false, error: 'There is no video on this page.' }); break; }
        superSubsBoost.reopen(video).then(() => reply({ ok: true }), (e) => reply({ ok: false, error: e.message }));
        return true;
      }
      case 'remove': reply(change((s, video) => {
        stopTiming(s);
        s.cues = [];
        draw(s, video);
        s.track.mode = 'disabled';
        for (const t of s.silenced.splice(0)) t.mode = 'showing';
      })); break;
    }
  });

  const playerButton = superSubsButton({ mainVideo });

  // Some players stop for good at a tiny hole in what was loaded, or although the next part is
  // already there. Step over it once the video has been stuck for a while.
  const smooth = new WeakSet();
  function unstick(video) {
    const at = video.currentTime;
    setTimeout(() => {
      if (!chrome.runtime?.id || video.paused || video.seeking || video.readyState > 2 || video.currentTime !== at) return;
      for (let i = 0; i < video.buffered.length; i++) {
        const start = video.buffered.start(i);
        if (start > at && start - at <= 1) { video.currentTime = start + 0.05; return; }
        if (start <= at && video.buffered.end(i) - at > 2) { video.currentTime = at + 0.1; return; }
      }
    }, 3000);
  }
  document.addEventListener('waiting', (e) => { if (smooth.has(e.target)) unstick(e.target); }, true);

  const isTyping = (el) => Boolean(el) && (el.isContentEditable || el.matches('input, textarea, select, [role=textbox]'));

  /** With the mouse over the player, its keys should work without clicking it first. */
  async function attend(video) {
    if (!wants.anyLayout || playerButton.isOpen()) return;
    if (!document.hasFocus()) {
      if (window === top) return; // another window, or a frame that has the keyboard
      const answer = await chrome.runtime.sendMessage({ type: 'mayFocus' }).catch(() => null);
      if (!answer?.free) return;
      if (!document.hasFocus() && playerButton.mayTakeFocus()) window.focus();
    }
    const now = document.activeElement;
    if (!now || now === document.body || now === document.documentElement) playerButton.focusPlayer(video);
  }

  let hovered = 0;
  document.addEventListener('mousemove', (e) => {
    if (!e.isTrusted || Date.now() - hovered < 400 || !chrome.runtime?.id) return;
    hovered = Date.now();
    const video = mainVideo();
    if (!video || video.readyState === 0) return;
    const v = video.getBoundingClientRect();
    if (v.width < 300 || e.clientX < v.left || e.clientX > v.right || e.clientY < v.top || e.clientY > v.bottom) return;
    attend(video);
    if (!wants.keepBright || !applied(video)) return;
    // Now, and again once the controls have faded in.
    shade.lighten(video);
    setTimeout(() => { if (applied(video)) shade.lighten(video); }, 300);
  }, { capture: true, passive: true });

  // Media events do not bubble, but they can be captured.
  const reported = new WeakMap();
  const started = (video) => {
    if (!chrome.runtime?.id) return; // the extension was reloaded after this page opened
    if (!(video instanceof HTMLVideoElement) || !Number.isFinite(video.duration)) return;
    const key = `${video.currentSrc}|${Math.round(video.duration)}|${document.title}`;
    if (reported.get(video) === key) return;
    reported.set(video, key);
    playerButton.found(0);
    playerButton.refresh();
    chrome.runtime.sendMessage({ type: 'videoStarted', duration: video.duration })
      .then((answer) => { if (answer?.count && reported.get(video) === key) playerButton.found(answer.count); })
      .catch(() => {});
  };
  const helped = new WeakMap(); // video -> the source it was last helped with
  function help(video) {
    if (!chrome.runtime?.id || !(video instanceof HTMLVideoElement) || helped.get(video) === video.currentSrc) return;
    helped.set(video, video.currentSrc);
    chrome.runtime.sendMessage({ type: 'playback' }).then((answer) => {
      wants = answer || {};
      // See keys.js and buffer.js.
      video.dispatchEvent(new CustomEvent('super-subs-keys', { composed: true, detail: answer?.anyLayout ? 'on' : 'off' }));
      if (!answer?.smooth) return smooth.delete(video);
      smooth.add(video);
      video.dispatchEvent(new CustomEvent('super-subs-buffer', { composed: true }));
    }).catch(() => {});
  }
  for (const type of ['loadedmetadata', 'playing']) document.addEventListener(type, (e) => help(e.target), true);
  document.addEventListener('playing', (e) => started(e.target), true);
  for (const v of document.querySelectorAll('video')) {
    if (v.readyState) help(v);
    if (!v.paused) started(v);
  }
})();
