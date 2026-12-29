// The synth. Like the loops, it never goes through the call: the notes are sent, and everyone's app makes the sound itself.
// Times are in server milliseconds ("wall") unless they say "ctx" (the audio clock, in seconds).
import { barOf } from '/loops.js?v={{v}}';
const RATE = 48_000, TAIL = 4, MOST = 32;
// Keeps many notes at once from distorting harshly. A compressor would do it too, but holds every note back by 6 ms.
const LIFT = 1.08, SOFT = Float32Array.from({ length: 4097 }, (_, i) => { const x = (i - 2048) / 2048, a = Math.abs(x); return Math.sign(x) * (a < .5 ? a : .5 + .45 * Math.tanh((a - .5) / .45)); });
const o = (type, ratio, level, off = 0) => ({ type, ratio, level, off });
// Oscillators, then: overall level, decay, sustain, how far the filter opens at the start of a note (octaves), and the settings it begins with.
export const SOUNDS = [
  { name: 'Lead', osc: [o('sawtooth', 1, .5, -7), o('sawtooth', 1, .5, 7), o('square', .5, .25)], level: .2, decay: .3, sustain: .75, open: 1.5, oct: 3, set: { tone: .62, attack: 0, release: .25, echo: .3, space: .15 } },
  { name: 'Bass', osc: [o('sawtooth', 1, .6), o('square', 1, .35, 5), o('sine', .5, .6)], level: .3, decay: .25, sustain: .6, open: 2, oct: 1, set: { tone: .42, attack: 0, release: .15, echo: 0, space: 0 } },
  { name: 'Keys', osc: [o('sine', 1, 1)], fm: [[1, 1.4], [14, .12]], level: .3, decay: 1.1, sustain: .12, open: 0, oct: 3, set: { tone: .7, attack: 0, release: .3, echo: .1, space: .25 } },
  { name: 'Dreamy', osc: [o('sawtooth', 1, .3, -13), o('sawtooth', 1, .3, -4), o('sawtooth', 1, .3, 5), o('sawtooth', 1, .3, 12), o('triangle', .5, .3)], level: .17, decay: 1, sustain: .9, open: 0, oct: 3, set: { tone: .5, attack: .45, release: .6, echo: .2, space: .6 } },
  { name: 'Pluck', osc: [o('sawtooth', 1, .6, -4), o('square', 1, .3, 4)], level: .3, decay: .16, sustain: 0, open: 3, oct: 3, set: { tone: .5, attack: 0, release: .3, echo: .35, space: .2 } },
  { name: 'Bell', osc: [o('sine', 1, 1)], fm: [[3.5, 2.6]], level: .22, decay: .9, sustain: 0, open: 0, oct: 4, set: { tone: .75, attack: 0, release: .7, echo: .25, space: .45 } },
  { name: 'Organ', osc: [o('sine', .5, .5), o('sine', 1, .6), o('sine', 1.5, .3), o('sine', 2, .35), o('sine', 4, .2)], level: .2, decay: .1, sustain: 1, open: 0, oct: 3, set: { tone: .8, attack: .05, release: .12, echo: 0, space: .3 } },
  { name: 'Chip', osc: [o('square', 1, .6)], level: .18, decay: .1, sustain: .7, open: 0, oct: 4, set: { tone: .9, attack: 0, release: .05, echo: .2, space: 0 } },
  { name: 'Drums', drums: true, level: .7, oct: 0, set: { tone: .6, attack: 0, release: .3, echo: 0, space: .1 } },
];
export const SCALES = { Major: [0, 2, 4, 5, 7, 9, 11], Minor: [0, 2, 3, 5, 7, 8, 10], 'Minor pentatonic': [0, 3, 5, 7, 10], 'Major pentatonic': [0, 2, 4, 7, 9], Blues: [0, 3, 5, 6, 7, 10], Dorian: [0, 2, 3, 5, 7, 9, 10], 'Every note': [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] };
export const KIT = [[42, 'Closed hat'], [46, 'Open hat'], [56, 'Cowbell'], [50, 'High tom'], [36, 'Kick'], [38, 'Snare'], [39, 'Clap'], [45, 'Low tom']];

