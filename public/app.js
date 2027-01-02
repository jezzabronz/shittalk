import { makeCall } from '/call.js?v={{v}}';
import { makeLoops, barOf } from '/loops.js?v={{v}}';
import { makeMix } from '/mix.js?v={{v}}';
import { makeServers } from '/servers.js?v={{v}}';
import { makePhone } from '/phone.js?v={{v}}';
import { makePanes } from '/panes.js?v={{v}}';
import { suggest } from '/suggest.js?v={{v}}';
import { makeMore } from '/more.js?v={{v}}';
import { makeClips } from '/clips.js?v={{v}}';
import { makeSynth, SOUNDS as VOICES, SCALES, KIT, silent, lasts } from '/synth.js?v={{v}}';

// Set when this is one of several chats beside each other: which chat it is, and the page around it.
const pane = window !== parent && +new URLSearchParams(location.search).get('pane') || 0, above = pane ? parent.panes : null;

// ---------- Small helpers ----------
const $ = s => document.querySelector(s);
/** h('button.ghost', { onclick }, child, ...). Text is always added as text, never as HTML. */
function h(what, props, ...kids) {
  const [tag, ...cls] = what.split('.'), e = document.createElement(tag || 'div');
  if (cls.length) e.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'style') for (const [n, x] of Object.entries(v)) e.style.setProperty(n, x);
    else if (k === 'class') e.className += ' ' + v;
    else if (k in e && !/^(list|form)$/.test(k)) e[k] = v; else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter(x => x != null && x !== false));
  return e;
}
const fill = (e, ...kids) => e.replaceChildren(...kids.flat(3).filter(x => x != null && x !== false));
const icon = n => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); s.setAttribute('class', 'i'); s.setAttribute('aria-hidden', 'true'); u.setAttribute('href', '/icons.svg?v={{v}}#' + n); s.append(u); return s; };
const tap = (name, label, onclick, props = {}) => h('button.ghost', { type: 'button', title: label, 'aria-label': label, onclick, ...props }, icon(name));
const toast = (text, action) => { const t = h('div.toast', null, text, action && h('button.btn.zing', { onclick: () => { t.remove(); action[1](); } }, action[0])); $('#toasts').append(t); setTimeout(() => t.remove(), action ? 20_000 : 5000); return t; };
async function api(method, path, body) {
  let r;
  try { r = await fetch('/api' + path, { method, headers: { 'x-shittalk': '1', ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body), ...(path === '/hello' && { signal: AbortSignal.timeout(5000) }) }); } catch { throw Object.assign(new Error('Can\'t reach the server'), { fromServer: true }); }
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(out.error || 'Something went wrong'), { fromServer: true, code: r.status, leader: out.leader });
  return out;
}
const attempt = async work => { try { return await work(); } catch (e) { if (!e.fromServer) console.error(e); toast(e.fromServer ? e.message : 'Something went wrong'); return null; } };
const size = n => n < 1e6 ? Math.max(1, Math.round(n / 1000)) + ' kB' : (n / 1e6).toFixed(1) + ' MB';
const touch = matchMedia('(pointer: coarse)').matches;
const handheld = /Android|iPhone|iPad|iPod/.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
const clock = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dayOf = t => new Date(t).toDateString();
const dayName = t => { const d = dayOf(t), now = Date.now(); return d === dayOf(now) ? 'Today' : d === dayOf(now - 864e5) ? 'Yesterday' : new Date(t).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); };

function sheet(title, build, cls = '') {
  const box = h('div'), d = h('dialog', { class: cls, 'aria-label': title }, h('header', null, h('h2', null, title), tap('x', 'Close', () => d.close())), box);
  d.addEventListener('close', () => { d.remove(); d.done?.(); });
  d.addEventListener('mousedown', e => { if (e.target === d) d.close(); });
  document.body.append(d); d.redraw = () => box.replaceChildren(...[build(d)].flat().filter(Boolean)); d.redraw(); d.showModal();
  return d;
}
const sure = (title, text, yes) => new Promise(ok => { const d = sheet(title, () => [h('p', null, text), h('div.line', null, h('button.btn.stop', { onclick: () => { ok(true); d.close(); } }, yes), h('button.btn', { onclick: () => d.close() }, 'Cancel'))]); d.done = () => ok(false); });

// ---------- Signing in ----------
function gate() {
  if (pane) { dead = true; return; } panes.clear();
  $('#app').hidden = true; const g = $('#gate'); g.hidden = false; servers.here = null; drawServers(); phone?.tell('gate'); phone?.look();
  const code = /join=([\w-]+)/.exec(location.hash)?.[1];
  let slave = ''; const form = (title, intro, fields, button, go) => {
    const bad = h('p.bad', { role: 'alert' }), b = h('button.btn.zing', null, button);
    g.replaceChildren(h('form', { onsubmit: async e => { e.preventDefault(); bad.textContent = ''; b.disabled = true; try { await go(Object.fromEntries(new FormData(e.target))); history.replaceState(null, '', '/'); start(); } catch (x) { bad.textContent = x.message; } b.disabled = false; } },
      h('img', { src: '/icon.svg?v={{v}}', alt: '' }), h('h1', null, title), slave && h('p.hint', null, `This is ${slave}, a slave server. The master is down, and everything works here too.`), intro && h('p.hint', null, intro), fields, bad, b));
    g.querySelector('input')?.focus();
  };
  const name = h('label', null, 'Name', h('input', { name: 'name', required: true, minLength: 2, maxLength: 24, autocomplete: 'username', autocapitalize: 'none', spellcheck: false }));
  const pass = fresh => h('label', null, fresh ? 'New password' : 'Password', h('input', { name: 'password', type: 'password', required: true, minLength: fresh ? 10 : 1, autocomplete: fresh ? 'new-password' : 'current-password' }), fresh && h('span.hint', null, 'At least 10 characters'));
  const signIn = intro => form('Good to see you again', intro || 'New here? You need an invite link from someone inside.', [name, pass()], 'Sign in', d => api('POST', '/login', d));
  if (!code) signIn(); fetch('/health').then(r => r.json()).then(x => { if (x.server > 0 && x.leading) { slave = x.name; if (!code && !g.querySelector('[name=password]')?.value) signIn(); } }).catch(() => {});
  if (!code) return;
  api('GET', '/invite/' + code).then(i => {
    const join = d => api('POST', '/join', { ...d, code });
    if (i.reset) form(`New password for ${i.reset}`, '', [pass(true)], 'Save and sign in', join);
    else if (i.setup) form('Welcome to {{app}}', 'You\'re the first one here, so you\'ll be the owner. Pick a name and a password.', [name, pass(true)], 'Set it up', join);
    else {
      const signUp = () => form(`${i.by || 'Someone'} let you in`, `Join ${i.place}. Pick a name for everyone to see, and a password.`, [name, pass(true)], 'Join', join);
      if (installed() || !ownApp()) return signUp();
      const page = (title, ...kids) => { g.replaceChildren(h('form', { onsubmit: e => e.preventDefault() }, h('img', { src: '/icon.svg?v={{v}}', alt: '' }), h('h1', null, title), ...kids)); g.querySelector('.way, .btn')?.focus(); };
      const how = () => page(`${i.by || 'Someone'} let you in`, h('p.hint', null, `How do you want to use ${i.place}?`), ...ways(() => page(`Get the ${ownApp()} app`, ...appSteps(location.origin + '/#join=' + code), h('button.btn', { type: 'button', onclick: how }, 'Back')), () => { webLater = true; signUp(); }, signUp));
      how();
    }
  }, e => signIn(e.message));
}

// ---------- What we know ----------
const S = { users: new Map(), online: new Set(), idle: new Set(), phones: new Set(), devices: {}, channels: [], icons: {}, emojis: [], reports: 0, unread: {}, voices: [], sounds: [], logs: new Map(), here: 0, typing: new Map(), drafts: {} };
let ws, retry = 0, dead = false;
const say = m => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); };
const desktop = pane ? null : window.desktop;   // only there in the Windows app
const phone = pane ? null : makePhone({   // only there in the Android app
  open: m => { if (chan(m.channel)) { document.querySelectorAll('dialog').forEach(d => d.close()); open(m.channel); } },
  answer: m => { if (chan(m.channel)) { document.querySelectorAll('dialog').forEach(d => d.close()); open(m.channel); if (call.channel !== m.channel) call.join(m.channel); } },
  mute: () => call.state === 'on' && call.mute(), leave: () => call.state !== 'off' && call.leave(),
  back() { const d = [...document.querySelectorAll('dialog[open]')].at(-1); if (d) d.close(); else if ($('#app').classList.contains('with-people') && innerWidth <= 1080) people(true); else if (S.deck) { S.deck = null; drawStage(); } else if ($('#app').classList.contains('in') && innerWidth <= 760) $('#back').click(); else phone.tell('home'); },
  share: m => shared(m), pushed() { const d = $('dialog.settings'); if (d && !d.contains(document.activeElement?.closest('input,select'))) d.redraw(); tips(); },
});
const call = makeCall({ api, toast, live: say, changed: only => { if (only === 'talking') { talking(); if (S.me && call.talking.has(String(S.me.id))) { still.spoke = Date.now(); if (still.on) judge(); } } else { if (call.state === 'off' && clips.on) endClip(); if (call.state === 'off' && loops.on) { quietKeys(); synth.stop(); mix.stop(); loops.stop(); } loops.level(); synth.level(); mix.level(); drawTop(); drawStage(); drawMe(); tellDesktop(); tellPhone(); } } });
const loops = makeLoops({ say, prefs: call.prefs, call, changed: () => drawDeck(), moved: () => synth.retime() });
const synth = makeSynth({ say, loops, prefs: call.prefs, call, lit: () => lightKeys() });
const mix = makeMix({ loops, prefs: call.prefs, call, changed: () => drawMix(), failed: t => toast(`Couldn't load ${t.name}`) });
const clips = makeClips({ loops, synth, mix, call, changed: () => drawStage(), full: () => endClip() });
const servers = pane ? { list: [], take() {}, drop() {}, me() {}, away: () => false, signedOut() {}, arrive: async () => null, seek: async () => false } : makeServers({ desktop, changed: () => drawServers(), old: () => { if (!S.oldApp) toast('Another server is in charge now, but this Windows app is too old to follow. Get the new one in Settings, or use your browser.'); S.oldApp = true; },
  carry: () => { if (S.here) S.drafts[S.here] = $('#composer textarea')?.value || ''; panes.saveDrafts(); return { here: S.here, panes: panes.ids(), drafts: Object.fromEntries(Object.entries(S.drafts).filter(([, t]) => t)), call: call.wanted || 0, muted: call.muted, deaf: call.deaf }; } });
let told; const tellDesktop = () => { if (!desktop) return; const now = { on: call.state === 'on', muted: call.muted, deaf: call.deaf }; if (JSON.stringify(now) !== told) { told = JSON.stringify(now); desktop.state(now); } };
const tellPhone = () => { if (!phone) return; const on = call.state === 'on' || call.state === 'reconnecting', c = on && chan(call.channel); phone.call(on ? { on, name: c ? title(c) : 'Call', channel: call.channel, muted: call.muted, video: call.camera } : { on: false }); };
const user = id => S.users.get(id) || { id, name: 'Someone', hue: 0, role: 'member' };
const chan = id => S.channels.find(c => c.id === id);
const mate = c => user(c.with.find(x => x !== S.me.id));
const mates = c => c.with.filter(x => x !== S.me.id).map(user);
const title = c => c.group ? c.name || mates(c).map(u => u.name).join(', ') || 'Just you' : c.kind === 'dm' ? mate(c).name : c.name;
/** The picture of a private chat: the other person, or a few heads for a group. */
/** The icon somebody chose for a channel (c7), a server (s0) or the whole place. */
const ownIcon = (what, s) => { const i = S.icons?.[what]; return i ? h('span.face.own', { style: { '--s': s + 'px' }, 'aria-hidden': 'true' }, i.startsWith('e:') ? h('span.emo', null, M.emoji(i.slice(2))) : h('img', { src: '/files/' + i, alt: '' })) : null; };
const chatFace = (c, s) => c.group ? ownIcon('c' + c.id, s) || h('span.face.many', { style: { '--s': s + 'px' }, 'aria-hidden': 'true' }, icon('users')) : face(mate(c), s, presence(mate(c).id));
const isAdmin = () => S.me.role !== 'member';
/** Members can be allowed some of what admins do: invite, channels, messages, people or place. */
const can = what => isAdmin() || !!S.me.can?.includes(what);
const power = u => ({ member: 0, admin: 1, owner: 2 })[u.role] + (u.role !== 'member' || u.can?.includes('people') ? .5 : 0), outranks = u => power(S.me) > power(u);
/** A small computer or phone. Green: in use. Orange: on, but nothing touched for five minutes. Nothing, and a grey face: offline. */
const presence = id => !S.online.has(id) ? 'off' : 'on' + (S.phones.has(id) ? ' handheld' : '') + (S.idle.has(id) ? ' idle' : '');
const doing = d => d.call ? (d.state === 'away' ? 'In a call, away' : 'In a call') : { active: 'Active', away: 'Away', behind: 'In the background' }[d.state];
/** Every device somebody is here with: a picture of it, and how it is doing. What it is exactly shows when you point at it. */
const deviceLines = id => h('span.devs', null, S.devices[id]?.length ? S.devices[id].map(d => { const what = `${d.name}, ${d.app ? 'app' : 'browser'}`; return h('small.device', { class: d.state, title: what, role: 'img', 'aria-label': `${what}: ${doing(d)}` }, icon(d.phone ? 'a-phone' : 'a-pc'), doing(d)); }) : h('small', null, 'Offline'));
const face = (u, s, on) => h('span.face', { class: on || '', style: { '--hue': u.hue, ...(s && { '--s': s + 'px' }) }, 'aria-hidden': 'true' }, u.avatar ? h('img', { src: '/files/' + u.avatar, alt: '' }) : [...u.name][0].toUpperCase(), /^on/.test(on || '') && h('span.badge', null, icon(/handheld/.test(on) ? 'a-phone' : 'a-pc')));

