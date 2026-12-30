// Voice, video and screen sharing, through the LiveKit media server.
import { RnnoiseWorkletNode, loadRnnoise } from './noise.js?v={{v}}';

// The call library tells the browser how fast to start sending, but for H.264 it writes that on a flavour the server
// turns down. The browser then starts very slowly and shrinks the picture. Copy the hint to every H.264 flavour.
{
  const P = window.RTCPeerConnection?.prototype, hints = new WeakMap(), HIGHEST = 8000;
  const add = (sdp, rate) => {
    const h264 = new Set([...sdp.matchAll(/^a=rtpmap:(\d+) H264\//gmi)].map(m => m[1]));
    return sdp.replace(/^a=fmtp:(\d+) ([^\r\n]*)/gm, (all, id, rest) => h264.has(id) ? `a=fmtp:${id} ${rest.replace(/;?x-google-start-bitrate=\d+/, '')};x-google-start-bitrate=${rate}` : all);
  };
  for (const name of P ? ['setLocalDescription', 'setRemoteDescription'] : []) {
    const real = P[name];
    P[name] = function (d, ...more) {
      if (d?.sdp && name === 'setLocalDescription' && d.type === 'offer') {
        const found = /H264[\s\S]*x-google-start-bitrate=(\d+)/i.exec(d.sdp);
        if (found) hints.set(this, Math.min(+found[1], HIGHEST)); else hints.delete(this);
      }
      const rate = hints.get(this);
      return rate && d?.sdp ? real.call(this, { type: d.type, sdp: add(d.sdp, rate) }, ...more).catch(() => real.call(this, d, ...more)) : real.call(this, d, ...more);
    };
  }
}

/** Takes background noise out of the microphone, on this device, before anything is sent. */
function quieter() {
  let ctx, node;
  const it = {
    name: 'quieter', processedTrack: undefined,
    async init({ track }) {
      try {
        ctx = new AudioContext({ sampleRate: 48000 });   // the filter only understands this rate
        const [wasmBinary] = await Promise.all([
          loadRnnoise({ url: '/rnnoise.wasm?v={{v}}', simdUrl: '/rnnoise_simd.wasm?v={{v}}' }), ctx.audioWorklet.addModule('/noise-worklet.js?v={{v}}'),
          Promise.race([ctx.resume(), new Promise((_, no) => setTimeout(no, 3000, new Error('The sound engine did not start')))]),
        ]);
        node = new RnnoiseWorkletNode(ctx, { maxChannels: 1, wasmBinary });
        const out = new MediaStreamAudioDestinationNode(ctx, { channelCount: 1 });
        ctx.createMediaStreamSource(new MediaStream([track])).connect(node).connect(out);
        it.processedTrack = out.stream.getAudioTracks()[0];
        const own = ctx; own.onstatechange = () => { if (own.state !== 'running' && own.state !== 'closed') own.resume().catch(() => {}); };
      } catch (e) { console.warn('Using the browser\'s own noise filter', e); await it.destroy(); }
    },
    async restart(o) { await it.destroy(); await it.init(o); },
    async destroy() { it.processedTrack = undefined; node?.destroy(); node = null; const old = ctx; ctx = null; if (old && old.state !== 'closed') await old.close().catch(() => {}); },
  };
  return it;
}
export function makeCall({ api, changed, toast, live }) {
  const LK = window.LivekitClient, ears = document.getElementById('ears');
  const prefs = JSON.parse(localStorage.getItem('call') || '{}');
  const call = { channel: 0, state: 'off', muted: false, deaf: false, camera: false, screen: false, room: null, volumes: prefs.volumes || {}, prefs };
  const keep = () => localStorage.setItem('call', JSON.stringify({ ...prefs, volumes: call.volumes }));
  let ctx, wanted = 0;

  /** Little noises made on the spot, so there is nothing to download. */
  call.blip = (...notes) => {
    if (call.deaf) return;
    try {
      ctx ||= new AudioContext(); ctx.resume();
      notes.forEach((f, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + i * .09;
        o.type = 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.12, t + .015); g.gain.exponentialRampToValueAtTime(.0001, t + .16);
        o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + .18);
      });
    } catch { /* no sound, no problem */ }
  };

  /** The noise for a new message, or for somebody arriving: a sound of your choice, five seconds of it at most, or the usual blip if it can't be played. */
  let dinging, dingAt = {}, fading;
  call.ding = (src, kind = 'ding', notes = [740, 990]) => {
    if (call.deaf) return; const usual = () => call.blip(...notes); if (!src) return usual(); if (Date.now() - (dingAt[kind] || 0) < 800) return; dingAt[kind] = Date.now();   // a burst of messages is one noise
    dinging?.pause(); clearInterval(fading); const a = dinging = new Audio(src), loud = prefs[kind + 'Level'] ?? .6; a.volume = loud; if (prefs.speaker) a.setSinkId?.(prefs.speaker).catch(() => {});
    a.play().then(() => { fading = setInterval(() => { if (a !== dinging || a.paused) return clearInterval(fading); if (a.currentTime > 4.5) a.volume = Math.max(0, loud * (5 - a.currentTime) * 2); if (a.currentTime >= 5) a.pause(); }, 50); }, e => { if (e.name !== 'AbortError') usual(); });
  };
  call.report = () => live({ t: 'voice', channel: call.state === 'on' ? call.channel : null, muted: call.muted || !!call.hushed || !!prefs.ptt && !call.holding, deaf: call.deaf, video: call.camera, screen: call.screen, rec: !!call.recording });
  const level = p => p.setVolume(call.deaf ? 0 : call.volumes[p.identity] ?? 1);
  const levels = () => call.room?.remoteParticipants.forEach(p => { level(p); p.setVolume(call.deaf ? 0 : call.volumes[p.identity] ?? 1, LK.Track.Source.ScreenShareAudio); });

  function sync() {
    const me = call.room?.localParticipant;
    call.camera = !!me?.isCameraEnabled; call.screen = !!me?.isScreenShareEnabled;
    call.report(); changed();
  }
  const micSetup = () => { const plain = prefs.noise === 'off'; return { deviceId: prefs.mic || undefined, echoCancellation: true, voiceIsolation: false, noiseSuppression: !plain, autoGainControl: !plain && prefs.boost !== false }; };
  // One change at a time, so a quick tap of push to talk can't end with the microphone left on.
  let queue = Promise.resolve();
  const setMic = on => queue = queue.catch(() => {}).then(async () => {
    const room = call.room, me = room?.localParticipant; if (!me) return;
    if (!on || me.getTrackPublication(LK.Track.Source.Microphone)) return void await me.setMicrophoneEnabled(on);
    const [track] = await me.createTracks({ audio: micSetup() });
    try { if (strong()) await track.setProcessor(quieter()); if (call.room !== room) return track.stop(); await me.publishTrack(track); } catch (e) { track.stop(); throw e; }
  });
  const strong = () => !prefs.noise || prefs.noise === 'strong';
  const trouble = (e, what) => {
    console.error(e);
    const name = e?.name;
    if (what === 'screen' && (name === 'NotAllowedError' || window.desktop && /Invalid capture constraints/.test(e?.message))) return;   // they pressed Cancel
    const it = { mic: 'microphone', camera: 'camera', screen: 'screen' }[what];
    toast(name === 'NotAllowedError' ? `Your browser is blocking the ${it}. Allow it in the site settings, next to the address.` : name === 'NotFoundError' ? `No ${it} found` : name === 'NotReadableError' ? `Another app is using the ${it}` : `Could not start the ${it}`);
  };

  call.join = async id => {
    if (call.state !== 'off') { if (call.channel === id) return; await call.leave(); }
    if (!navigator.mediaDevices) { toast('Calls need a secure address, one starting with https'); return; }
    const turn = ++wanted; call.wanted = id;
    Object.assign(call, { channel: id, state: 'joining', holding: false, camera: false, screen: false }); changed();
    const room = new LK.Room({
      adaptiveStream: true, dynacast: true, disconnectOnPageLeave: true,
      audioCaptureDefaults: micSetup(),
      videoCaptureDefaults: { deviceId: prefs.camera || undefined, resolution: LK.VideoPresets.h720.resolution },
      audioOutput: prefs.speaker ? { deviceId: prefs.speaker } : undefined,
    });
    const E = LK.RoomEvent;
    room.on(E.TrackSubscribed, (track, _, p) => { if (track.kind === 'audio') { const el = track.attach(); el.dataset.who = p.identity; ears.append(el); levels(); } changed(); })
      .on(E.TrackUnsubscribed, track => { track.detach().forEach(el => el.remove()); ears.querySelectorAll('audio').forEach(el => el.srcObject || el.remove()); setTimeout(changed); })
      .on(E.TrackUnpublished, () => setTimeout(changed))   // once the library has let go of it
      .on(E.ParticipantConnected, () => changed()).on(E.ParticipantDisconnected, () => { call.blip(600, 400); changed(); })
      .on(E.TrackMuted, () => changed()).on(E.TrackUnmuted, () => changed())
      .on(E.LocalTrackPublished, sync).on(E.LocalTrackUnpublished, sync)
      .on(E.Reconnecting, () => { call.state = 'reconnecting'; changed(); }).on(E.Reconnected, () => { call.state = 'on'; sync(); })
      .on(E.AudioPlaybackStatusChanged, () => { call.silent = !room.canPlaybackAudio; changed(); })
      .on(E.Disconnected, why => {
        ears.replaceChildren();
        if (call.room !== room) return;
        const moved = why === LK.DisconnectReason.DUPLICATE_IDENTITY;
        if (!call.leaving) toast(moved ? 'You joined the call somewhere else' : 'The call ended');
        Object.assign(call, { room: null, channel: 0, state: 'off', holding: false, camera: false, screen: false }); lock(false); call.report(); changed();
      });
    try {
      const { token } = await api('POST', `/channels/${id}/call`);
      await room.connect(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`, token);
      if (turn !== wanted) { room.disconnect(); return; }
      call.lookUpFormats(); call.room = room; call.state = 'on'; call.report(); call.blip(420, 640, 860); lock(true); changed();
      try { await setMic(!call.muted && !prefs.ptt); } catch (e) { call.muted = true; trouble(e, 'mic'); }
      sync();
    } catch (e) {
      console.error(e); room.disconnect();
      if (turn !== wanted) return;
      Object.assign(call, { room: null, channel: 0, state: 'off' }); changed();
      toast(e.fromServer ? e.message : 'Could not connect to the call. The call server may be off, or its ports may be closed.');
    }
  };
  call.leave = async () => {
    wanted++; call.wanted = 0; const room = call.room; call.leaving = true; call.blip(600, 400);
    Object.assign(call, { room: null, channel: 0, state: 'off', holding: false, camera: false, screen: false });
    lock(false); call.report(); changed(); ears.replaceChildren();
    try { await room?.disconnect(); } finally { call.leaving = false; }
  };

  const mic = async on => { try { await setMic(on && !call.hushed); } catch (e) { call.muted = true; trouble(e, 'mic'); } sync(); };
  call.mute = async (to = !call.muted) => { call.muted = to; if (!to && call.deaf) { call.deaf = false; levels(); } call.blip(to ? 300 : 500); await mic(!to && (!prefs.ptt || !!call.holding)); };
  /** Keeps the microphone out of the call while a loop is being recorded. */
  call.hush = async on => { if (!!call.hushed === on) return; call.hushed = on; if (call.state === 'on') await mic(!on && !call.muted && (!prefs.ptt || !!call.holding)); };
  // Who is talking. The call server says so too, but only now and then, and it lets go in every pause. So measure the sound itself.
  const HOLD = 650, quietest = new Map(), until = new Map(), meters = new Map(); call.talking = new Map();   // id → how loud, from 0 to 1
  const unplug = id => { meters.get(id)?.src.disconnect(); meters.delete(id); };
  function loudness(p, own) {
    const pub = p.getTrackPublication(LK.Track.Source.Microphone), t = !(own ? call.muted || call.hushed : pub?.isMuted) && pub?.track?.mediaStreamTrack; if (!t) return 0;
    let m = meters.get(p.identity); if (m?.track !== t) { unplug(p.identity); ctx ||= new AudioContext(); m = { track: t, src: ctx.createMediaStreamSource(new MediaStream([t])), meter: ctx.createAnalyser(), data: new Float32Array(2048) }; m.meter.fftSize = 2048; m.src.connect(m.meter); meters.set(p.identity, m); }
    if (ctx.state !== 'running') { ctx.resume().catch(() => {}); return p.isSpeaking ? p.audioLevel : 0; }
    m.meter.getFloatTimeDomainData(m.data); let sum = 0; for (const v of m.data) sum += v * v; return Math.sqrt(sum / m.data.length);
  }
  setInterval(() => {
    if (call.state !== 'on') { if (call.talking.size) { call.talking = new Map(); changed('talking'); } for (const id of [...meters.keys()]) unplug(id); return; }
    const now = performance.now(), on = new Map(), room = call.room; for (const p of [room.localParticipant, ...room.remoteParticipants.values()]) {
      const id = p.identity, l = loudness(p, p === room.localParticipant), low = Math.min(.02, l < (quietest.get(id) ?? .004) ? l : (quietest.get(id) ?? .004) * 1.004 + 1e-6); quietest.set(id, low);   // steady noise in a room isn't talking
      if (l > Math.max(.01, low * 2.5)) until.set(id, now + HOLD); if (until.get(id) > now) on.set(id, l);
    }
    for (const id of [...meters.keys()]) if (id !== room.localParticipant.identity && !room.remoteParticipants.has(id)) unplug(id);
    const moved = on.size !== call.talking.size || [...on.keys()].some(k => !call.talking.has(k)); call.talking = on; if (moved) changed('talking');
  }, 40);
  call.micTrack = () => call.room?.localParticipant.getTrackPublication(LK.Track.Source.Microphone)?.track?.mediaStreamTrack;
  call.deafen = async () => { if (!call.deaf) call.blip(300, 200); call.deaf = !call.deaf; levels(); if (call.deaf && !call.muted) { call.muted = call.byDeaf = true; await mic(false); } else if (!call.deaf && call.byDeaf) { call.byDeaf = false; call.muted = false; await mic(!prefs.ptt); } sync(); };
  call.video = async () => { try { await call.room.localParticipant.setCameraEnabled(!call.camera); } catch (e) { trouble(e, 'camera'); } sync(); };
  call.canShare = !!navigator.mediaDevices?.getDisplayMedia && !/Android|iPhone|iPad/.test(navigator.userAgent);
  // The whole computer's sound includes this call, and everyone would hear themselves. Offer it only where the browser can leave the call out.
  const ownOut = !!navigator.mediaDevices?.getSupportedConstraints?.().restrictOwnAudio;
  // What people can pick when they share. "motion" keeps frames coming, "text" keeps letters sharp.
  call.shareKinds = {
    text: { width: 1920, height: 1080, fps: 30, rate: 5_000_000, hint: 'text' },
    smooth: { width: 1920, height: 1080, fps: 60, rate: 18_000_000, hint: 'motion' },
    best: { width: 2560, height: 1440, fps: 60, rate: 30_000_000, hint: 'motion' },
  };
  // Which video formats this device's graphics hardware can make, according to the browser.
  const hardware = new Set(), line = c => c.mimeType.toLowerCase() + ';' + (c.sdpFmtpLine || '');
  async function format(k) {
    const all = (RTCRtpSender.getCapabilities?.('video')?.codecs || []).filter(c => /\/(h264|vp8|vp9|av1)$/i.test(c.mimeType));
    await Promise.all(all.map(async c => { try {
      const { powerEfficient } = await navigator.mediaCapabilities.encodingInfo({ type: 'webrtc', video: { contentType: c.mimeType + (c.sdpFmtpLine ? ';' + c.sdpFmtpLine : ''), width: k.width, height: k.height, bitrate: k.rate, framerate: k.fps } });
      if (powerEfficient) hardware.add(line(c));
    } catch { /* this browser can't say */ } }));
    const h264 = all.filter(c => /h264/i.test(c.mimeType));
    return h264.length && (k.hint === 'motion' || h264.some(usable)) ? 'h264' : 'vp8';
  }
  const usable = c => /h264/i.test(c.mimeType) && /packetization-mode=1/.test(c.sdpFmtpLine) && !/profile-level-id=(64|42e0)/i.test(c.sdpFmtpLine) && hardware.has(line(c));   // the call server doesn't take 64, and Chrome won't make 42e0 on Nvidia cards
  // The browser sends the first H.264 flavour both sides accept, so put one the graphics card can make first.
  const P = window.RTCPeerConnection?.prototype, addTransceiver = P?.addTransceiver;
  if (addTransceiver) P.addTransceiver = function (what, options) {
    const t = addTransceiver.call(this, what, options);
    try {
      if ((what?.kind || what) === 'video' && options?.direction === 'sendonly') {
        const all = RTCRtpSender.getCapabilities('video').codecs, best = all.filter(usable);
        if (best.length) t.setCodecPreferences([...best, ...all.filter(c => !best.includes(c))]);
      }
    } catch (e) { console.warn('Could not put the graphics card first', e); }
    return t;
  };
  let formats = {};
  call.lookUpFormats = async () => { for (const [n, k] of Object.entries(call.shareKinds)) formats[n] ||= await format(k); };
  call.share = async kind => {
    const me = call.room?.localParticipant; if (!me) return;
    try {
      if (call.screen) await me.setScreenShareEnabled(false);
      else {
        const k = call.shareKinds[kind] || call.shareKinds.text; prefs.share = kind; keep();
        // Ask for the screen straight away: browsers only allow it right after a click.
        await me.setScreenShareEnabled(true, {
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2, ...(ownOut && { restrictOwnAudio: true }) },
          resolution: { width: k.width, height: k.height, frameRate: k.fps }, contentHint: k.hint, selfBrowserSurface: 'exclude', surfaceSwitching: 'include', systemAudio: ownOut ? 'include' : 'exclude',
        }, {
          videoCodec: formats[kind] || 'vp8', screenShareEncoding: { maxBitrate: k.rate, maxFramerate: k.fps, priority: 'high' },
          simulcast: k.hint === 'text',   // a second, smaller copy costs frames
          degradationPreference: k.hint === 'text' ? 'maintain-resolution' : 'maintain-framerate',
          audioPreset: LK.AudioPresets.musicHighQualityStereo, dtx: false,
        });
        await even();
      }
    } catch (e) { trouble(e, 'screen'); }
    sync();
  };
  // Graphics cards refuse pictures with an odd width or height, which windows often have. Shrink those by a hair.
  const even = async () => {
    const t = call.room?.localParticipant.getTrackPublication(LK.Track.Source.ScreenShare)?.track, { width: w, height: h } = t?.mediaStreamTrack.getSettings() || {}, p = t?.sender?.getParameters();
    if (!w || !h || p?.encodings?.length !== 1) return;
    const fits = v => v % 2 < .5;   // even whether the browser rounds or cuts
    let by = 1; while (by < 1.1 && !(fits(w / by) && fits(h / by))) by += .0001;
    if (by >= 1.1 || Math.abs((p.encodings[0].scaleResolutionDownBy || 1) - by) < .0001) return;
    p.encodings[0].scaleResolutionDownBy = by; await t.sender.setParameters(p).catch(e => console.warn('Could not even out the size', e));
  };
  setInterval(() => call.screen && even(), 1000);

  /** How your own screen share is really going out. */
  let before;
  call.shareStats = async () => {
    const t = call.room?.localParticipant.getTrackPublication(LK.Track.Source.ScreenShare)?.track; if (!t?.sender) return null;
    const all = [...(await t.sender.getStats()).values()], find = id => all.find(s => s.id === id), out = all.filter(s => s.type === 'outbound-rtp' && s.kind === 'video' && s.frameHeight).sort((a, b) => b.frameHeight - a.frameHeight)[0];
    if (!out) return null;
    const back = all.find(s => s.type === 'remote-inbound-rtp' && s.ssrc === out.ssrc), way = find(find(out.transportId)?.selectedCandidatePairId), near = find(way?.localCandidateId), far = find(way?.remoteCandidateId), codec = find(out.codecId);
    const was = before?.id === out.id ? before : null; before = out;
    return {
      width: out.frameWidth, height: out.frameHeight, fps: Math.round(out.framesPerSecond || 0), wanted: call.shareKinds[prefs.share] || call.shareKinds.text,
      mbps: was && out.timestamp > was.timestamp ? (out.bytesSent - was.bytesSent) * 8 / (out.timestamp - was.timestamp) / 1000 : null,
      hardware: out.powerEfficientEncoder, by: out.encoderImplementation, codec: codec?.mimeType?.slice(6), flavour: codec?.sdpFmtpLine?.match(/profile-level-id=(\w+)/)?.[1], held: out.qualityLimitationReason,
      lost: back?.fractionLost, delay: back?.roundTripTime ?? way?.currentRoundTripTime, room: way?.availableOutgoingBitrate / 1e6 || null, protocol: near?.relayProtocol || near?.protocol, home: far?.address ? /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(far.address) : null,
      can: [...new Set([...hardware].filter(x => !/=42e0/i.test(x)).map(x => (x.slice(6, x.indexOf(';')) + ' ' + (x.match(/profile-level-id=(\w+)/)?.[1] || '')).trim().toUpperCase()))],
    };
  };
  call.facing = async () => { const t = call.room?.localParticipant.getTrackPublication(LK.Track.Source.Camera)?.track; if (t) { call.back = !call.back; try { await t.restartTrack({ facingMode: call.back ? 'environment' : 'user' }); } catch (e) { trouble(e, 'camera'); } changed(); } };
  call.volume = (id, v) => { call.volumes[id] = v; keep(); levels(); };
  call.set = async (key, v) => {
    prefs[key] = v; keep();
    if (!call.room) return;
    try {
      const kind = { mic: 'audioinput', camera: 'videoinput', speaker: 'audiooutput' }[key];
      if (kind) await call.room.switchActiveDevice(kind, v || 'default');
      if (key === 'noise' || key === 'boost') await (queue = queue.catch(() => {}).then(async () => {
        const track = call.room?.localParticipant.getTrackPublication(LK.Track.Source.Microphone)?.track; if (!track) return;
        await track.stopProcessor(); await track.restartTrack(micSetup()); if (strong()) await track.setProcessor(quieter());
      }));
      if (key === 'ptt') { call.holding = false; await mic(!v && !call.muted); }
    } catch (e) { console.error(e); toast('Could not switch to that device'); }
  };
  call.unblock = () => call.room?.startAudio();

  // Push to talk. A browser only hears the key while this window is in front.
  const typing = e => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && prefs.ptt.length === 1;
  call.hold = on => { if (!prefs.ptt || call.state !== 'on' || on && call.muted || !!call.holding === on) return false; call.holding = on; mic(on); return true; };
  // The Windows app listens everywhere. It must not open the microphone while the key is being typed into a message.
  call.heldAnywhere = on => { const at = document.activeElement; if (on && document.hasFocus() && at && typing({ target: at })) return; call.hold(on); };
  const held = (on, e) => { if (window.desktop || !prefs.ptt || e.code !== prefs.pttCode || on && typing(e)) return; if (call.hold(on) && on) e.preventDefault(); };
  addEventListener('keydown', e => { if (!e.repeat) held(true, e); });
  addEventListener('keyup', e => held(false, e));
  addEventListener('blur', () => { if (call.holding && !window.desktop) { call.holding = false; mic(false); } });

  const clips = new Map();
  /** Every sound of the call as it is now, with how loud you have it: your microphone as others get it, and everybody else. */
  call.heard = () => [...(call.micTrack() && !call.muted ? [{ track: call.micTrack(), volume: 1 }] : []), ...[...call.room?.remoteParticipants.values() || []].flatMap(p => [...p.audioTrackPublications.values()].filter(x => x.track?.mediaStreamTrack).map(x => ({ track: x.track.mediaStreamTrack, volume: call.volumes[p.identity] ?? 1 })))];
  call.stopSounds = () => { for (const a of clips.values()) a.pause(); };
  call.honk = async (src, failed) => {
    if (call.deaf) return;
    const a = clips.get(src) || new Audio(src); clips.delete(src); clips.set(src, a); if (clips.size > 60) clips.delete(clips.keys().next().value);
    a.volume = prefs.honks ?? .6; a.currentTime = 0; if (prefs.speaker) a.setSinkId?.(prefs.speaker).catch(() => {}); a.play().catch(e => { if (e.name === 'NotSupportedError') { clips.delete(src); failed?.(); } });
  };

  let awake;
  async function lock(on) { try { if (on) awake = await navigator.wakeLock?.request('screen'); else { await awake?.release(); awake = null; } } catch { /* not allowed while hidden */ } }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && call.state === 'on') lock(true); });
  return call;
}
