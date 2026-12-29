// The mixing deck. As with the loops, everyone's app plays the tracks itself, so they sound as good as the files do and stay in step.
// The server says where each deck is: "pos" seconds into the track at the moment "at", moving at "rate".
const RATE = 48_000;
/** Where a deck is at a moment, in seconds into its track. */
export function where(d, t) {
  if (!d.playing) return d.pos; let p = d.pos + Math.max(0, t - d.at) / 1000 * d.rate; if (d.loop && d.pos < d.loop.to && p >= d.loop.to) p = d.loop.from + (p - d.loop.from) % (d.loop.to - d.loop.from); return p;
}
const boost = v => v < .5 ? -40 * (1 - v * 2) ** 1.6 : (v - .5) * 12;   // decibels: gone at the bottom, a little louder at the top

export function makeMix({ loops, prefs, call, changed, failed }) {
  const desk = loops.desk; let ctx, master, all, state = null, tracks = []; const strips = {}, files = new Map();
  const mix = { get state() { return state; }, get tracks() { return tracks; }, get out() { return master; } };
  const track = d => tracks.find(t => t.id === d?.track);

  function strip() {
    const s = { in: ctx.createGain(), low: ctx.createBiquadFilter(), mid: ctx.createBiquadFilter(), high: ctx.createBiquadFilter(), under: ctx.createBiquadFilter(), over: ctx.createBiquadFilter(), vol: ctx.createGain(), side: ctx.createGain(), now: null };
    s.low.type = 'lowshelf'; s.low.frequency.value = 250; s.mid.type = 'peaking'; s.mid.frequency.value = 1000; s.mid.Q.value = .6; s.high.type = 'highshelf'; s.high.frequency.value = 3500; s.under.type = 'lowpass'; s.under.frequency.value = 22_000; s.over.type = 'highpass'; s.over.frequency.value = 10;
    s.in.connect(s.low).connect(s.mid).connect(s.high).connect(s.under).connect(s.over).connect(s.vol).connect(s.side).connect(all); return s;
  }
  async function wake() {
    await desk.wake(); if (ctx) return; ctx = desk.ctx; master = ctx.createGain(); all = ctx.createDynamicsCompressor(); all.threshold.value = -3; all.knee.value = 3; all.ratio.value = 14; all.attack.value = .003; all.release.value = .15; all.connect(master).connect(ctx.destination); for (const k of 'ab') strips[k] = strip(); mix.level();
  }
  mix.level = () => { if (master) master.gain.value = call.deaf ? 0 : prefs.mixLevel ?? .7; };

  function load(t) {
    if (files.has(t.id)) return files.get(t.id).buffer; const f = { buffer: null, bad: false }; files.set(t.id, f);
    fetch('/files/' + t.file).then(r => { if (!r.ok) throw new Error('missing'); return r.arrayBuffer(); }).then(b => ctx.decodeAudioData(b)).then(b => { f.buffer = b; if (state) follow(); changed(); }).catch(e => { console.warn('Could not load a track', e); f.bad = true; failed(t); changed(); });
    return null;
  }
  mix.loading = d => { const f = d.track && files.get(d.track); return !!f && !f.buffer && !f.bad; };

  function halt(s, at) { const v = s.now; if (!v) return; s.now = null; const t = Math.max(ctx.currentTime + .004, at); v.edge.gain.setValueAtTime(1, t); v.edge.gain.linearRampToValueAtTime(0, t + .006); v.src.stop(t + .01); }
  function begin(s, d, buffer, wall) {
    // Too late for the planned moment, for instance after joining or loading: start now, from where everyone else has got to.
    const soon = ctx.currentTime + .03, at = Math.max(soon, desk.toCtx(wall)), pos = where(d, desk.fromCtx(at)); halt(s, at); if (pos >= buffer.duration) return;
    const src = ctx.createBufferSource(), edge = ctx.createGain(); src.buffer = buffer; src.playbackRate.value = d.rate; if (d.loop) { src.loop = true; src.loopStart = d.loop.from; src.loopEnd = d.loop.to; }
    src.connect(edge).connect(s.in); edge.gain.setValueAtTime(0, at); edge.gain.linearRampToValueAtTime(1, at + .005); src.start(at, pos); src.onended = () => edge.disconnect(); s.now = { src, edge, at, pos, rate: d.rate, loop: d.loop };
  }
  function follow() {
    if (!ctx || !state) return; const set = (p, v) => p.setTargetAtTime(v, ctx.currentTime, .015);
    for (const k of 'ab') {
      const d = state[k], s = strips[k], t = track(d), buffer = t && load(t), plan = JSON.stringify([d.track, d.pos, d.at, d.rate, d.playing, d.loop, !!buffer]);
      set(s.low.gain, boost(d.low)); set(s.mid.gain, boost(d.mid)); set(s.high.gain, boost(d.high)); set(s.vol.gain, d.vol ** 1.5); set(s.under.frequency, d.filter < 0 ? 20_000 * 2 ** (d.filter * 8) : 22_000); set(s.over.frequency, d.filter > 0 ? 20 * 2 ** (d.filter * 9) : 10);
      set(s.side.gain, Math.cos((k === 'a' ? state.x : 1 - state.x) * Math.PI / 2));   // halfway across, both keep their loudness between them
      if (s.plan === plan) continue; s.plan = plan; if (d.playing && buffer) begin(s, d, buffer, d.at); else halt(s, ctx.currentTime);
    }
    for (const id of files.keys()) if (id !== state.a.track && id !== state.b.track) files.delete(id);
  }
  // Two computers' clocks never run at quite the same speed. Over a long track that adds up, so check now and then.
  setInterval(() => { if (!ctx || ctx.state !== 'running' || !state) return; for (const k of 'ab') { const d = state[k], s = strips[k], v = s.now; if (!v || !d.playing || ctx.currentTime < v.at + 1) continue; const off = Math.abs(where({ ...d, pos: v.pos, at: 0, playing: true }, (ctx.currentTime - v.at) * 1000) - where(d, desk.fromCtx(ctx.currentTime))); if (off > .02 && !(d.loop && off > d.loop.to - d.loop.from - .02)) begin(s, d, v.src.buffer, 0); } }, 3000);

  mix.take = async m => { if (m.channel !== call.channel) return; state = m; await wake(); if (state !== m) return; follow(); changed(); };
  mix.crate = m => { if (m.channel !== call.channel) return; tracks = m.tracks; if (ctx) follow(); changed(); };
  mix.stop = () => { if (ctx) for (const k of 'ab') { halt(strips[k], ctx.currentTime); strips[k].plan = null; } state = null; tracks = []; files.clear(); };
  /** Where a deck is right now, as you hear it. */
  mix.pos = k => { const d = state[k], t = track(d); return t ? Math.min(t.long, where(d, loops.now())) : 0; };
  mix.going = k => !!state?.[k].playing && mix.pos(k) < (track(state[k])?.long ?? 0);

  // ---------- Getting a file ready ----------
  /** Its length, its shape, and a good guess at its beat. */
  mix.study = async bytes => {
    await wake(); const b = await ctx.decodeAudioData(bytes), n = b.length, mono = new Float32Array(n); for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += d[i] / b.numberOfChannels; }
    let top = .001; const bars = Array.from({ length: 300 }, (_, i) => { let m = 0; for (let k = i * n / 300 | 0, e = (i + 1) * n / 300; k < e; k += 5) m = Math.max(m, Math.abs(mono[k])); top = Math.max(top, m); return m; });
    return { long: b.duration, peaks: bars.map(m => Math.min(35, Math.round(m / top * 35)).toString(36)).join(''), ...beat(mono) };
  };
  /** Listens for sudden loudness, then finds the speed from 80 to 160 at which the music best repeats itself after 1, 2, 4 and 8 beats. */
  function beat(mono) {
    const HOP = 240, per = RATE / HOP, n = mono.length / HOP | 0, raw = new Float32Array(n), jumps = new Float32Array(n), none = { bpm: 0, first: 0 }; let low = 0; const past = new Float32Array(6).fill(-20);
    for (let i = 0; i < n; i++) { let e = 0, w = 0; for (let k = i * HOP, z = k + HOP; k < z; k++) { low += (mono[k] - low) * .02; e += low * low; w += mono[k] * mono[k]; } const now = Math.log(1e-5 + (e * 4 + w * .3) / HOP); if (i) raw[i] = Math.max(0, now - Math.max(...past)); past[i % 6] = now; }   // louder than the last 30 ms, so the ripples within a bass note don't count
    for (let i = 0; i < n; i++) jumps[i] = ((raw[i - 2] || 0) + 2 * (raw[i - 1] || 0) + 3 * raw[i] + 2 * (raw[i + 1] || 0) + (raw[i + 2] || 0)) / 9;   // players aren't perfect
    const from = Math.max(0, (n >> 1) - 60 * per) | 0, to = Math.min(n, from + 120 * per) | 0, m = to - from; if (m < 8 * per) return none; let mean = 0, all = 0; for (let i = from; i < to; i++) mean += jumps[i] / m; for (let i = from; i < to; i++) all += (jumps[i] - mean) ** 2 / m; if (!all) return none;
    const again = Float32Array.from({ length: Math.min(m >> 1, 6.1 * per | 0) }, (_, lag) => { let s = 0; for (let i = from; i < to - lag; i++) s += (jumps[i] - mean) * (jumps[i + lag] - mean); return s / (m - lag) / all; }), alike = lag => { const i = lag | 0; return i + 1 < again.length ? again[i] + (again[i + 1] - again[i]) * (lag - i) : 0; };
    let bpm = 0, best = 0; for (let v = 80; v < 160; v += .1) { const b = 60 / v * per, fit = (alike(b) + alike(b * 2) + 1.5 * alike(b * 4) + alike(b * 8)) / 4.5; if (fit > best) { best = fit; bpm = v; } }
    if (best < .2) return none;   // speech, or music without a steady beat
    // Now exactly: a small error adds up over a whole song.
    const fit = (v, a, z) => { let sum = 0; for (const h of [1, 2, 4]) { const turn = 2 * Math.PI * h * v / 60 / per, cs = Math.cos(turn), sn = Math.sin(turn); let c = 1, s = 0, x = 0, y = 0; for (let i = a; i < z; i++) { x += jumps[i] * c; y += jumps[i] * s; const t = c * cs - s * sn; s = s * cs + c * sn; c = t; } sum += Math.hypot(x, y); } return sum; };
    const look = (mid, wide, step, a, z) => { let top = -1, at = mid; for (let v = mid - wide; v <= mid + wide; v += step) { const f = fit(v, a, z); if (f > top) { top = f; at = v; } } return at; };
    bpm = look(bpm, .6, .05, from, to); bpm = look(bpm, .06, .005, 0, n); if (Math.abs(bpm - Math.round(bpm)) < .035) bpm = Math.round(bpm); bpm = +bpm.toFixed(2);
    // The beat itself is where most of the weight falls, there and half a beat on.
    const long = 60 / bpm, slots = Math.round(long * per), sums = new Float32Array(slots); for (let i = 0; i < n; i++) sums[Math.floor(i / per % long / long * slots) % slots] += jumps[i]; const fold = sums.map((v, i) => v + .5 * sums[(i + (slots >> 1)) % slots]);
    let top = 0; for (let i = 1; i < slots; i++) if (fold[i] > fold[top]) top = i; const l = fold[(top + slots - 1) % slots], r = fold[(top + 1) % slots], fine = (l - r) / 2 / (l - 2 * fold[top] + r || 1);
    return { bpm, first: +((((top + .5 + fine) / slots * long) % long + long) % long).toFixed(4) };
  }
  return mix;
}