const M = makeMore({ h, fill, icon, tap, toast, api, attempt, sheet, sure, S, user, chan, title, face, upload: (...a) => upload(...a), messageView: (...a) => messageView(...a), isAdmin, can, picker: (...a) => picker(...a), pickPeople, groupSheet, editChannel, profile: id => profile(id), recorder: () => recorder(), open: id => open(id), redraw: () => drawLog('keep'), jump: (...a) => jump(...a), settle: () => settle(), sent: (...a) => sent(...a), square: f => square(f), ownIcon, size, $, touch, clock, call, phone, elsewhere: m => pane && m.channel !== pane && (above.go(m), true) });
async function start() {
  dead = false; const bag = await servers.arrive(api); if (bag) S.bag = bag;
  try { await api('GET', '/hello'); } catch (e) {
    if (e.code === 401) return gate();
    if (await servers.seek(e.leader)) return connect(); if (servers.going) return; if (!S.told && !pane) toast(e.message); S.told = true; return setTimeout(start, 2000);
  }
  connect();
}
let last = 0, late = 0;   // when we last heard anything, so that a server that vanished without a word is noticed
function connect() {
  const mine = ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/live?${handheld ? 'on=phone&' : ''}${pane ? 'pane=1' : ''}`); last = Date.now(); late = 0;
  ws.onmessage = e => { last = Date.now(); late = 0; const m = JSON.parse(e.data); heard[m.t]?.(m); };
  ws.onclose = e => { if (ws === mine) lost(e.code); };
}
setInterval(() => { if (last && ws?.readyState < 2 && Date.now() - last > 12_000 && ++late > 1) { const w = ws; ws = null; last = 0; w.close(); lost(); } }, 1500);
function lost(code) {
  if (dead || servers.going) return;
  if (code === 4001) { call.state !== 'off' && call.leave(); return gate(); }
  document.body.classList.add('lost'); servers.drop(); if (!pane && retry === 2 && servers.list.length < 2) toast('Lost the connection. Trying again.');
  setTimeout(async () => {
    try { await api('GET', '/hello'); } catch (x) { if (x.code === 401) return gate(); if (servers.list.length > 1 || x.leader) { if (!await servers.seek(x.leader)) { if (!servers.going) lost(); return; } } }
    connect();
  }, Math.min(servers.list.length > 1 ? 2500 : 15_000, 500 * 2 ** retry++) * (.7 + Math.random() * .6));
}
const tellServers = () => phone?.tell('servers', { urls: servers.list.map(s => s.url).filter(Boolean) });
/** What the Windows app needs to let you answer from a popup. */
const answerable = m => ({ reply: true, thread: m.thread, suggest: m.card ? [] : suggest(m.text, m.gif || m.files?.length) });
const heard = {
  ready(m) {
    const again = !!S.me; retry = 0; S.told = false; document.body.classList.remove('lost'); if (call.state === 'off') call.wanted = 0;
    if (S.version && S.version !== m.version && call.state === 'off') return location.reload();
    Object.assign(S, { me: m.me, version: m.version, place: m.place, channels: m.channels, unread: m.unread, sounds: m.sounds, emojis: m.emojis, icons: m.icons, reports: m.reports, previews: m.previews, voices: m.voices, gifKey: m.gifKey, webSounds: m.webSounds, pushKey: m.pushKey, maxFile: m.maxFile, maxSound: m.maxSound, online: new Set(m.online), idle: new Set(m.idle), phones: new Set(m.phones), devices: m.devices, users: new Map(m.users.map(u => [u.id, u])) });
    fill($('#about'), `{{app}} ${m.version} · `, h('a', { href: 'https://github.com/jezzabronz/shittalk', target: '_blank', rel: 'noopener noreferrer' }, 'GitHub'));
    $('#gate').hidden = true; $('#gate').replaceChildren(); $('#app').hidden = false; S.logs.clear();
    still.told = 0; say({ t: 'visible', on: !document.hidden }); if (still.on) say({ t: 'idle', on: true }); if (call.state === 'on') call.report();
    servers.take(m.servers, m.pass); drawAll(); tellServers(); lookNewer(); if (phone) { phone.look(); phone.tell('ready'); phone.tell('push', { key: m.pushKey }); tellPhone(); }
    const bag = S.bag; S.bag = null; if (bag) { Object.assign(S.drafts, bag.drafts); }
    if (pane) { S.drafts[pane] ??= above.draft(pane); return chan(pane) ? open(pane) : above.close(pane); }
    const asked = +/c=(\d+)/.exec(location.hash)?.[1]; history.replaceState(null, '', '/');
    const last = +localStorage.getItem('here'), first = chan(asked) || chan(bag?.here) || chan(S.here) || chan(last) || S.channels.find(c => c.kind === 'text') || S.channels[0];
    if (first) open(first.id, !again && !asked && !bag?.here && innerWidth <= 760); if (!again) { panes.restore(bag?.panes || panes.kept()); tips(); } else panes.tidy();
    if (webLater) { webLater = false; const d = sheet('You\'re in', () => [h('p', null, 'One last step: install the web app, so it gets its own icon and window.'), h('button.btn.zing', { onclick: () => { d.close(); webInstall(); } }, icon('download'), 'Install'), h('button.btn', { onclick: () => d.close() }, 'Not now')]); }
    if (bag?.call && chan(bag.call)) { call.muted = !!bag.muted; call.deaf = !!bag.deaf; call.join(bag.call); }
  },
  message({ message: m, to }) {
    if (m.thread) { const there = (M.inThread(m) || panes.thread(m.thread)) && !document.hidden; if (!pane && to?.includes(S.me.id) && m.user !== S.me.id && !there && !M.hush(m, true)) { if (!phone?.quiet()) ding(); toast(`${user(m.user).name} replied in a thread: ${M.brief(m).slice(0, 80)}`, ['Show', () => M.go(m)]); desktop?.popup({ title: `${user(m.user).name}, in a thread`, text: M.brief(m), channel: m.channel, ...answerable(m) }); } return; }
    const log = S.logs.get(m.channel); if (log?.later) { if (m.user === S.me.id && !m.hook && !m.note && m.channel === S.here) latest(); } else if (log && !log.list.some(x => x.id === m.id)) { log.list.push(m); S.justIn = m.id; }
    if (m.note) { if (m.channel === S.here) { drawLog('keep'); if (!document.hidden && atEnd()) seen(m.channel); } return; }
    const typed = m.channel + ':' + m.user; clearTimeout(S.typing.get(typed)); S.typing.delete(typed); drawTyping();
    const tiled = panes.counts(m.channel), looking = (tiled ? panes.shown(m.channel) : m.channel === S.here && $('#log').offsetParent) && !document.hidden && (!(desktop || above?.desktop) || (pane ? parent : window).document.hasFocus());
    if ((m.user !== S.me.id || m.hook) && (m.hook || !M.blocked(m.user))) { if (tiled); else if (looking && atEnd()) seen(m.channel); else S.unread[m.channel] = (S.unread[m.channel] || 0) + 1; if (!pane && (!looking || desktop && S.me.pcToo) && !M.hush(m, tagged(m.text)) && S.me.notify !== 'none' && (S.me.notify === 'all' || chan(m.channel)?.kind === 'dm' || tagged(m.text))) { if (!looking && !phone?.quiet()) ding(); const c = chan(m.channel); desktop?.popup({ title: (m.hook || user(m.user).name) + (c && (c.kind !== 'dm' || c.group) ? ` in ${title(c)}` : ''), text: m.text || m.card?.title || (m.gif ? 'Sent a GIF' : 'Sent a file'), channel: m.channel, ...answerable(m) }); } }
    if (m.channel === S.here) drawLog(m.user === S.me.id && !log?.later ? 'end' : 'keep');
    drawLists(); if (m.channel === S.here) drawTop();
  },
  changed({ message: m }) { M.changed(m); if (m.thread) return; const l = S.logs.get(m.channel)?.list, i = l?.findIndex(x => x.id === m.id); if (i >= 0) l[i] = m; if (m.channel === S.here) drawLog('keep'); },
  gone({ id, channel }) { M.gone(id); const log = S.logs.get(channel); if (log) log.list = log.list.filter(x => x.id !== id); if (channel === S.here) drawLog('keep'); },
  typing({ channel, user: u }) { if (M.blocked(u)) return; const k = channel + ':' + u; clearTimeout(S.typing.get(k)); S.typing.set(k, setTimeout(() => { S.typing.delete(k); drawTyping(); }, 4500)); drawTyping(); },
  users(m) { S.users = new Map(m.users.map(u => [u.id, u])); Object.assign(S.me, S.users.get(S.me.id)); drawAll(); drawLog('keep'); },
  online(m) { S.online = new Set(m.online); S.idle = new Set(m.idle); S.phones = new Set(m.phones); S.devices = m.devices; for (const e of document.querySelectorAll('[data-devices]')) fill(e, deviceLines(+e.dataset.devices)); drawLists(); drawPeople(); if (chan(S.here)?.kind === 'dm') drawTop(); },
  channels(m) { S.channels = m.channels; if (pane && !chan(pane)) return above.close(pane); panes.tidy(); if (call.channel && !chan(call.channel)) call.leave(); if (!chan(S.here) && S.channels[0]) open(S.channels[0].id); else { drawLists(); drawTop(); } },
  voice(m) { const was = S.voices; for (const v of m.voices) if (v.rec && v.user !== S.me.id && v.channel === call.channel && !was.some(x => x.user === v.user && x.rec)) toast(`${user(v.user).name} is recording the call`); arrivals(was, m.voices); S.voices = m.voices; drawLists(); drawStage(); },
  sounds(m) { S.sounds = m.sounds; drawDeck(); },
  loop(m) { loops.take(m); }, hit(m) { loops.hit(m); }, note(m) { synth.note(m); }, mix(m) { mix.take(m); }, crate(m) { mix.crate(m); }, clock(m) { loops.clock(m); },
  servers(m) { servers.take(m.servers); tellServers(); }, move() { retry = 0; },
  place(m) { S.place = m.name; drawLists(); }, gifs(m) { S.gifKey = m.key; }, web(m) { S.webSounds = m.on; },
  hush() { call.stopSounds(); clips.hush(); },
  mine(m) { Object.assign(S.me, m.me); drawAll(); drawLog('keep'); }, emojis(m) { S.emojis = m.emojis; drawLog('keep'); drawAll(); }, previews(m) { S.previews = m.on; }, remind(m) { if (!M.calm() && !phone?.quiet()) ding(); M.remind(m); },
  reports(m) { if (m.n > S.reports) toast('Somebody reported a message', ['Look', () => settings('watch')]); S.reports = m.n; M.freshWatch(); drawMe(); },
  icons(m) { S.icons = m.icons; drawAll(); drawServers(); },
  late(m) { toast(`A message for later was not sent. ${m.why}`, ['Show', () => M.laterSheet(m.channel)]); },
  seen(m) { const log = S.logs.get(m.channel); if (!log) return; (log.seen ||= {})[m.user] = m.last; if (m.channel === S.here) drawLog('keep'); },
  honk(m) { const s = m.web ? { ...m.web, emoji: '🌐' } : S.sounds.find(x => x.id === m.sound); if (!s) return; call.honk(srcOf(s), () => m.user === S.me.id && toast('That sound isn\'t online any more')); clips.honk(srcOf(s)); const t = document.querySelector(`.tile[data-who="${m.user}"]`); if (t) { const w = h('span.pops', { onanimationend: () => w.remove() }, s.emoji); t.append(w); setTimeout(() => w.remove(), 1500); } },
  ring(m) { if (call.channel === m.channel) return; desktop?.popup({ title: `${user(m.user).name} is calling`, text: 'Click to open the chat and answer.', channel: m.channel }); const t = toast(`${user(m.user).name} is calling`, ['Answer', () => { stop(); open(m.channel); call.join(m.channel); }]); let n = 0; const timer = setInterval(() => { if (++n > 9 || !S.voices.some(v => v.channel === m.channel) && n > 1) return stop(); if (!phone?.quiet()) call.blip(660, 880, 660, 880); }, 2000), stop = () => { clearInterval(timer); t.remove(); }; if (!phone?.quiet()) call.blip(660, 880, 660, 880); },
  moved() { if (call.state !== 'off') call.leave(); },
  error(m) { toast(m.text); },
  out(m) { dead = true; if (pane) return; if (call.state !== 'off') call.leave(); S.me = null; gate(); toast(m.why); },
};

if (pane) for (const k of ['honk', 'ring', 'voice', 'loop', 'hit', 'note', 'mix', 'crate', 'clock', 'sounds', 'moved', 'remind', 'reports', 'late', 'hush']) heard[k] = () => {};   // the page around this one does these
const panes = makePanes({ h, desk: $('#desk'), main: $('#main'), S, chan, title, toast, changed: () => { drawLists(); drawTop(); } });
if (!pane) window.panes = Object.assign(panes, { open: id => open(id), go: m => M.go(m), used: () => used(), call: async id => { await open(id); call.join(id); } });
else {
  window.pane = { draft: () => S.editing ? S.drafts[pane] || '' : $('#composer textarea')?.value ?? null, focus: () => $('#composer textarea')?.focus(), thread: () => M.thread?.id };
  for (const k of ['keydown', 'keyup']) addEventListener(k, e => { if (k === 'keyup' || !e.target.closest?.('textarea, select, input, [contenteditable]')) above.key(e); });
}
/** Choose another chat to have beside this one. Also: drag one over from the list, or Ctrl+click it. */
function addPane() {
  const list = S.channels.filter(c => c.kind !== 'voice' && c.id !== S.here && !panes.has(c.id));
  const d = sheet('Open beside this chat', () => list.length ? [...list.map(c => h('button.person', { onclick: () => { d.close(); panes.add(c.id); } }, c.kind === 'dm' ? chatFace(c, 34) : ownIcon('c' + c.id, 34) || icon(c.private ? 'lock' : 'hash'), h('span', null, title(c)))), !touch && h('p.hint', null, 'You can also drag a chat over from the list, or hold Ctrl and click it.')] : h('p.hint', null, 'There is no other chat to open.'));
}

// ---------- Side bar ----------
function drawAll() { drawLists(); drawMe(); drawPeople(); drawTop(); drawStage(); }
function drawLists() {
  if (!S.me) return; if (pane) return above.unread(pane, S.unread[pane] || 0);
  $('#place').textContent = S.place; $('#mark').replaceChildren(ownIcon('place', 32) || h('img', { src: '/icon.svg?v={{v}}', alt: '' }));
  const inv = $('#invite'); inv.hidden = !can('invite'); inv.title = 'Invite someone'; inv.setAttribute('aria-label', 'Invite someone'); if (!inv.firstChild) inv.append(icon('user-plus')); inv.onclick = invites;
  const row = c => {
    const n = S.unread[c.id], dm = c.kind === 'dm', inside = S.voices.filter(v => v.channel === c.id);
    return [h('button.chan', { class: [c.id === S.here && 'here', panes.has(c.id) && 'here beside', M.muted(c.id) && 'hushed', n && 'new', inside.length && 'busy'].filter(Boolean).join(' '), 'aria-current': c.id === S.here ? 'page' : null, ...(c.kind !== 'voice' && !touch && { ...panes.drag(c.id), onauxclick: e => { if (e.button === 1) { e.preventDefault(); panes.add(c.id); } } }), onclick: e => { if (c.kind !== 'voice' && (e.ctrlKey || e.metaKey)) return panes.add(c.id); if (panes.shown(c.id)) return panes.focus(c.id); open(c.id); if (c.kind === 'voice' && call.channel !== c.id && !touch) call.join(c.id); } },
      dm ? chatFace(c, 28) : ownIcon('c' + c.id, 28) || icon(c.private ? 'lock' : c.kind === 'voice' ? 'volume-2' : 'hash'), h('span', null, title(c)), M.muted(c.id) && icon('bell-off'), n && h('i.count', { 'aria-label': n + ' unread' }, n > 99 ? '99+' : String(n))),
    ...inside.map(v => h('div.incall', { 'data-voice': v.user }, face(user(v.user), 24), h('span', null, user(v.user).name), v.rec && h('i.rec', { title: 'Recording the call' }), v.screen && icon('monitor-up'), v.video && icon('video'), v.deaf ? icon('headphone-off') : v.muted && icon('mic-off')))];
  };
  const part = (name, list, add) => [h('h2', null, name, add), ...list.flatMap(row)];
  const kinds = k => S.channels.filter(c => c.kind === k), plus = (label, go) => tap('plus', label, go);
  const box = $('#lists'), at = box.scrollTop;
  fill(box, ...part('Text', kinds('text'), can('channels') && plus('New text channel', () => editChannel('text'))), ...part('Voice', kinds('voice'), can('channels') && plus('New voice channel', () => editChannel('voice'))), ...part('Private', kinds('dm'), plus('New private chat', newDm)));
  box.scrollTop = at; talking();
  const total = Object.values(S.unread).reduce((a, b) => a + b, 0);
  document.title = (total ? `(${total}) ` : '') + S.place; (total ? navigator.setAppBadge?.(total) : navigator.clearAppBadge?.())?.catch?.(() => {});
}
/** Two switches that are always there: notify the phone, or the PC, even while Sh!tTalk is open. */
const ALERTS = [['phoneToo', 'a-phone', 'Phone', 'Your phone also notifies you while you use Sh!tTalk on a PC', 'Your phone stays quiet while you use Sh!tTalk on a PC'], ['pcToo', 'a-pc', 'PC', 'Your PC notifies you even while you have Sh!tTalk open', 'Your PC stays quiet about a chat you have open']];
function drawAlerts() {
  fill($('#alerts'), icon('bell'), h('span.grow1', null, 'Always notify'), ALERTS.map(([k, i, name, yes, no]) => h('button.flip', { type: 'button', role: 'switch', 'aria-checked': String(!!S.me[k]), 'aria-label': `Always notify my ${name}`, title: S.me[k] ? yes : no,
    onclick: () => attempt(async () => { const on = !S.me[k]; await api('PATCH', '/me', { [k]: on }); S.me[k] = on; drawAlerts(); toast(on ? yes : no); if (on && k === 'pcToo' && !handheld && canPush() && !pushOn()) askPush(); }) }, icon(i), h('i'))));
}
function drawMe() {
  if (!S.me) return; drawAlerts();
  $('#mebar').replaceChildren(h('button.mine', { title: 'Your status', onclick: () => M.statusSheet() }, face(S.me, 34), h('span.who', null, S.me.name, M.statusLine(S.me) || '')),
    tap(call.muted ? 'mic-off' : 'mic', call.muted ? 'Unmute' : 'Mute', () => call.mute(), { class: call.muted ? 'off' : '', 'aria-pressed': String(call.muted) }),
    tap(call.deaf ? 'headphone-off' : 'headphones', call.deaf ? 'Hear again' : 'Stop hearing', () => call.deafen(), { class: call.deaf ? 'off' : '', 'aria-pressed': String(call.deaf) }),
    tap('settings', S.reports ? 'Settings. Reports are waiting' : 'Settings', () => settings(S.reports ? 'watch' : undefined), { class: S.reports ? 'dot' : '' }));
}
function drawPeople() {
  if (!S.me) return;
  const all = [...S.users.values()].filter(u => !u.banned), on = all.filter(u => S.online.has(u.id)), off = all.filter(u => !S.online.has(u.id));
  const row = u => h('button.person', { class: S.online.has(u.id) ? '' : 'away', onclick: () => profile(u.id) }, face(u, 34, presence(u.id)), h('span', null, h('span.named', null, u.name, u.role === 'owner' ? icon('crown') : u.role === 'admin' && icon('shield')), M.statusLine(u), deviceLines(u.id)));
  fill($('#people'), h('h2', null, `Online, ${on.length}`), ...on.map(row), ...(off.length ? [h('h2', null, `Offline, ${off.length}`), ...off.map(row)] : []));
}
function newDm() {
  const others = [...S.users.values()].filter(u => u.id !== S.me.id && !u.banned);
  const d = sheet('Who do you want to talk to?', () => others.length ? [others.length > 1 && h('button.btn', { onclick: () => { d.close(); pickPeople('New group', 'Start the group', others, 2, true, async (users, name) => goTo((await api('POST', '/groups', { users, name })).id)); } }, icon('users'), 'New group'), ...others.map(u => h('button.person', { onclick: () => { d.close(); dm(u.id); } }, face(u, 34, presence(u.id)), h('span', null, u.name, deviceLines(u.id))))] : h('p.hint', null, 'Nobody else is here yet. Invite someone first.'));
}
const goTo = c => { const go = () => chan(c) ? open(c) : setTimeout(go, 50); go(); };
const dm = id => attempt(async () => goTo((await api('POST', '/dm', { user: id })).id));
/** Choose several people, and maybe a name. */
function pickPeople(heading, button, list, least, named, done) {
  const chosen = new Set(), name = h('input', { maxLength: 32, placeholder: 'Optional' }), b = h('button.btn.zing', { disabled: true, onclick: () => attempt(async () => { b.disabled = true; try { await done([...chosen], name.value); d.close(); } finally { b.disabled = chosen.size < least; } }) }, button);
  const d = sheet(heading, () => [named && h('label', null, 'Name', name), least > 1 && h('p.hint', null, `Choose at least ${least} people.`),
    ...list.map(u => h('button.person.pick', { 'aria-pressed': 'false', onclick: e => { const on = !chosen.has(u.id); if (on) chosen.add(u.id); else chosen.delete(u.id); e.currentTarget.setAttribute('aria-pressed', String(on)); b.disabled = chosen.size < least; } }, face(u, 34, presence(u.id)), h('span', null, u.name, deviceLines(u.id)), h('i.tick'))), b]);
}
function groupSheet(id) {
  const c = chan(id), others = [...S.users.values()].filter(u => !u.banned && !c.with.includes(u.id));
  const d = sheet('This group', () => [h('form.line', { onsubmit: e => { e.preventDefault(); attempt(async () => { await api('PATCH', '/groups/' + id, { name: e.target.name.value }); toast('Saved'); d.close(); }); } }, h('input', { name: 'name', value: c.name, maxLength: 32, placeholder: 'Name, optional', 'aria-label': 'Name of this group', style: { flex: '1', width: 'auto' } }), h('button.btn', null, 'Rename')),
    ...c.with.map(user).map(u => h('button.person', { onclick: () => { d.close(); profile(u.id); } }, face(u, 34, presence(u.id)), h('span', null, u.name, deviceLines(u.id)))),
    others.length > 0 && h('button.btn', { onclick: () => { d.close(); pickPeople('Add people', 'Add them', others, 1, false, users => api('POST', `/groups/${id}/people`, { users })); } }, icon('user-plus'), 'Add people'), others.length > 0 && h('p.hint', null, 'People you add can read everything said here before.'),
    h('button.btn.stop', { onclick: async () => { if (await sure('Leave this group?', c.with.length > 1 ? 'Somebody in it has to add you to get back in. Your messages stay.' : 'You are the last one here, so its messages and files are deleted.', 'Leave')) { await attempt(() => api('DELETE', '/groups/' + id)); d.close(); } } }, 'Leave')]);
}
function editChannel(kind, c) {
  const chosen = new Set(c?.people || []), others = [...S.users.values()].filter(u => !u.banned && u.id !== S.me.id), list = h('div', { hidden: !c?.private, style: { gap: '4px' } }, h('p.hint', null, 'Choose who can see it. The owner always can.'), others.map(u => h('button.person.pick', { type: 'button', 'aria-pressed': String(chosen.has(u.id)), onclick: e => { const on = !chosen.has(u.id); if (on) chosen.add(u.id); else chosen.delete(u.id); e.currentTarget.setAttribute('aria-pressed', String(on)); } }, face(u, 34), h('span', null, u.name), h('i.tick'))));
  const d = sheet(c ? 'Change ' + c.name : kind === 'voice' ? 'New voice channel' : 'New text channel', () => [h('form', { style: { display: 'grid', gap: '16px' }, onsubmit: e => { e.preventDefault(); const f = e.target, closed = f.closed.checked; attempt(async () => { await api(c ? 'PATCH' : 'POST', '/channels' + (c ? '/' + c.id : ''), { kind, name: f.name.value, ...((closed || c?.private) && { private: closed, people: [...chosen] }) }); d.close(); }); } },
    h('label', null, 'Name', h('input', { name: 'name', value: c?.name || '', required: true, maxLength: 32 })), h('label.tickbox', null, h('input', { type: 'checkbox', name: 'closed', checked: !!c?.private, onchange: e => { list.hidden = !e.target.checked; } }), h('span', null, 'Private. Only people you choose can see it')), list, h('div.line', null, h('button.btn.zing', null, c ? 'Save' : 'Create'), c && h('button.btn.stop', { type: 'button', onclick: async () => { if (await sure(`Delete ${c.name}?`, 'Every message and file in it goes too. This can\'t be undone.', 'Delete')) { await attempt(() => api('DELETE', '/channels/' + c.id)); d.close(); } } }, 'Delete')))]);
}

// ---------- Opening a channel ----------
// In a voice channel the chat sits to the right of the call, unless you have put it away. On a phone there is only room for it when asked.
const beside = to => { if (to != null) localStorage.setItem('beside', to ? 1 : 0); const v = localStorage.getItem('beside'); return v == null ? innerWidth > 760 : v === '1'; };
/** The list of people. A call already shows who is in it, so there it stays away until asked for. */
function people(flip) { const k = chan(S.here)?.kind === 'voice' ? 'people-voice' : 'people', kept = localStorage.getItem(k); let on = kept == null ? k === 'people' : kept === '1'; if (innerWidth <= 1080 && !flip) on = false; if (flip) { on = !$('#app').classList.contains('with-people'); localStorage.setItem(k, on ? 1 : 0); } $('#app').classList.toggle('with-people', on); }
async function open(id, quiet) {
  if (!chan(id)) return; if (pane && id !== pane) return above.open(id);
  if (S.here) S.drafts[S.here] = $('#composer textarea')?.value || '';
  const other = S.here !== id; S.here = id; S.reply = S.editing = null; if (other) S.adding = []; panes.close(id);
  if (!pane) localStorage.setItem('here', id); if (!quiet) $('#app').classList.add('in');
  S.chatToo = beside(); S.big = null; S.freshFrom = null; if (other) { endFind(); if (S.logs.get(id)?.later) S.logs.delete(id); } people();
  drawLists(); drawTop(); drawStage(); drawComposer(); drawTyping();
  if (!S.logs.has(id)) {
    $('#log').replaceChildren();
    const r = await attempt(() => api('GET', `/channels/${id}/messages`)); if (!r) return;
    S.logs.set(id, { list: r.messages, more: r.more, later: r.later, seen: r.seen });
  }
  if (S.here !== id) return;
  const n = S.unread[id], list = S.logs.get(id).list; if (n) S.freshFrom = list.filter(m => m.user !== S.me.id && !m.note).slice(-n)[0]?.id;
  drawLog('end'); if (!quiet) seen(id);
  if (!touch && chan(id).kind !== 'voice' && (!pane || above.wanted === pane)) $('#composer textarea')?.focus();
}
function seen(id) { const last = S.logs.get(id)?.list.at(-1)?.id; if (document.hidden || !$('#log').offsetParent || S.logs.get(id)?.later) return; phone?.tell('seen', { channel: id }); if (last) say({ t: 'read', channel: id, last }); if (S.unread[id]) { delete S.unread[id]; drawLists(); } }
function drawTop() {
  const c = chan(S.here); if (!c || !S.me) return; M.wear(); M.drawLater();
  const inThis = call.channel === c.id, voice = c.kind === 'voice';
  fill($('#top'), !pane && tap('arrow-left', 'Back to channels', () => { S.drafts[S.here] = $('#composer textarea')?.value || ''; $('#app').classList.remove('in'); drawLists(); }, { id: 'back' }),
    c.kind === 'dm' ? chatFace(c, 32) : ownIcon('c' + c.id, 32) || icon(c.private ? 'lock' : voice ? 'volume-2' : 'hash'), h('h1', null, title(c), c.group ? h('small', null, `${c.with.length} ${c.with.length === 1 ? 'person' : 'people'}`) : c.kind === 'dm' && [M.statusLine(mate(c)), deviceLines(mate(c).id)]),
    c.kind === 'dm' && !inThis && tap('phone', 'Call ' + title(c), () => pane ? above.call(c.id) : call.join(c.id)), (voice || c.kind === 'dm' && inThis) && tap('message-square', S.chatToo ? 'Hide the chat' : 'Show the chat', () => { S.chatToo = beside(!S.chatToo); drawStage(); drawTop(); drawLog('end'); seen(S.here); }, { 'aria-pressed': String(!!S.chatToo), class: !S.chatToo && S.unread[c.id] ? 'dot' : '' }),
    !pane && innerWidth > 760 && tap('columns-2', 'Open another chat beside this one', addPane), !pane && tap('users', 'People', () => people(true)), tap('ellipsis', 'This chat', () => M.chatSheet(c.id)), (pane || panes.ids().some(panes.shown)) && tap('x', 'Close this chat', () => pane ? above.close(pane) : open(panes.ids()[0]), { id: 'shut' }));
  const bar = $('#callbar'); bar.hidden = call.state === 'off' || inThis;
  if (!bar.hidden) { bar.replaceChildren(icon('volume-2'), `In a call: ${title(chan(call.channel) || { name: 'call' })}. Go back to it`); bar.onclick = () => open(call.channel); }
}

// ---------- Messages ----------
const atEnd = () => { const l = $('#log'); return !S.logs.get(S.here)?.later && l.scrollHeight - l.scrollTop - l.clientHeight < 90; };
const tagged = t => t.toLowerCase().split(/[^\p{L}\p{N}_.@-]+/u).some(w => ['@everyone', '@' + S.me.name.toLowerCase()].includes(w.replace(/[.-]+$/, '')));
/** Turns *stars*, ~~waves~~, ||bars||, > quotes, `ticks`, links, @names and :our-emoji: into elements. */
function rich(text) {
  const out = [], re = /```\n?(?<pre>[\s\S]+?)```|`(?<code>[^`\n]+)`|(?<![^\n])> ?(?<quote>[^\n]+)\n?|\|\|(?<spoiler>[\s\S]+?)\|\||~~(?<gone>[^\n]+?)~~|\*\*(?<bold>[^\n]+?)\*\*|\*(?<slant>[^*\s](?:[^*\n]*[^*\s])?)\*|(?<link>https?:\/\/[^\s<>"|]+)|:(?<own>[\w-]{2,24}):|@(?<who>[\p{L}\p{N}_.-]+)/gu;
  let at = 0;
  for (const m of text.matchAll(re)) {
    const g = m.groups; let end = m.index + m[0].length, e;
    if (g.pre) e = h('pre', null, g.pre); else if (g.code) e = h('code', null, g.code); else if (g.bold) e = h('strong', null, rich(g.bold)); else if (g.slant) e = h('em', null, rich(g.slant)); else if (g.gone) e = h('s', null, rich(g.gone)); else if (g.quote) e = h('blockquote', null, rich(g.quote));
    else if (g.spoiler) { const show = ev => { if (e.classList.contains('shown')) return; ev.preventDefault(); ev.stopPropagation(); e.classList.add('shown'); e.removeAttribute('role'); e.removeAttribute('aria-label'); inner.inert = false; }, inner = h('span', null, rich(g.spoiler)); inner.inert = true; e = h('span.spoiler', { role: 'button', tabIndex: 0, title: 'Spoiler. Click to show it', 'aria-label': 'Spoiler. Show it', onclick: show, onkeydown: ev => { if (ev.key === 'Enter' || ev.key === ' ') show(ev); } }, inner); }
    else if (g.link) { const url = g.link.replace(/[.,!?:;'")\]]+$/, ''); end = m.index + url.length; let ok = null; try { ok = new URL(url).href; } catch { /* leave as text */ } e = ok ? h('a', { href: ok, target: '_blank', rel: 'noopener noreferrer' }, url) : url; }
    else if (g.own) { e = M.emoji(m[0]); if (e === m[0]) continue; }
    else { const n = g.who.replace(/[.-]+$/, ''); if (n.toLowerCase() !== 'everyone' && ![...S.users.values()].some(u => u.name.toLowerCase() === n.toLowerCase())) continue; end = m.index + 1 + n.length; e = h('span.tag', null, '@' + n); }
    out.push(text.slice(at, m.index), e); at = end;
  }
  out.push(text.slice(at)); return out;
}
const onlyEmoji = t => /^(?::[\w-]{2,24}:\s*){1,6}$/.test(t) && t.match(/:[\w-]+:/g).every(e => M.emoji(e) !== e) || t.length <= 24 && /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|[\u{E0020}-\u{E007F}]|[0-9#*]\ufe0f?\u20e3|\u200d|\ufe0f|\s)+$/u.test(t);
function fileView(f) {
  const src = '/files/' + f.id, kind = f.type.split('/')[0];
  const grew = { onload: settle, onloadedmetadata: settle };
  if (kind === 'image') return h('img', { src, alt: f.name, loading: 'lazy', ...grew, onclick: () => sheet(f.name, () => h('img', { src, alt: f.name }), 'zoom'), style: { cursor: 'zoom-in' } });
  if (kind === 'video') return h('video', { src, controls: true, preload: 'metadata', playsInline: true, ...grew });
  if (kind === 'audio') return h('audio', { src, controls: true, preload: 'metadata' });
  return h('a.file', { href: src, download: f.name }, icon('download'), h('span', null, h('b', null, f.name), h('span.hint', null, size(f.size))));
}
// Whether to keep showing the newest message. Only somebody scrolling up ends that: a keyboard that slides open, or a picture that loads, also moves the end away.
let stick = true, lastTop = 0;
function settle() { const l = $('#log'); if (stick) { l.scrollTop = l.scrollHeight; lastTop = l.scrollTop; } }
function drawLog(where) {
  const box = $('#log'), log = S.logs.get(S.here), c = chan(S.here); if (!log || !c) return;
  const end = where === 'end' || stick && !log.later, fromEnd = box.scrollHeight - box.scrollTop, top = box.scrollTop, focus = document.activeElement?.closest?.('.msg')?.dataset.id;
  // Keep playing videos and loaded pictures: reuse any message that hasn't changed.
  const old = new Map([...box.querySelectorAll('.msg')].map(e => [e.dataset.id, e])), kids = []; let prev;
  if (!log.more) kids.push(h('div.empty', null, h('h2', null, c.group && c.name ? c.name : c.kind === 'dm' ? `You and ${title(c)}` : `Welcome to ${title(c)}`), h('p', null, c.group ? 'Only the people in this group can see it.' : c.kind === 'dm' ? 'Only the two of you can see this chat.' : 'This is the very start of the channel.')));
  for (const m of log.list) {
    if (!prev || dayOf(prev.at) !== dayOf(m.at)) { kids.push(h('div.day', null, dayName(m.at))); prev = null; }
    if (m.id === S.freshFrom) { kids.push(h('div.fresh', null, 'New')); prev = null; }
    const first = !prev || prev.note || m.note || prev.user !== m.user || prev.hook !== m.hook || m.at - prev.at > 420_000 || !!m.reply, u = user(m.user);
    const key = JSON.stringify([m, first, !!M.hidden(m), S.emojis.length, c.kind, u.name, u.hue, u.avatar, m.reply && user(m.reply.user).name]), was = old.get(String(m.id));
    kids.push(was?.key === key ? was : Object.assign(messageView(m, first), { key })); prev = m;
  }
  const read = M.seenBy(log); if (read) kids.push(read);
  box.replaceChildren(...kids);
  box.scrollTop = end ? box.scrollHeight : where === 'older' ? box.scrollHeight - fromEnd : top; stick = end; lastTop = box.scrollTop;
  toLatest();
  if (focus) box.querySelector(`.msg[data-id="${focus}"] .tools button`)?.focus({ preventScroll: true });
}
function messageView(m, first, inThread) {
  const u = user(m.user), mine = m.user === S.me.id && !m.hook, c = chan(m.channel), hidden = M.hidden(m); if (!c) return h('article.msg'); if (m.note) return h('div.msg.note', { 'data-id': m.id, title: new Date(m.at).toLocaleString() }, h('span', null, h('b', null, u.name), ` ${m.text}`), h('time', null, clock(m.at))); if (hidden) return h('article.msg', { class: first ? 'first' : '', 'data-id': m.id }, h('span'), h('div.body', null, hidden));
  return h('article.msg', { onanimationend: e => { if (e.target === e.currentTarget) e.target.classList.remove('arrive'); }, class: [first && 'first', mine && 'from-me', !mine && tagged(m.text) && 'me-tagged', S.justIn === m.id && 'arrive'].filter(Boolean).join(' '), 'data-id': m.id, onclick: e => { if (touch && !e.target.closest('a,button,img,video,audio')) { const on = e.currentTarget.classList.contains('picked'); document.querySelectorAll('.picked').forEach(x => x.classList.remove('picked')); e.currentTarget.classList.toggle('picked', !on); } } },
    first ? m.hook ? h('span.face.many', { 'aria-hidden': 'true' }, icon('webhook')) : Object.assign(face(u, 40), { onclick: () => profile(u.id) }) : h('time', null, clock(m.at)),
    h('div.body', null, first && h('div.head', null, !mine && h('b', null, m.hook || u.name), h('time', { title: new Date(m.at).toLocaleString() }, clock(m.at)), m.hook && h('span.hint', null, 'webhook')),
      (m.pinned || m.expires) && h('div.marks', null, m.pinned && h('span', null, icon('pin'), 'Pinned'), m.expires && h('span', { title: `Goes ${new Date(m.expires).toLocaleString()}` }, icon('timer'), 'Disappears')),
      m.reply && h('button.quote', { onclick: () => m.reply.id && $('#log').querySelector(`[data-id="${m.reply.id}"]`)?.scrollIntoView({ block: 'center' }) }, m.reply.id ? `${user(m.reply.user).name}: ${m.reply.text || 'a file'}` : 'A deleted message'),
      m.text && h('div.text', { class: onlyEmoji(m.text) ? 'big' : '' }, rich(m.text), m.edited && h('span.hint', null, ' (edited)')), ...[true, false].map(pic => m.files.filter(f => /^(image|video)\//.test(f.type) === pic)).filter(l => l.length).map(l => h('div.files', null, l.map(fileView))), m.gif && h('img.gif', { src: m.gif.url, width: m.gif.w, height: m.gif.h, alt: m.gif.title || 'GIF', title: m.gif.title, loading: 'lazy', referrerPolicy: 'no-referrer', onload: settle }), ...M.extras(inThread ? { ...m, replies: null } : m),
      Object.keys(m.reactions).length > 0 && h('div.reacts', null, Object.entries(m.reactions).map(([e, who]) => h('button', { class: who.includes(S.me.id) ? 'mine' : '', title: who.map(x => user(x).name).join(', '), 'aria-label': `${e}, ${who.length}`, onclick: () => react(m, e) }, h('span.emo', null, M.emoji(e)), String(who.length))))),
    h('div.tools', null, tap('smile-plus', 'React', () => pickEmoji(e => react(m, e))), !inThread && tap('reply', 'Reply', () => { S.reply = m; S.editing = null; drawComposer(true); }), mine && tap('pencil', 'Edit', () => { M.thread?.d.close(); S.editing = m; S.reply = null; drawComposer(true); }),
      ...M.tools(m).slice(inThread && !m.thread ? 1 : 0), (mine || can('messages') && c.kind !== 'dm') && tap('trash-2', 'Delete', async () => { if (await sure('Delete this message?', m.replies ? 'The replies in its thread go too.' : m.text.slice(0, 120) || 'Its files go too.', 'Delete')) attempt(() => api('DELETE', '/messages/' + m.id)); })));
}
const react = (m, e) => attempt(() => api('POST', `/messages/${m.id}/react`, { emoji: e }));
const EMOJI = '💩 👍 👎 ❤️ 😂 🤣 😆 😊 😍 😎 🤔 🙄 😬 😴 🤯 😱 😭 😡 🤬 🥳 🤢 💩 🤡 💀 👀 🙏 👏 💪 🤝 🫡 🤷 🤦 🖕 🔥 ✨ 🎉 💯 ✅ ❌ ⚠️ 🍺 🍻 🍕 ☕ 🎮 🎵 🚀 ✈️ 🚗 🏆 💰 🌈'.split(' ');
let emojis; const GROUPS = [[0, '😀', 'Smileys'], [1, '👋', 'People'], [3, '🐻', 'Animals and nature'], [4, '🍔', 'Food'], [5, '✈️', 'Travel'], [6, '⚽', 'Activities'], [7, '💡', 'Objects'], [8, '💯', 'Symbols'], [9, '🏁', 'Flags']];
const recent = () => { try { return JSON.parse(localStorage.getItem('emoji')) || []; } catch { return []; } };
const pickEmoji = done => picker(done);
/** Emoji, and in the composer also GIFs and stickers. */
function picker(done, gif, page = 'emoji', sticker) {
  let tone = +localStorage.getItem('tone') || 0, turn = 0, next = '', busy = false; const later = f => { let t; return () => { clearTimeout(t); t = setTimeout(f, 180); }; };
  const use = e => { localStorage.setItem('emoji', JSON.stringify([e, ...recent().filter(x => x !== e)].slice(0, 36))); d.close(); done(e); };
  const cell = ([e, words,, tones]) => { const c = tone && tones ? tones[tone - 1] : e; return h('button', { type: 'button', title: words.split(' ').slice(0, 6).join(' '), onclick: () => use(c) }, c); };
  function emojiPage() {
    const body = h('div.scroll'), q = h('input', { type: 'search', placeholder: 'Search emoji', 'aria-label': 'Search emoji', oninput: later(() => show()) });
    const show = () => {
      if (!emojis) return fill(body, h('p.hint', null, 'Loading')); const words = q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      if (words.length) { const typed = q.value.trim(), hit = emojis.filter(e => e[0] === typed || words.every(w => e[1].includes(w))), rank = e => e[1].startsWith(words[0]) ? 0 : e[1].split(' ').includes(words[0]) ? 1 : 2; return fill(body, hit.length ? h('div.emojis', null, hit.sort((a, b) => rank(a) - rank(b)).map(cell)) : onlyEmoji(typed) ? h('div.emojis', null, cell([typed, 'this one'])) : h('p.hint', null, 'No emoji like that')); }
      const mine = [...new Set([...recent(), ...EMOJI])].slice(0, 36); fill(body, h('h3', { 'data-g': 'r' }, 'Recent'), h('div.emojis', null, mine.map(e => h('button', { type: 'button', onclick: () => use(e) }, e))), GROUPS.map(([g,, name]) => [h('h3', { 'data-g': g }, name), h('div.emojis.far', null, emojis.filter(e => e[2] === g).map(cell))]).flat());
    };
    const go = g => { q.value = ''; show(); body.querySelector(`[data-g="${g}"]`)?.scrollIntoView(); };
    if (!emojis) fetch('/emoji.json?v={{v}}').then(r => r.json()).then(x => { emojis = x; show(); }, () => fill(body, h('p.bad', null, 'Could not load the emoji'))); show(); if (!touch) setTimeout(() => q.focus());
    return [h('div.line', null, q, h('select', { 'aria-label': 'Skin tone', onchange: e => { tone = +e.target.value; localStorage.setItem('tone', tone); show(); } }, ['✋', '✋🏻', '✋🏼', '✋🏽', '✋🏾', '✋🏿'].map((t, i) => h('option', { value: i, selected: i === tone }, t)))), h('nav.groups', null, [['r', '🕘', 'Recent'], ...GROUPS].map(([g, e, name]) => h('button', { type: 'button', title: name, 'aria-label': name, onclick: () => go(g) }, e))), body];
  }
  function gifPage(kind) {
    if (!S.gifKey) return can('place') ? [h('p', null, 'GIFs and stickers come from KLIPY, which is free but needs a key from you. It takes a couple of minutes, once, for everyone here.'), h('button.btn.zing', { onclick: () => { d.close(); settings('place'); } }, 'Set it up')] : [h('p.hint', null, 'GIFs aren\'t set up here yet. An admin can turn them on under Settings, This place. You can still attach a GIF of your own with the paperclip.')];
    const grid = h('div.gifs'), body = h('div.scroll', { onscroll: () => { if (next && !busy && body.scrollHeight - body.scrollTop - body.clientHeight < 500) load(true); } }, grid), q = h('input', { type: 'search', placeholder: 'Search KLIPY', 'aria-label': 'Search KLIPY', oninput: later(() => load()) });
    async function load(more) {
      const mine = more ? turn : ++turn, term = q.value.trim(); busy = true;
      try {
        const r = await fetch(`https://api.klipy.com/v2/${term ? 'search' : 'featured'}?` + new URLSearchParams({ key: S.gifKey, limit: 24, media_filter: 'tinygif,mediumgif,gif', contentfilter: 'medium', locale: navigator.language.replace('-', '_'), ...(term && { q: term }), ...(kind === 'stickers' && { searchfilter: 'sticker' }), ...(more && next && { pos: next }) }), { referrerPolicy: 'no-referrer', credentials: 'omit' });
        const out = await r.json().catch(() => ({})); if (mine !== turn || !d.open) return;
        if (!r.ok || !out.results) throw new Error(r.status === 429 ? 'KLIPY\'s hourly limit is used up. Try again later.' : /key/i.test(out.errors?.message?.[0] || '') ? 'KLIPY doesn\'t accept the key set up here.' : 'KLIPY isn\'t answering properly. Try again soon.');
        next = out.results.length ? String(out.next || '') : ''; if (!more) { grid.replaceChildren(); body.scrollTop = 0; }
        for (const g of out.results) { const small = g.media_formats?.tinygif || g.media_formats?.mediumgif || g.media_formats?.gif, big = g.media_formats?.mediumgif || g.media_formats?.gif || small; if (!small?.url) continue; const [w, t] = big.dims || [200, 200], name = g.content_description || g.title || ''; grid.append(h('button', { type: 'button', title: name, onclick: () => { d.close(); gif({ url: big.url, w, h: t, title: name }); } }, h('img', { src: small.url, alt: name, loading: 'lazy', width: w, height: t, referrerPolicy: 'no-referrer' }))); }
        if (!grid.children.length) grid.replaceChildren(h('p.hint', null, 'Nothing like that'));
      } catch (e) { if (mine === turn && d.open && !more) grid.replaceChildren(h('p.bad', null, e instanceof TypeError ? 'Can\'t reach KLIPY' : e.message)); } finally { if (mine === turn) busy = false; }
    }
    load(); if (!touch) setTimeout(() => q.focus()); return [q, body, h('p.hint', null, 'Powered by KLIPY. It sees your searches and your internet address, not your chats.')];
  }
  const d = sheet(gif ? 'Add something' : 'Pick an emoji', () => { turn++; next = ''; return [h('div.seg', null, [['emoji', 'Emoji'], ['own', 'Ours'], ...(gif ? [['gifs', 'GIFs'], ['stickers', 'Stickers']] : [])].map(([k, t]) => h('button', { type: 'button', 'aria-pressed': String(page === k), onclick: () => { page = k; d.redraw(); } }, t))), ...(page === 'emoji' ? emojiPage() : page === 'own' ? M.ownPage(() => d, done, sticker) : gifPage(page))]; }, 'picker');
}
const sendSticker = id => sendGif(null, id);
const sendGif = (g, sticker) => attempt(async () => { const id = S.here, r = await api('POST', `/channels/${id}/messages`, { text: '', gif: g, sticker, reply: S.reply?.id }); if (S.here === id) { S.reply = null; S.freshFrom = null; drawComposer(true); } heard.message({ message: r.message }); });
function drawTyping() { const who = [...S.typing.keys()].filter(k => k.startsWith(S.here + ':')).map(k => user(+k.split(':')[1]).name); $('#typing').textContent = !who.length ? '' : who.length > 3 ? 'Several people are typing' : who.join(' and ') + (who.length > 1 ? ' are' : ' is') + ' typing'; }
$('#log').addEventListener('scroll', async () => {
  { const now = $('#log').scrollTop; if (atEnd()) stick = true; else if (now < lastTop - 1) stick = false; lastTop = now; } if (stick && S.unread[S.here]) seen(S.here); toLatest();
  const id = S.here, log = S.logs.get(id), l = $('#log');
  if (log?.later && !log.busy && l.scrollHeight - l.scrollTop - l.clientHeight < 300) { log.busy = true; const r = await attempt(() => api('GET', `/channels/${id}/messages?after=${log.list.at(-1).id}`)); if (r) { log.list.push(...r.messages.filter(m => !log.list.some(x => x.id === m.id))); log.later = r.later; if (S.here === id) drawLog('keep'); } log.busy = false; return; }
  if (!log?.more || log.busy || $('#log').scrollTop > 300) return;
  log.busy = true; const r = await attempt(() => api('GET', `/channels/${id}/messages?before=${log.list[0].id}`)); if (r) { log.list.unshift(...r.messages); log.more = r.more; if (S.here === id) drawLog('older'); } log.busy = false;
}, { passive: true });
new ResizeObserver(settle).observe($('#log'));
function toLatest() { const b = $('#latest'), l = $('#log'), log = S.logs.get(S.here); b.hidden = !log || !l.offsetParent || !log.later && l.scrollHeight - l.scrollTop - l.clientHeight < 900; if (!b.firstChild) { b.append(icon('arrow-down'), 'Latest'); b.onclick = latest; } }
async function latest() { const id = S.here; if (S.logs.get(id)?.later) { const r = await attempt(() => api('GET', `/channels/${id}/messages`)); if (!r) return; S.logs.set(id, { list: r.messages, more: r.more, later: false, seen: r.seen }); } if (S.here === id) { drawLog('end'); seen(id); } }

// ---------- Searching ----------
const F = { q: '', all: false, list: null, more: false, turn: 0 }; let findLater;
const findBox = h('input', { type: 'search', placeholder: 'Search this chat', 'aria-label': 'Search this chat', maxLength: 100, autocomplete: 'off', oninput: () => { clearTimeout(findLater); findLater = setTimeout(find, 220); }, onkeydown: e => { if (e.key === 'Escape') { endFind(); findBox.blur(); } else if (e.key === 'Enter') { clearTimeout(findLater); find(); } } });
$('#find').append(icon('search'), findBox);
function endFind() { clearTimeout(findLater); F.turn++; F.q = findBox.value = ''; F.list = null; drawHits(); }
async function find(older) {
  const q = findBox.value.trim(), more = older === true, turn = ++F.turn; if (!q) { F.q = ''; F.list = null; return drawHits(); }
  F.q = q; const r = await attempt(() => api('GET', '/search?' + new URLSearchParams({ q, ...(!F.all && { channel: S.here }), ...(more && F.list?.length && { before: F.list.at(-1).id }) })));
  if (!r || turn !== F.turn) return; F.list = more ? [...F.list, ...r.messages] : r.messages; F.more = r.more; drawHits(); if (!more) $('#hits').scrollTop = 0;
}
/** Marks the words that were searched for. */
function marked(text) {
  const words = F.q.toLowerCase().split(/\s+/).filter(w => w && !/^from:./.test(w)).sort((a, b) => b.length - a.length); if (!words.length) return text;
  const re = new RegExp(words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'giu'), first = text.search(re), from = first > 90 ? first - 60 : 0, cut = (from ? '…' : '') + text.slice(from, from + 260), out = []; let at = 0;
  for (const m of cut.matchAll(re)) { out.push(cut.slice(at, m.index), h('mark', null, m[0])); at = m.index + m[0].length; } out.push(cut.slice(at)); return out;
}
function drawHits() {
  const box = $('#hits'), on = !!F.list; box.hidden = !on; $('#chat').classList.toggle('finding', on); if (!on) { box.replaceChildren(); toLatest(); return; }
  const scope = (all, t) => h('button', { type: 'button', 'aria-pressed': String(F.all === all), onclick: () => { F.all = all; find(); } }, t), when = t => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short', ...(new Date(t).getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) }) + ', ' + clock(t);
  fill(box, h('div.scope', null, h('div.seg', null, scope(false, 'This chat'), scope(true, 'Everywhere')), tap('x', 'Close the search', endFind)),
    F.list.length ? F.list.map(m => h('button.hit', { type: 'button', onclick: () => M.go(m) }, face(user(m.user), 30), h('span', null, h('span.head', null, h('b', null, m.hook || user(m.user).name), h('time', null, when(m.at)), F.all && chan(m.channel) && h('em', null, (chan(m.channel).kind === 'dm' ? '' : '#') + title(chan(m.channel)))), h('span.text', null, marked(m.text || m.card?.title || m.gif?.title || m.files.map(f => f.name).join(', ') || 'GIF'))))) : h('p.hint', null, 'Nothing found. Try fewer words, or from:name to see what one person said.'),
    F.more && h('button.btn', { type: 'button', onclick: () => find(true) }, 'Older results'));
}
async function jump(channel, id) {
  if (pane && channel !== pane) return above.go({ channel, id }); if (S.here !== channel) await open(channel); if (S.here !== channel) return;
  const r = await attempt(() => api('GET', `/channels/${channel}/messages?around=${id}`)); if (!r || S.here !== channel) return;
  if (!r.messages.some(m => m.id === id)) return toast('That message is gone');
  S.logs.set(channel, { list: r.messages, more: r.more, later: r.later, seen: r.seen }); endFind(); if ($('#chat').hidden) { S.chatToo = beside(true); drawStage(); }
  stick = false; drawLog('keep'); const e = $('#log').querySelector(`.msg[data-id="${id}"]`); e.scrollIntoView({ block: 'center' }); stick = false; e.classList.add('found'); setTimeout(() => e.classList.remove('found'), 2600); toLatest();
}

// ---------- Writing ----------
S.adding = [];
let lastTyped = 0;
function drawComposer(keepText) {
  const c = chan(S.here), form = $('#composer'), text = S.editing ? S.editing.text : keepText ? form.querySelector('textarea')?.value ?? '' : S.drafts[S.here] || '';
  const area = h('textarea', { rows: 1, value: text, maxLength: 4000, placeholder: 'Message ' + title(c), 'aria-label': 'Message ' + title(c), enterKeyHint: touch ? 'enter' : 'send',
    oninput: () => { grow(); if (Date.now() - lastTyped > 2500 && area.value) { lastTyped = Date.now(); say({ t: 'typing', channel: S.here }); } },
    onkeydown: e => { if (e.isComposing) return; if (e.key === 'Enter' && !e.shiftKey && !touch) { e.preventDefault(); form.requestSubmit(); } else if (e.key === 'Escape' && (S.reply || S.editing)) { S.reply = S.editing = null; drawComposer(); } else if (e.key === 'ArrowUp' && !area.value) { const m = S.logs.get(S.here)?.list.filter(x => x.user === S.me.id && !x.hook && !x.note).at(-1); if (m) { e.preventDefault(); S.editing = m; drawComposer(true); } } },
    onpaste: e => { const f = [...e.clipboardData.files]; if (f.length) { e.preventDefault(); add(f); } } });
  const type = e => { area.setRangeText(e, area.selectionStart, area.selectionEnd, 'end'); area.focus(); grow(); };
  const wrap = (a, b) => { const from = area.selectionStart, to = area.selectionEnd, mid = area.value.slice(from, to), start = a === '> ' && from > 0 && area.value[from - 1] !== '\n' ? '\n' + a : a; area.setRangeText(start + (a === '> ' ? mid.replace(/\n/g, '\n> ') : mid) + b, from, to, 'end'); if (!mid) area.selectionStart = area.selectionEnd = from + start.length; area.focus(); grow(); };
  const grow = () => { area.style.height = 'auto'; area.style.height = area.scrollHeight + 'px'; };
  const pick = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => { add([...pick.files]); pick.value = ''; } });
  form.replaceChildren(...[(S.reply || S.editing) && h('div.above', null, h('span', null, S.editing ? 'Editing your message' : `Replying to ${user(S.reply.user).name}`), tap('x', 'Cancel', () => { S.reply = S.editing = null; drawComposer(); })),
    S.adding.length > 0 && h('div.adding', null, S.adding.map(f => h('div', null, h('span', null, f.name), h('span.hint', null, f.id ? '' : f.pct + '%'), tap('x', 'Remove ' + f.name, () => { f.stop?.(); S.adding = S.adding.filter(x => x !== f); drawComposer(true); })))),
    h('div.row', null, !S.editing && [tap('paperclip', 'Add files', () => pick.click()), tap('plus', 'Add a poll, an event or a video', () => M.addSheet(wrap)), tap('mic', 'Record a voice message', () => M.voice(), { class: 'say' })], pick, area, !S.editing && h('button.ghost.gifs', { type: 'button', title: 'Add a GIF or sticker', 'aria-label': 'Add a GIF or sticker', onclick: () => picker(type, sendGif, 'gifs', sendSticker) }, 'GIF'), tap('smile-plus', 'Add an emoji', () => picker(type, S.editing ? null : sendGif, 'emoji', S.editing ? null : sendSticker)), tap('send-horizontal', S.editing ? 'Save' : 'Send', null, { type: 'submit', class: 'send', oncontextmenu: e => { if (!S.editing) { e.preventDefault(); M.laterNew(); } } }))].filter(Boolean));
  grow(); if (keepText) { area.focus(); area.setSelectionRange(area.value.length, area.value.length); }
}
$('#composer').onsubmit = async e => {
  e.preventDefault(); const area = $('#composer textarea'), text = area.value.trim(), id = S.here;
  if (S.editing) { const m = S.editing; if (text !== m.text && !await attempt(() => api('PATCH', '/messages/' + m.id, { text }))) return; S.editing = null; return drawComposer(); }
  if (S.adding.some(f => !f.id)) return toast('Still uploading. One moment.');
  if (!text && !S.adding.length || S.sending) return;
  S.sending = true; const r = await attempt(() => api('POST', `/channels/${id}/messages`, { text, files: S.adding.map(f => f.id), reply: S.reply?.id })); S.sending = false;
  if (!r) return; sent(id, text); if (S.here === id) heard.message({ message: r.message });
};
/** Empties the box after sending, but keeps what was typed since. */
function sent(id, text) { const area = $('#composer textarea'); lastTyped = 0; S.drafts[id] = ''; if (S.here !== id) return; S.adding = []; S.reply = null; S.freshFrom = null; const rest = area.value.trim() === text ? '' : area.value; drawComposer(); const now = $('#composer textarea'); now.value = rest; if (!touch || rest) now.focus(); }   // on a phone the keyboard goes away, so there is room to read
/** Uploads a file, with progress. */
const PIECE = 20 * 1024 * 1024;
function upload(file, name, progress) {
  let x, stopped = false;
  const send = (query, from) => new Promise((ok, no) => {
    const body = file.slice(from, from + PIECE), fail = (text, again) => no(Object.assign(new Error(text), { fromServer: true, again })); x = new XMLHttpRequest();
    x.open('POST', '/api/files?' + new URLSearchParams(query)); x.setRequestHeader('x-shittalk', '1'); x.setRequestHeader('content-type', file.type || 'application/octet-stream');
    x.upload.onprogress = e => progress?.(Math.min(100, Math.round((from + e.loaded) / file.size * 100))); x.onerror = () => fail('The upload failed', true); x.onabort = () => fail('Stopped');
    x.onload = () => { let r = {}; try { r = JSON.parse(x.responseText); } catch { /* handled below */ } x.status === 200 ? ok(r) : fail(r.error || 'The upload failed', x.status === 409 || x.status >= 500); };
    x.send(body);
  });
  const all = async () => {
    let r = null, tries = 0;
    for (;;) {
      try { r = await send(r ? { part: r.part, at: r.at } : { name, total: file.size }, r?.at || 0); tries = 0; if (r.id) return r; }
      catch (e) { if (stopped || !e.again || ++tries > 5) throw e; await new Promise(ok => setTimeout(ok, 1000 * tries)); }
      if (stopped) throw Object.assign(new Error('Stopped'), { fromServer: true });
    }
  };
  return { done: all(), stop: () => { stopped = true; x?.abort(); } };
}
function add(files) {
  for (const file of files.slice(0, 10 - S.adding.length)) {
    if (file.size > S.maxFile) { toast(`${file.name} is too big (${Math.round(S.maxFile / 1048576)} MB at most)`); continue; }
    const f = { name: file.name || 'picture.png', pct: 0 }, show = () => { if (S.adding.includes(f)) drawComposer(true); };
    const up = upload(file, f.name, p => { f.pct = p; const el = $('#composer .adding')?.children[S.adding.indexOf(f)]?.children[1]; if (el) el.textContent = p + '%'; }); f.stop = up.stop; S.adding.push(f);
    up.done.then(r => { f.id = r.id; show(); }, e => { S.adding = S.adding.filter(x => x !== f); toast(e.message); drawComposer(true); });
  }
  drawComposer(true);
}
/** Shared to us from another app on the phone: first choose where it goes, then it waits in the composer until you send it. */
function shared(m) {
  const d = sheet('Share to', () => S.channels.map(c => h('button.person', { onclick: async () => {
    d.close(); await open(c.id); if (c.kind !== 'text' && c.kind !== 'dm' && !S.chatToo) { S.chatToo = beside(true); drawStage(); drawLog('end'); }
    const got = await attempt(() => Promise.all(m.files.map(async f => new File([await (await fetch(f.url)).blob()], f.name, { type: f.type })))); if (!got || S.here !== c.id) return;
    if (m.text) { const area = $('#composer textarea'); area.value = [area.value.trim(), m.text].filter(Boolean).join('\n'); area.dispatchEvent(new Event('input')); } if (got.length) add(got);
  } }, c.kind === 'dm' ? chatFace(c, 34) : icon(c.kind === 'voice' ? 'volume-2' : 'hash'), h('span', null, title(c)))));
}
let over; const main = $('#main');
main.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); main.classList.add('dropping'); clearTimeout(over); over = setTimeout(() => main.classList.remove('dropping'), 200); } });
main.addEventListener('drop', e => { if (e.dataTransfer.files.length) { e.preventDefault(); add([...e.dataTransfer.files]); } });

function recorder() {
  const MAX = 60; let stream, rec, parts = [], blob, timer, left = MAX, state = 'wait';
  const d = sheet('Video message', () => {
    if (state === 'done') { const v = h('video.cam', { src: URL.createObjectURL(blob), controls: true, playsInline: true }); return [v, h('div.line', null, h('button.btn.zing', { onclick: async e => { e.target.disabled = true; const to = S.here, ext = blob.type.includes('mp4') ? 'mp4' : 'webm'; await attempt(async () => { const f = await upload(blob, `Video message.${ext}`, p => { e.target.textContent = `Sending ${p}%`; }).done; await api('POST', `/channels/${to}/messages`, { text: '', files: [f.id] }); d.close(); }); e.target.disabled = false; e.target.textContent = 'Send'; } }, 'Send'), h('button.btn', { onclick: () => { state = 'ready'; left = MAX; d.redraw(); } }, 'Record again'))]; }
    const v = h('video.cam', { muted: true, autoplay: true, playsInline: true, style: { transform: 'scaleX(-1)' } }); v.srcObject = stream || null;
    return [v, h('div.line', null, state === 'rec' ? h('button.btn.stop', { onclick: () => rec.stop() }, icon('square'), 'Stop') : h('button.btn.zing', { disabled: !stream, onclick: go }, 'Record'), h('span.hint', { id: 'left' }, `${left} seconds ${state === 'rec' ? 'left' : 'at most'}`))];
  });
  function go() {
    const type = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)); parts = [];
    rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 1_200_000 }); rec.ondataavailable = e => parts.push(e.data);
    rec.onstop = () => { clearInterval(timer); if (!d.open) return; blob = new Blob(parts, { type: type.split(';')[0] }); state = 'done'; d.redraw(); };
    rec.start(); state = 'rec'; d.redraw(); timer = setInterval(() => { left--; const el = $('#left'); if (el) el.textContent = left + ' seconds left'; if (left <= 0) rec.stop(); }, 1000);
  }
  d.done = () => { clearInterval(timer); if (rec?.state === 'recording') rec.stop(); stream?.getTracks().forEach(t => t.stop()); };
  if (!navigator.mediaDevices || !window.MediaRecorder) { d.close(); return toast('Recording needs a secure address, one starting with https'); }
  navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' }, audio: true }).then(s => { if (!d.open) return s.getTracks().forEach(t => t.stop()); stream = s; state = 'ready'; d.redraw(); }, () => { d.close(); toast('Your browser is blocking the camera or microphone, or there isn\'t one'); });
}

