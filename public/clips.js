// Recording the call: everyone's voice, and if wanted the loops, synth and soundboard. It all stays on this device until it is saved.
const MOST = 300;   // seconds

export function makeClips({ loops, synth, mix, call, changed, full }) {
  let now = null; const clips = { last: null, MOST, get on() { return !!now; }, get seconds() { return now ? Math.min(MOST, now.ctx.currentTime - now.from) : 0; } };

  clips.start = async extras => {
    if (now || call.state !== 'on') return; await synth.wake(); await loops.desk.module(); if (now || call.state !== 'on') return;
    const ctx = loops.desk.ctx, bus = ctx.createGain(), node = new AudioWorkletNode(ctx, 'loop-recorder', { numberOfInputs: 1, numberOfOutputs: 1 }), rate = ctx.sampleRate, from = ctx.currentTime, first = Math.round(from * rate), blocks = [], voices = new Map(), it = { ctx, bus, node, from, first, rate, blocks, voices, extras, channel: call.channel };
    // A second at a time, so that a long recording doesn't ask for all its memory at once.
    node.port.onmessage = ({ data: { at, mix } }) => { for (let i = 0, o = at - first; i < mix.length; i++, o++) if (o >= 0) (blocks[o / rate | 0] ||= new Float32Array(rate))[o % rate] = mix[i]; };
    bus.connect(node).connect(ctx.destination);   // it only outputs silence, but must be connected to run
    if (extras) for (const out of [loops.desk.out, synth.out, mix.out]) out?.connect(bus);
    // People come, go, mute and change microphones while this runs.
    const follow = () => {
      const want = call.heard(); for (const [t, v] of voices) if (!want.some(w => w.track === t)) { v.src.disconnect(); voices.delete(t); }
      for (const { track, volume } of want) { let v = voices.get(track); if (!v) { v = { src: ctx.createMediaStreamSource(new MediaStream([track])), gain: ctx.createGain() }; v.src.connect(v.gain).connect(bus); voices.set(track, v); } v.gain.gain.value = volume; }
      if (clips.seconds >= MOST) full();
    };
    follow(); it.timer = setInterval(follow, 200); now = it; call.recording = true; call.report(); changed();
  };
  /** Ends it and hands over { data, rate, long, channel }. */
  clips.stop = async () => {
    const it = now; if (!it) return null; const long = Math.min(MOST, it.ctx.currentTime - it.from); now = null; clearInterval(it.timer); call.recording = false; call.report();
    for (const v of it.voices.values()) v.src.disconnect(); if (it.extras) for (const out of [loops.desk.out, synth.out, mix.out]) try { out?.disconnect(it.bus); } catch { /* already gone */ } changed();
    await new Promise(r => setTimeout(r, 80)); it.node.disconnect(); it.bus.disconnect();
    const data = new Float32Array(Math.max(1, Math.round(long * it.rate))); it.blocks.forEach((b, i) => { const o = i * it.rate; if (o < data.length) data.set(o + b.length > data.length ? b.subarray(0, data.length - o) : b, o); });
    let top = 0; for (let i = 0; i < data.length; i++) top = Math.max(top, Math.abs(data[i])); const up = top > .001 ? Math.min(6, .9 / top) : 1; for (let i = 0; i < data.length; i++) data[i] *= up;
    return clips.last = { data, rate: it.rate, long: data.length / it.rate, channel: it.channel, quiet: top < .004 };
  };
  const honks = new Set(); clips.hush = () => { for (const s of honks) s.stop(); };
  /** Soundboard sounds don't pass through here, so they are added on the side. */
  clips.honk = async src => { const it = now; if (!it?.extras) return; try { const b = await it.ctx.decodeAudioData(await (await fetch(src, { referrerPolicy: 'no-referrer' })).arrayBuffer()); if (now !== it) return; const s = it.ctx.createBufferSource(), g = it.ctx.createGain(); g.gain.value = .6; s.buffer = b; s.connect(g).connect(it.bus); s.start(); honks.add(s); s.onended = () => honks.delete(s); } catch (e) { console.warn('That sound is missing from the recording', e); } };
  /** A stretch of a clip, as a sound file, with its ends softened so they don't click. */
  clips.cut = (clip, a, b) => {
    const d = clip.data.slice(Math.round(a * clip.rate), Math.round(b * clip.rate)), soft = Math.min(d.length >> 1, 200); for (let i = 0; i < soft; i++) { d[i] *= i / soft; d[d.length - 1 - i] *= i / soft; }
    return loops.wav({ numberOfChannels: 1, length: d.length, sampleRate: clip.rate, getChannelData: () => d });
  };
  return clips;
}