// ---------- One note ----------
const noises = new WeakMap();
function noise(ctx) { let b = noises.get(ctx); if (!b) { b = ctx.createBuffer(1, RATE, RATE); const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; noises.set(ctx, b); } return b; }
const cutoff = (s, f) => Math.min(20_000, 60 * 2 ** (s.tone * 8) * (f / 262) ** .4);

const fadeIn = s => .004 + s.attack ** 2 * 2;
/** Why a note can't really be heard with these settings: 'high', 'dull' or 'slow'. Null when it can. "gate" is how long an arpeggio holds each note, in seconds. */
export function silent(s, n, gate) {
  if (n > 120) return 'high'; const kind = SOUNDS[s.k]; if (kind.drums) return null;
  const f = 440 * 2 ** ((n - 69) / 12), cut = Math.min(20_000, cutoff(s, f) * 2 ** (kind.open * .7)), most = Math.max(...kind.osc.map(x => x.level));
  const through = Math.max(...kind.osc.map(x => { const r = f * x.ratio / cut; return x.level / most / Math.hypot(1 - r * r, r / 1.19); })), risen = gate ? Math.min(1, gate / fadeIn(s)) : 1;
  return Math.min(1, through) * risen >= .08 ? null : risen < through ? 'slow' : 'dull';
}
/** Whether a sound keeps going for as long as it is held. */
export const lasts = k => !SOUNDS[k].drums && SOUNDS[k].sustain > 0;