// ---------- Calls ----------
const tiles = new Map();
function drawStage() {
  const c = chan(S.here), stage = $('#stage'); if (!c || !S.me) return;
  const mine = call.channel === c.id, show = c.kind === 'voice' || mine; stage.hidden = !show; $('#room').classList.toggle('chat-too', show && !!S.chatToo); $('#chat').hidden = show && !S.chatToo;
  const box = $('#tiles'), bar = $('#controls'); if (!show) { box.replaceChildren(); tiles.clear(); return; }
  if (!mine || call.state === 'joining') {
    const inside = S.voices.filter(v => v.channel === c.id); tiles.clear(); box.classList.remove('focus'); box.style.setProperty('--cols', 1); drawDeck();
    box.replaceChildren(h('div', { id: 'lobby' }, inside.length > 0 && h('div.faces', null, inside.map(v => face(user(v.user), 52))), h('h2', null, call.state === 'joining' && mine ? 'Joining' : inside.length ? `${inside.map(v => user(v.user).name).slice(0, 3).join(', ')}${inside.length > 3 ? ` and ${inside.length - 3} more` : ''}` : 'Nobody is in here yet'), h('button.btn.zing', { disabled: call.state === 'joining', onclick: () => call.join(c.id) }, icon('phone'), 'Join')));
    bar.replaceChildren(); return;
  }
  const LK = window.LivekitClient, want = [];
  for (const p of [call.room?.localParticipant, ...(call.room?.remoteParticipants.values() || [])].filter(Boolean)) {
    const pub = s => { const t = p.getTrackPublication(s); return t?.track && !t.isMuted ? t.track : null; }, v = S.voices.find(x => String(x.user) === p.identity);
    want.push({ key: p.identity, p, track: pub(LK.Track.Source.Camera), v, own: p.isLocal });
    const s = pub(LK.Track.Source.ScreenShare); if (s) want.push({ key: 'screen' + p.identity, p, track: s, screen: true, own: p.isLocal });
  }
  const keys = new Set(want.map(w => w.key)); if (S.big && !keys.has(S.big)) S.big = null;
  const share = want.find(w => w.screen && !w.own); if (share && !S.sharesSeen?.has(share.key)) S.big = share.key; S.sharesSeen = new Set(want.filter(w => w.screen).map(w => w.key));
  for (const [k, t] of tiles) if (!keys.has(k)) { t.remove(); tiles.delete(k); }
  for (const w of want) {
    let t = tiles.get(w.key); const u = user(+w.p.identity);
    if (!t) { t = h('div.tile.arrive', { onanimationend: e => e.currentTarget.classList.remove('arrive'), class: w.screen ? 'screen' : '', 'data-who': w.screen ? null : w.p.identity }); tiles.set(w.key, t); }
    const muted = w.v?.muted, state = [w.track?.sid || w.track?.mediaStreamID, u.name, u.hue, u.avatar, muted, w.v?.deaf, w.v?.rec, S.big === w.key, call.back].join();
    if (t.state !== state) {
      t.state = state; const v = w.track ? t.track === w.track ? t.querySelector('video') : w.track.attach() : null; if (t.track && t.track !== w.track) t.track.detach().forEach(x => x.remove()); t.track = w.track; if (v) { v.muted = true; v.playsInline = true; }
      t.replaceChildren(...[v || face(u), h('span.cap', null, !w.screen && w.v?.rec && h('i.rec', { title: 'Recording the call' }), !w.screen && (w.v?.deaf ? icon('headphone-off') : muted && icon('mic-off')), w.screen ? `${w.own ? 'Your' : u.name + '\'s'} screen` : u.name),
        tap('maximize-2', w.track ? 'Full screen' : 'Make bigger', e => { e.stopPropagation(); if (w.track) (t.requestFullscreen ? document.fullscreenElement ? document.exitFullscreen() : t.requestFullscreen() : v.webkitEnterFullscreen?.()); else focusOn(w.key); }, { class: 'grow' })].filter(Boolean));
      t.classList.toggle('mirror', w.own && !w.screen && !call.back); t.onclick = () => focusOn(w.key);
    }
    t.classList.toggle('big', S.big === w.key); t.style.setProperty('--hue', u.hue);
  }
  if (box.querySelector('#lobby')) box.replaceChildren();
  want.forEach((w, i) => { const t = tiles.get(w.key); if (box.children[i] !== t) box.insertBefore(t, box.children[i] || null); }); while (box.children.length > want.length) box.lastChild.remove();
  box.classList.toggle('focus', !!S.big); box.classList.toggle('alone', want.length < 2); box.style.setProperty('--n', Math.max(1, want.length - 1)); let at = 2; for (const w of want) if (w.key !== S.big) tiles.get(w.key).style.setProperty('--at', at++); shape();
  const b = (i, label, go, cls, pressed) => h('button', { type: 'button', title: label, 'aria-label': label, class: cls || '', 'aria-pressed': pressed == null ? null : String(!!pressed), onclick: go }, icon(i));
  const ptt = call.prefs.ptt, open = ptt && call.holding && !call.muted, gap = () => h('i'), deck = (k, i, label) => b(i, label, () => { S.deck = S.deck === k ? null : k; drawStage(); }, S.deck === k ? 'on' : '', S.deck === k);
  const pill = call.hushed ? ['Recording. The call can\'t hear you.', 'circle'] : ptt && [call.muted ? 'Muted' : open ? 'Talking' : `Hold ${ptt} to talk`, open ? 'mic' : 'mic-off'];
  const others = S.voices.filter(v => v.rec && v.channel === call.channel && v.user !== S.me.id).map(v => user(v.user).name);
  fill(bar, clips.on && h('p.hold.taping', { role: 'status' }, h('i.rec'), h('span', null, 'Recording ', h('b', { id: 'taped' }, spell(clips.seconds)), '. Everyone can see that you are.'), h('button.btn', { type: 'button', onclick: endClip }, icon('square'), 'Stop')), others.length > 0 && h('p.hold.taping', { role: 'status' }, h('i.rec'), `${others.join(' and ')} ${others.length > 1 ? 'are' : 'is'} recording the call`), pill && h('p.hold', { class: open && !call.hushed ? 'live' : '' }, icon(pill[1]), pill[0]), call.silent && h('button.btn.zing', { onclick: () => { call.unblock(); } }, 'Turn on sound'), h('div.dock', null, ...[
    b(call.muted ? 'mic-off' : 'mic', call.muted ? 'Unmute' : 'Mute', () => call.mute(), 'main' + (call.muted ? ' off' : ''), call.muted), b(call.deaf ? 'headphone-off' : 'headphones', call.deaf ? 'Hear again' : 'Stop hearing', () => call.deafen(), call.deaf ? 'off' : '', call.deaf), gap(),
    b(call.camera ? 'video' : 'video-off', call.camera ? 'Turn camera off' : 'Turn camera on', () => call.video(), call.camera ? 'on' : '', call.camera), touch && call.camera && b('camera', 'Switch camera', () => call.facing()), phone && b('volume-2', 'Where the sound plays', () => phone.tell('sound')), call.canShare && b(call.screen ? 'monitor-off' : 'monitor-up', call.screen ? 'Stop sharing' : 'Share your screen', () => call.screen ? call.share() : shareSheet(), call.screen ? 'on' : '', call.screen), gap(),
    deck('sounds', 'megaphone', 'Soundboard'), deck('loops', 'repeat', 'Loops'), deck('synth', 'piano', 'Synth'), deck('mix', 'disc-3', 'Mixing deck'), gap(), b('phone-off', 'Leave', () => call.leave(), 'leave')].filter(Boolean)));
  drawDeck();
  if (call.state === 'reconnecting') bar.prepend(h('span.hint', { style: { 'align-self': 'center' } }, 'Reconnecting'));
  talking();
}
function focusOn(k) { S.big = S.big === k ? null : k; tiles.forEach(t => { t.state = ''; }); drawStage(); }
function shape() { const box = $('#tiles'), n = tiles.size; if (!n) return; let best = 1, most = 0; for (let c = 1; c <= n; c++) { const w = box.clientWidth / c, r = box.clientHeight / Math.ceil(n / c), a = Math.min(w, r * 1.6) * Math.min(r, w); if (a > most) { most = a; best = c; } } box.style.setProperty('--cols', best);
  // Centre a last row that isn't full.
  const over = n % best, first = n - over; [...box.children].forEach((t, i) => { if (over && i === first) t.style.setProperty('--from', best - over + 1); else t.style.removeProperty('--from'); }); }
