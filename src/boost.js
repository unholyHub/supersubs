// Makes a quiet video louder than 100%. Loaded before content.js, which uses superSubsBoost.
globalThis.superSubsBoost = (() => {
  const routes = new WeakMap(); // video -> its sound on the way to the speakers

  async function route(video) {
    // Once routed, a video's sound cannot be handed back, and Chrome mutes what this page may
    // not read. So find out first whether it would stay audible.
    if (video.mediaKeys) throw new Error('This video is copy protected, so its volume cannot be boosted.');
    try { video.captureStream().getTracks().forEach((t) => t.stop()); } catch {
      throw new Error('This site does not let SuperSubs change the sound of the video.');
    }
    const context = new AudioContext();
    await Promise.race([context.resume(), new Promise((done) => setTimeout(done, 1500))]);
    if (context.state !== 'running') {
      context.close();
      throw new Error('Click the video once, then try the volume boost again.');
    }
    let source;
    try { source = context.createMediaElementSource(video); } catch {
      context.close();
      throw new Error('The site already controls the sound of this video, so it cannot be boosted.');
    }
    const gain = new GainNode(context);
    // Holds back peaks, which would crackle otherwise. It adds a fifth of its own, hence the 0.82 below.
    const limiter = new DynamicsCompressorNode(context, { threshold: -3, knee: 0, ratio: 20, attack: 0.002, release: 0.15 });
    gain.connect(limiter).connect(context.destination);
    context.addEventListener('statechange', () => { if (context.state === 'suspended') context.resume().catch(() => {}); });
    const made = { context, source, gain, boost: 1 };
    source.connect(context.destination);
    routes.set(video, made);
    return made;
  }

  async function set(video, value) {
    const boost = Math.max(1, Math.min(4, Number(value) || 1));
    if (boost === 1 && !routes.has(video)) return 1;
    const r = routes.get(video) || await route(video);
    if ((boost > 1) !== (r.boost > 1)) {
      r.source.disconnect();
      r.source.connect(boost > 1 ? r.gain : r.context.destination);
    }
    r.gain.gain.setTargetAtTime(boost * 0.82, r.context.currentTime, 0.03);
    r.boost = boost;
    return boost;
  }

  /** 'ok', 'protected', or 'server': the file comes from a server that does not share it with this page. */
  function status(video) {
    if (video.mediaKeys) return 'protected';
    if (!/^https?:/.test(video.currentSrc) || video.readyState < 2) return 'ok';
    const canvas = new OffscreenCanvas(1, 1).getContext('2d');
    try { canvas.drawImage(video, 0, 0, 1, 1); canvas.getImageData(0, 0, 1, 1); return 'ok'; } catch { return 'server'; }
  }

  // The player must not take the short reload below for an error or for a new video.
  const HIDDEN = ['abort', 'emptied', 'error', 'loadstart', 'durationchange', 'loadedmetadata', 'pause'];
  const reopening = new WeakSet();
  for (const type of HIDDEN) {
    addEventListener(type, (e) => { if (e.isTrusted && reopening.has(e.target)) e.stopImmediatePropagation(); }, true);
  }

  function load(video, at, play, rate) {
    return new Promise((done, fail) => {
      const end = (error) => { clearInterval(check); clearTimeout(late); if (error) fail(error); else done(); };
      const check = setInterval(() => {
        if (video.error || video.networkState === 3) return end(new Error('refused'));
        if (!video.readyState) return;
        video.currentTime = at;
        video.playbackRate = rate;
        if (play) video.play().catch(() => {});
        end();
      }, 50);
      const late = setTimeout(() => end(new Error('late')), 12000);
      video.load();
    });
  }

  /** Loads the file again at the same spot, now that background.js has Chrome treat it as shared. */
  async function reopen(video) {
    const before = video.getAttribute('crossorigin');
    const was = [video.currentTime, !video.paused, video.playbackRate];
    reopening.add(video);
    try {
      video.crossOrigin = 'anonymous';
      await load(video, ...was);
      opened.set(video, hostOf(video));
    } catch {
      if (before === null) video.removeAttribute('crossorigin'); else video.setAttribute('crossorigin', before);
      await load(video, ...was).catch(() => {});
      throw new Error('The server of this video refuses it, so the volume cannot be boosted here.');
    } finally {
      setTimeout(() => reopening.delete(video), 300);
    }
  }

  // The next episode may come from yet another server, which would not play like this. Play it as
  // the site meant, then ask for the same once more. Without permission it stays silent till then.
  const opened = new WeakMap(); // video -> the server it was opened from
  const hostOf = (video) => new URL(video.currentSrc).host;
  addEventListener('error', (e) => {
    const video = e.target;
    if (!opened.has(video) || reopening.has(video) || !video.currentSrc.startsWith('http') || hostOf(video) === opened.get(video)) return;
    e.stopImmediatePropagation();
    opened.delete(video);
    video.removeAttribute('crossorigin');
    video.addEventListener('loadeddata', () => chrome.runtime.sendMessage({ type: 'soundMoved' }).catch(() => {}), { once: true });
    video.load();
    video.play().catch(() => {});
  }, true);

  return { set, status, reopen, get: (video) => routes.get(video)?.boost || 1 };
})();