function voice(ctx, out, s, n, v, t) {
  const kind = SOUNDS[s.k]; if (kind.drums) return drum(ctx, out, s, n, v * kind.level, t);
  const f = 440 * 2 ** ((n - 69) / 12), top = v * kind.level, A = fadeIn(s), D = kind.decay, S = kind.sustain, R = .02 + s.release ** 2 * 3;
  const env = ctx.createGain(), low = ctx.createBiquadFilter(), all = []; low.Q.value = 1.5; low.connect(env).connect(out);
  low.frequency.setValueAtTime(Math.min(20_000, cutoff(s, f) * 2 ** kind.open), t); low.frequency.setTargetAtTime(cutoff(s, f), t + A, Math.max(.06, D * .6));
  env.gain.setValueAtTime(0, t); env.gain.linearRampToValueAtTime(top, t + A); env.gain.setTargetAtTime(top * S, t + A, D);
  const osc = (type, freq, off = 0) => { const x = ctx.createOscillator(); x.type = type; x.frequency.value = freq; x.detune.value = off; x.start(t); all.push(x); return x; };
  for (const { type, ratio, level, off } of kind.osc) {
    const x = osc(type, f * ratio, off), g = ctx.createGain(); g.gain.value = level; x.connect(g).connect(low);
    for (const [r, deep] of kind.fm || []) { const m = osc('sine', f * r), d = ctx.createGain(); d.gain.setValueAtTime(f * deep * (.4 + s.tone), t); d.gain.setTargetAtTime(f * deep * .2, t + A, D * .7); m.connect(d).connect(x.frequency); }
  }
  all[0].onended = () => { env.disconnect(); one.over = true; };
  const one = {
    n, t, stop(at) {
      if (one.ending) return; one.ending = true; const e = Math.max(at, t + .012), into = e - t, now = into < A ? top * into / A : top * (S + (1 - S) * Math.exp(-(into - A) / D));
      env.gain.cancelScheduledValues(e); if (into < A) env.gain.linearRampToValueAtTime(now, e); else env.gain.setValueAtTime(now, e);
      env.gain.setTargetAtTime(0, e, R / 3); for (const x of all) x.stop(e + R * 2 + .03);
    },
    kill() { one.ending = one.over = true; env.disconnect(); for (const x of all) x.stop(); },
    tune(s) { low.frequency.cancelScheduledValues(ctx.currentTime); low.frequency.setTargetAtTime(cutoff(s, f), ctx.currentTime, .04); },
  };
  if (!S) for (const x of all) x.stop(t + A + D * 8);
  return one;
}
function drum(ctx, out, s, n, v, t) {
  const env = ctx.createGain(), all = [], pitch = 2 ** (s.tone - .6), long = .5 + s.release * 1.7; env.connect(out);
  const hit = (src, level, decay, at = t) => { const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.setValueAtTime(v * level, at); g.gain.setTargetAtTime(0, at + .002, decay * long); src.connect(g).connect(env); };
  const tone = (type, from, to, slide) => { const x = ctx.createOscillator(); x.type = type; x.frequency.setValueAtTime(from * pitch, t); x.frequency.setTargetAtTime(to * pitch, t, slide); x.start(t); x.stop(t + 1.6 * long + .2); all.push(x); return x; };
  const hiss = (type, freq, q = .7) => { const x = ctx.createBufferSource(), b = ctx.createBiquadFilter(); x.buffer = noise(ctx); x.loop = true; b.type = type; b.frequency.value = Math.min(16_000, freq * pitch); b.Q.value = q; x.start(t); x.stop(t + 1.6 * long + .2); all.push(x); x.connect(b); return b; };
  if (n === 38) { hit(tone('triangle', 240, 180, .02), .6, .06); hit(hiss('highpass', 1600), .55, .08); }
  else if (n === 39) { const b = hiss('bandpass', 1500, 1.2); for (const d of [0, .011, .023]) hit(b, .7, d === .023 ? .09 : .006, t + d); }
  else if (n === 42) hit(hiss('highpass', 8000), .4, .018); else if (n === 46) hit(hiss('highpass', 7500), .4, .14);
  else if (n === 45) hit(tone('sine', 170, 95, .06), .9, .14); else if (n === 50) hit(tone('sine', 290, 170, .06), .8, .12);
  else if (n === 56) { const b = ctx.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = 900 * pitch; tone('square', 562, 562, 1).connect(b); tone('square', 845, 845, 1).connect(b); hit(b, .5, .09); }
  else { hit(tone('sine', 170, 48, .035), 1.1, .13); hit(hiss('lowpass', 900), .2, .006); }
  const one = { n, t, stop() { one.ending = true; }, tune() {}, kill() { one.ending = one.over = true; env.disconnect(); for (const x of all) x.stop(); } };
  all[0].onended = () => { env.disconnect(); one.over = true; }; return one;
}
// ---------- Echo and space ----------
function rack(ctx, out, bpm) {
  const echo = ctx.createDelay(3), again = ctx.createGain(), dull = ctx.createBiquadFilter(), space = ctx.createConvolver(), room = ctx.createBuffer(2, RATE * 2.4, RATE);
  for (let c = 0; c < 2; c++) { const d = room.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / RATE * 2.8); }
  space.buffer = room; space.connect(out); dull.frequency.value = 3200; again.gain.value = .42; echo.connect(dull).connect(again).connect(echo); again.connect(out);
  const r = { tempo(b) { echo.delayTime.value = barOf(b) * 3 / 16_000; }, bus() {
    const all = ctx.createGain(), e = ctx.createGain(), sp = ctx.createGain(); e.gain.value = sp.gain.value = 0; all.connect(out); all.connect(e).connect(echo); all.connect(sp).connect(space);
    return { in: all, set(s, now) { for (const [g, v] of [[e, s.echo * .8], [sp, s.space * .7]]) if (now) g.gain.value = v; else g.gain.setTargetAtTime(v, ctx.currentTime, .03); }, end() { all.disconnect(); e.disconnect(); sp.disconnect(); } };
  } };
  r.tempo(bpm); return r;
}