new ResizeObserver(shape).observe($('#tiles'));
function talking() { const on = call.talking; document.querySelectorAll('[data-who],[data-voice]').forEach(e => e.classList.toggle('talking', on.has(e.dataset.who || e.dataset.voice))); }

// How loudly each person is talking, for the glow behind them.
setInterval(() => { if (call.state !== 'on' || document.hidden) return; for (const p of [call.room.localParticipant, ...call.room.remoteParticipants.values()]) { const t = tiles.get(p.identity), l = call.talking.has(p.identity) ? Math.min(1, .25 + call.talking.get(p.identity) * 1.6) : 0; if (t && t.loud !== l) { t.loud = l; t.style.setProperty('--loud', l.toFixed(2)); } } }, 120);

// ---------- The drawer: sounds and loops ----------
let dragging = false;
$('#deck').addEventListener('pointerdown', e => { if (e.target.type === 'range') dragging = true; });
for (const n of ['pointerup', 'pointercancel']) addEventListener(n, () => { if (dragging) { dragging = false; setTimeout(drawDeck, 150); } });
function drawDeck() {
  band();
  const box = $('#deck'), show = !!S.deck && call.state !== 'off' && call.state !== 'joining' && call.channel === S.here; if (box.hidden === show) box.hidden = !show;
  if (!show || S.deck !== 'synth') quietKeys(); if (!show) return box.replaceChildren(); if (dragging) return;
  if (S.deck === 'synth' && box.contains(keys?.el)) { greyKeys(); return drawTake(); }   // redrawing would let go of notes being held
  const tab = (k, t) => h('button', { 'aria-pressed': String(S.deck === k), 'data-k': 'tab-' + k, onclick: () => { S.deck = k; drawStage(); } }, t), mine = { sounds: 'honks', loops: 'loops', synth: 'synthLevel', mix: 'mixLevel' }[S.deck], focus = document.activeElement?.dataset?.k, top = box.querySelector('.deckbody')?.scrollTop;
  if (S.deck === 'mix' && box.contains(rig?.el)) return drawMix();
  fill(box, h('header', null, h('div.seg', null, tab('sounds', 'Sounds'), tab('loops', 'Loops'), tab('synth', 'Synth'), tab('mix', 'Mix')), h('span.space'),
    h('label.mini', { title: 'Volume, for you' }, icon('volume-2'), h('input', { type: 'range', min: 0, max: 1, step: .05, value: call.prefs[mine] ?? (mine === 'honks' ? .6 : .7), 'aria-label': 'Volume, for you', oninput: e => { call.set(mine, +e.target.value); loops.level(); synth.level(); mix.level(); } })), tap('x', 'Close', () => { S.deck = null; drawStage(); })),
    h('div.deckbody', null, S.deck === 'sounds' ? soundsView() : S.deck === 'loops' ? loopsView() : S.deck === 'mix' ? mixView() : synthView()));
  if (S.deck === 'mix') drawMix();
  if (S.deck === 'synth') { drawTake(); lightKeys(); }
  box.querySelector('.deckbody').scrollTop = top || 0; if (focus) box.querySelector(`[data-k="${focus}"]`)?.focus({ preventScroll: true });
  if (S.deck === 'loops') { box.querySelectorAll('canvas').forEach(c => { const p = loops.state?.pads.find(x => x.id === +c.dataset.pad); if (p) wave(c, loops.sound(p)); }); animate(); }
}
const srcOf = s => s.url || '/files/' + s.file, spell = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
/** Your noises for new messages and for people joining a call. If the one you chose was deleted, it's the usual one again. */
const NOISES = { ding: ['Sound for new messages', [740, 990]], join: ['Sound when someone joins a call', [520, 780]] };
const chosen = k => S.sounds.find(s => String(s.id) === call.prefs[k]), ding = (k = 'ding') => { if (call.prefs[k] === 'none') return; const s = chosen(k); call.ding(s && srcOf(s), k, NOISES[k][1]); };
const noiseSetting = (k, d) => [h('label', null, NOISES[k][0], h('select', { name: k, onchange: e => { call.set(k, e.target.value); ding(k); d().redraw(); } }, h('option', { value: '' }, 'The usual blip'), h('option', { value: 'none', selected: call.prefs[k] === 'none' }, 'No sound'), S.sounds.length > 0 && h('optgroup', { label: 'From the soundboard' }, S.sounds.map(s => h('option', { value: s.id, selected: s === chosen(k) }, `${s.emoji} ${s.name}`))))),
  chosen(k) && h('label', null, 'How loud', h('input', { type: 'range', name: k + 'Level', min: .05, max: 1, step: .05, value: call.prefs[k + 'Level'] ?? .6, onchange: e => { call.set(k + 'Level', +e.target.value); ding(k); } }))];
