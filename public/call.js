// Voice, video and screen sharing, through the LiveKit media server.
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

  call.report = () => live({ t: 'voice', channel: call.state === 'on' ? call.channel : null, muted: call.muted || !!prefs.ptt && !call.holding, deaf: call.deaf, video: call.camera, screen: call.screen });
  const level = p => p.setVolume(call.deaf ? 0 : call.volumes[p.identity] ?? 1);
  const levels = () => call.room?.remoteParticipants.forEach(p => { level(p); p.setVolume(call.deaf ? 0 : call.volumes[p.identity] ?? 1, LK.Track.Source.ScreenShareAudio); });

  function sync() {
    const me = call.room?.localParticipant;
    call.camera = !!me?.isCameraEnabled; call.screen = !!me?.isScreenShareEnabled;
    call.report(); changed();
  }
  const trouble = (e, what) => {
    console.error(e);
    const name = e?.name;
    if (what === 'screen' && name === 'NotAllowedError') return;   // they pressed Cancel
    const it = { mic: 'microphone', camera: 'camera', screen: 'screen' }[what];
    toast(name === 'NotAllowedError' ? `Your browser is blocking the ${it}. Allow it in the site settings, next to the address.` : name === 'NotFoundError' ? `No ${it} found` : name === 'NotReadableError' ? `Another app is using the ${it}` : `Could not start the ${it}`);
  };

  call.join = async id => {
    if (call.state !== 'off') { if (call.channel === id) return; await call.leave(); }
    if (!navigator.mediaDevices) { toast('Calls need a secure address, one starting with https'); return; }
    const turn = ++wanted;
    Object.assign(call, { channel: id, state: 'joining', camera: false, screen: false }); changed();
    const room = new LK.Room({
      adaptiveStream: true, dynacast: true, disconnectOnPageLeave: true,
      audioCaptureDefaults: { deviceId: prefs.mic || undefined, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      videoCaptureDefaults: { deviceId: prefs.camera || undefined, resolution: LK.VideoPresets.h720.resolution },
      audioOutput: prefs.speaker ? { deviceId: prefs.speaker } : undefined,
    });
    const E = LK.RoomEvent;
    room.on(E.TrackSubscribed, (track, _, p) => { if (track.kind === 'audio') { const el = track.attach(); el.dataset.who = p.identity; ears.append(el); levels(); } changed(); })
      .on(E.TrackUnsubscribed, track => { track.detach().forEach(el => el.remove()); changed(); })
      .on(E.ParticipantConnected, () => { call.blip(520, 780); changed(); }).on(E.ParticipantDisconnected, () => { call.blip(600, 400); changed(); })
      .on(E.ActiveSpeakersChanged, () => changed('talking')).on(E.TrackMuted, () => changed()).on(E.TrackUnmuted, () => changed())
      .on(E.LocalTrackPublished, sync).on(E.LocalTrackUnpublished, sync)
      .on(E.Reconnecting, () => { call.state = 'reconnecting'; changed(); }).on(E.Reconnected, () => { call.state = 'on'; sync(); })
      .on(E.AudioPlaybackStatusChanged, () => { call.silent = !room.canPlaybackAudio; changed(); })
      .on(E.Disconnected, why => {
        ears.replaceChildren();
        if (call.room !== room) return;
        const moved = why === LK.DisconnectReason.DUPLICATE_IDENTITY;
        if (!call.leaving) toast(moved ? 'You joined the call somewhere else' : 'The call ended');
        Object.assign(call, { room: null, channel: 0, state: 'off', camera: false, screen: false }); lock(false); call.report(); changed();
      });
    try {
      const { token } = await api('POST', `/channels/${id}/call`);
      await room.connect(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`, token);
      if (turn !== wanted) { room.disconnect(); return; }
      call.room = room; call.state = 'on'; call.report(); call.blip(420, 640, 860); lock(true); changed();
      try { await room.localParticipant.setMicrophoneEnabled(!call.muted && !prefs.ptt); } catch (e) { call.muted = true; trouble(e, 'mic'); }
      sync();
    } catch (e) {
      console.error(e); room.disconnect();
      if (turn !== wanted) return;
      Object.assign(call, { room: null, channel: 0, state: 'off' }); changed();
      toast(e.fromServer ? e.message : 'Could not connect to the call. The call server may be off, or its ports may be closed.');
    }
  };
  call.leave = async () => {
    wanted++; const room = call.room; call.leaving = true; call.blip(600, 400);
    Object.assign(call, { room: null, channel: 0, state: 'off', camera: false, screen: false });
    lock(false); call.report(); changed(); ears.replaceChildren();
    try { await room?.disconnect(); } finally { call.leaving = false; }
  };

  const mic = async on => { try { await call.room?.localParticipant.setMicrophoneEnabled(on); } catch (e) { call.muted = true; trouble(e, 'mic'); } sync(); };
  call.mute = async (to = !call.muted) => { call.muted = to; if (!to && call.deaf) { call.deaf = false; levels(); } call.blip(to ? 300 : 500); if (!prefs.ptt) await mic(!to); else sync(); };
  call.deafen = async () => { if (!call.deaf) call.blip(300, 200); call.deaf = !call.deaf; levels(); if (call.deaf && !call.muted) { call.muted = call.byDeaf = true; await mic(false); } else if (!call.deaf && call.byDeaf) { call.byDeaf = false; call.muted = false; await mic(!prefs.ptt); } sync(); };
  call.video = async () => { try { await call.room.localParticipant.setCameraEnabled(!call.camera); } catch (e) { trouble(e, 'camera'); } sync(); };
  call.canShare = !!navigator.mediaDevices?.getDisplayMedia && !/Android|iPhone|iPad/.test(navigator.userAgent);
  call.share = async () => { try { await call.room.localParticipant.setScreenShareEnabled(!call.screen, { audio: true, resolution: LK.ScreenSharePresets.h1080fps30.resolution, contentHint: 'detail', selfBrowserSurface: 'exclude', surfaceSwitching: 'include', systemAudio: 'include' }); } catch (e) { trouble(e, 'screen'); } sync(); };
  call.facing = async () => { const t = call.room?.localParticipant.getTrackPublication(LK.Track.Source.Camera)?.track; if (t) { call.back = !call.back; try { await t.restartTrack({ facingMode: call.back ? 'environment' : 'user' }); } catch (e) { trouble(e, 'camera'); } changed(); } };
  call.volume = (id, v) => { call.volumes[id] = v; keep(); levels(); };
  call.set = async (key, v) => {
    prefs[key] = v; keep();
    if (!call.room) return;
    try {
      const kind = { mic: 'audioinput', camera: 'videoinput', speaker: 'audiooutput' }[key];
      if (kind) await call.room.switchActiveDevice(kind, v || 'default');
      if (key === 'ptt') await mic(!v && !call.muted);
    } catch (e) { console.error(e); toast('Could not switch to that device'); }
  };
  call.unblock = () => call.room?.startAudio();

  // Push to talk. A browser only hears the key while this window is in front.
  const typing = e => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && prefs.ptt.length === 1;
  const held = (on, e) => { if (!prefs.ptt || e.code !== prefs.pttCode || call.state !== 'on' || call.muted || on && typing(e) || !!call.holding === on) return; if (on) e.preventDefault(); call.holding = on; mic(on); };
  addEventListener('keydown', e => { if (!e.repeat) held(true, e); });
  addEventListener('keyup', e => held(false, e));
  addEventListener('blur', () => { if (call.holding) { call.holding = false; mic(false); } });

  const clips = new Map();
  call.honk = file => {
    if (call.deaf) return;
    const a = clips.get(file) || new Audio('/files/' + file); clips.set(file, a);
    a.volume = prefs.honks ?? .6; a.currentTime = 0; if (prefs.speaker) a.setSinkId?.(prefs.speaker).catch(() => {}); a.play().catch(() => {});
  };

  let awake;
  async function lock(on) { try { if (on) awake = await navigator.wakeLock?.request('screen'); else { await awake?.release(); awake = null; } } catch { /* not allowed while hidden */ } }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && call.state === 'on') lock(true); });
  return call;
}