export function makeSynth({ say, loops, prefs, call, lit }) {
  const desk = loops.desk; let ctx, master, fx, timer, tape = [];
  const players = new Map(), me = fresh(true), parts = new Map();   // other people's instruments, the one on your screen, and those you play on their own MIDI channels
  const synth = {}, bpm = () => loops.state?.bpm || 96, stepOf = s => barOf(bpm()) / s.rate;
  function fresh(own) { return { own, held: new Map(), voices: new Map(), all: new Set(), arps: [], first: 0, next: 0, lag: 0, lags: [], s: null }; }

  async function wake() {
    await desk.wake(); if (ctx) return; ctx = desk.ctx; master = ctx.createGain(); const even = ctx.createGain(), soft = ctx.createWaveShaper(); even.gain.value = LIFT; soft.curve = SOFT; even.connect(soft).connect(master).connect(ctx.destination); fx = rack(ctx, even, bpm()); synth.level();
  }
  synth.level = () => { if (master) master.gain.value = call.deaf ? 0 : prefs.synthLevel ?? .7; for (const p of players.values()) if (p.bus) p.bus.in.gain.value = call.volumes?.[p.user] ?? 1; };

  // ---------- Starting and stopping notes, yours and other people's ----------
  function ring(p, n, v, at) {
    p.bus ||= fx.bus(); p.bus.set(p.s); const x = voice(ctx, p.bus.in, p.s, n, v, at); p.all.add(x);
    for (const y of p.all) if (y.over) p.all.delete(y); if (p.all.size > MOST) { const y = p.all.values().next().value; y.kill(); p.all.delete(y); } return x;
  }
  const when = (p, wall) => p.own ? ctx.currentTime : Math.max(ctx.currentTime, desk.toCtx(wall + p.lag));
  function start(p, notes, v, wall) {
    const idle = !p.held.size, news = notes.filter(n => !p.held.has(n)); for (const n of news) p.held.set(n, v); if (!news.length) return;
    if (p.s.arp) { cut(p, wall); if (idle) p.next = p.first; return tick(); }
    for (const n of news) { p.voices.get(n)?.stop(when(p, wall)); p.voices.set(n, ring(p, n, v, when(p, wall))); if (p.own) tape.push({ p, n, v, s: p.s, from: wall, to: null }); }
  }
  function stop(p, notes, wall) {
    for (const n of notes) {
      if (!p.held.delete(n)) continue; p.voices.get(n)?.stop(when(p, wall)); p.voices.delete(n);
      if (p.own) for (const e of tape) if (e.p === p && e.n === n && e.to === null) e.to = wall;
    }
    if (p.s?.arp) cut(p, wall);
  }
  /** New settings. Turning a knob bends what is sounding; another sound or arpeggio starts the held notes afresh. */
  function tune(p, s, wall) {
    const was = p.s; p.s = s; if (!was || !ctx || Object.keys(s).every(k => s[k] === was[k])) return; p.bus?.set(s);
    if (was.k === s.k && was.arp === s.arp && was.rate === s.rate) { for (const x of p.voices.values()) x.tune(s); if (s.arp) cut(p, wall); return; }
    const held = [...p.held]; for (const x of p.voices.values()) x.stop(ctx.currentTime); p.voices.clear(); cut(p, wall); if (p.own) for (const e of tape) if (e.p === p && e.to === null) e.to = wall;
    p.held.clear(); for (const [n, v] of held) start(p, [n], v, wall);
  }
  function hush(p) { if (!p.s || !ctx) return; stop(p, [...p.held.keys()], desk.fromCtx(ctx.currentTime)); cut(p, 0); }

  // ---------- Arpeggios: on the loops' own beat, so they land together for everyone ----------
  function cut(p, wall) { for (const a of p.arps) if (a.at >= wall && a.x.t > ctx.currentTime) { a.x.kill(); if (a.e) a.e.dead = true; p.next = Math.min(p.next, a.at); } p.arps = p.arps.filter(a => !a.x.over && a.x.t > ctx.currentTime); }
  const grid = (s, wall) => { const step = stepOf(s), zero = loops.state?.start || 0; return zero + Math.ceil((wall - zero) / step - 1e-6) * step; };
  function order(p) {
    let up = [...p.held.keys()].sort((a, b) => a - b); if (!SOUNDS[p.s.k].drums) up = [...up, ...up.map(n => n + 12).filter(n => !up.includes(n) && n < 128)];
    return p.s.arp === 1 ? up : p.s.arp === 2 ? up.reverse() : [...up, ...up.slice(1, -1).reverse()];
  }
  function tick() {
    if (!ctx || ctx.state !== 'running') return; const now = desk.fromCtx(ctx.currentTime) + 5, ahead = now + (document.hidden ? 1600 : 220);
    for (const p of [me, ...players.values()]) {
      if (!p.s?.arp || !p.held.size) continue; const step = stepOf(p.s), list = order(p);
      if (p.next < now) p.next += Math.ceil((now - p.next) / step) * step;
      for (; p.next < ahead; p.next += step) {
        const at = p.next, n = list[((Math.round((at - p.first) / step) % list.length) + list.length) % list.length], v = p.held.get(n) ?? p.held.values().next().value, x = ring(p, n, v, Math.max(ctx.currentTime, desk.toCtx(at))); x.stop(x.t + step * .8 / 1000);
        const e = p === me ? { p, n, v, s: p.s, from: at, to: at + step * .8 } : null; if (e) tape.push(e); p.arps.push({ at, x, e });
      }
      if (p.arps.length > 60) p.arps = p.arps.slice(-40);
    }
    if (tape.length > 400) tape = tape.filter(e => !e.dead && (e.to === null || e.to > now - 60_000));
  }
  /** The tempo changed: arpeggios and echoes follow. */
  synth.retime = () => { if (!ctx) return; fx.tempo(bpm()); for (const p of [me, ...players.values()]) if (p.s?.arp) { cut(p, 0); p.first = loops.state?.start || 0; p.next = grid(p.s, loops.now()); } tick(); };

  // ---------- You ----------
  const tell = (on, n, v, p = me) => say({ t: 'note', part: p.part, on, n, v, at: loops.now(), first: p.first, s: p.s });
  const waiting = new Set();   // pressed while the sound was still starting up
  synth.on = async (notes, v) => {
    if (ctx?.state !== 'running') { notes.forEach(n => waiting.add(n)); await wake(); notes = notes.filter(n => waiting.delete(n)); } if (!me.s) return; const now = loops.now(), news = notes.filter(n => !me.held.has(n)); if (!news.length) return;
    if (me.s.arp && !me.held.size) me.first = grid(me.s, desk.fromCtx(ctx.currentTime) + 8); start(me, news, v, now); tell(true, news, v); lit();
  };
  synth.off = notes => { notes.forEach(n => waiting.delete(n)); const had = notes.filter(n => me.held.has(n)); if (!had.length) return; stop(me, had, loops.now()); tell(false, had, 0); lit(); };
  let later; synth.set = s => {
    const big = me.s && (me.s.k !== s.k || me.s.arp !== s.arp || me.s.rate !== s.rate); if (ctx && big && s.arp) me.first = grid(s, desk.fromCtx(ctx.currentTime) + 8);
    tune(me, s, loops.now()); if (!me.held.size) return; clearTimeout(later); if (big) tell(true, [], 0); else later = setTimeout(() => tell(true, [], 0), 90);
  };
  /** How long an arpeggio holds each note, in seconds. Nothing when it is off. */
  synth.gate = s => s.arp ? stepOf(s) * .8 / 1000 : 0;
  /** An instrument of its own on a MIDI channel, from 1 to 16, beside the one on the screen. */
  synth.partOn = async (part, s, n, v) => {
    const key = part + ' ' + n; if (ctx?.state !== 'running') { waiting.add(key); await wake(); if (!waiting.delete(key)) return; }
    let p = parts.get(part); if (!p) { parts.set(part, p = fresh(true)); p.part = part; } const now = loops.now(); if (p.held.has(n)) { stop(p, [n], now); tell(false, [n], 0, p); } tune(p, s, now); start(p, [n], v, now); tell(true, [n], v, p);
  };
  synth.partOff = (part, notes) => { const p = parts.get(part), all = notes || [...p?.held.keys() || []]; for (const n of all) waiting.delete(part + ' ' + n); const had = all.filter(n => p?.held.has(n)); if (!had.length) return; stop(p, had, loops.now()); tell(false, had, 0, p); };
  synth.quiet = () => synth.off([...me.held.keys(), ...waiting]);
  synth.held = () => me.held;

  // ---------- Everyone else ----------
  synth.note = async m => {
    if (!call.channel) return; await wake(); const id = m.user + ' ' + (m.part || 0); let p = players.get(id); if (!p) { players.set(id, p = fresh()); p.user = m.user; p.bus = fx.bus(); synth.level(); }
    // Notes arrive unevenly. Waiting for the slowest of the recent ones keeps the rhythm they were played with.
    const lag = Math.min(400, Math.max(0, desk.fromCtx(ctx.currentTime) - m.at)); p.lags.push(lag); if (p.lags.length > 20) p.lags.shift(); p.lag = Math.max(...p.lags) + (p.lags.length < 8 ? 20 : 4);
    if (m.on) { if (m.s.arp) p.first = m.first; tune(p, m.s, m.at); start(p, m.n, m.v, m.at); } else if (p.s) stop(p, m.n, m.at);
    lit();
  };
  /** Who is in the call now. Drops the notes of people who left, and tells newcomers what you are holding. */
  let around = new Set(); synth.people = ids => {
    for (const [id, p] of players) if (!ids.has(p.user)) { hush(p); players.delete(id); setTimeout(() => p.bus?.end(), 5000); }
    if ([...ids].some(id => !around.has(id))) setTimeout(() => { for (const p of [me, ...parts.values()]) for (const [n, v] of p.held) tell(true, [n], v, p); }, 1500); around = new Set(ids); lit();
  };
  synth.playing = () => [...players].filter(([, p]) => p.held.size).map(([, p]) => ({ user: p.user, notes: p.held, sound: SOUNDS[p.s.k].name }));
  synth.stop = () => { hush(me); for (const p of parts.values()) { hush(p); p.bus?.end(); } parts.clear(); for (const p of players.values()) { hush(p); p.bus?.end(); } players.clear(); tape = []; around = new Set(); };
  synth.wake = wake; Object.defineProperty(synth, 'out', { get: () => master }); timer = setInterval(tick, 40);

  // ---------- Into a loop ----------
  /** What you played between two moments, as a list that can be made into sound again. */
  synth.played = (start, long) => tape.filter(e => !e.dead && e.from < start + long - 5 && (e.to === null || e.to > start + 30) && (e.from >= start - 180 || e.to === null || e.to > start + 180)).map(e => ({ ...e, from: e.from - start, to: Math.min(long, (e.to ?? Infinity) - start) }));
  /** Notes to sound. "snap" pulls them on to a grid. Whatever rings past the end carries on at the beginning, as it does in a real loop. */
  synth.render = async (events, bars, bpm, snap) => {
    const long = bars * barOf(bpm), off = new OfflineAudioContext(1, Math.round((long / 1000 + TAIL) * RATE), RATE), r = rack(off, off.destination, bpm), buses = new Map(), step = snap ? barOf(bpm) / snap : 0;
    for (const e of events) {
      let from = Math.max(0, e.from), len = Math.max(20, e.to - e.from); if (e.from < 0) len = Math.max(20, e.to); if (step) { from = Math.round(from / step) * step; if (from >= long - 1) from = 0; }
      const key = JSON.stringify(e.s); let bus = buses.get(key); if (!bus) { buses.set(key, bus = r.bus()); bus.set(e.s, true); }
      voice(off, bus.in, e.s, e.n, e.v, from / 1000).stop((from + len) / 1000);
    }
    const d = (await off.startRendering()).getChannelData(0), n = Math.round(long / 1000 * RATE), raw = new Float32Array(n); for (let i = 0; i < d.length; i++) raw[i % n] += d[i];
    return { bars, bpm, spare: 0, long: long / 1000, raw, synth: true };
  };
  return synth;
}