/** Somebody joined your call, or any call while you aren't in one. Not when they only lost their connection for a moment. */
const gone = new Map();
function arrivals(was, now) {
  const here = (list, v) => list.some(x => x.user === v.user && x.channel === v.channel); for (const v of was) if (!here(now, v)) gone.set(v.user + ' ' + v.channel, Date.now());
  if (now.some(v => v.user !== S.me.id && !here(was, v) && (call.state === 'off' || v.channel === call.channel) && Date.now() - (gone.get(v.user + ' ' + v.channel) || 0) > 6000)) ding('join');
}
const soundsView = () => h('div.pads', null, h('button.pad', { 'data-k': 'rec', class: clips.on ? 'taping' : '', onclick: () => clips.on ? endClip() : clipSheet() }, clips.on ? icon('square') : icon('circle'), clips.on ? 'Stop recording' : 'Record the call'), h('button.pad', { 'data-k': 'web', onclick: webSheet }, icon('globe'), 'Find sounds online'), h('button.pad', { 'data-k': 'hush', title: 'For everyone in the call', onclick: () => say({ t: 'hush' }) }, icon('volume-x'), 'Stop sounds'), clips.last && !clips.on && h('button.pad', { 'data-k': 'last', onclick: () => cropSheet(clips.last) }, icon('scissors'), 'Your last recording'), S.sounds.map(s => h('div.padbox', null, h('button.pad', { 'data-k': 's' + s.id, title: s.credit || '', onclick: () => say({ t: 'honk', sound: s.id }) }, h('i', null, s.emoji), s.name), (s.user === S.me.id || can('messages')) && tap('x', 'Delete ' + s.name, async () => { if (await sure(`Delete ${s.name}?`, 'It disappears for everyone.', 'Delete')) attempt(() => api('DELETE', '/sounds/' + s.id)); }))), h('button.pad', { onclick: newSound }, icon('plus'), 'Add a sound'));
let lastSent = 0, sendLater;
const gently = m => { clearTimeout(sendLater); const go = () => { lastSent = Date.now(); say(m); }, left = 130 - (Date.now() - lastSent); if (left <= 0) go(); else sendLater = setTimeout(go, left); };
const lengthOf = p => p.bars ? `${p.bars} bar${p.bars > 1 ? 's' : ''}` : 'plays once';
function loopsView() {
  const l = loops.state; if (!l) return h('p.hint', null, 'One moment.');
  const number = h('output', null, String(l.bpm)), going = l.pads.some(p => p.live);
  return [h('div.desk', null, h('div.beats', { 'aria-hidden': 'true' }, [0, 1, 2, 3].map(() => h('i'))),
    h('label', { title: 'Beats a minute. Recordings change pitch with it, like a record.' }, 'Speed', h('input', { type: 'range', min: 60, max: 180, step: 1, value: l.bpm, 'data-k': 'bpm', oninput: e => { number.textContent = e.target.value; }, onchange: e => say({ t: 'tempo', bpm: +e.target.value }) }), number),
    going && h('button.btn', { 'data-k': 'quiet', onclick: () => say({ t: 'quiet' }) }, icon('square'), 'Stop all'), l.pads.some(p => p.live && p.bars) && h('button.btn', { 'data-k': 'mix', onclick: saveMix }, icon('download'), 'Download the mix')),
    h('div.loops', null, Array.from({ length: 8 }, (_, slot) => { const p = l.pads.find(x => x.slot === slot); return p ? padView(p) : h('button.blank', { 'data-k': 'slot' + slot, onclick: () => recordPad(slot) }, icon('circle'), 'Record'); })),
    h('p.hint', null, 'Everyone in the call hears these and can play along. They disappear an hour after the last person leaves.')];
}
function padView(p) {
  const u = user(p.user);
  return h('div.loop', { class: [p.live && 'live', loops.waiting(p) && 'waiting'].filter(Boolean).join(' '), 'data-pad': p.id, style: { '--hue': u.hue } },
    h('button', { 'data-k': 'p' + p.id, 'aria-pressed': p.bars ? String(p.live) : null, 'aria-label': `${p.name}, ${p.bars ? p.live ? 'stop' : 'play' : 'play once'}`, onclick: () => say({ t: 'pad', id: p.id, live: !p.live }) }, h('b', null, p.name), h('small', null, `${lengthOf(p)}, ${p.user === S.me.id ? 'you' : u.name}`)),
    h('canvas', { width: 300, height: 44, 'data-pad': p.id }), h('input', { type: 'range', min: 0, max: 1, step: .02, value: p.volume, 'data-k': 'v' + p.id, 'aria-label': `Volume of ${p.name}, for everyone`, title: 'Volume, for everyone', oninput: e => gently({ t: 'volume', id: p.id, volume: +e.target.value }) }),
    tap('ellipsis', `More for ${p.name}`, () => padSheet(p.id)), h('span.head'));
}
function padSheet(id) {
  const p = loops.state?.pads.find(x => x.id === id); if (!p) return;
  const d = sheet(p.name, () => [h('p.hint', null, `Recorded by ${user(p.user).name}, ${lengthOf(p)}.`),
    h('form', { style: { display: 'grid', gap: '14px' }, onsubmit: e => { e.preventDefault(); const f = e.target; attempt(async () => { await api('POST', `/pads/${id}/keep`, { name: f.name.value, emoji: f.emoji.value }); toast('Saved to the soundboard'); d.close(); }); } }, h('h3', null, 'Keep it on the soundboard'), h('label', null, 'Name', h('input', { name: 'name', value: p.name, required: true, maxLength: 24 })), h('label', null, 'Emoji', h('input', { name: 'emoji', value: '🔁', required: true, maxLength: 16 })), h('button.btn.zing', null, 'Save')),
    h('div.line', null, h('a.btn', { href: '/files/' + p.file, download: p.name + '.wav' }, icon('download'), 'Download'), (p.user === S.me.id || can('messages')) && h('button.btn.stop', { onclick: () => attempt(async () => { await api('DELETE', '/pads/' + id); d.close(); }) }, icon('trash-2'), 'Delete'))]);
}
const saveMix = () => attempt(async () => { const f = await loops.mixdown(); if (f) await download(f, `${S.place} mix.wav`); });
const download = async (blob, name) => { name = name.replace(/[\\/:*?"<>|]/g, ''); if (phone) return phone.save(blob, name); const url = URL.createObjectURL(blob); h('a', { href: url, download: name }).click(); setTimeout(() => URL.revokeObjectURL(url), 60_000); };
function wave(c, buffer) {
  const g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height); if (!buffer) return;
  const d = buffer.getChannelData(0), n = c.width / 5 | 0, step = d.length / n; g.fillStyle = getComputedStyle(c).color;
  for (let i = 0; i < n; i++) { let top = 0; for (let k = i * step | 0, e = (i + 1) * step; k < e; k += 7) top = Math.max(top, Math.abs(d[k])); const tall = Math.max(3, top * c.height); g.beginPath(); g.roundRect(i * 5, (c.height - tall) / 2, 3, tall, 1.5); g.fill(); }
}
let moving;
function animate() {
  if (moving) return; moving = true;
  const step = () => {
    const box = $('#deck'); if (box.hidden || S.deck !== 'loops' || !loops.state) { moving = false; return; }
    const b = loops.beat(); box.querySelectorAll('.beats i').forEach((e, i) => e.classList.toggle('now', b?.beat === i));
    for (const e of box.querySelectorAll('.loop')) { const p = loops.state.pads.find(x => x.id === +e.dataset.pad); if (!p) continue; e.lastChild.style.transform = `scaleX(${loops.progress(p) ?? 0})`; e.classList.toggle('waiting', loops.waiting(p)); }
    requestAnimationFrame(step);
  }; requestAnimationFrame(step);
}
function recordPad(slot, given) {
  let bars = given?.take.bars ?? call.prefs.loopBars ?? 2, step = given ? 'done' : 'ready', job, info, take = given?.take, made, frame, name = given?.name || '';
  // Each source has its own delay, so each remembers its own timing.
  let source = call.prefs.loopSource || '', inputs = [], unwatch, clipped = 0; const timing = () => call.prefs.loopTimings?.[source] ?? (source ? 0 : call.prefs.loopNudge || 0); let nudge = timing();
  const level = h('meter', { min: 0, max: 1, high: .97, value: 0, 'aria-label': 'Level' }), says = h('span.hint', null, '');
  const watch = () => { unwatch?.(); level.value = 0; clipped = 0; says.textContent = ''; unwatch = loops.watch(source, (v, over) => { level.value = v > 0 ? Math.max(0, 1 + Math.log10(v) / 2.5) : 0; if (over) clipped = Date.now(); says.textContent = Date.now() - clipped < 2000 ? 'Too loud. Turn it down at the source.' : v < .003 ? 'Nothing coming in yet.' : ''; }, e => { says.textContent = trouble(e); }); };
  const rest = () => { unwatch?.(); unwatch = null; };
  const trouble = e => e.name === 'NotAllowedError' ? 'Your browser is blocking the microphone' : ['OverconstrainedError', 'NotFoundError'].includes(e.name) ? 'That source isn\'t plugged in. Choose another.' : 'Could not record. Is something else using that source?';
  const look = async () => { inputs = (await navigator.mediaDevices.enumerateDevices()).filter(x => x.kind === 'audioinput' && x.deviceId); if (d.open && step === 'ready') d.redraw(); };
  const sources = () => { const list = inputs.filter(x => !['default', 'communications'].includes(x.deviceId)), same = inputs.find(x => x.deviceId === (call.prefs.mic || 'default'))?.label.replace(/^Default - /, '');
    return h('label', null, 'Record from', h('select', { name: 'source', onchange: e => { source = e.target.value; call.set('loopSource', source); nudge = timing(); watch(); } }, h('option', { value: '' }, same ? `My call microphone: ${same}` : 'My call microphone'), list.map((x, i) => h('option', { value: x.deviceId, selected: x.deviceId === source }, x.label || `Input ${i + 1}`)), source && !list.some(x => x.deviceId === source) && h('option', { value: source, selected: true }, 'Not plugged in')), h('div.level', null, level, says)); };
  const hear = () => { made = loops.finish(take, take.synth ? 0 : nudge); loops.preview(made); };
  if (given) hear();
  const d = sheet('New pad', () => {
    if (step === 'busy') return [h('div.counting', { class: info?.step === 'rec' ? 'rec' : '' }, h('strong', null, info ? '' : 'Get ready'), h('div.bar', null, h('i'))), h('div.line', null, info?.step === 'rec' && !bars && h('button.btn.zing', { onclick: () => job.stop() }, icon('square'), 'Done'), h('button.btn', { onclick: () => job.cancel() }, 'Cancel'))];
    if (step === 'done') return [h('canvas.wave', { width: 860, height: 172 }), made.quiet && h('p.bad', null, 'That is very quiet. Is the right source chosen, and turned up?'), h('p.hint', null, bars || take.borrowed ? 'Only you can hear this, over whatever is playing. Everyone else hears it once you add it.' : 'Only you can hear this until you add it.'),
      given && h('label', null, 'Tidy up the timing', h('select', { onchange: e => attempt(async () => { take = await given.redo(+e.target.value); hear(); d.redraw(); }) }, [[0, 'As I played it'], [8, 'To the nearest half beat'], [16, 'To the nearest quarter beat']].map(([v, t]) => h('option', { value: v, selected: v === keySet().snap }, t)))),
      take.bars > 0 && !take.borrowed && !take.synth && h('label', null, 'Timing', h('input', { type: 'range', min: -200, max: 200, step: 5, value: nudge, onchange: e => { nudge = +e.target.value; call.set('loopTimings', { ...call.prefs.loopTimings, [source]: nudge }); hear(); d.redraw(); } }), h('span.hint', null, nudge ? `Moved ${Math.abs(nudge)} ms ${nudge > 0 ? 'earlier' : 'later'}. Remembered for this source.` : 'If it sounds late, slide right. If early, slide left.')),
      h('form', { style: { display: 'grid', gap: '16px' }, onsubmit: e => { e.preventDefault(); const f = e.target, b = f.querySelector('.zing'); name = f.name.value; b.disabled = true; attempt(async () => { const up = await upload(loops.wav(made.buffer), name + '.wav').done; await api('POST', `/channels/${call.channel}/pads`, { file: up.id, name, bars: made.bars, bpm: made.bpm, slot }); d.close(); }).then(() => { b.disabled = false; }); } }, h('label', null, 'Name', h('input', { name: 'name', required: true, maxLength: 24, value: name, placeholder: 'Beatbox', oninput: e => { name = e.target.value; } })),
        h('div.line', null, h('button.btn.zing', null, 'Add it'), !take.bars && h('button.btn', { type: 'button', onclick: hear }, icon('play'), 'Play'), h('button.btn', { type: 'button', onclick: () => { if (given) return d.close(); loops.preview(null); step = 'ready'; d.redraw(); watch(); } }, 'Again')))];
    return [sources(), h('div.lengths', null, [[0, 'Snippet', 'plays once'], [1, '1 bar', 'loops'], [2, '2 bars', 'loops'], [4, '4 bars', 'loops']].map(([n, t, s]) => h('button', { 'aria-pressed': String(bars === n), onclick: () => { bars = n; call.set('loopBars', n); d.redraw(); } }, t, h('small', null, s)))),
      h('p.hint', null, bars ? `You get a count of four, then ${(bars * barOf(loops.state?.bpm || 96) / 1000).toFixed(1)} seconds to make a noise. With a microphone, wear headphones, or it records the loops too.` : 'Up to ten seconds, no count. Silence at both ends is trimmed off.'),
      bars > 0 && h('label.tick', null, h('input', { type: 'checkbox', checked: !!call.prefs.loopTicks, onchange: e => call.set('loopTicks', e.target.checked) }), 'Keep clicking while I record'), h('button.btn.zing', { onclick: go }, icon('circle'), 'Record'),
      S.sounds.length > 0 && h('label', null, 'Or loop something from the soundboard', h('select', { onchange: e => { const s = S.sounds.find(x => x.id === +e.target.value); if (s) attempt(async () => { take = await loops.borrow(srcOf(s)); rest(); name = s.name; hear(); step = 'done'; d.redraw(); }); } }, h('option', { value: '' }, 'Choose a sound'), S.sounds.map(s => h('option', { value: s.id }, `${s.emoji} ${s.name}`))))];
  }, 'recorder');
  const redraw = d.redraw; d.redraw = () => { redraw(); const c = d.querySelector('.wave'); if (c) wave(c, made.buffer); };
  async function go() {
    rest(); step = 'busy'; info = null; d.redraw(); let shown;
    job = loops.record({ source, bars, ticks: !!call.prefs.loopTicks, tell: i => { info = i; d.redraw(); const paint = () => {
      const now = loops.now(), big = d.querySelector('.counting strong'), fillBar = d.querySelector('.counting .bar i'); if (step !== 'busy' || !d.open || !big) return;
      if (info.step === 'count' && now >= info.start) { info.step = 'rec'; d.redraw(); } else if (info.step === 'count') { const left = Math.ceil((info.start - now) / info.beat), text = left > 4 ? 'Get ready' : String(5 - left); if (shown !== text) big.textContent = shown = text; big.style.setProperty('font-size', left > 4 ? '27px' : ''); }
      else { big.textContent = 'Recording'; fillBar.style.transform = `scaleX(${Math.min(1, (now - info.from) / info.long)})`; }
      frame = requestAnimationFrame(paint); }; frame = requestAnimationFrame(paint); } });
    drawStage();
    try { take = await job.ready; if (!d.open) return; if (take) { hear(); step = 'done'; } else step = 'ready'; } catch (e) { console.error(e); step = 'ready'; toast(trouble(e)); }
    job = null; if (d.open) { d.redraw(); if (step === 'ready') watch(); } drawStage();
  }
  if (given) d.redraw(); else { navigator.mediaDevices.addEventListener('devicechange', look); look(); watch(); }
  d.done = () => { navigator.mediaDevices.removeEventListener('devicechange', look); rest(); job?.cancel(); cancelAnimationFrame(frame); loops.preview(null); };
}

// ---------- Recording the call ----------
function clipSheet() {
  const d = sheet('Record the call', () => [h('p', null, `This records everyone\'s voice, for up to ${clips.MOST / 60} minutes. Everyone in the call can see that you are recording.`), h('label.tick', null, h('input', { type: 'checkbox', checked: call.prefs.clipExtras !== false, onchange: e => call.set('clipExtras', e.target.checked) }), 'Include the soundboard, loops and synth'),
    h('p.hint', null, 'Afterwards you can crop it, then post it, save it to the soundboard or download it. Nothing is saved until you choose.'), h('button.btn.zing', { onclick: () => { d.close(); attempt(() => clips.start(call.prefs.clipExtras !== false)); } }, icon('circle'), 'Start recording')]);
}
async function endClip() { const c = await clips.stop(); if (c) cropSheet(c); }
setInterval(() => { const e = $('#taped'); if (e) e.textContent = spell(clips.seconds); }, 250);
function cropSheet(clip) {
  let a = 0, b = clip.long, from = 0, to = clip.long, frame; const LEAST = Math.min(.1, clip.long), sound = new Audio(URL.createObjectURL(clips.cut(clip, 0, clip.long))), time = t => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
  if (call.prefs.speaker) sound.setSinkId?.(call.prefs.speaker).catch(() => {});
  const canvas = h('canvas', { width: 1000, height: 220 }), head = h('i.head'), grab = (name, get, set) => h('button.grab', { type: 'button', role: 'slider', 'aria-label': name, 'data-end': name, 'aria-valuemin': 0, 'aria-valuemax': +clip.long.toFixed(2), onkeydown: e => { const by = { ArrowLeft: -.05, ArrowDown: -.05, ArrowRight: .05, ArrowUp: .05 }[e.key]; if (!by) return; e.preventDefault(); set(get() + by * (e.shiftKey ? 20 : 1)); show(); } });
  const setA = t => { a = Math.max(0, Math.min(b - LEAST, t)); stop(); }, setB = t => { b = Math.min(clip.long, Math.max(a + LEAST, t)); stop(); }, left = grab('Start', () => a, setA), right = grab('End', () => b, setB), dimL = h('i.dim'), dimR = h('i.dim'), says = h('span', { role: 'status' }), box = h('div.crop', null, canvas, dimL, dimR, head, left, right);
  const play = h('button.btn', { type: 'button', onclick: () => sound.paused ? start() : stop() }), zoom = h('button.btn', { type: 'button', onclick: () => { if (to - from < clip.long - .01) { from = 0; to = clip.long; } else { const more = (b - a) * .1; from = Math.max(0, a - more); to = Math.min(clip.long, b + more); } paint(); show(); } });
  const name = h('input', { name: 'name', maxLength: 60, value: 'Clip from ' + new Date().toLocaleDateString([], { day: 'numeric', month: 'short' }), 'aria-label': 'Name' }), face = h('input', { name: 'emoji', value: '🎙️', maxLength: 16, 'aria-label': 'Emoji for the soundboard' }), why = h('p.hint'), where = chan(clip.channel);
  const out = () => clips.cut(clip, a, b), weight = () => 44 + (b - a) * clip.rate * 2, called = () => name.value.trim() || 'Clip';
  const save = (text, glyph, work, cls = '') => h('button.btn', { type: 'button', class: cls, onclick: async e => { const me = e.currentTarget; stop(); me.disabled = true; await attempt(work); me.disabled = false; show(); } }, glyph, text);
  const post = save(where ? `Post in ${where.kind === 'dm' ? '' : '#'}${title(where)}` : 'Post', icon('send-horizontal'), async () => { const f = await upload(out(), called() + '.wav').done, r = await api('POST', `/channels/${clip.channel}/messages`, { text: '', files: [f.id] }); heard.message({ message: r.message }); toast('Posted'); }, 'zing');
  const board = save('Add to the soundboard', icon('megaphone'), async () => { const f = await upload(out(), called() + '.wav').done; await api('POST', '/sounds', { name: called().slice(0, 24), emoji: face.value, file: f.id }); toast('It\'s on the soundboard'); });
  const down = save('Download', icon('download'), () => download(out(), called() + '.wav'));
  function stop() { sound.pause(); cancelAnimationFrame(frame); head.hidden = true; play.replaceChildren(icon('play'), 'Play'); }
  function start() { sound.currentTime = a; sound.play().catch(() => {}); play.replaceChildren(icon('square'), 'Stop'); head.hidden = false; const step = () => { if (sound.currentTime >= b || sound.ended) return stop(); head.style.left = at(sound.currentTime) + '%'; frame = requestAnimationFrame(step); }; step(); }
  const at = t => Math.max(0, Math.min(100, (t - from) / (to - from) * 100));
  function show() {
    left.style.left = at(a) + '%'; right.style.left = at(b) + '%'; dimL.style.cssText = `left:0;width:${at(a)}%`; dimR.style.cssText = `right:0;width:${100 - at(b)}%`; left.setAttribute('aria-valuenow', a.toFixed(2)); right.setAttribute('aria-valuenow', b.toFixed(2)); left.setAttribute('aria-valuetext', time(a)); right.setAttribute('aria-valuetext', time(b));
    says.textContent = `${time(a)} to ${time(b)}, ${(b - a).toFixed(1)} seconds`; zoom.replaceChildren(icon('search'), to - from < clip.long - .01 ? 'Show it all' : 'Zoom in'); zoom.disabled = to - from >= clip.long - .01 && b - a > clip.long * .85;
    board.disabled = weight() > S.maxSound; post.disabled = !where || weight() > S.maxFile; const most = Math.floor((S.maxSound - 44) / clip.rate / 2); why.textContent = [clip.quiet && 'That recording is almost silent.', board.disabled && `The soundboard takes up to ${most} seconds. Crop it to fit.`].filter(Boolean).join(' '); why.hidden = !why.textContent;
  }
  function paint() {
    const g = canvas.getContext('2d'), n = 200, step = (to - from) * clip.rate / n, first = from * clip.rate, jump = Math.max(1, step / 400 | 0); g.clearRect(0, 0, 1000, 220); g.fillStyle = getComputedStyle(canvas).color;
    for (let i = 0; i < n; i++) { let top = 0; for (let k = first + i * step | 0, e = first + (i + 1) * step; k < e; k += jump) top = Math.max(top, Math.abs(clip.data[k] || 0)); const tall = Math.max(3, top * 210); g.beginPath(); g.roundRect(i * 5 + 1, (220 - tall) / 2, 3, tall, 1.5); g.fill(); }
  }
  // Anywhere on the picture works: the nearer end moves.
  box.onpointerdown = e => {
    if (e.button > 0) return; e.preventDefault(); box.setPointerCapture(e.pointerId); const time = x => { const r = box.getBoundingClientRect(); return from + Math.max(0, Math.min(1, (x - r.left) / r.width)) * (to - from); };
    const t = time(e.clientX), end = e.target.closest('.grab')?.dataset.end || (Math.abs(t - a) < Math.abs(t - b) ? 'Start' : 'End'), move = x => { (end === 'Start' ? setA : setB)(time(x)); show(); }; (end === 'Start' ? left : right).focus(); if (!e.target.closest('.grab')) move(e.clientX);
    box.onpointermove = m => move(m.clientX); box.onpointerup = box.onpointercancel = () => { box.onpointermove = null; };
  };
  const d = sheet('Crop your recording', () => [box, h('p.hint.times', null, says), h('div.line', null, play, zoom), h('div.line.names', null, face, name), why, h('div.line', null, post, board, down), h('p.hint', null, 'Drag the ends to keep the part you want. You can save more than one part. It stays under Sounds until you record again or reload.')], 'cropper');
  d.done = () => { stop(); URL.revokeObjectURL(sound.src); drawStage(); }; stop(); paint(); show();
}

// ---------- The mixing deck ----------
let rig, turning, lastTurn = 0, turnLater;   // the deck on screen, and the slider in someone's hand
const work = (o, soft) => { clearTimeout(turnLater); const go = () => { lastTurn = Date.now(); say({ t: 'mix', ...o }); }, left = soft ? 80 - (Date.now() - lastTurn) : 0; if (left <= 0) go(); else turnLater = setTimeout(go, left); };
function mixView() {
  const slide = (label, props, send) => { const i = h('input', { type: 'range', 'aria-label': label, ...props, oninput: () => { turning = i; send(+i.value, true); }, onchange: () => { send(+i.value); setTimeout(() => { if (turning === i) turning = null; }, 400); } }); return i; };
  const side = k => {
    const n = k.toUpperCase(), it = { name: h('b', null, ''), info: h('small', null, ''), wave: h('canvas', { width: 900, height: 120 }), head: h('i.head'), mark: h('i.mark'), ring: h('i.ring') };
    const b = (what, label, kids, go) => it[what] = h('button.btn', { type: 'button', title: label, 'aria-label': `${label}, deck ${n}`, 'data-mix': what + k, onclick: go }, kids);
    it.shape = h('div.shape', { title: 'Click to jump', onclick: e => { const t = onDeck(k); if (!t) return; const r = it.shape.getBoundingClientRect(); work({ do: 'seek', k, v: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * t.long }); } }, it.wave, it.ring, it.mark, it.head);
    it.rate = slide(`Speed, deck ${n}`, { min: .7, max: 1.42, step: .001, value: 1 }, (v, soft) => work({ do: 'rate', k, v }, soft)); it.speed = h('output'); it.knobs = [['vol', 'Volume', 0], ['high', 'High', 0], ['mid', 'Mid', 0], ['low', 'Low', 0], ['filter', 'Filter', -1]].map(([what, label, min]) => { const i = slide(`${label}, deck ${n}`, { min, max: 1, step: .01, 'data-mix': what + k, ondblclick: () => work({ do: 'set', k, what, v: { vol: .8, filter: 0 }[what] ?? .5 }) }, (v, soft) => work({ do: 'set', k, what, v }, soft)); i.what = what; return h('label', { title: 'Double-click to put it back' }, label, i); });
    it.el = h('section.side', { 'aria-label': 'Deck ' + n }, h('header', null, h('i.letter', null, n), h('div', null, it.name, it.info)), it.shape,
      h('div.line', null, b('play', 'Play', null, () => work({ do: mix.going(k) ? 'pause' : 'play', k })), b('cue', 'Cue', 'Cue', () => work({ do: 'cue', k })), b('sync', 'Match the beat', 'Sync', () => work({ do: 'sync', k })), b('loop', 'Loop four beats', 'Loop 4', () => work({ do: 'loop', k, v: 4 })), b('back', 'A touch later', '−', () => work({ do: 'nudge', k, v: -.015 })), b('on', 'A touch earlier', '+', () => work({ do: 'nudge', k, v: .015 }))),
      h('label.tempo', null, h('span', null, 'Speed'), it.rate, it.speed), h('div.knobs', null, it.knobs)); return it;
  };
  const a = side('a'), b = side('b'), fade = slide('Crossfader', { min: 0, max: 1, step: .005, 'data-mix': 'fade', ondblclick: () => work({ do: 'fade', v: .5 }) }, (v, soft) => work({ do: 'fade', v }, soft)), crate = h('div.crate'), says = h('span.hint', { role: 'status' });
  const files = h('input', { type: 'file', accept: 'audio/*,.mp3,.m4a,.ogg,.opus,.flac,.wav', multiple: true, hidden: true, onchange: () => { addTracks([...files.files]); files.value = ''; } });
  rig = { a, b, fade, crate, says, el: h('div.rig', { ondragover: e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); } }, ondrop: e => { e.preventDefault(); e.stopPropagation(); document.body.classList.remove('dropping'); $('#app').classList.remove('dropping'); addTracks([...e.dataTransfer.files]); } }, h('div.sides', null, a.el, b.el), h('label.fader', null, h('span', null, 'A'), fade, h('span', null, 'B')), h('div.line', null, h('button.btn.zing', { type: 'button', onclick: () => files.click() }, icon('upload'), 'Add music'), files, says), crate) };
  requestAnimationFrame(spin); return rig.el;
}
const onDeck = k => mix.tracks.find(t => t.id === mix.state?.[k].track);
function drawMix() {
  if (!rig?.el.isConnected || !mix.state) return; const m = mix.state;
  for (const k of ['a', 'b']) {
    const it = rig[k], d = m[k], t = onDeck(k), key = JSON.stringify([t?.id, t?.peaks]); it.name.textContent = t ? t.name : 'Nothing loaded'; it.el.classList.toggle('empty', !t);
    if (it.key !== key) { it.key = key; const g = it.wave.getContext('2d'); g.clearRect(0, 0, 900, 120); g.fillStyle = getComputedStyle(it.wave).color; if (t) [...t.peaks].forEach((c, i) => { const tall = Math.max(2, parseInt(c, 36) / 35 * 116); g.fillRect(i * 3, (120 - tall) / 2, 2, tall); }); }
    const put = (i, v) => { if (turning !== i) i.value = v; }; put(it.rate, d.rate); for (const l of it.knobs) { const i = l.querySelector('input'); put(i, d[i.what]); }
    it.speed.textContent = t?.bpm ? `${(t.bpm * d.rate).toFixed(1)} bpm` : `${d.rate >= 1 ? '+' : '−'}${Math.abs((d.rate - 1) * 100).toFixed(1)}%`; const on = (b, v) => b.setAttribute('aria-pressed', String(v)); on(it.sync, d.sync); on(it.loop, !!d.loop); it.going = null;
    for (const b of [it.play, it.cue, it.sync, it.loop, it.back, it.on, it.rate]) b.disabled = !t; if (t && !t.bpm) { it.sync.disabled = true; it.sync.title = 'No steady beat found. Set it with the pencil in the list.'; } else it.sync.title = 'Match the beat';
    it.mark.hidden = !t; if (t) it.mark.style.left = d.cue / t.long * 100 + '%'; it.ring.hidden = !d.loop; if (d.loop && t) it.ring.style.cssText = `left:${d.loop.from / t.long * 100}%;width:${(d.loop.to - d.loop.from) / t.long * 100}%`;
  }
  if (turning !== rig.fade) rig.fade.value = m.x;
  const list = JSON.stringify([mix.tracks.map(t => [t.id, t.name, t.bpm, t.user]), m.a.track, m.b.track]); if (rig.list === list) return; rig.list = list;
  fill(rig.crate, mix.tracks.map(t => h('div.disc', null, h('span', null, h('b', null, t.name), h('small', null, `${spell(t.long)}${t.bpm ? `, ${t.bpm} bpm` : ''}, from ${t.user === S.me.id ? 'you' : user(t.user).name}`)), ...['a', 'b'].map(k => h('button.btn', { type: 'button', 'aria-label': `Put ${t.name} on deck ${k.toUpperCase()}`, 'aria-pressed': String(m[k].track === t.id), onclick: async () => { if (mix.going(k) && !await sure(`Deck ${k.toUpperCase()} is playing`, 'Everyone hears it stop if you swap the track now.', 'Swap it')) return; work({ do: 'load', k, track: t.id }); } }, k.toUpperCase())),
    tap('pencil', `Beat of ${t.name}`, () => beatSheet(t)), (t.user === S.me.id || can('messages')) && tap('trash-2', `Delete ${t.name}`, async () => { if (await sure(`Delete ${t.name}?`, 'It goes for everyone.', 'Delete')) attempt(() => api('DELETE', '/tracks/' + t.id)); }))), !mix.tracks.length && h('p.hint', null, 'Add some music, up to 10 minutes a track, then put one on each deck. Everyone in the call hears the mix, and anyone can work it.'));
}
function spin() {
  if (!rig?.el.isConnected || !mix.state) { if (rig?.el.isConnected) requestAnimationFrame(spin); return; }
  for (const k of ['a', 'b']) { const it = rig[k], t = onDeck(k), p = mix.pos(k), going = mix.going(k); if (it.going !== going) { it.going = going; it.play.replaceChildren(icon(going ? 'pause' : 'play')); it.play.title = going ? 'Pause' : 'Play'; it.play.setAttribute('aria-label', `${it.play.title}, deck ${k.toUpperCase()}`); it.el.classList.toggle('going', going); } it.head.hidden = !t; if (t) it.head.style.left = p / t.long * 100 + '%'; const text = !t ? 'Pick a track below' : mix.loading(mix.state[k]) ? 'Loading' : `${spell(p)}, ${spell(Math.max(0, t.long - p))} left`; if (it.info.textContent !== text) it.info.textContent = text; }
  requestAnimationFrame(spin);
}
const KINDS = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', wav: 'audio/wav' };
async function addTracks(list) {
  for (const f of list) {
    const name = f.name.replace(/\.\w+$/, '').slice(0, 80) || 'Track', tell = t => { if (rig) rig.says.textContent = t; }, type = KINDS[/\.(\w+)$/.exec(f.name)?.[1].toLowerCase()] || f.type; if (f.size > S.maxFile) { toast(`${name} is too big. Files can be ${size(S.maxFile)} at most.`); continue; }
    tell(`Listening to ${name}`); let about; try { about = await mix.study(await f.arrayBuffer()); } catch { toast(`${name} isn't a sound file this browser can play`); continue; }
    if (about.long > 600) { toast(`${name} is longer than 10 minutes`); continue; }
    await attempt(async () => { const up = await upload(new Blob([f], { type }), f.name, p => tell(`Sending ${name}, ${p}%`)).done; await api('POST', `/channels/${call.channel}/tracks`, { file: up.id, name, ...about }); });
  }
  if (rig) rig.says.textContent = '';
}
/** For when the guess at the beat was wrong. */
function beatSheet(t) {
  let taps = []; const bpm = h('input', { name: 'bpm', type: 'number', min: 40, max: 240, step: .01, value: t.bpm || '', placeholder: 'No steady beat', 'aria-label': 'Beats a minute' }), send = o => attempt(() => api('PATCH', '/tracks/' + t.id, o)), now = () => mix.tracks.find(x => x.id === t.id) || t, times = f => { if (+bpm.value) bpm.value = +(bpm.value * f).toFixed(2); };
  const d = sheet(t.name, () => [h('form', { style: { display: 'grid', gap: '14px' }, onsubmit: async e => { e.preventDefault(); if (await send({ bpm: +bpm.value || 0 })) { toast('Saved'); d.close(); } } }, h('label', null, 'Beats a minute', bpm), h('div.line', null, h('button.btn', { type: 'button', onclick: () => times(.5) }, 'Half'), h('button.btn', { type: 'button', onclick: () => times(2) }, 'Double'), h('button.btn', { type: 'button', onclick: () => { const n = performance.now(); if (n - taps.at(-1) > 2000) taps = []; taps.push(n); if (taps.length > 3) bpm.value = (60_000 * (taps.length - 1) / (n - taps[0])).toFixed(1); } }, 'Tap along')), h('p.hint', null, 'Tap at least four times with the music, as it sounds at normal speed.'), h('button.btn.zing', null, 'Save')),
    h('h3', null, 'If Sync lands beside the beat'), h('div.line', null, h('button.btn', { onclick: () => send({ first: now().first - .01 }) }, 'Beat is earlier'), h('button.btn', { onclick: () => send({ first: now().first + .01 }) }, 'Beat is later'), h('button.btn', { onclick: () => { const t = now(); if (t.bpm) send({ first: t.first + 30 / t.bpm }); } }, 'Half a beat over'))]);
}

// ---------- Sounds from online ----------
function webSheet() {
  if (!S.webSounds) return sheet('Sounds from online', d => can('place') ? [h('p', null, 'Search hundreds of thousands of short sounds on Freesound and play them to everyone. Nothing is stored here. It needs a free key from you, once, for everyone.'), h('button.btn.zing', { onclick: () => { d.close(); settings('place'); } }, 'Set it up')] : [h('p', null, 'Online sounds aren\'t set up here yet. An admin can turn them on under Settings, This place.')]);
  let page = 1, turn = 0, more = false, busy = false, later, own; const list = h('div.webs'), body = h('div.scroll', { onscroll: () => { if (more && !busy && body.scrollHeight - body.scrollTop - body.clientHeight < 400) load(true); } }, list);
  const q = h('input', { type: 'search', placeholder: 'Search Freesound', 'aria-label': 'Search Freesound', maxLength: 100, oninput: () => { clearTimeout(later); later = setTimeout(load, 350); } }), pick = t => h('button', { type: 'button', onclick: () => { q.value = t; load(); } }, t);
  const quiet = () => { own?.pause(); own = null; };
  const row = s => h('div.web', null, h('button.pad', { type: 'button', title: 'Play it to everyone in the call', onclick: () => { quiet(); if (call.state !== 'on') return toast('Join a call to play it to everyone'); say({ t: 'honk', web: { url: s.url, name: s.name } }); } }, h('span', null, h('b', null, s.name), h('small', null, `${s.long.toFixed(1)} s, by ${s.by}, ${s.licence}`))),
    tap('headphones', 'Listen, just you', () => { const same = own?.src === s.url; quiet(); if (same) return; own = new Audio(s.url); own.volume = call.prefs.honks ?? .6; own.onended = () => { own = null; }; if (call.prefs.speaker) own.setSinkId?.(call.prefs.speaker).catch(() => {}); own.play().catch(() => toast('Couldn\'t play that one')); }),
    tap('plus', 'Keep it on the soundboard', () => { const k = sheet('Keep this sound', () => h('form', { style: { display: 'grid', gap: '14px' }, onsubmit: e => { e.preventDefault(); const f = e.target; attempt(async () => { await api('POST', '/web-sounds', { url: s.url, name: f.name.value, emoji: f.emoji.value, credit: `${s.name}, by ${s.by} on Freesound (${s.licence})` }); toast('It\'s on the soundboard'); k.close(); }); } }, h('label', null, 'Name', h('input', { name: 'name', value: s.name.slice(0, 24), required: true, maxLength: 24 })), h('label', null, 'Emoji', h('input', { name: 'emoji', value: '🌐', required: true, maxLength: 16 })), h('button.btn.zing', null, 'Keep it'))); }),
    s.page && h('a.ghost', { href: s.page, target: '_blank', rel: 'noopener noreferrer', title: 'Its page on Freesound', 'aria-label': 'Its page on Freesound' }, icon('link')));
  async function load(next) {
    next = next === true; const mine = next ? turn : ++turn; page = next ? page + 1 : 1; busy = true;
    try { const r = await api('GET', '/web-sounds?' + new URLSearchParams({ q: q.value.trim(), page })); if (mine !== turn || !d.open) return; more = r.more; if (!next) { list.replaceChildren(); body.scrollTop = 0; } list.append(...r.sounds.map(row)); if (!list.children.length) list.append(h('p.hint', null, 'Nothing like that. Try fewer words.')); }
    catch (e) { if (mine === turn && d.open && !next) list.replaceChildren(h('p.bad', null, e.message)); more = false; } finally { if (mine === turn) busy = false; }
  }
  const d = sheet('Sounds from online', () => [q, h('div.chips', null, ['air horn', 'fart', 'boing', 'crickets', 'drum roll', 'sad trombone', 'applause', 'scream', 'cow', 'glass smash'].map(pick)), body, h('p.hint', null, 'From Freesound. Pressing a sound plays it to everyone in the call.')], 'picker webbing'); d.done = quiet; load(); if (!touch) q.focus();
}

