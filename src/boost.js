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

  return { set, get: (video) => routes.get(video)?.boost || 1 };
})();
