// The looper. The call always arrives late, so loops never go through it: everyone's app plays its own copy,
// lined up with a beat the server keeps. Times are in server milliseconds unless they say "ctx" (the audio clock, in seconds).
const AHEAD = 2500, RATE = 48_000, BEATS = 4;
const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
export const barOf = bpm => 60_000 * BEATS / bpm;
const wait = ms => new Promise(r => setTimeout(r, ms));

export function makeLoops({ say, changed, prefs, call, moved }) {
  let ctx, master, timer, state = null, preview = null;
  const tracks = new Map(), files = new Map();
  const loops = { get state() { return state; }, get on() { return !!state; } };

  // ---------- Two clocks ----------
  let skew = Date.now() - performance.now(), synced = false, pings = [];
  loops.now = () => performance.now() + skew;
  loops.ask = async () => { pings = []; for (let i = 0; i < 6; i++) { say({ t: 'clock', sent: performance.now() }); await wait(80); } };
  loops.clock = m => {
    const got = performance.now(); pings.push({ took: got - m.sent, skew: m.now - (m.sent + got) / 2 });
    const best = pings.reduce((a, b) => b.took < a.took ? b : a).skew, moved = Math.abs(best - skew); skew = best;
    if (!synced || moved > 25) { synced = true; restart(); }
  };
  // What is heard now left the audio clock a little while ago. Measured often, and the middle value is used, because single readings wobble.
  let gaps = [];
  function listen() {
    const rough = (ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0)) * 1000 - performance.now(), t = ctx.getOutputTimestamp?.();
    const exact = t?.performanceTime > 0 ? t.contextTime * 1000 - t.performanceTime : NaN, gap = Math.abs(exact - rough) < 400 ? exact : rough;
    if (gaps.length && Math.abs(gap - middle()) > 60) { gaps = [gap]; restart(); return; }
    gaps.push(gap); if (gaps.length > 25) gaps.shift();
  }
  const middle = () => [...gaps].sort((a, b) => a - b)[gaps.length >> 1];
  const toCtx = t => (t - skew + middle()) / 1000;
  const fromCtx = s => s * 1000 - middle() + skew;

  async function wake() {
    if (!ctx) {
      ctx = new AudioContext({ sampleRate: RATE, latencyHint: prefs.steady ? 'interactive' : 0 }); master = ctx.createGain(); master.connect(ctx.destination); loops.level(); gaps = [];
    }
    if (ctx.state !== 'running') { gaps = []; await Promise.race([ctx.resume(), wait(1500)]); }
    if (!gaps.length) listen();
    timer ||= setInterval(tick, 200);
  }
  loops.level = () => { if (!master) return; master.gain.value = call.deaf ? 0 : prefs.loops ?? .7; if (ctx.setSinkId && (ctx.sinkId || '') !== (prefs.speaker || '')) ctx.setSinkId(prefs.speaker || '').catch(() => {}); };

  // ---------- Playing ----------
  function sound(p) {
    if (p.buffer) return p.buffer;
    if (!files.has(p.file)) {
      files.set(p.file, null);
      fetch('/files/' + p.file).then(r => { if (!r.ok) throw new Error('missing'); return r.arrayBuffer(); }).then(b => ctx.decodeAudioData(b)).then(b => { files.set(p.file, b); tick(); changed(); })
        .catch(e => { console.warn('Could not load a pad', e); setTimeout(() => files.delete(p.file), 3000); });
    }
    return files.get(p.file);
  }
  loops.sound = p => p.buffer || files.get(p.file);
  const track = p => { let t = tracks.get(p.id); if (!t) { t = { gain: ctx.createGain(), voices: new Set(), next: 0 }; t.gain.gain.value = p.volume; t.gain.connect(master); tracks.set(p.id, t); } return t; };
  function cut(t, when) {   // stops what is playing at that moment, and drops what had not started
    for (const v of t.voices) {
      if (v.from >= when - 1) { v.src.stop(); v.src.disconnect(); t.voices.delete(v); } else if (v.to > when) end(v, when);
    }
  }
  function end(v, when) { const s = Math.max(ctx.currentTime + .006, toCtx(when)); v.to = when; v.edge.gain.cancelScheduledValues(ctx.currentTime); v.edge.gain.setValueAtTime(1, s - .005); v.edge.gain.linearRampToValueAtTime(0, s); v.src.stop(s + .001); }
  function play(t, buffer, from, into, to, speed = 1) {
    const src = ctx.createBufferSource(), edge = ctx.createGain(), a = Math.max(ctx.currentTime, toCtx(from)), b = toCtx(to), v = { src, edge, from, to };
    src.buffer = buffer; src.playbackRate.value = speed; src.connect(edge).connect(t.gain);
    edge.gain.setValueAtTime(0, a); edge.gain.linearRampToValueAtTime(1, a + (into ? .006 : .001)); edge.gain.setValueAtTime(1, Math.max(a + .007, b - .004)); edge.gain.linearRampToValueAtTime(0, Math.max(a + .008, b));
    src.start(a, into / 1000 * speed); src.stop(b + .002); src.onended = () => { t.voices.delete(v); edge.disconnect(); }; t.voices.add(v);
  }
  function tick() {
    if (!ctx || ctx.state !== 'running' || !state && !preview) return;
    listen(); const soon = loops.now() + 60;
    for (const p of [...state?.pads || [], preview].filter(Boolean)) {
      const buffer = sound(p); if (!p.live || !p.bars || !buffer) continue;
      const t = track(p), bpm = p.free ? p.bpm : state.bpm, start = p.start ?? state.start, long = p.bars * barOf(bpm);
      for (let at = Math.max(t.next, soon, p.at || 0), stop = soon + AHEAD; at < stop; at = t.next) {
        const n = Math.floor((at - start) / long + 1e-6), into = at - start - n * long;
        play(t, buffer, at, into < 1 ? 0 : into, start + (n + 1) * long, bpm / p.bpm); t.next = start + (n + 1) * long;
      }
    }
  }
  function restart() { for (const t of tracks.values()) { if (ctx) cut(t, loops.now()); t.next = 0; } tick(); }

  loops.take = async m => {
    if (m.channel !== call.channel) return;
    const fresh = !state, shifted = fresh || state.bpm !== m.bpm || state.start !== m.start; state = m; if (fresh) loops.ask();
    await wake(); if (!state) return;
    const now = loops.now(), ids = new Set(state.pads.map(p => p.id));
    for (const [id, t] of tracks) if (id !== 'preview' && !ids.has(id)) { cut(t, now); tracks.delete(id); }
    for (const f of [...files.keys()]) if (!state.pads.some(p => p.file === f)) files.delete(f);
    for (const p of state.pads) {
      const t = track(p), same = [p.live, p.at, p.live && state.bpm, p.live && state.start].join(); t.gain.gain.setTargetAtTime(p.volume, ctx.currentTime, .02);
      if (t.same !== same) { t.same = same; const when = Math.max(now, p.at); cut(t, when); t.next = p.live ? when : 0; }
      sound(p);
    }
    tick(); if (shifted) moved(); changed();
  };
  loops.hit = m => {
    const p = state?.pads.find(x => x.id === m.id), b = p && sound(p); if (!b || !ctx) return;
    const t = track(p), from = Math.max(m.at, loops.now() + 10); cut(t, from); play(t, b, from, 0, from + b.duration * 1000 + 5); t.hit = { from, long: b.duration * 1000 }; changed();
  };
  loops.stop = () => { state = null; loops.preview(null); for (const t of tracks.values()) cut(t, loops.now()); tracks.clear(); files.clear(); clearInterval(timer); timer = null; ctx?.suspend(); };
  /** Whether anything is looping, and which beat it is on. */
  loops.beat = () => { if (!state) return null; const now = loops.now(), playing = state.pads.some(p => p.bars && (p.live && p.at <= now || !p.live && p.at > now)); return playing ? { beat: Math.floor(((now - state.start) / barOf(state.bpm) % 1 + 1) % 1 * BEATS) } : null; };
  loops.busy = () => !!state?.pads.some(p => p.bars && (p.live || p.at > loops.now()));
  /** How far through its loop a pad is, from 0 to 1, or null when it is silent. "waiting" means it starts or stops on the next bar. */
  loops.progress = p => {
    const now = loops.now(), hit = tracks.get(p.id)?.hit;
    if (!p.bars) return hit && now >= hit.from && now < hit.from + hit.long ? (now - hit.from) / hit.long : null;
    if (p.live ? now < p.at : now >= p.at) return null;
    const long = p.bars * barOf(state.bpm); return ((now - state.start) / long % 1 + 1) % 1;
  };
  loops.waiting = p => p.bars > 0 && p.at > loops.now();

  // ---------- Trying a recording before anyone else hears it ----------
  loops.preview = take => {
    const t = tracks.get('preview'); if (t) { cut(t, loops.now()); tracks.delete('preview'); } preview = null; if (!take || !ctx) return;
    if (!take.bars) { const v = track({ id: 'preview', volume: .8 }), from = loops.now() + 40; play(v, take.buffer, from, 0, from + take.buffer.duration * 1000 + 5); return; }
    const alone = !loops.busy(); preview = { id: 'preview', live: true, bars: take.bars, bpm: take.bpm, buffer: take.buffer, volume: .8, ...(alone && { free: true, start: loops.now() + 80 }) };
    track(preview).next = alone ? preview.start : 0; tick();
  };

  // ---------- Recording ----------
  // Any input will do: a microphone, a line in, an audio interface. Untouched, because noise removal would eat a beatbox or a guitar.
  // A chosen source is asked for exactly, so an unplugged one gives an error instead of quietly recording something else.
  const openSource = source => navigator.mediaDevices.getUserMedia({ audio: { deviceId: source ? { exact: source } : prefs.mic || undefined, channelCount: { ideal: 2 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  /** Shows how loud a source is, before recording. Returns a way to stop. An iPhone allows one microphone at a time, so not there. */
  loops.watch = (source, show, failed) => {
    let over = false, stream, src, timer; if (isIos) return () => {};
    (async () => {
      await wake(); stream = await openSource(source); if (over) return stream.getTracks().forEach(t => t.stop());
      const node = ctx.createAnalyser(), data = new Float32Array(node.fftSize); src = ctx.createMediaStreamSource(stream); src.connect(node); let now = 0;
      timer = setInterval(() => { node.getFloatTimeDomainData(data); const top = loudest(data); now = Math.max(top, now * .88); show(now, top >= .99); }, 50);
    })().catch(e => { if (!over) failed(e); });
    return () => { over = true; clearInterval(timer); src?.disconnect(); stream?.getTracks().forEach(t => t.stop()); };
  };
  let module;
  /** Chooses when a recording starts, and clicks four beats up to it (and through it, with "ticks"). */
  function countIn(bars, ticks, clicks, onBeat) {
    const bar = barOf(state?.bpm || 96), long = bars * bar; let start = loops.now() + 500 + bar;
    if (loops.busy()) start = state.start + Math.ceil((loops.now() + 300 + bar - state.start) / long) * long;   // so that bar one is bar one for everyone
    else if (onBeat && state) start = state.start + Math.ceil((start - state.start) / (bar / BEATS)) * bar / BEATS;   // arpeggios already follow this beat
    for (let i = -BEATS; i < (ticks ? bars * BEATS : 0); i++) clicks.push(click(start + i * bar / BEATS, i % BEATS === 0)); return start;
  }
  loops.count = (bars, ticks) => { const clicks = [], start = countIn(bars, ticks, clicks, true), bpm = state?.bpm || 96; return { start, bpm, beat: barOf(bpm) / BEATS, long: bars * barOf(bpm), cancel() { for (const o of clicks) try { o.stop(); } catch { /* already over */ } } }; };
  loops.desk = { wake, get out() { return master; }, get delay() { return ctx?.state === 'running' ? Math.max(ctx.baseLatency || 0, ctx.outputLatency || 0) * 1000 : null; }, module: () => (module ||= ctx.audioWorklet.addModule('/loop-worklet.js?v={{v}}').catch(e => { module = null; throw e; })), toCtx: t => toCtx(t), fromCtx: s => fromCtx(s), get ctx() { return ctx; } };   // the synth plays on the same clocks
  const click = (when, high) => { const o = ctx.createOscillator(), g = ctx.createGain(), s = Math.max(ctx.currentTime, toCtx(when)); o.frequency.value = high ? 1500 : 1000; g.gain.setValueAtTime(.35, s); g.gain.exponentialRampToValueAtTime(.001, s + .05); o.connect(g).connect(ctx.destination); o.start(s); o.stop(s + .06); return o; };
  /** Records bars on the beat after a count-in, or (bars 0) anything up to ten seconds until stopped. Returns { ready, stop, cancel }. */
  loops.record = ({ bars, ticks, tell, source }) => {
    let quit, finish, stream, node, src; const clicks = [], parts = [];
    const over = new Promise(r => { quit = () => r(null); }), done = new Promise(r => { finish = () => r(true); });
    const ready = (async () => {
      call.hush(true);
      try {
        await wake(); await loops.desk.module();
        const own = isIos && !source && call.micTrack();   // an iPhone's one microphone is already busy with the call
        stream = own ? new MediaStream([own.clone()]) : await openSource(source);
        stream.getTracks().forEach(t => { t.enabled = true; });
        node = new AudioWorkletNode(ctx, 'loop-recorder', { numberOfInputs: 1, numberOfOutputs: 1 }); node.port.onmessage = e => parts.push(e.data);
        src = ctx.createMediaStreamSource(stream); src.connect(node).connect(ctx.destination);   // it only outputs silence, but must be connected to run
        await wait(250); listen();
        const late = Math.max(0, ctx.currentTime - (performance.now() + middle()) / 1000) + (stream.getAudioTracks()[0].getSettings().latency || .01) + .01;   // speakers, then microphone
        const bpm = state?.bpm || 96, bar = barOf(bpm);
        if (!bars) {
          const from = ctx.currentTime; tell({ step: 'rec', from: loops.now(), long: 10_000 });
          if (await Promise.race([done, wait(10_000), over.then(() => 'quit')]) === 'quit') return null;
          await wait(120); return trim(gather(parts, from, ctx.currentTime), bpm);
        }
        const start = countIn(bars, ticks, clicks);
        tell({ step: 'count', start, beat: bar / BEATS, from: start, long: bars * bar });
        const from = toCtx(start) + late, long = bars * bar / 1000, spare = .3;
        const left = () => (from + long + spare + .1 - ctx.currentTime) * 1000;
        while (left() > 0) if (await Promise.race([wait(Math.min(left(), 200)), over.then(() => 'quit')]) === 'quit') return null;
        return { bars, bpm, spare, long, raw: gather(parts, from - spare, from + long + spare) };
      } finally {
        clicks.forEach(o => { try { o.stop(); } catch { /* already over */ } }); src?.disconnect(); node?.disconnect(); stream?.getTracks().forEach(t => t.stop()); call.hush(false);
      }
    })();
    return { ready, stop: finish, cancel: quit };
  };
  /** Copies a stretch of the audio clock out of the recorded pieces. */
  function gather(parts, from, to) {
    const first = Math.round(from * ctx.sampleRate), out = new Float32Array(Math.max(1, Math.round((to - from) * ctx.sampleRate)));
    for (const { at, mix } of parts) { const o = at - first; if (o >= out.length || o + mix.length <= 0) continue; if (o < 0) out.set(mix.subarray(-o, Math.min(mix.length, out.length - o))); else out.set(mix.subarray(0, out.length - o), o); }
    return out;
  }
  const loudest = a => { let m = 0; for (const x of a) m = Math.max(m, Math.abs(x)); return m; };
  function trim(raw, bpm) {
    const top = loudest(raw), limit = Math.max(.004, top * .06); let a = 0, b = raw.length - 1; while (a < b && Math.abs(raw[a]) < limit) a++; while (b > a && Math.abs(raw[b]) < limit) b--;
    a = Math.max(0, a - .01 * RATE); b = Math.min(raw.length, b + .08 * RATE); return { bars: 0, bpm, spare: 0, long: (b - a) / ctx.sampleRate, raw: raw.slice(a, b) };
  }
  /** Turns a recording into a pad-to-be: moved by the timing setting, and brought to a good level. */
  loops.finish = (take, nudge = 0) => {
    const rate = ctx.sampleRate, n = Math.max(1, Math.round(take.long * rate)), off = Math.round((take.spare + (take.bars ? nudge / 1000 : 0)) * rate), cutOut = new Float32Array(n); cutOut.set(take.raw.subarray(Math.max(0, off), Math.max(0, off) + n));
    const top = loudest(cutOut), up = top > 0 ? Math.min(12, .85 / top) : 1, fade = Math.min(n >> 1, 96); for (let i = 0; i < n; i++) cutOut[i] *= up; for (let i = 0; i < fade; i++) { cutOut[i] *= i / fade; cutOut[n - 1 - i] *= i / fade; }
    const buffer = ctx.createBuffer(1, n, rate); buffer.copyToChannel(cutOut, 0); return { bars: take.bars, bpm: take.bpm, buffer, quiet: top < .008 };
  };
  /** Makes a pad-to-be out of a sound from the soundboard. */
  loops.borrow = async src => {
    await wake(); const b = await ctx.decodeAudioData(await (await fetch(src, { referrerPolicy: 'no-referrer' })).arrayBuffer()), bpm = state?.bpm || 96, bar = barOf(bpm) / 1000, bars = b.duration <= bar * 1.02 ? 1 : b.duration <= bar * 2.04 ? 2 : 4, raw = new Float32Array(Math.round(bars * bar * RATE));
    for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < Math.min(d.length, raw.length); i++) raw[i] += d[i] / b.numberOfChannels; }
    return { bars, bpm, spare: 0, long: bars * bar, raw, borrowed: true };
  };

  // ---------- Saving ----------
  loops.wav = buffer => {
    const sides = buffer.numberOfChannels, n = buffer.length, v = new DataView(new ArrayBuffer(44 + n * sides * 2)), put = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    put(0, 'RIFF'); v.setUint32(4, 36 + n * sides * 2, true); put(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, sides, true); v.setUint32(24, buffer.sampleRate, true); v.setUint32(28, buffer.sampleRate * sides * 2, true); v.setUint16(32, sides * 2, true); v.setUint16(34, 16, true); put(36, 'data'); v.setUint32(40, n * sides * 2, true);
    for (let c = 0; c < sides; c++) { const d = buffer.getChannelData(c); for (let i = 0; i < n; i++) v.setInt16(44 + (i * sides + c) * 2, Math.max(-1, Math.min(1, d[i])) * 32767, true); }
    return new Blob([v], { type: 'audio/wav' });
  };
  /** Sixteen bars of what is playing now, as one file. */
  loops.mixdown = async () => {
    const on = state.pads.filter(p => p.bars && p.live && files.get(p.file)); if (!on.length) return null;
    const bar = barOf(state.bpm) / 1000, off = new OfflineAudioContext(1, Math.round(bar * 16 * RATE), RATE), all = off.createDynamicsCompressor(); all.threshold.value = -6; all.ratio.value = 12; all.connect(off.destination);
    for (const p of on) { const g = off.createGain(); g.gain.value = p.volume; g.connect(all); for (let i = 0; i < 16; i += p.bars) { const s = off.createBufferSource(); s.buffer = files.get(p.file); s.playbackRate.value = state.bpm / p.bpm; s.connect(g); s.start(i * bar); s.stop((i + p.bars) * bar); } }
    return loops.wav(await off.startRendering());
  };
  setInterval(() => { if (state && !document.hidden) loops.ask(); }, 30_000);
  document.addEventListener('visibilitychange', () => { if (state && !document.hidden) loops.ask(); });
  return loops;
}