// ---------- The synth ----------
const band = () => synth.people(new Set(call.channel ? S.voices.filter(v => v.channel === call.channel && v.user !== S.me?.id).map(v => v.user) : []));
const NOTES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'], ROWS = ['Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8', 'KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI', 'KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK', 'KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma'].map(r => r.split(' '));
// On a piano, the bottom two rows of the keyboard are the first octave and the top two are the second.
const WHITES = 'KeyZ KeyX KeyC KeyV KeyB KeyN KeyM KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI'.split(' '), BLACKS = ['KeyS', 'KeyD', null, 'KeyG', 'KeyH', 'KeyJ', null, 'Digit2', 'Digit3', null, 'Digit5', 'Digit6', 'Digit7', null];
const KNOBS = [['tone', 'Brightness'], ['attack', 'Fade in'], ['release', 'Fade out'], ['echo', 'Echo'], ['space', 'Space']];
let keys, taking, midi;   // the pads on screen, the recording being made, and the MIDI keyboard
const keySet = () => ({ k: 0, key: 0, scale: 'Minor pentatonic', arp: 0, rate: 8, bars: 2, snap: 16, tunes: {}, octs: {}, ...call.prefs.synth });
const setKeys = o => { call.set('synth', { ...keySet(), ...o }); synth.set(soundNow()); greyKeys(); };
const holding = () => { const s = keySet(); return !!s.hold && (lasts(s.k) || s.arp > 0); };   // a drum or a pluck ends by itself, so only an arpeggio can hold it
const soundNow = () => { const s = keySet(); return { k: s.k, arp: s.arp, rate: s.rate, ...VOICES[s.k].set, ...s.tunes[s.k] }; };
// What is held down, by finger, key or MIDI note. With Hold on, notes stay until the next ones are played.
const down = new Map(), kept = new Set(), pedal = new Set(); let pedalDown = false;
function press(id, notes, v = .8) {
  if (holding() && !down.size && kept.size) { synth.off([...kept]); kept.clear(); }
  down.set(id, notes); const again = notes.filter(n => synth.held().has(n) && (pedal.has(n) || VOICES[keySet().k].drums)); if (again.length) synth.off(again); notes.forEach(n => pedal.delete(n)); synth.on(notes, v);
}
function release(id) {
  const notes = down.get(id); if (!notes) return; down.delete(id); const still = new Set([...down.values()].flat()), gone = notes.filter(n => !still.has(n));
  if (holding()) gone.forEach(n => kept.add(n)); else if (pedalDown) gone.forEach(n => pedal.add(n)); else synth.off(gone);
}
function quietKeys() { if (!down.size && !kept.size && !pedal.size) return; down.clear(); kept.clear(); pedal.clear(); synth.quiet(); }
function lightKeys() {
  if (!keys?.el.isConnected) return; const mine = synth.held(), others = synth.playing();
  for (const b of keys.pads) { const ns = b.notes, who = others.find(o => o.notes.has(ns[0])); b.classList.toggle('on', mine.has(ns[0]) && (ns.length === 1 || ns.every(n => mine.has(n)))); b.classList.toggle('theirs', !!who); if (who) b.style.setProperty('--hue', user(who.user).hue); }
  keys.who.textContent = others.map(o => `${user(o.user).name}: ${o.sound}`).join(', ');
}
/** Greys out whatever can't make a sound with the settings as they are, and says why. */
const taken = code => call.prefs.ptt && code === call.prefs.pttCode || Object.values(hotkeys).some(k => k?.code === code);   // keys that already do something else
function greyKeys() {
  if (!keys) return; const s = soundNow(), gate = synth.gate(s), why = new Set(), set = keySet();
  for (const b of keys.pads) {
    const faults = b.notes.map(n => silent(s, n, gate)), fault = faults.includes('high') ? 'high' : faults.every(Boolean) ? faults[0] : null; b.disabled = !!fault; if (fault) why.add(fault);
    const t = taken(b.code); b.classList.toggle('taken', !!t); b.title = fault ? { high: 'Too high', dull: 'Needs more brightness', slow: 'Needs a shorter fade in' }[fault] : t ? 'This key already does something else, so click the pad instead' : '';
  }
  const tips = { slow: 'The fade in is longer than the arpeggio\'s notes. Shorten it, or slow the arpeggio down.', dull: 'Greyed notes are too muffled to hear. Turn Brightness up.', high: 'Greyed notes are too high. Go down an octave.' };
  keys.why.textContent = Object.keys(tips).filter(k => why.has(k)).map(k => tips[k]).join(' '); keys.why.hidden = !why.size;
  const drums = !!VOICES[set.k].drums, oct = set.octs[set.k] ?? VOICES[set.k].oct, off = (e, no, reason) => { if (!e) return; const box = e.closest('label') || e; e.disabled = no; box.classList.toggle('greyed', no); if (no) { box.was ??= box.title; box.title = reason; } else if (box.was !== undefined) { box.title = box.was; delete box.was; } };
  const one = q => keys.el.querySelector(q); for (const l of ['Key', 'Scale']) off(one(`select[aria-label="${l}"]`), drums, 'Drums have no notes to choose'); off(one('select[aria-label=Speed]'), !set.arp, 'Choose an arpeggio first');
  off(one('[data-do=piano]'), drums, 'Drums are played on pads'); off(one('[data-do=chords]'), drums, 'Drums have no chords'); off(one('[data-do=hold]'), !lasts(set.k) && !set.arp, 'This sound ends by itself. Hold works with it once an arpeggio is on.'); off(one('[data-knob=attack]'), drums, 'Drums have no fade in');
  off(one('.octave [aria-label=Lower]'), drums || oct <= 0, 'As low as it goes'); off(one('.octave [aria-label=Higher]'), drums || oct >= 6, 'As high as it goes'); one('.octave').classList.toggle('greyed', drums);
}
function synthView() {
  synth.set(soundNow()); synth.wake().catch(() => {}); if (document.activeElement?.closest('#composer') && !touch) document.activeElement.blur();
  const grid = h('div.keys'), knobs = h('div.knobs'), desk = h('div.desk'), take = h('div.desk.take'), who = h('span.hint.who'), why = h('p.hint.why', { hidden: true, role: 'status' }); keys = { el: h('div.synth', null, desk, grid, why, knobs, take), pads: [], who, why, take };
  const pickOne = (label, list, value, set) => h('label', null, h('span', null, label), h('select', { 'aria-label': label, onchange: e => { set(e.target.value); e.target.blur(); } }, list.map(([v, t]) => h('option', { value: v, selected: String(v) === String(value) }, t))));
  const again = o => { quietKeys(); setKeys(o); draw(); }, toggle = (k, t, note) => h('button.btn', { type: 'button', title: note, 'data-do': k, 'aria-pressed': String(!!keySet()[k]), onclick: e => { if (k === 'hold') { quietKeys(); setKeys({ hold: !keySet().hold }); e.currentTarget.setAttribute('aria-pressed', String(keySet().hold)); } else again({ [k]: !keySet()[k] }); } }, t);
  function draw() {
    const s = keySet(), sound = VOICES[s.k], oct = s.octs[s.k] ?? sound.oct, scale = SCALES[s.scale] || SCALES.Minor, now = soundNow();
    fill(desk, h('div.seg.look', null, [['pads', 'Pads'], ['piano', 'Piano']].map(([k, t]) => h('button', { type: 'button', 'data-do': k, 'aria-pressed': String((s.look === 'piano' && !sound.drums) === (k === 'piano')), onclick: () => again({ look: k }) }, t))), pickOne('Sound', VOICES.map((v, i) => [i, v.name]), s.k, v => again({ k: +v })),
      [pickOne('Key', NOTES.map((n, i) => [i, n]), s.key, v => again({ key: +v })), pickOne('Scale', Object.keys(SCALES).map(n => [n, n]), s.scale, v => again({ scale: v })),
        h('span.octave', null, tap('minus', 'Lower', () => again({ octs: { ...s.octs, [s.k]: Math.max(0, oct - 1) } })), h('span', null, `Octave ${oct}`), tap('plus', 'Higher', () => again({ octs: { ...s.octs, [s.k]: Math.min(6, oct + 1) } })))],
      pickOne('Arpeggio', [[0, 'Off'], [1, 'Up'], [2, 'Down'], [3, 'Up and down']], s.arp, v => setKeys({ arp: +v })), pickOne('Speed', [[4, 'Beats'], [8, 'Half beats'], [16, 'Quarter beats']], s.rate, v => setKeys({ rate: +v })),
      toggle('chords', 'Chords', 'One pad plays three notes'), toggle('hold', 'Hold', 'Notes keep sounding until you play the next ones'), navigator.requestMIDIAccess && h('button.btn', { type: 'button', 'aria-pressed': String(!!midi), title: 'Play with a MIDI keyboard', onclick: useMidi }, 'MIDI'), navigator.requestMIDIAccess && h('button.btn', { type: 'button', 'data-do': 'channels', title: 'Several instruments at once', onclick: channelSheet }, 'Channels'), h('button.btn', { type: 'button', 'data-do': 'delay', title: 'How long until you hear your own notes', onclick: delaySheet }, delayText()), who);
    const wide = sound.drums ? 4 : 8, row = scale.length < 8 ? scale.length : 8, base = 12 * (oct + 1) + s.key, note = d => base + 12 * Math.floor(d / scale.length) + scale[d % scale.length];
    const piano = s.look === 'piano' && !sound.drums, label = code => code === 'Comma' ? ',' : code.slice(-1); grid.classList.toggle('piano', piano);
    if (piano) {
      const n = innerWidth > 760 ? 15 : 8, low = 12 * (oct + 1), step = x => ((x - s.key) % 12 + 12) % 12;
      const chord = x => { const d = scale.indexOf(step(x)); return !s.chords ? [x] : d < 0 || scale.length > 11 ? [x, x + 4, x + 7] : [0, 2, 4].map(k => x - scale[d] + 12 * Math.floor((d + k) / scale.length) + scale[(d + k) % scale.length]); };
      const make = (x, code, cls, left) => { const b = h('button.key', { type: 'button', tabIndex: -1, class: `${cls}${scale.includes(step(x)) && scale.length < 12 ? ' fits' : ''}${step(x) === 0 ? ' root' : ''}`, style: left == null ? {} : { left: left + '%', width: 62 / n + '%' } }, h('b', null, cls === 'white' ? NOTES[x % 12] : ''), !touch && h('small', null, label(code))); b.notes = chord(x); b.code = code; return b; };
      const whites = WHITES.slice(0, n).map((code, i) => make(low + 12 * Math.floor(i / 7) + [0, 2, 4, 5, 7, 9, 11][i % 7], code, 'white')), blacks = BLACKS.slice(0, n - 1).flatMap((code, i) => code ? [make(low + 12 * Math.floor(i / 7) + [1, 3, 0, 6, 8, 10][i % 7], code, 'black', (i + 1 - .31) / n * 100)] : []);
      keys.pads = [...whites, ...blacks];
    } else keys.pads = (sound.drums ? ROWS.slice(1, 3) : ROWS).flatMap((codes, r, all) => codes.slice(0, wide).map((code, c) => {
      const d = (all.length - 1 - r) * row + c, notes = (sound.drums ? [KIT[r * 4 + c][0]] : !s.chords ? [note(d)] : s.scale === 'Every note' ? [note(d), note(d) + 4, note(d) + 7] : [note(d), note(d + 2), note(d + 4)]);
      const b = h('button.key', { type: 'button', tabIndex: -1, class: !sound.drums && d % scale.length === 0 ? 'root' : '' }, h('b', null, sound.drums ? KIT[r * 4 + c][1] : NOTES[notes[0] % 12]), !touch && h('small', null, label(code))); b.notes = notes; b.code = code; return b;
    }));
    grid.classList.toggle('kit', !!sound.drums); fill(grid, keys.pads);
    fill(knobs, KNOBS.map(([k, t]) => h('label', null, t, h('input', { type: 'range', 'data-knob': k, min: 0, max: 1, step: .01, value: now[k], oninput: e => { const q = keySet(); setKeys({ tunes: { ...q.tunes, [q.k]: { ...q.tunes[q.k], [k]: +e.target.value } } }); } })))); greyKeys(); lightKeys();
  }
  grid.onpointerdown = e => { const b = e.target.closest('.key'); if (!b || b.disabled || e.button > 0) return; e.preventDefault(); if (e.target.hasPointerCapture?.(e.pointerId)) e.target.releasePointerCapture(e.pointerId); if (document.activeElement?.closest('#composer')) document.activeElement.blur(); fingers.set(e.pointerId, b); press('f' + e.pointerId, b.notes); };
  grid.oncontextmenu = e => e.preventDefault(); draw(); return keys.el;
}
const fingers = new Map();
addEventListener('pointermove', e => { const was = fingers.get(e.pointerId); if (!was) return; const b = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.key'); if (!b || b === was || b.disabled || !keys?.pads.includes(b)) return; fingers.set(e.pointerId, b); release('f' + e.pointerId); press('f' + e.pointerId, b.notes); });
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, e => { if (fingers.delete(e.pointerId)) release('f' + e.pointerId); });
addEventListener('keydown', e => {
  if (e.ctrlKey || e.altKey || e.metaKey || S.deck !== 'synth' || !keys?.el.isConnected || document.querySelector('dialog[open]') || e.target.closest?.('textarea, select, input:not([type=range]):not([type=checkbox])')) return;
  if (taken(e.code)) return;
  const b = keys.pads.find(x => x.code === e.code); if (!b || b.disabled) return; e.preventDefault(); if (!e.repeat) press(e.code, b.notes);
});
addEventListener('keyup', e => release(e.code));
addEventListener('blur', () => { for (const id of [...down.keys()]) if (!id.startsWith('m')) release(id); fingers.clear(); });
async function useMidi() {
  if (midi) { for (const i of midi.inputs.values()) i.onmidimessage = null; midi.onstatechange = null; midi = null; for (const c of strips.keys()) hushChannel(c); for (const id of [...down.keys()]) if (id.startsWith('m')) release(id); }
  else {
    try { midi = await navigator.requestMIDIAccess(); } catch { return toast(desktop ? 'This version of the Windows app can\'t use MIDI. Get the newest one under Settings, Windows app.' : 'Your browser is blocking MIDI. Allow it in the address bar, then try again.'); }
    const listen = () => { for (const i of midi?.inputs.values() || []) i.onmidimessage = heardMidi; }; midi.onstatechange = listen; listen(); const names = [...midi.inputs.values()].map(i => i.name); toast(names.length ? `Listening to ${names.join(', ')}` : 'No MIDI keyboard found yet. Plug one in.');
  }
  for (const b of keys?.el.querySelectorAll('.btn') || []) if (b.textContent === 'MIDI') b.setAttribute('aria-pressed', String(!!midi));
}
// Each MIDI channel can have its own instrument. Channel 10 is where keyboards send their drum pads, so it starts out as drums.
const DRUMS = VOICES.findIndex(v => v.drums), channelOf = c => ({ k: c === 10 ? DRUMS : 'screen', level: 1, ...call.prefs.midi?.[c] }), strip = c => { let s = strips.get(c); if (!s) strips.set(c, s = { down: new Set(), pedal: new Set(), foot: false, at: 0 }); return s; }, strips = new Map();
// Keyboards number their drums in a standard way, with more kinds than there are here. The nearest will do.
const DRUM_FOR = { 35: 36, 40: 38, 37: 39, 54: 39, 44: 42, 69: 42, 70: 42, 49: 46, 51: 46, 52: 46, 53: 56, 55: 46, 57: 46, 59: 46, 41: 45, 43: 45, 47: 45, 48: 50 };
function hushChannel(c) { const s = strips.get(c); if (s) { s.down.clear(); s.pedal.clear(); s.foot = false; } synth.partOff(c); }
function channelMidi(c, set, kind, n, v) {
  const s = strip(c), drums = VOICES[set.k].drums; if (drums && (kind === 0x90 || kind === 0x80)) n = DRUM_FOR[n] || n; if (drums && kind !== 0xb0 && !KIT.some(([k]) => k === n)) n = KIT[n % KIT.length][0];
  if (kind === 0x90 && v) { s.down.add(n); s.pedal.delete(n); synth.partOn(c, { k: set.k, arp: 0, rate: 8, ...VOICES[set.k].set, ...keySet().tunes[set.k] }, n, (.25 + v / 127 * .75) * set.level); }
  else if (kind === 0x80 || kind === 0x90) { s.down.delete(n); if (s.foot && !drums) s.pedal.add(n); else synth.partOff(c, [n]); }
  else if (kind === 0xb0 && n === 64) { s.foot = v >= 64; if (!s.foot) { synth.partOff(c, [...s.pedal].filter(x => !s.down.has(x))); s.pedal.clear(); } }
  else if (kind === 0xb0 && (n === 120 || n === 123)) hushChannel(c);
}
function channelSheet() {
  const lights = new Map(), d = sheet('MIDI channels', () => [h('p', null, 'Give each channel its own instrument to play several at once. Set the channel on your keyboard, or per track in your music program.'),
    h('div.channels', null, Array.from({ length: 16 }, (_, i) => { const c = i + 1, now = channelOf(c), light = h('i.lit', { title: 'Lights up when something arrives here' }), own = typeof now.k === 'number', keep = o => { hushChannel(c); if (now.k === 'screen') quietKeys(); call.set('midi', { ...call.prefs.midi, [c]: { ...channelOf(c), ...o } }); }; lights.set(c, light);
      return h('div.channel', null, light, h('b', null, c), h('select', { 'aria-label': `Instrument on channel ${c}`, 'data-channel': c, onchange: e => { const v = e.target.value; keep({ k: ['screen', 'off'].includes(v) ? v : +v }); d.redraw(); } }, h('option', { value: 'screen', selected: now.k === 'screen' }, 'On screen'), h('option', { value: 'off', selected: now.k === 'off' }, 'Nothing'), h('optgroup', { label: 'Its own' }, VOICES.map((v, k) => h('option', { value: k, selected: now.k === k }, v.name)))),
        h('input', { type: 'range', min: .05, max: 1, step: .05, value: now.level, disabled: !own, 'aria-label': `Volume of channel ${c}`, title: 'Volume, for everyone', onchange: e => keep({ level: +e.target.value }) })); })),
    h('p.hint', null, 'An instrument sounds the way you last set it on the screen. Arpeggio, chords and Hold work only with the one on the screen. A loop records everything you play.')], 'midis');
  const timer = setInterval(() => { for (const [c, l] of lights) l.classList.toggle('on', Date.now() - strip(c).at < 200); }, 60); d.done = () => clearInterval(timer);
}
function heardMidi({ data: [what, n, v] }) {
  if (call.state !== 'on' || what >= 0xf0) return; const kind = what & 0xf0, channel = (what & 15) + 1, set = channelOf(channel); if (kind === 0x90 && v) strip(channel).at = Date.now(); if (set.k === 'off') return; if (typeof set.k === 'number' && VOICES[set.k]) return channelMidi(channel, set, kind, n, v);
  if (!synth.held().size) synth.set(soundNow());
  if (kind === 0x90 && v) press('m' + n, [n], .25 + v / 127 * .75); else if (kind === 0x80 || kind === 0x90) release('m' + n);
  else if (kind === 0xb0 && n === 64) { pedalDown = v >= 64; if (!pedalDown) { synth.off([...pedal].filter(x => ![...down.values()].flat().includes(x))); pedal.clear(); } }
}
/** How long your own notes take to reach your speakers. They never go over the internet, so it is all in this computer. */
const delayText = () => loops.desk.delay == null ? 'Delay' : `Delay ${Math.round(loops.desk.delay)} ms`;
setInterval(() => { const b = keys?.el.isConnected && keys.el.querySelector('[data-do=delay]'), t = b && delayText(); if (b && b.textContent !== t) b.textContent = t; }, 1000);
function delaySheet() {
  const ms = loops.desk.delay, s = soundNow(), drums = VOICES[s.k].drums, slow = [s.arp > 0 && 'The arpeggio is on, so notes wait for the next beat. Turn it off to play freely.', !drums && s.attack > .15 && 'Fade in is turned up, so notes start softly and seem late. Slide it to the left.'].filter(Boolean);
  sheet('Delay on your own notes', () => [h('p', null, ms == null ? 'Play a note first, then look here again.' : `This device says ${Math.round(ms)} ms. ${ms <= 20 ? 'That is good.' : ms <= 40 ? 'Most people can play with that.' : 'That is enough to make playing hard.'}`), ...slow.map(t => h('p.bad', null, t)),
    h('p', null, 'Your own notes are made on this device and don\'t go over the internet. What slows them down is the way sound gets to your ears:'),
    h('ul', { style: { margin: '0', 'padding-left': '22px', display: 'grid', gap: '8px' } }, ['Bluetooth headphones add 100 to 300 ms, often without it showing in the number above. Use a cable.', 'TVs, HDMI screens and sound effects such as surround sound add some too.', 'Closing other heavy programs helps if it crackles.'].map(t => h('li', null, t))),
    h('label.tick', null, h('input', { type: 'checkbox', name: 'steady', checked: !!call.prefs.steady, onchange: e => { call.set('steady', e.target.checked); toast('This starts the next time you open {{app}}'); } }), 'Steadier sound, with more delay. Only if it crackles.'),
    h('p.hint', null, 'Other people hear you a little later, because your notes have to travel to them.')]);
}
/** The recording row: how long, start, and what is happening. */
function drawTake() {
  if (!keys?.el.isConnected) return; const s = keySet(), box = keys.take, state = taking ? 'on' : [s.bars, !!call.prefs.loopTicks, loops.state?.bpm].join(); if (box.state === state && !taking) return; box.state = state;
  if (taking) { if (!box.querySelector('.counting')) fill(box, h('div.counting', null, h('strong', null, 'Get ready'), h('div.bar', null, h('i'))), h('button.btn', { type: 'button', onclick: () => taking?.quit() }, 'Cancel')); return; }
  fill(box, h('button.btn.zing', { type: 'button', onclick: takeLoop }, icon('circle'), 'Record a loop'), h('div.seg', null, [1, 2, 4].map(n => h('button', { type: 'button', 'aria-pressed': String(s.bars === n), onclick: () => { call.set('synth', { ...keySet(), bars: n }); drawTake(); } }, n === 1 ? '1 bar' : `${n} bars`))),
    h('label.tick', null, h('input', { type: 'checkbox', checked: !!call.prefs.loopTicks, onchange: e => call.set('loopTicks', e.target.checked) }), 'Keep clicking'), h('span.hint', null, `${loops.state?.bpm || 96} beats a minute`));
}
async function takeLoop() {
  const free = () => [0, 1, 2, 3, 4, 5, 6, 7].find(n => !loops.state?.pads.some(p => p.slot === n)); if (free() === undefined) return toast('All the loop pads are full. Delete one first.');
  const { bars } = keySet(); await synth.wake(); const job = loops.count(bars, !!call.prefs.loopTicks), begun = loops.state?.start, where = call.channel; let off = false; taking = { quit: () => { off = true; } }; drawTake();
  while (!off && loops.now() < job.start + job.long + 60) {
    await new Promise(r => setTimeout(r, 30)); if (S.deck !== 'synth' || call.channel !== where || !keys.el.isConnected) off = true; else if (loops.state?.bpm !== job.bpm || loops.state?.start !== begun && loops.busy()) { off = true; toast('The beat changed, so the recording was stopped'); }
    const now = loops.now(), left = Math.ceil((job.start - now) / job.beat), big = keys.take.querySelector('strong'), text = left > 4 ? 'Get ready' : left > 0 ? String(5 - left) : 'Recording'; if (big && big.textContent !== text) big.textContent = text;
    keys.take.classList.toggle('rec', left <= 0); const bar = keys.take.querySelector('.bar i'); if (bar) bar.style.transform = `scaleX(${Math.max(0, Math.min(1, (now - job.start) / job.long))})`;
  }
  job.cancel(); taking = null; keys.take.classList.remove('rec'); drawTake(); if (off) return;
  const events = synth.played(job.start, job.long); quietKeys(); if (!events.length) return toast('Nothing was played, so there is no loop');
  const redo = snap => { call.set('synth', { ...keySet(), snap }); return synth.render(events, bars, job.bpm, snap); };
  await attempt(async () => { const take = await redo(keySet().snap), slot = free(); if (slot === undefined) return toast('All the loop pads are full. Delete one first.'); recordPad(slot, { take, redo, name: VOICES[keySet().k].name }); });
}
function newSound() {
  const d = sheet('Add a sound', () => h('form', { style: { display: 'grid', gap: '16px' }, onsubmit: e => { e.preventDefault(); const f = e.target, file = f.file.files[0]; if (file.size > S.maxSound) return toast(`Sounds can be ${Math.round(S.maxSound / 1048576)} MB at most`); attempt(async () => { const up = await upload(file, file.name).done; await api('POST', '/sounds', { name: f.name.value, emoji: f.emoji.value, file: up.id }); d.close(); }); } },
    h('label', null, 'Sound file', h('input', { name: 'file', type: 'file', accept: 'audio/*', required: true, onchange: e => { const f = e.target.form; if (!f.name.value) f.name.value = (e.target.files[0]?.name || '').replace(/\.\w+$/, '').slice(0, 24); } }), h('span.hint', null, `MP3, OGG, WAV or M4A, up to ${Math.round(S.maxSound / 1048576)} MB`)), h('label', null, 'Name', h('input', { name: 'name', required: true, maxLength: 24 })), h('label', null, 'Emoji', h('input', { name: 'emoji', value: '🔊', required: true, maxLength: 16 })), h('button.btn.zing', null, 'Add')));
}

// ---------- People and invites ----------
function profile(id) {
  const act = (what, body, note) => attempt(async () => { await api('POST', `/users/${id}/${what}`, body || {}); toast(note); d.close(); });
  const d = sheet(user(id).name, () => {
    const u = user(id), self = id === S.me.id;
    return [h('div.line', null, face(u, 64), h('div.grow1', null, h('p', null, { owner: 'Owner', admin: 'Admin', member: 'Member' }[u.role]), M.statusLine(u), u.banned ? h('p.hint', null, 'Banned') : h('div.devices', { 'data-devices': id }, deviceLines(id)))),
      self ? h('button.btn', { onclick: () => { d.close(); settings(); } }, 'Your settings') : !u.banned && h('button.btn.zing', { onclick: () => { d.close(); dm(id); } }, icon('message-square'), 'Private chat'),
      !self && h('label', null, 'Their volume in calls, for you', h('input', { type: 'range', min: 0, max: 1, step: .05, value: call.volumes[id] ?? 1, oninput: e => call.volume(id, +e.target.value) })),
      !self && S.me.role === 'owner' && !u.banned && [h('h3', null, 'Role'), h('p.hint', null, 'Admins can invite people, change channels, delete messages, and kick or ban members. Only you can choose who is an admin.'),
        h('button.btn', { onclick: () => act('role', { role: u.role === 'admin' ? 'member' : 'admin' }, u.role === 'admin' ? `${u.name} is a member again` : `${u.name} is an admin now, and can invite people`) }, icon('shield'), u.role === 'admin' ? 'Make a member again' : 'Make an admin')],
      !self && u.role !== 'owner' && u.role !== 'admin' && !u.banned && S.me.role === 'owner' && M.allow(u),
      !self && !u.banned && h('button.btn', { onclick: () => { d.close(); M.block(id); } }, icon('ban'), M.blocked(id) ? 'Unblock' : 'Block'),
      !self && can('people') && outranks(u) && [h('h3', null, 'Manage'), h('div.line', null,
        isAdmin() && h('button.btn', { onclick: () => attempt(async () => { const { code } = await api('POST', `/users/${id}/reset`); d.close(); share('New password link', `Send this to ${u.name}. It works once, for a day, and lets them choose a new password.`, code); }) }, 'New password link'),
        !u.banned && h('button.btn', { onclick: () => act('kick', null, `${u.name} was kicked out`) }, 'Kick'),
        u.banned ? h('button.btn', { onclick: () => act('unban', null, `${u.name} can come back`) }, 'Unban') : h('button.btn.stop', { onclick: async () => { if (await sure(`Ban ${u.name}?`, 'They are signed out and can\'t get back in. Their messages stay.', 'Ban')) act('ban', null, `${u.name} is banned`); } }, 'Ban')), h('p.hint', null, 'Kick signs them out everywhere, and they can sign in again. Ban keeps them out.')]].flat();
  });
}
function share(title, text, code) {
  const url = `${location.origin}/#join=${code}`;
  sheet(title, () => [h('p', null, text), h('input', { value: url, readOnly: true, 'aria-label': 'Link', onfocus: e => e.target.select() }), h('div.line', null, h('button.btn.zing', { onclick: async () => { try { await navigator.clipboard.writeText(url); toast('Copied'); } catch { toast('Select the link and copy it'); } } }, icon('link'), 'Copy'), navigator.share && h('button.btn', { onclick: () => navigator.share({ url }).catch(() => {}) }, 'Share'))]);
}
async function invites() {
  let list = (await attempt(() => api('GET', '/invites')))?.invites; if (!list) return;
  const d = sheet('Invite someone', () => [h('form', { style: { display: 'grid', gap: '14px' }, onsubmit: e => { e.preventDefault(); const f = e.target; attempt(async () => { const { code } = await api('POST', '/invites', { uses: +f.uses.value, days: +f.days.value }); d.close(); share('Your invite link', 'Anyone with this link can join until it runs out, so only send it to people you want here.', code); }); } },
    h('label', null, 'How many people can use it', h('select', { name: 'uses' }, [[1, 'Just one'], [5, '5'], [10, '10'], [25, '25']].map(([v, t]) => h('option', { value: v }, t)))), h('label', null, 'It works for', h('select', { name: 'days' }, [[1, '1 day'], [7, '7 days'], [30, '30 days']].map(([v, t]) => h('option', { value: v, selected: v === 7 }, t)))), h('button.btn.zing', null, 'Make a link')),
    S.me.role === 'owner' && h('p.hint', null, 'Want someone else to invite people too? Once they have joined, choose their name in the list of people, then Make an admin.'),
    list.length > 0 && h('h3', null, 'Links that still work'), ...list.map(i => h('div.line', null, h('span.grow1', null, `${i.uses} left`, h('br'), h('span.hint', null, `until ${new Date(i.expires).toLocaleDateString([], { day: 'numeric', month: 'long' })}`)), h('button.btn', { onclick: () => share('Your invite link', 'Anyone with this link can join until it runs out.', i.code) }, 'Show'), h('button.btn', { onclick: () => attempt(async () => { await api('DELETE', '/invites/' + i.code); list = list.filter(x => x !== i); d.redraw(); }) }, 'Cancel it')))]);
}

// ---------- Sharing a screen ----------
function shareSheet() {
  call.lookUpFormats();
  const last = call.prefs.share || 'text';
  const d = sheet('Share your screen', () => [...[
    ['text', 'Sharp', 'Desktops, documents and browsing. 1080p, up to 30 frames a second.'],
    ['smooth', 'Smooth', 'Games and video. 1080p, up to 60 frames a second.'],
    ['best', 'Smooth and sharper', 'A strong PC and fast internet. 1440p, up to 60 frames a second.'],
  ].map(([k, name, text]) => h('button.btn', { class: 'share' + (k === last ? ' zing' : ''), onclick: () => { d.close(); call.share(k); } }, h('b', null, name), h('span', null, text))), h('p.hint', null, 'Next, your browser asks what to show. Nothing is shared until you choose.')]);
}
let sharing;   // the latest numbers for your own share
// Browsers only send a frame when the picture changes, and nothing at all while nobody is there to see it.
const idle = s => s.fps > 2 || s.held === 'cpu' ? '' : call.room?.remoteParticipants.size ? 'still picture' : 'nobody watching yet';
const brief = s => idle(s) ? [s.height && `${s.height}p`, idle(s)].filter(Boolean).join(', ') : [`${s.height}p`, `${s.fps} fps`, s.mbps != null && `${s.mbps.toFixed(1)} Mbps`, s.hardware === true ? 'graphics card' : s.hardware === false && 'processor'].filter(Boolean).join(', ');
// The browser says "bandwidth" whenever it sends below the target, even while it is only speeding up. Lost packets are the real sign.
const verdict = s => s.held === 'cpu' ? 'This device is struggling to keep up. Try a lower setting.' : s.lost > .03 ? `The connection is losing ${(s.lost * 100).toFixed(0)}% of what is sent, so the quality is held back.` : idle(s) === 'still picture' ? 'Nothing on the shared screen is moving, so there is almost nothing to send. If it is moving, set the game to borderless or share the whole screen.' : idle(s) ? 'Nobody else is in the call, so nothing is being sent.' : s.held === 'bandwidth' ? 'No real loss on the connection. The browser is sending below the target, which is normal for the first half minute.' : 'Running at full quality.';
function shareDetails() {
  const facts = s => [['Picture', `${s.width} by ${s.height}, ${s.fps} frames a second`], ['Sending', `${s.mbps?.toFixed(1) ?? '?'} Mbps, target ${s.wanted.rate / 1e6}`], ['Browser thinks it can send', s.room ? `${s.room.toFixed(1)} Mbps` : 'It doesn\'t say'], ['Lost on the way', s.lost == null ? 'It doesn\'t say' : `${(s.lost * 100).toFixed(1)}%`], ['Delay', s.delay == null ? 'It doesn\'t say' : `${Math.round(s.delay * 1000)} ms`], ['Route', `${s.home == null ? 'Unknown' : s.home ? 'Home network' : 'Over the internet'}, ${(s.protocol || '?').toUpperCase()}`],
    ['Encoded by', `${s.hardware === true ? 'Graphics card' : s.hardware === false ? 'Processor' : 'It doesn\'t say'}${s.by ? ` (${s.by})` : ''}`], ['Format', [s.codec, s.flavour].filter(Boolean).join(' ')], ['Graphics card can make', s.can.join(', ') || 'Nothing, according to this browser']];
  const d = sheet('Your screen share', () => { const s = sharing; return s ? [h('p', null, verdict(s)), h('dl.facts', null, facts(s).map(([k, v]) => [h('dt', null, k), h('dd', null, v)]).flat()), !s.can.length && s.hardware === false && h('p.hint', null, 'In Chrome or Edge, turn on "Use graphics acceleration when available" under Settings, System, then restart the browser.'), h('button.btn', { onclick: async () => { await navigator.clipboard.writeText([...facts(s).map(f => f.join(': ')), 'Browser: ' + navigator.userAgent].join('\n')); toast('Copied'); } }, 'Copy these')] : [h('p', null, 'You are not sharing.')]; });
  const again = setInterval(() => d.open && !d.contains(getSelection()?.anchorNode) && !d.querySelector('button.btn:active') && d.redraw(), 2000); d.done = () => clearInterval(again);
}
setInterval(async () => {
  if (!call.screen) { sharing = null; return; }
  const s = await call.shareStats().catch(() => null), own = [...tiles.entries()].find(([k]) => k === 'screen' + S.me?.id)?.[1]; if (!s || !own) return;
  sharing = s;
  let line = own.querySelector('.rate'); if (!line) own.append(line = h('button.rate', { type: 'button', title: 'More about your share', onclick: e => { e.stopPropagation(); shareDetails(); } }));
  line.textContent = brief(s) + (s.held === 'cpu' ? '. Struggling' : s.lost > .03 ? '. Poor connection' : '');
}, 2000);

// ---------- Away from the device ----------
// The Windows app knows when the whole computer was last touched, and so does Chrome or Edge if allowed. Otherwise only this page can be watched.
const STILL = 5 * 60_000, still = { on: false, at: Date.now(), spoke: 0, told: 0, watch: null, gone: false };
const setStill = on => { if (still.on === on) return; still.on = on; say({ t: 'idle', on }); };
for (const e of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(e, () => used(), { capture: true, passive: true });
/** Talking in a call counts as being there, even with nothing touched. */
async function judge() { const now = Date.now(), quiet = desktop?.idle ? await desktop.idle() * 1000 >= STILL : still.watch ? still.gone : now - still.at >= STILL; setStill(quiet && now - still.spoke >= STILL); }
/** Something was done right here. The server hears it now and then, to know which device is being used. */
function used() { if (pane) above.used(); const now = still.at = Date.now(); if (still.on && !still.watch && !desktop?.idle) setStill(false); if (now - still.told > 20_000) { still.told = now; say({ t: 'here' }); } }
setInterval(judge, 5000);
async function watchDevice() {
  try { const w = new IdleDetector(); const look = () => { still.gone = w.userState === 'idle' || w.screenState === 'locked'; judge(); }; w.addEventListener('change', look); await w.start({ threshold: STILL }); still.watch = w; look(); } catch (e) { console.error(e); still.watch = null; }
}
if ('IdleDetector' in window && !desktop) navigator.permissions.query({ name: 'idle-detection' }).then(p => p.state === 'granted' && watchDevice(), () => {});
const stillSetting = d => [h('h3', null, 'Away'), h('p.hint', null, `Others see a green ${handheld ? 'phone' : 'PC'} on your picture. It turns orange after five minutes without ${touch ? 'touching the screen' : 'the mouse or keyboard'}, unless you're talking in a call. ` + (desktop?.idle || still.watch ? 'Anything you do on this device counts.' : 'Here, only what you do in this window counts.')), !desktop && !still.watch && 'IdleDetector' in window && h('button.btn', { onclick: async () => { if (await IdleDetector.requestPermission().catch(() => 'denied') === 'granted') await watchDevice(); else toast('Your browser didn\'t allow it. You can change that in the site settings, next to the address.'); d().redraw(); } }, 'Count everything I do on this computer')];

// ---------- Windows app ----------
const hotkeys = JSON.parse(localStorage.getItem('hotkeys') || '{}');
async function useKeys() {
  if (!desktop) return; const p = call.prefs;
  const bad = await desktop.keys({ ...hotkeys, ...(p.ptt && p.pttCode && { hold: { code: p.pttCode } }) });
  if (bad?.length) toast('That key can\'t be used outside this window. Try another.');
}
if (desktop) {
  desktop.onKey((what, on) => { if (what === 'hold') call.heldAnywhere(on); else if (call.state === 'on') { if (what === 'mute') call.mute(); else if (what === 'deafen') call.deafen(); } });
  desktop.onOpen(async (id, thread) => { if (!chan(id)) return; await open(id); if (thread) M.openThread(thread); });
  desktop.onAnswer?.(async a => { try { const r = await api('POST', `/channels/${a.channel}/messages`, { text: a.text, ...(a.thread && { thread: a.thread }) }); heard.message({ message: r.message }); if (!a.thread && !panes.counts(a.channel)) { delete S.unread[a.channel]; drawLists(); } desktop.answered(a.n, ''); } catch (e) { desktop.answered(a.n, e.fromServer ? e.message : 'Something went wrong'); } }); useKeys();
}
/** Waits for a key, or a side button of the mouse, and hands it over. Escape cancels. */
function nextKey(button, done) {
  button.textContent = 'Press a key'; const stop = new AbortController(), how = { capture: true, signal: stop.signal };
  const got = (e, k) => { e.preventDefault(); e.stopPropagation(); stop.abort(); done(k); };
  addEventListener('keydown', e => { if (e.key === 'Escape') return got(e, null); if (/^(Control|Shift|Alt|Meta)/.test(e.code)) return e.preventDefault(); const mods = { ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey }; got(e, { code: e.code, ...mods, label: [mods.ctrl && 'Ctrl', mods.alt && 'Alt', mods.shift && 'Shift', e.code.replace(/^(Key|Digit)/, '')].filter(Boolean).join(' + ') }); }, how);
  addEventListener('keyup', e => { if (/^(Control|Shift|Alt)/.test(e.code)) got(e, { code: e.code, label: e.code.replace(/(Left|Right)$/, ' ($1)').toLowerCase() }); }, how);
  if (desktop) addEventListener('mousedown', e => { if (e.button >= 3) got(e, { code: 'Mouse' + (e.button + 1), label: 'mouse button ' + (e.button + 1) }); }, how);
}
/** What the cross does. Windows apps before 0.1.5 can't ask, so there it's just on or off. */
function closeSetting() {
  const box = h('div', { style: { display: 'grid', gap: '12px' } }), hint = h('p.hint', null, 'Quitting ends your call, and you get no more popups until you open it again.');
  desktop.settings().then(s => {
    if (s.close) box.append(h('label', null, 'When I close the window', h('select', { onchange: e => desktop.settings({ close: e.target.value }) }, [['ask', 'Ask me'], ['tray', 'Keep running by the clock'], ['quit', 'Quit']].map(([v, t]) => h('option', { value: v, selected: s.close === v }, t)))), hint);
    else box.append(h('label', { style: { display: 'flex', 'align-items': 'center', gap: '10px' } }, h('input', { type: 'checkbox', checked: !!s.tray, disabled: s.tray === undefined, onchange: e => desktop.settings({ tray: e.target.checked }) }), 'Keep running by the clock when I close the window'), hint);
  }); return box;
}
function desktopSettings(d) {
  if (!desktop) return [];
  const row = (what, label) => h('label', null, label, h('div.line', null, h('button.btn', { style: { 'margin-top': '6px' }, onclick: e => nextKey(e.target, k => { if (k) { hotkeys[what] = k; localStorage.setItem('hotkeys', JSON.stringify(hotkeys)); useKeys(); } d().redraw(); }) }, hotkeys[what]?.label || 'Off. Click to choose a key'), hotkeys[what] && h('button.btn', { style: { 'margin-top': '6px' }, onclick: () => { delete hotkeys[what]; localStorage.setItem('hotkeys', JSON.stringify(hotkeys)); useKeys(); d().redraw(); } }, 'Turn off')));
  const tick = (key, label) => { const box = h('input', { type: 'checkbox', onchange: () => desktop.settings({ [key]: box.checked }) }); desktop.settings().then(s => { box.checked = s[key]; if (s[key] === undefined) box.disabled = true; }); return h('label', { style: { display: 'flex', 'align-items': 'center', gap: '10px' } }, box, label); };
  const news = h('div', { hidden: true, style: { display: 'none', gap: '8px' } }); Promise.all([desktop.settings(), api('GET', '/windows-app')]).then(([mine, w]) => { if (!isNewer(w.version, mine.version)) return; news.hidden = false; news.style.display = 'grid'; news.append(h('p', null, `A newer Windows app is out${mine.version ? `. You have ${mine.version}` : ''}.`), windowsLink(), h('p.hint', null, 'Quit the app, then run the download. Your settings stay.')); }).catch(() => {});
  return [news, row('mute', 'Mute, from anywhere'), row('deafen', 'Stop hearing, from anywhere'), h('p.hint', null, 'These, and push to talk, also work while you are in a game. If a game runs as administrator, Windows hides its keys from other apps.'), tick('popups', 'Show a popup when someone messages me'), tick('start', 'Start with Windows'), closeSetting()];
}

// ---------- A newer app ----------
const isNewer = (a, b) => { const n = v => String(v || '0').split('.').reduce((s, x) => s * 1000 + +x, 0); return n(a) > n(b); };
/** In the Windows and Android apps: is there a newer one? The bar at the top says so, and comes back a day after being put away. */
async function lookNewer() { if (pane) return;
  if (!desktop && !phone || !S.me) return;
  try {
    const mine = desktop ? (await desktop.settings()).version : phone.version, w = await api('GET', desktop ? '/windows-app' : '/android-app'), [v, at] = (localStorage.getItem('newer') || '').split(' ');
    S.newer = isNewer(w.version, mine) && !(v === w.version && Date.now() - at < 864e5) ? { mine, version: w.version, url: w.url } : null; drawServers();
  } catch { /* another time */ }
}
setInterval(lookNewer, 36e5);
const newerButtons = n => [h('a', { href: n.url, target: '_blank', rel: 'noopener noreferrer', onclick: () => toast(desktop ? 'Your browser downloads it. Then quit this app and run the download. Your settings stay.' : 'Open the download when it\'s ready. You stay signed in.') }, 'Download'), h('button', { onclick: () => { localStorage.setItem('newer', `${n.version} ${Date.now()}`); S.newer = null; drawServers(); } }, 'Later')];

// ---------- Servers ----------
const MOOD = { leading: 'In charge', ready: 'Ready', copying: 'Copying', off: 'Not reachable', old: 'Different version', back: 'Back', waiting: 'Starting' };
const moodOf = s => s.state === 'copying' && s.files ? `Copying ${s.files} ${s.files === 1 ? 'file' : 'files'}` : MOOD[s.state] || 'Not known';
const rankOf = s => s.kind === 'master' ? 'Master' : 'Slave ' + servers.list.indexOf(s);
const bossName = s => s.name === 'Master' ? 'The master' : s.name;
/** The bar across the top while the master isn't in charge, and the order of the servers in the side bar. */
function drawServers() { if (pane) return;
  const now = JSON.stringify([servers.list, servers.here, servers.held, servers.lost, S.me?.id, S.me?.role, S.newer, S.icons, $('#app').hidden]); if (now === S.fleet) return; S.fleet = now;
  const bar = $('#banner'), all = servers.list, many = all.length > 1, mine = servers.me(), master = all[0], owner = S.me?.role === 'owner';
  let text = '';
  if (S.me && !$('#app').hidden) {
    if (servers.lost && many) { const up = all.filter(s => s.state !== 'off' && s !== mine).length; text = [h('b', null, `Lost ${mine ? mine.name === 'Master' ? 'the master' : mine.name : 'the server'}.`), up ? ' Moving you to another server as soon as one takes over.' : ' Looking for another server.']; }
    else if (servers.away() && mine) text = [h('b', null, `You're on ${mine.name}, slave ${all.indexOf(mine)}.`), ' ' + bossName(master) + (servers.held ? ' handed over to it.' : master.state === 'back' ? ' is back. Everyone moves over soon, once no one is in a call.' : ' is down.')];
  }
  const news = !text && S.me && !$('#app').hidden && !servers.lost && S.newer;   // whatever is going on with the servers comes first
  if (news) text = [h('b', null, `New ${desktop ? 'Windows' : 'Android'} app: ${news.version}.`), ` You have ${news.mine || 'an older one'}.`];
  bar.classList.toggle('news', !!news); bar.hidden = !text; document.body.classList.toggle('barred', !!text); bar.classList.toggle('lost', servers.lost);
  if (text) fill(bar, icon(news ? 'download' : 'server'), h('span', null, text), news ? newerButtons(news) : [servers.away() && !servers.lost && master.state === 'back' && owner && h('button', { onclick: () => attempt(() => api('POST', '/servers/return')) }, 'Move back now'), h('button', { onclick: () => settings('servers') }, 'Servers')]);
  const box = $('#servers'); box.hidden = !many || !S.me;
  if (!box.hidden) fill(box, h('h2', null, 'Servers'), all.map((s, i) => h('button.server', { class: s === mine ? 'mine' : '', title: [`${rankOf(s)}: ${s.name}`, moodOf(s), s.version && 'version ' + s.version].filter(Boolean).join(', '), onclick: () => settings('servers') }, ownIcon('s' + s.id, 26), h('i.dot', { class: s.state || '' }), h('span', null, s.kind === 'slave' ? `${i}. ${s.name}` : s.name), h('small', null, s === mine && !servers.lost ? 'You\'re here' : moodOf(s)))));
  const sheet = $('.fleet')?.closest('dialog'); if (sheet && !sheet.contains(document.activeElement?.closest('input'))) sheet.redraw();
}
function serversPage() {
  const all = servers.list, mine = servers.me(), owner = S.me.role === 'owner', onMaster = !servers.away() && !servers.lost, go = work => attempt(work);
  const card = (s, i) => h('div.box', { class: s === mine ? 'mine' : '' }, ownIcon('s' + s.id, 34), h('i.dot', { class: s.state || '' }), h('div', null, h('b', null, s.name), (s.kind === 'slave' || s.name !== 'Master') && h('span.tag', null, rankOf(s)), s === mine && h('span.tag.zing', null, 'You\'re here'), h('small', null, [moodOf(s), s.version && (s.state === 'off' ? 'last seen on version ' : 'version ') + s.version, s.url && new URL(s.url).host].filter(Boolean).join(', '))),
    owner && onMaster && h('span.acts', null, tap('pencil', `Rename ${s.name}`, () => renameServer(s)), tap('images', `Icon for ${s.name}`, () => M.iconSheet('s' + s.id, s.name)), s.kind === 'slave' && [i > 1 && tap('arrow-up', `Move ${s.name} up`, () => go(() => api('PATCH', '/servers/' + s.id, { by: -1 }))), i < all.length - 1 && tap('arrow-down', `Move ${s.name} down`, () => go(() => api('PATCH', '/servers/' + s.id, { by: 1 }))),
      s.state === 'ready' && tap('repeat', `Hand over to ${s.name}`, async () => { if (await sure(`Hand over to ${s.name}?`, 'Everyone moves there, and calls drop for a few seconds. The master stays out until you move back. Use this before you update or restart the master.', 'Hand over')) go(() => api('POST', `/servers/${s.id}/handover`)); }),
      tap('trash-2', `Remove ${s.name}`, async () => { if (await sure(`Remove ${s.name}?`, 'Its key stops working and it gets nothing new. The copy it already has stays on that machine until you delete it there.', 'Remove')) go(() => api('DELETE', '/servers/' + s.id)); })]));
  const lead = all.find(s => s.state === 'leading') || mine, behind = all.filter(s => s.version && lead?.version && s.version !== lead.version);
  return [h('p', null, all.length > 1 ? 'If the server in charge goes down, the next one in this order takes over, and everyone moves there.' : 'A slave is a second {{app}} somewhere else. It keeps a copy of everything, and takes over if this server goes down.'), h('div.fleet', null, all.map(card)), behind.length > 0 && h('p.hint', null, `Not every server runs the same version. ${behind.map(s => s.name).join(' and ')} ${behind.length > 1 ? 'differ' : 'differs'} from ${lead.name}, which is in charge on ${lead.version}. Update them all, so nothing is missing when another one takes over.`),
    owner && servers.away() && master() && h('button.btn', { onclick: () => go(() => api('POST', '/servers/return')) }, 'Move everyone back to the master'),
    owner && onMaster && [h('h3', null, 'Add a slave'), h('p.hint', null, 'A slave gets everything: all messages, private chats, files and accounts. Only use a machine whose owner you trust.'),
      h('form', { class: 'line', onsubmit: e => { e.preventDefault(); const f = e.target; go(async () => { const { key, url } = await api('POST', '/servers', { name: f.name.value }); f.reset(); f.name.blur(); newKey(key, url); }); } }, h('input', { name: 'name', placeholder: 'Name, like Garage', required: true, maxLength: 30, autocomplete: 'off', 'aria-label': 'Name of the new slave', style: { flex: '1', width: 'auto' } }), h('button.btn.zing', null, 'Make a key'))],
    owner && !onMaster && h('p.hint', null, 'Slaves can be added and changed while the master is in charge.')].flat();
  function master() { return all[0]?.state === 'back'; }
}
function renameServer(s) {
  const d = sheet(`Rename ${s.name}`, () => [h('form', { class: 'line', onsubmit: e => { e.preventDefault(); const name = e.target.name.value; attempt(async () => { await api('PATCH', '/servers/' + s.id, { name }); d.close(); }); } }, h('input', { name: 'name', value: s.name, required: true, maxLength: 30, autocomplete: 'off', 'aria-label': 'New name', style: { flex: '1', width: 'auto' } }), h('button.btn.zing', null, 'Rename'))]);
}
function newKey(key, url) {
  const lines = `MASTER_URL=${url}\nMASTER_KEY=${key}`;
  sheet('Your new slave', () => [h('p', null, 'Install {{app}} on the other machine as usual, with its own PUBLIC_URL. Before you start it, add these two lines to its .env file:'), h('textarea.field', { readOnly: true, rows: 4, value: lines, spellcheck: false, 'aria-label': 'Lines for the .env file', onfocus: e => e.target.select() }), h('p.hint', null, 'The key is shown only this once. Whoever has it can copy everything here, so don\'t post it anywhere.'),
    h('div.line', null, h('button.btn.zing', { onclick: async () => { try { await navigator.clipboard.writeText(lines); toast('Copied'); } catch { toast('Select the lines and copy them'); } } }, icon('link'), 'Copy'))]);
}

// ---------- Settings ----------
async function settings(start) {
  const me = body => attempt(async () => { await api('PATCH', '/me', body); return true; });
  let devices = await navigator.mediaDevices?.enumerateDevices().catch(() => []) || [];
  // Shows the plain microphone, before any filter, so sound leaking in from the computer is easy to see.
  let ears; const bar = h('meter', { min: 0, max: 1, value: 0, style: { width: '100%', height: '18px' }, 'aria-label': 'Microphone level' }), using = h('span.hint', null, '');
  const stopTest = () => { ears?.stream.getTracks().forEach(t => t.stop()); ears?.ctx.close(); ears = null; bar.value = 0; };
  const startTest = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: call.prefs.mic ? { exact: call.prefs.mic } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      if (!d.open) return stream.getTracks().forEach(t => t.stop());
      const ctx = new AudioContext(), node = ctx.createAnalyser(), data = new Float32Array(node.fftSize), mine = ears = { stream, ctx };
      ctx.createMediaStreamSource(stream).connect(node); using.textContent = 'Listening to: ' + stream.getAudioTracks()[0].label;
      const tick = () => { if (ears !== mine) return; node.getFloatTimeDomainData(data); const rms = Math.sqrt(data.reduce((t, x) => t + x * x, 0) / data.length); bar.value = Math.max(0, Math.min(1, 1 + Math.log10(rms + 1e-6) / 3), bar.value - .02); setTimeout(tick, 40); }; tick();
      devices = await navigator.mediaDevices.enumerateDevices();
    } catch (e) { console.error(e); toast('Could not open that microphone'); }
    d.redraw();
  };
  const usual = kind => devices.find(x => x.kind === kind && x.deviceId === 'default')?.label.replace(/^[^-]*- /, '');
  const loops = /stereo mix|what u hear|wave out|loopback|monitor of|voicemeeter|vb-audio|cable output|sonar|virtual/i;
  let page = typeof start === 'string' ? start : 'you';
  const d = sheet('Settings', () => {
    const picker = (label, kind, key) => { const list = devices.filter(x => x.kind === kind && x.deviceId && x.deviceId !== 'default'); return list.length > 0 && h('label', null, label, h('select', { onchange: async e => { await call.set(key, e.target.value); if (key === 'mic') { const on = ears; stopTest(); if (on) await startTest(); } d.redraw(); } }, h('option', { value: '' }, usual(kind) ? `The usual one: ${usual(kind)}` : 'The usual one'), list.map(x => h('option', { value: x.deviceId, selected: call.prefs[key] === x.deviceId }, x.label || label)))); };
    const pic = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => attempt(async () => { const up = await upload(await square(pic.files[0]), 'avatar.jpg').done; await me({ avatar: up.id }); setTimeout(d.redraw, 200); }) }), look = localStorage.getItem('look') || 'auto';
    const banned = [...S.users.values()].filter(u => u.banned);
    const pages = {
      you: ['You', 'user', () => [h('div.line', null, face(S.me, 64), h('button.btn', { onclick: () => pic.click() }, 'Change picture'), S.me.avatar && h('button.btn', { onclick: async () => { await me({ avatar: null }); setTimeout(d.redraw, 200); } }, 'Remove'), pic),
        h('form', { style: { display: 'grid', gap: '8px' }, onsubmit: async e => { e.preventDefault(); const name = e.target.name.value.trim(); if (await me({ name })) toast(`You are ${name} now. Sign in with that name from now on.`); } }, h('label', null, 'Your name', h('div.line', { style: { 'margin-top': '6px' } }, h('input', { name: 'name', value: S.me.name, required: true, minLength: 2, maxLength: 24, autocomplete: 'username', autocapitalize: 'none', spellcheck: false, style: { flex: '1', width: 'auto' } }), h('button.btn', null, 'Rename'))), h('p.hint', null, 'Everyone sees it, and you sign in with it. Your password stays the same.')),
      !S.me.avatar && h('label', null, 'Your colour', h('input', { type: 'range', min: 0, max: 359, value: S.me.hue, oninput: e => d.querySelector('.face').style.setProperty('--hue', e.target.value), onchange: e => me({ hue: +e.target.value }) })),
        h('h3', null, 'Password'), h('form', { style: { display: 'grid', gap: '12px' }, onsubmit: async e => { e.preventDefault(); const f = e.target; if (await me({ old: f.old.value, password: f.fresh.value })) { f.reset(); toast('Password changed. Your other devices were signed out.'); } } }, h('input', { type: 'text', autocomplete: 'username', value: S.me.name, hidden: true, readOnly: true }), h('label', null, 'Current password', h('input', { name: 'old', type: 'password', required: true, autocomplete: 'current-password' })), h('label', null, 'New password', h('input', { name: 'fresh', type: 'password', required: true, minLength: 10, autocomplete: 'new-password' })), h('button.btn', null, 'Change password')), ...M.dataSetting(), h('h3', null, 'Leaving'), h('div.line', null, h('button.btn', { onclick: async () => { dead = true; if (call.state !== 'off') await call.leave(); await unpush(); await attempt(() => api('POST', '/logout')); servers.signedOut(); location.reload(); } }, 'Sign out'))]],
      look: ['Look', 'palette', () => [h('div.looks', null, [['auto', 'Match device', 'var(--raise)', 'var(--ink)'], ['dark', 'Dark', '#17181b', '#f1f1ee'], ['light', 'Light', '#f7efdd', '#29221a'], ['brown', 'Brown', '#2a1c15', '#f8ede2']].map(([k, t, bg, ink]) => h('button', { 'aria-pressed': String(look === k), style: { background: bg, color: ink }, onclick: () => { localStorage.setItem('look', k); window.setLook(); d.redraw(); drawDeck(); } }, t)))]],
      sound: ['Sound and video', 'mic', () => [picker('Microphone', 'audioinput', 'mic'),
      loops.test(devices.find(x => x.kind === 'audioinput' && x.deviceId === (call.prefs.mic || 'default'))?.label || '') && h('p.hint', { style: { color: 'var(--stop)' } }, 'This one may carry your computer\'s sound as well as your voice. Pick your headset by name instead.'),
      navigator.mediaDevices && (ears ? h('div', { style: { display: 'grid', gap: '6px' } }, bar, using, h('p.hint', null, 'Stay quiet and play some music on this device. If the bar jumps with the music, this microphone is picking up your computer\'s sound, and so is everyone in your calls.'), h('button.btn', { onclick: () => { stopTest(); d.redraw(); } }, 'Stop test')) : h('button.btn', { onclick: startTest }, icon('mic'), 'Test microphone')),
      picker('Camera', 'videoinput', 'camera'), 'setSinkId' in Audio.prototype && picker('Speakers', 'audiooutput', 'speaker'),
      !devices.some(x => x.label) && navigator.mediaDevices && h('button.btn', { onclick: async () => { try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach(t => t.stop()); devices = await navigator.mediaDevices.enumerateDevices(); d.redraw(); } catch { toast('Your browser is blocking the microphone, or there isn\'t one'); } } }, 'Choose microphone and camera'),
      h('label', null, 'Background noise', h('select', { onchange: e => { call.set('noise', e.target.value); d.redraw(); } }, [['strong', 'Remove as much as possible'], ['standard', 'Remove a little'], ['off', 'Leave it in, for music']].map(([v, t]) => h('option', { value: v, selected: (call.prefs.noise || 'strong') === v }, t))), h('span.hint', null, 'If others hear themselves when you are in a call, your microphone is picking up your speakers. Wear headphones.')),
      (call.prefs.noise || 'strong') !== 'off' && h('label', { style: { display: 'flex', 'align-items': 'center', gap: '10px' } }, h('input', { type: 'checkbox', checked: call.prefs.boost !== false, onchange: e => call.set('boost', e.target.checked) }), 'Turn my voice up when it\'s quiet (also turns up anything leaking in)'),
      !touch && h('label', null, 'Push to talk', h('div.line', null, h('button.btn', { style: { 'margin-top': '6px' }, onclick: e => nextKey(e.target, async k => { if (k) { call.prefs.pttCode = k.code; await call.set('ptt', /^(Key|Digit)/.test(k.code) ? k.code.slice(-1) : k.label.split(' + ').pop()); useKeys(); } d.redraw(); }) }, call.prefs.ptt ? `Hold ${call.prefs.ptt}` : 'Off. Click to choose a key'), call.prefs.ptt && h('button.btn', { style: { 'margin-top': '6px' }, onclick: async () => { await call.set('ptt', ''); useKeys(); d.redraw(); } }, 'Turn off')), h('span.hint', null, desktop ? 'Works everywhere, even in a game.' : 'Only works while this window is in front. Browsers don\'t allow more.'))]],
      bell: ['Notifications', 'bell', () => [h('label', null, 'Tell me about', h('select', { onchange: async e => { if (await me({ notify: e.target.value })) { S.me.notify = e.target.value; d.redraw(); } } }, [['all', 'Every message'], ['mentions', 'Private chats and when I\'m mentioned'], ['none', 'Nothing']].map(([v, t]) => h('option', { value: v, selected: S.me.notify === v }, t)))), S.me.notify !== 'none' && noiseSetting('ding', () => d), noiseSetting('join', () => d), h('p.hint', null, 'Only for you, on this device, while {{app}} is open. Long sounds stop after five seconds.'), desktop ? null : phone ? [h('p.hint', null, phone.on ? 'Notifications are on for this phone.' : { BLOCKED: 'Notifications are off for this phone.', ACTION_REQUIRED: 'Notifications need Google Play services, and this phone doesn\'t have them.', SERVER: 'Couldn\'t tell the server where to send notifications. Open the app again to retry.' }[phone.why] || 'Couldn\'t turn on notifications. Check your internet, then try again.'), h('div.line', null, !phone.on && h('button.btn', { onclick: () => phone.tell('push', { key: S.pushKey, ask: true }) }, icon('bell'), 'Turn on'), h('button.btn', { onclick: () => phone.tell('bells') }, 'Sounds and more, in the phone\'s settings'))] : pushOn() ? h('p.hint', null, 'Notifications are on for this device.') : canPush() ? h('button.btn', { onclick: async () => { await askPush(); d.redraw(); } }, icon('bell'), 'Turn on for this device') : h('p.hint', null, isIos && !installed() ? 'On an iPhone or iPad, install the app first, then turn these on.' : 'This browser can\'t show notifications here.'), M.quietSetting(() => d), h('h3', null, 'Read receipts'), M.receiptSetting(() => d), ...stillSetting(() => d)]],
      app: [desktop ? 'Windows app' : phone ? 'Android app' : isIos ? 'App' : 'Apps', 'download', () => [!installed() && [h('button.btn', { onclick: () => install() }, icon('download'), 'Install {{app}}')], windowsApp(), ...desktopSettings(() => d), androidApp(), h('p.hint', null, `{{app}} ${S.version}`)]],
      ...((S.me.role === 'owner' || servers.list.length > 1) && { servers: ['Servers', 'server', () => serversPage()] }),
      ...(can('people') && { watch: ['Reports', 'flag', () => M.watchPage(() => d)] }),
      ...(can('place') && { place: ['This place', 'house', () => [h('h3', null, 'Name'), h('form', { class: 'line', onsubmit: e => { e.preventDefault(); attempt(async () => { await api('PATCH', '/place', { name: e.target.name.value }); toast('Saved'); }); } }, h('input', { name: 'name', value: S.place, maxLength: 40, required: true, 'aria-label': 'Name of this place', style: { flex: '1', width: 'auto' } }), h('button.btn', null, 'Rename')), h('div.line', null, h('button.btn', { type: 'button', onclick: () => M.iconSheet('place', S.place) }, icon('images'), 'Change the icon')), h('h3', null, 'GIFs and stickers'), h('p.hint', null, 'These come from KLIPY. To get a free key: sign up at ', h('a', { href: 'https://partner.klipy.com', target: '_blank', rel: 'noopener noreferrer' }, 'partner.klipy.com'), ', add a platform under API Keys, and paste its key here. A new key allows 100 requests an hour. Ask for Production there to lift that.'),
        h('form', { class: 'line', onsubmit: e => { e.preventDefault(); const key = e.target.key.value.trim(); attempt(async () => { await api('PATCH', '/place', { gifKey: key }); toast(key ? 'Saved. Try the GIF button.' : 'GIFs are off'); }); } }, h('input', { name: 'key', value: S.gifKey, maxLength: 200, placeholder: 'KLIPY key', autocomplete: 'off', spellcheck: false, 'aria-label': 'KLIPY key', style: { flex: '1', width: 'auto' } }), h('button.btn', null, 'Save')), h('h3', null, 'Online sounds'), h('p.hint', null, 'These come from Freesound. To get a free key: make an account, fill in the form at ', h('a', { href: 'https://freesound.org/apiv2/apply', target: '_blank', rel: 'noopener noreferrer' }, 'freesound.org/apiv2/apply'), ', and paste the long code from the "Client secret/Api key" column here. It is for non-commercial use, and allows 2,000 searches a day. The key stays on the server.'),
        h('form', { class: 'line', onsubmit: e => { e.preventDefault(); const f = e.target, key = f.sounds.value.trim(); attempt(async () => { await api('PATCH', '/place', { soundKey: key }); f.sounds.value = ''; f.sounds.placeholder = key ? 'A key is set. Paste another to replace it.' : 'Freesound key'; toast(key ? 'It works. Try Find sounds online.' : 'Online sounds are off'); }); } }, h('input', { name: 'sounds', maxLength: 200, placeholder: S.webSounds ? 'A key is set. Paste another to replace it.' : 'Freesound key', autocomplete: 'off', spellcheck: false, 'aria-label': 'Freesound key', style: { flex: '1', width: 'auto' } }), h('button.btn', null, 'Save')), h('h3', null, 'Link previews'), h('label.tickbox', null, h('input', { type: 'checkbox', checked: S.previews !== false, onchange: e => attempt(() => api('PATCH', '/place', { previews: e.target.checked })) }), h('span', null, 'Show a title and a picture under links. This server looks at the page, so the site sees the server\'s address, not yours')), banned.length > 0 && [h('p.hint', null, 'Banned'), ...banned.map(u => h('button.person', { onclick: () => { d.close(); profile(u.id); } }, face(u, 34), h('span', null, u.name)))]]] }),
    };
    if (page !== 'sound' && ears) stopTest();
    return [h('nav.tabs', { role: 'tablist' }, Object.entries(pages).map(([k, [name, i]]) => h('button', { role: 'tab', 'aria-selected': String(page === k), onclick: () => { page = k; d.redraw(); d.querySelector('.tabs [aria-selected=true]')?.focus(); } }, icon(i), name))), h('div.page', { role: 'tabpanel' }, pages[page][2]().flat(3).filter(x => x != null && x !== false))];
  }, 'settings');
  d.done = stopTest;
}
/** Shrinks a picture to a small square before it is uploaded. */
async function square(file) { const img = await createImageBitmap(file), n = Math.min(img.width, img.height), c = Object.assign(document.createElement('canvas'), { width: 256, height: 256 }), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 256); g.drawImage(img, (img.width - n) / 2, (img.height - n) / 2, n, n, 0, 0, 256, 256); return new Promise(ok => c.toBlob(ok, 'image/jpeg', .88)); }

// ---------- Installing and notifications ----------
const installed = () => !!desktop || !!phone || matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
let offer, sw, webLater = false;   // webLater: chose the browser's own app before joining, so that is offered right after
/** The app made for this kind of device, if there is one. */
const ownApp = () => /Android/.test(navigator.userAgent) ? 'Android' : /Windows/.test(navigator.userAgent) ? 'Windows' : null;
const browserName = () => /Edg/.test(navigator.userAgent) ? 'Edge' : /Firefox/.test(navigator.userAgent) ? 'Firefox' : /SamsungBrowser/.test(navigator.userAgent) ? 'Samsung Internet' : /Chrome/.test(navigator.userAgent) ? 'Chrome' : 'your browser';
/** The ways to have it on this device: our app first, then the browser's. */
const ways = (own, web, stay) => [
  h('button.way', { type: 'button', onclick: own }, icon('download'), h('span', null, h('b', null, `${ownApp()} app`), h('small', null, ownApp() === 'Windows' ? 'Best on a PC. Hotkeys that work inside games, and chat popups. For 64-bit Windows 10 and 11.' : 'Best on a phone. Real notifications, and calls that go on with the screen off. For Android 10 and newer.'))),
  h('button.way', { type: 'button', onclick: web }, icon('globe'), h('span', null, h('b', null, `Web app, from ${browserName()}`), h('small', null, 'Its own icon and window, with nothing to download. Choose this if the other one doesn\'t work.'))),
  stay && h('button.btn', { type: 'button', onclick: stay }, 'Just use the browser')].filter(Boolean);
/** Downloading our app and getting into it. The address can be an invite link, and then they join inside the app. */
function appSteps(address) {
  const windows = ownApp() === 'Windows', joining = /#join=/.test(address);
  const link = h('a.btn.zing', { href: 'https://github.com/jezzabronz/shittalk/releases', target: '_blank', rel: 'noopener noreferrer' }, icon('download'), `Download for ${ownApp()}`);
  api('GET', windows ? '/windows-app' : '/android-app').then(a => { link.href = a.url; link.append(` (${Math.max(1, Math.round(a.size / 1e6))} MB)`); which.prepend(`Version ${a.version}. `); }, () => { /* the link still leads to the releases */ });
  const which = h('p.hint', null, h('a', { href: 'https://github.com/jezzabronz/shittalk/releases', target: '_blank', rel: 'noopener noreferrer' }, 'All versions on GitHub'));
  const copy = h('button.btn', { type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(address); toast('Copied'); } catch { toast('Select the link and copy it'); } } }, icon('link'), joining ? 'Copy your invite link' : 'Copy the address');
  return [link, which, h('ol.steps', null, [windows ? 'Open the download. Windows warns about an unknown publisher: choose More info, then Run anyway.' : 'Open the download. Android asks whether your browser may install apps: allow it.',
    joining ? 'The app asks for an address. Paste your invite link there.' : 'The app asks for an address. Paste the one below.', joining ? 'Pick your name and password in the app.' : 'Sign in with the same name and password.'].map(s => h('li', null, s))),
  h('input', { value: address, readOnly: true, 'aria-label': joining ? 'Your invite link' : 'The address', onfocus: e => e.target.select() }), copy];
}
addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e; tips(); });
addEventListener('appinstalled', () => { offer = null; tips(); toast('Installed'); });
/** Always the newest release: the server asks GitHub which that is. */
function windowsLink() {
  const a = h('a.btn', { href: 'https://github.com/jezzabronz/shittalk/releases', target: '_blank', rel: 'noopener noreferrer' }, icon('download'), 'Download for Windows');
  api('GET', '/windows-app').then(w => { a.href = w.url; a.append(` (${w.version}, ${Math.round(w.size / 1e6)} MB)`); }, () => { /* the link still leads to the releases */ }); return a;
}
const windowsApp = () => !desktop && !isIos && !/Android/.test(navigator.userAgent) && [h('h3', null, 'Windows app'), h('p.hint', null, 'Hotkeys that work inside games, chat popups and its own screen picker. For 64-bit Windows 10 and 11.'),
  windowsLink(),
  h('p.hint', null, 'Windows will warn about an unknown publisher: choose More info, then Run anyway. When it asks for the address, enter ', h('b', null, location.origin), '.')];
/** In the Android app: whether there is a newer one. Elsewhere: where to get it, even when the server can't look up the newest. */
function androidApp() {
  if (isIos) return null;
  const link = h('a.btn', { href: 'https://github.com/jezzabronz/shittalk/releases', target: '_blank', rel: 'noopener noreferrer' }, icon('download'), 'Download for Android'), news = h('div', { hidden: true, style: { display: 'none', gap: '12px' } });
  api('GET', '/android-app').then(a => {
    if (!a.version) return; link.href = a.url; link.append(` (${a.version}, ${Math.max(1, Math.round(a.size / 1e6))} MB)`);
    if (phone && isNewer(a.version, phone.version)) { news.hidden = false; news.style.display = 'grid'; news.append(h('p', null, `A newer Android app is out. You have ${phone.version}.`), link, h('p.hint', null, 'Open the download to update. You stay signed in.')); }
  }, () => { /* the link still leads to the releases */ });
  if (phone) return [news, h('p.hint', null, `Android app ${phone.version}`), h('div.line', null, h('button.btn', { onclick: () => phone.tell('change') }, 'Use another server'))];
  return [h('h3', null, 'Android app'), h('p.hint', null, 'Real notifications you can answer from, your gallery, sharing from other apps, and calls that go on with the screen off. For Android 10 and newer.'), link,
    h('p.hint', null, 'Open this on your phone. Android asks whether your browser may install apps: allow it. When the app asks for the address, enter ', h('b', null, location.origin), '.')];
}
function install() {
  if (!ownApp()) return webInstall();
  let own = false; const d = sheet('How do you want to install it?', () => own ? appSteps(location.origin) : ways(() => { own = true; d.redraw(); }, () => { d.close(); webInstall(); }));
}
async function webInstall() {
  if (offer) { offer.prompt(); const { outcome } = await offer.userChoice; offer = null; if (outcome !== 'accepted') later('install'); return tips(); }
  const steps = isIos ? ['Tap the Share button in Safari.', 'Scroll down and tap Add to Home Screen.', 'Tap Add, then open {{app}} from its new icon.'] : /Android/.test(navigator.userAgent) ? ['Open your browser\'s menu.', 'Tap Install or Add to Home screen.'] : /Safari/.test(navigator.userAgent) && !/Chrome|Chromium/.test(navigator.userAgent) ? ['Open the File menu.', 'Choose Add to Dock.'] : ['Look for an install button at the right of the address bar, or in the browser\'s menu.', 'In Firefox, press Ctrl+D to save a bookmark instead, or use Chrome or Edge to install it.'];
  sheet('Install {{app}}', () => [h('p', null, 'It gets its own icon and window, and can show notifications.'), h('ol', { style: { margin: '0', 'padding-left': '22px', display: 'grid', gap: '8px' } }, steps.map(s => h('li', null, s)))]);
}
const later = what => localStorage.setItem('later-' + what, Date.now() + 14 * 864e5), wait = what => +localStorage.getItem('later-' + what) > Date.now();
const canPush = () => !desktop && !phone && !!sw && 'PushManager' in window && 'Notification' in window;
const pushOn = () => canPush() && Notification.permission === 'granted' && S.pushed;
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
async function subscribe() { try { const p = sw.pushManager; let s = await p.getSubscription(); if (s && !same(s.options.applicationServerKey, bytes(S.pushKey))) { await s.unsubscribe(); s = null; } s ||= await p.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(S.pushKey) }); await api('POST', '/push', { ...s.toJSON(), phone: handheld }); S.pushed = true; } catch (e) { console.error(e); S.pushed = false; } return S.pushed; }
const same = (a, b) => { const x = new Uint8Array(a || 0); return x.length === b.length && x.every((v, i) => v === b[i]); };
async function askPush() { if (await Notification.requestPermission() !== 'granted') { later('push'); toast('Notifications are blocked. You can allow them in the site settings.'); } else if (!await subscribe()) toast('Could not turn on notifications in this browser'); tips(); }
async function unpush() { if (phone) return phone.unpush(); try { const s = await sw?.pushManager.getSubscription(); if (s) { await api('DELETE', '/push', { endpoint: s.endpoint }); await s.unsubscribe(); } } catch { /* signing out anyway */ } }
function tips() {
  if (!S.me || pane) return; const box = $('#tips'), tip = (text, button, go, key) => box.replaceChildren(h('div.tip', null, h('p', null, text), h('button.btn.zing', { onclick: go }, button), tap('x', 'Not now', () => { later(key); tips(); })));
  if (!installed() && !wait('install') && (offer || isIos || ownApp())) tip('Install {{app}} to give it its own icon and window.', isIos ? 'Show me how' : 'Install', install, 'install');
  else if (canPush() && Notification.permission === 'default' && !wait('push')) tip('Want to know when someone messages you?', 'Turn on notifications', askPush, 'push');
  else box.replaceChildren();
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(r => { sw = r; if ('Notification' in window && Notification.permission === 'granted' && S.me && !pane) subscribe(); tips(); }, () => {});
navigator.serviceWorker?.addEventListener('message', e => { if (e.data?.channel && !pane) panes.has(e.data.channel) ? panes.focus(e.data.channel) : open(e.data.channel); });
document.addEventListener('visibilitychange', () => { say({ t: 'visible', on: !document.hidden }); if (!document.hidden) used(); if (!document.hidden && S.here && S.me && atEnd()) seen(S.here); });
addEventListener('hashchange', () => { if (/join=/.test(location.hash) && !S.me) gate(); });
start();
