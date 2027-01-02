import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { WebSocketServer } from 'ws';
import * as webpush from 'web-push';
import { openDb } from './db.js';
import { token, hash, sign, same, hashPassword, checkPassword, limiter, livekitToken } from './auth.js';
import { makeCluster } from './cluster.js';
import { suggest } from './public/suggest.js';
import { makeSocial } from './social.js';

export const APP = 'Sh!tTalk';
const VERSION = process.env.APP_VERSION || 'dev';
const HERE = import.meta.dirname;
const DAY = 86_400_000;
const PORT = +(process.env.PORT || 8110);
const DATA = process.env.DATA_DIR || '/data';
const MEDIA = new URL(process.env.LIVEKIT_URL || 'http://host.docker.internal:7880');
const MAX_FILE = +(process.env.MAX_UPLOAD_MB || 500) * 1024 * 1024;
const MAX_SOUND = Math.min(MAX_FILE, 30 * 1024 * 1024), MAX_FACE = 2 * 1024 * 1024;
const ADDRESS = (process.env.SERVER_ADDRESS || '').trim();
const TRIAL = +(process.env.TRIAL_HTTPS_PORT || 0);
const HERE_URL = (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, ''), MASTER_URL = (process.env.MASTER_URL || '').trim().replace(/\/+$/, ''), MASTER_KEY = (process.env.MASTER_KEY || '').trim();
const [command, name] = process.argv.slice(2);

// ---------- Start-up ----------
fs.mkdirSync(path.join(DATA, 'files'), { recursive: true });
fs.mkdirSync(path.join(DATA, 'livekit'), { recursive: true });
if (process.getuid?.() === 0) {   // hand the folder to its owner, then stop being root
  const own = fs.statSync(DATA), uid = own.uid || 1000, gid = own.gid || 1000;
  const give = p => { fs.lchownSync(p, uid, gid); if (fs.lstatSync(p).isDirectory()) for (const n of fs.readdirSync(p)) give(path.join(p, n)); };
  give(DATA);
  process.setgroups([gid]); process.setgid(gid); process.setuid(uid);
}
process.umask(0o077);
export const db = openDb(path.join(DATA, 'shittalk.db'));
const lkKey = db.setting('livekit_key', () => 'lk' + token(9).replace(/[-_]/g, 'x'));
const lkSecret = db.setting('livekit_secret', () => token(36));
let vapid = JSON.parse(db.setting('vapid', () => JSON.stringify(webpush.generateVAPIDKeys())));
const setVapid = () => webpush.setVapidDetails(process.env.PUBLIC_URL?.startsWith('https://') ? process.env.PUBLIC_URL : 'mailto:admin@example.com', vapid.publicKey, vapid.privateKey); setVapid();
let passSecret = db.setting('pass_secret', () => token(36));   // for keeping people signed in when they move to another server
// The media server reads this file when it starts, so nobody has to copy keys around.
fs.writeFileSync(path.join(DATA, 'livekit', 'livekit.yaml'), JSON.stringify({
  port: +(MEDIA.port || 7880), log_level: 'warn', keys: { [lkKey]: lkSecret },
  rtc: {
    tcp_port: +(process.env.CALL_TCP_PORT || 7881), udp_port: +(process.env.CALL_UDP_PORT || 7882), use_external_ip: process.env.INTERNET === '1', advertise_internal_ip: process.env.INTERNET === '1',
    ...(ADDRESS && { ips: { includes: [ADDRESS + (ADDRESS.includes(':') ? '/128' : '/32')] } }),
  },
  room: { empty_timeout: 30, departure_timeout: 5, enabled_codecs: [
    ...['audio/PCMU', 'audio/PCMA', 'audio/opus', 'audio/red', 'video/VP8', 'video/H264', 'video/VP9', 'video/AV1', 'video/H265', 'video/rtx'].map(mime => ({ mime })),
    // Chrome on Windows never uses the graphics card for the one H.264 flavour the call server takes by default (42e0), only for these.
    ...['4d001f', '42001f'].map(p => ({ mime: 'video/H264', fmtp_line: `level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=${p}` })),
  ] },
}, null, 2));

if (!db.get('SELECT 1 FROM channels')) {
  db.run("INSERT INTO channels (name, kind, pos) VALUES ('general', 'text', 0), ('The Bog', 'voice', 1)");
}

function link(base, code) { return (process.env.PUBLIC_URL || base || `http://localhost:${PORT}`).replace(/\/$/, '') + '/#join=' + code; }

// ---------- Small helpers ----------
class Oops extends Error { constructor(code, text) { super(text); this.code = code; } }
const no = (code, text) => { throw new Oops(code, text); };
const str = (v, max, what, min = 1) => {
  if (typeof v !== 'string') no(400, `${what} is missing`);
  v = v.trim();
  if (v.length < min) no(400, `${what} is too short`);
  if (v.length > max) no(400, `${what} is too long (${max} letters at most)`);
  return v;
};
const int = v => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : no(400, 'That is not a valid number'); };
const RANK = { member: 0, admin: 1, owner: 2 };
/** Admins may do everything, and the owner can let a member do some of it: invite, channels, messages, people or place. */
const can = (u, what) => RANK[u.role] >= 1 || (u.can || '').split(',').includes(what);
const may = (u, what) => can(u, what) || no(403, 'Only an admin can do that');
const power = u => RANK[u.role] + (can(u, 'people') ? .5 : 0);
const above = (me, them) => power(me) > power(them) || no(403, 'You can\'t do that to them');
const cleanName = v => {
  const n = str(v, 24, 'The name', 2);
  return /^[\p{L}\p{N}_.-]+$/u.test(n) ? n : no(400, 'Use letters, numbers, dots, dashes and underscores, without spaces');
};
const password = v => typeof v === 'string' && v.length >= 10 && v.length <= 200 ? v : no(400, 'Use a password of at least 10 characters');
const emoji = v => { const e = str(v, 26, 'The emoji'); if (social.isEmoji(e)) return e; return e.length <= 16 && /\p{Extended_Pictographic}|\p{Regional_Indicator}|[0-9#*]\uFE0F?\u20E3/u.test(e) && !/[\p{L}<>&]/u.test(e.replace('ℹ', '')) ? e : no(400, 'That is not an emoji'); };

const guesses = limiter(8, 10 * 60_000), perName = limiter(60, 10 * 60_000), perPlace = limiter(60, 10 * 60_000), joins = limiter(60, 10 * 60_000), posts = limiter(12, 8_000), honks = limiter(6, 5_000), typers = limiter(20, 10_000), mixes = limiter(60, 5_000), searches = limiter(40, 10_000), notes = limiter(800, 5_000), noteEnds = limiter(1600, 5_000), turns = limiter(150, 5_000), uploads = limiter(40, 10 * 60_000);

function address(req) {
  const from = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const near = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd])/.test(from);   // a reverse proxy on this network
  return near ? (req.headers['x-forwarded-for'] || '').split(',').pop().trim() || from : from;
}
const isSecure = req => !!req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';

// ---------- What people are shown ----------
const userView = u => ({ id: u.id, name: u.name, role: u.role, hue: u.hue, avatar: u.avatar, banned: !!u.banned, ...social.view(u) });
const users = () => db.all('SELECT * FROM users ORDER BY name COLLATE NOCASE').map(userView);
const channel = id => db.get('SELECT * FROM channels WHERE id = ?', int(id));
/** A private chat is between two people, or a group: that has nobody in a and b, but a list of its own. */
const isGroup = c => c.kind === 'dm' && c.a == null;
const peopleIn = c => isGroup(c) ? db.all('SELECT user FROM members WHERE channel = ? ORDER BY rowid', c.id).map(x => x.user) : [c.a, c.b];
/** A private channel is for the people on its list, and the owner, so that none can get lost. */
const mayEnter = (u, c) => !!c && (c.kind !== 'dm' ? !c.private || u.role === 'owner' || !!db.get('SELECT 1 FROM members WHERE channel = ? AND user = ?', c.id, u.id) : c.a === u.id || c.b === u.id || isGroup(c) && !!db.get('SELECT 1 FROM members WHERE channel = ? AND user = ?', c.id, u.id));
const enter = (u, id) => { const c = channel(id); return mayEnter(u, c) ? c : no(404, 'That channel doesn\'t exist'); };
/** The same in SQL: c is a channel, and ?1 the person. */
const SEES = "(c.kind != 'dm' AND (c.private = 0 OR (SELECT role FROM users WHERE id = ?1) = 'owner') OR c.a = ?1 OR c.b = ?1 OR c.id IN (SELECT channel FROM members WHERE user = ?1))";
const channelView = c => ({ id: c.id, name: c.name, kind: c.kind, pos: c.pos, ...(c.expire && { expire: c.expire }), ...(c.look && { look: JSON.parse(c.look) }), ...(c.private && { private: true, people: db.all('SELECT user FROM members WHERE channel = ?', c.id).map(x => x.user) }), ...(c.kind === 'dm' && { with: peopleIn(c), group: isGroup(c) }) });
const channelsFor = u => db.all(`SELECT c.* FROM channels c WHERE ${SEES} ORDER BY c.pos, c.id`, u.id).map(channelView);
// Sounds that stay online have negative numbers.
const sounds = () => [...db.all('SELECT id, name, emoji, file, user FROM sounds'), ...db.all('SELECT -id id, name, emoji, url, credit, user FROM links')].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));

function messageViews(rows) {
  return rows.map(m => {
    const r = m.reply && db.get('SELECT id, user, text, gif FROM messages WHERE id = ?', m.reply);
    const reactions = {};
    for (const x of db.all('SELECT emoji, user FROM reactions WHERE message = ? ORDER BY rowid', m.id)) (reactions[x.emoji] ||= []).push(x.user);
    return {
      id: m.id, channel: m.channel, user: m.user, text: m.text, at: m.at, edited: m.edited, reactions, gif: m.gif ? JSON.parse(m.gif) : null,
      reply: m.reply ? (r ? { id: r.id, user: r.user, text: r.text.slice(0, 140) || (r.gif ? 'GIF' : '') } : { id: 0 }) : null,
      files: db.all("SELECT id, name, type, size FROM files WHERE message = ? AND used IS NOT 'preview' ORDER BY rowid", m.id), ...social.more(m),
    };
  });
}
const message = id => db.get('SELECT * FROM messages WHERE id = ?', int(id)) || no(404, 'That message is gone');

function unread(u) {
  const out = {};
  for (const r of db.all(`SELECT c.id, COUNT(m.id) n FROM channels c JOIN messages m ON m.channel = c.id
      LEFT JOIN reads r ON r.channel = c.id AND r.user = ?1
      WHERE ${SEES} AND m.thread IS NULL AND m.note IS NULL AND (m.user != ?1 OR m.hook IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.user = ?1 AND b.other = m.user AND m.hook IS NULL) AND m.id > COALESCE(r.last, 0) AND m.at > ?2 GROUP BY c.id`, u.id, u.created)) out[r.id] = r.n;
  return out;
}

// ---------- Live connections ----------
const conns = new Set();   // a chat tiled beside another has a connection of its own (pane), but is no device of its own
const send = (c, m) => { if (c.ws.readyState === 1) c.ws.send(JSON.stringify(m)); };
const tell = (m, only) => { for (const c of conns) if (!only || only(c)) send(c, m); };
const audience = c => conn => mayEnter(conn.user, c);
// A device says itself when it hasn't been touched for a while. A phone that was put away can't: it sleeps.
const STILL = +(process.env.AWAY_SECONDS || 300) * 1000, left = c => !!c.idle || c.phone && !c.visible && !c.voice && Date.now() - c.at >= STILL;
/** What to call the device somebody is on, from what its browser says. An iPad says it is a Mac. */
const deviceName = (ua, phone) => /iPad/.test(ua) || phone && /Macintosh/.test(ua) ? 'iPad' : /iPhone|iPod/.test(ua) ? 'iPhone' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet') : /Windows/.test(ua) ? 'Windows PC' : /CrOS/.test(ua) ? 'Chromebook' : /Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux PC' : phone ? 'Phone' : 'Computer';
const fresher = (a, b) => left(a) - left(b) || b.at - a.at;
/** Every device each person is here with, the one they used last first. Windows of one browser share a sign-in, so they count as one device. A private call stays private: it isn't mentioned. */
function devices() {
  const all = {};
  for (const id of new Set([...conns].filter(c => !c.pane).map(c => c.user.id))) {
    const own = new Map();
    for (const c of [...conns].filter(c => c.user.id === id && !c.pane).sort(fresher)) { const d = own.get(c.session); if (d) d.push(c); else own.set(c.session, [c]); }
    all[id] = [...own.values()].map(([c, ...more]) => ({
      name: c.device, app: c.app, phone: c.phone, state: left(c) ? 'away' : c.phone && !c.visible ? 'behind' : 'active',
      call: [c, ...more].some(x => x.voice && (k => k?.kind === 'voice' && !k.private)(channel(x.voice.channel))),
    }));
  }
  return all;
}
/** Who is here, who of them has left every device lying, and whose is a phone. It's about the device they used last. */
function presence() {
  const best = new Map();
  for (const c of conns) if (!c.pane) { const b = best.get(c.user.id); if (!b || left(b) - left(c) > 0 || left(b) === left(c) && c.at > b.at) best.set(c.user.id, c); }
  const who = test => [...best].filter(([, c]) => test(c)).map(([id]) => id).sort((a, b) => a - b);
  return { online: who(() => true), idle: who(left), phones: who(c => c.phone), devices: devices() };
}
let toldOnline = ''; const tellOnline = () => { const m = { t: 'online', ...presence() }, now = JSON.stringify(m); if (now === toldOnline) return; toldOnline = now; tell(m); };
const voices = () => [...conns].filter(c => c.voice).map(c => ({ user: c.user.id, ...c.voice }));
// A private call is only shown to the two people in it.
const tellVoices = () => { for (const c of conns) send(c, { t: 'voice', voices: voices().filter(v => mayEnter(c.user, channel(v.channel))) }); };
const tellUsers = () => tell({ t: 'users', users: users() });
const tellChannels = () => { for (const c of conns) send(c, { t: 'channels', channels: channelsFor(c.user) }); };

async function livekit(method, room, body) {
  const pass = livekitToken(lkKey, lkSecret, { roomAdmin: true, room }, { seconds: 60 });
  const r = await fetch(new URL('/twirp/livekit.RoomService/' + method, MEDIA), {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + pass }, body: JSON.stringify({ room, ...body }), signal: AbortSignal.timeout(5000),
  });
  if (!r.ok && r.status !== 404) throw new Error('LiveKit answered ' + r.status);
}
const room = id => 'ch-' + id;

/** Signs someone out everywhere and takes them out of any call. */
function throwOut(id, why) {
  db.run('DELETE FROM sessions WHERE user = ?', id);
  db.run('DELETE FROM push WHERE user = ?', id);
  for (const c of [...conns]) if (c.user.id === id) {
    if (c.voice) livekit('RemoveParticipant', room(c.voice.channel), { identity: String(id) }).catch(e => console.error('could not end their call:', e.message));
    send(c, { t: 'out', why });
    c.ws.close(4001);
  }
}

// ---------- Notifications ----------
const PUSH_HOSTS = /^(fcm\.googleapis\.com|([\w-]+\.)*push\.services\.mozilla\.com|([\w-]+\.)*push\.apple\.com|([\w-]+\.)*notify\.windows\.com)$/;
async function push(user, note, seconds = DAY / 1000, wants = () => true) {
  for (const s of db.all('SELECT * FROM push WHERE user = ?', user).filter(wants)) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys) }, JSON.stringify({ ...note, at: Date.now() }), { TTL: seconds, urgency: 'high', timeout: 10_000 });
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) db.run('DELETE FROM push WHERE endpoint = ?', s.endpoint);
      else console.error('notification not sent:', e.statusCode || e.message);
    }
  }
}
const mentions = (text, name) => text.toLowerCase().split(/[^\p{L}\p{N}_.@-]+/u).some(w => [`@${name.toLowerCase()}`, '@everyone'].includes(w.replace(/[.-]+$/, '')));
function notify(c, from, text, filesCount, gif, { only, as, thread } = {}) {
  const seeing = [...conns].filter(x => x.visible), looking = new Set(seeing.map(x => x.user.id)), onPhone = new Set(seeing.filter(x => x.phone).map(x => x.user.id));
  // Somebody who has it open needs no notification, unless they asked for it. A device that signed up before 0.19 counts as a phone.
  const wants = u => looking.has(u.id) ? s => s.phone === 0 ? !!u.pc_too : !!u.phone_too && !onPhone.has(u.id) : () => true;
  const from_ = as || from.name; for (const u of db.all('SELECT * FROM users WHERE banned = 0 AND id != ?', as ? 0 : from.id)) {
    const named = mentions(text, u.name); if (!mayEnter(u, c) || looking.has(u.id) && !u.phone_too && !u.pc_too || u.notify === 'none' || only && !only.includes(u.id) && !named || social.hushed(u, c, as ? null : from.id, named)) continue;
    if (u.notify === 'mentions' && c.kind !== 'dm' && !named) continue;
    push(u.id, { title: thread ? `${from_}, in a thread` : isGroup(c) ? `${from_} in ${c.name || 'a group'}` : c.kind === 'dm' ? from_ : `${from_} in #${c.name}`, body: text.slice(0, 180) || (gif ? 'Sent a GIF' : filesCount > 1 ? `${filesCount} files` : 'Sent a file'), channel: c.id, tag: 'c' + c.id, ...(thread && { thread }), from: from_, face: as ? '' : from.avatar || '', hue: from.hue, ...(c.kind !== 'dm' && { room: c.name }), suggest: suggest(text, gif || filesCount) }, undefined, wants(u));
  }
}

// ---------- The API ----------
const routes = [];
const on = (method, pattern, run, open = false) => routes.push({ method, open, run, re: new RegExp('^' + pattern.replace(/:\w+/g, '([\\w-]+)') + '$') });

const cookie = (req, k, v) => `${k}=${v}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${60 * 24 * 3600}${isSecure(req) ? '; Secure' : ''}`;
// A pass stands for a session you already have. It gets you in on another of our servers, and ends when the session does.
const passFor = h => h + '-' + sign(passSecret, 'pass ' + h), passed = p => { const m = /^([0-9a-f]{64})-([\w-]{43})$/.exec(p || ''); return m && same(m[2], sign(passSecret, 'pass ' + m[1])) ? m[1] : null; };
function startSession(req, user) {
  const t = token();
  db.run('INSERT INTO sessions VALUES (?, ?, ?)', hash(t), user, Date.now());
  return { 'set-cookie': [cookie(req, 'st', t), 'sh=; Path=/; Max-Age=0'] };
}
function sessionOf(req) {
  const t = /(?:^|; )st=([\w-]{20,})/.exec(req.headers.cookie || '')?.[1];
  return t && bySession(hash(t)) || bySession(passed(/(?:^|; )sh=([\w-]+)/.exec(req.headers.cookie || '')?.[1]));
}
function bySession(h) {
  if (!h) return null;
  const u = db.get('SELECT u.*, s.hash, s.seen FROM sessions s JOIN users u ON u.id = s.user WHERE s.hash = ? AND u.banned = 0 AND s.seen > ?', h, Date.now() - 60 * DAY);
  if (u && u.seen < Date.now() - DAY / 4 && cluster.leading) db.run('UPDATE sessions SET seen = ? WHERE hash = ?', Date.now(), h);
  return u;
}

on('POST', '/api/login', async ({ req, body }) => {
  const name = str(body.name, 24, 'The name'), pass = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
  const from = address(req), who = name.toLowerCase(), both = from + ' ' + who;   // behind a proxy, many people can share an address
  if (guesses.blocked(both) || perName.blocked(who) || perPlace.blocked(from)) no(429, 'Too many wrong tries. Wait 10 minutes.');
  const u = db.get('SELECT * FROM users WHERE name = ?', name);
  // Takes the same time whether or not the name exists.
  const ok = await checkPassword(pass, u?.pass || await blank);
  if (!u || !ok) { guesses.hit(both); perName.hit(who); perPlace.hit(from); no(401, 'Wrong name or password'); }
  if (u.banned) no(403, 'This account has been banned');
  guesses.clear(both);
  return { head: startSession(req, u.id), ok: true };
}, true);
const blank = hashPassword(token());

/** The colour furthest from everyone else's, so people are easy to tell apart. */
function freshHue() {
  const taken = db.all('SELECT hue FROM users WHERE banned = 0').map(u => u.hue), gap = h => Math.min(...taken.map(t => Math.min(Math.abs(h - t), 360 - Math.abs(h - t))));
  const from = Math.floor(Math.random() * 360);
  return Array.from({ length: 72 }, (_, i) => (from + i * 5) % 360).reduce((a, b) => gap(b) > gap(a) ? b : a);
}
const invite = code => db.get('SELECT * FROM invites WHERE code = ? AND uses > 0 AND expires > ?', String(code).slice(0, 64), Date.now()) || no(404, 'This link has expired or been used up. Ask for a new one.');
on('GET', '/api/invite/:code', ({ args, req }) => {
  if (joins.hit(address(req))) no(429, 'Too many tries. Wait 10 minutes.');
  const i = invite(args[0]);
  return { setup: !!i.setup, reset: i.reset ? db.get('SELECT name FROM users WHERE id = ?', i.reset).name : null, by: i.by && !i.reset ? db.get('SELECT name FROM users WHERE id = ?', i.by).name : null, place: place() };
}, true);
on('POST', '/api/join', async ({ req, body }) => {
  if (joins.hit(address(req))) no(429, 'Too many tries. Wait 10 minutes.');
  let i = invite(body.code);
  const pass = await hashPassword(password(body.password));
  const user = db.tx(() => {
    i = invite(body.code);   // again: another person may have used it while the password was being prepared
    db.run('UPDATE invites SET uses = uses - 1 WHERE code = ?', i.code);
    if (i.reset) {
      db.run('UPDATE users SET pass = ? WHERE id = ?', pass, i.reset);
      db.run('DELETE FROM sessions WHERE user = ?', i.reset);
      return i.reset;
    }
    const name = cleanName(body.name);
    if (name.toLowerCase() === 'everyone' || db.get('SELECT 1 FROM users WHERE name = ?', name)) no(409, 'That name is taken');
    if (i.setup && db.get('SELECT 1 FROM users')) no(409, 'This has already been set up');
    const id = Number(db.run('INSERT INTO users (id, name, pass, role, hue, created) VALUES (?, ?, ?, ?, ?, ?)', db.nextId('users'), name, pass, i.setup ? 'owner' : 'member', freshHue(), Date.now()).lastInsertRowid);
    if (i.setup) for (const [name, e] of [['Fart', '💨'], ['Squeaky toy', '🐤'], ['Airhorn', '📯'], ['Sad trombone', '🎺'], ['Ba dum tss', '🥁']]) {
      const f = token(18), from = path.join(HERE, 'sounds', name + '.wav');
      fs.copyFileSync(from, filePath(f));
      db.run('INSERT INTO files (id, user, name, type, size, at, used) VALUES (?, ?, ?, ?, ?, ?, ?)', f, id, name + '.wav', 'audio/wav', fs.statSync(from).size, Date.now(), 'sound');
      db.run('INSERT INTO sounds (id, name, emoji, file, user) VALUES (?, ?, ?, ?, ?)', db.nextId('sounds'), name, e, f, id);
    }
    // Start with a clean slate instead of everything ever said being unread.
    db.run(`INSERT INTO reads (user, channel, last, base) SELECT ?, channel, MAX(id), MAX(id) FROM messages GROUP BY channel`, id);
    return id;
  });
  if (i.reset) for (const c of [...conns]) if (c.user.id === user) c.ws.close(4001);
  tellUsers();
  return { head: startSession(req, user), ok: true };
}, true);
on('GET', '/api/hello', () => ({ ok: true }));
on('POST', '/api/logout', ({ me }) => {
  db.run('DELETE FROM sessions WHERE hash = ?', me.hash);
  for (const c of [...conns]) if (c.session === me.hash) c.ws.close(4001);
  return { head: { 'set-cookie': ['st=; Path=/; Max-Age=0', 'sh=; Path=/; Max-Age=0'] }, ok: true };
});
on('POST', '/api/handoff', ({ req, me, body }) => {
  if (me) return { ok: true, already: true }; if (joins.blocked(address(req))) no(429, 'Too many tries. Wait 10 minutes.');
  if (!bySession(passed(String(body.pass || '')))) { joins.hit(address(req)); no(401, 'Sign in again'); }
  return { head: { 'set-cookie': [cookie(req, 'sh', body.pass), 'st=; Path=/; Max-Age=0'] }, ok: true };
}, true);

const place = () => db.setting('place') || APP;
on('PATCH', '/api/me', async ({ me, body }) => {
  if (body.notify !== undefined) db.run('UPDATE users SET notify = ? WHERE id = ?', ['all', 'mentions', 'none'].includes(body.notify) ? body.notify : no(400, 'Unknown setting'), me.id);
  if (body.name !== undefined) {
    const name = cleanName(body.name); if (name.toLowerCase() === 'everyone' || db.get('SELECT 1 FROM users WHERE name = ? AND id != ?', name, me.id)) no(409, 'That name is taken');
    db.run('UPDATE users SET name = ? WHERE id = ?', name, me.id); refresh(me.id);
  }
  social.change(me, body);
  if (body.hue !== undefined) db.run('UPDATE users SET hue = ? WHERE id = ?', Math.abs(Math.trunc(+body.hue || 0)) % 360, me.id);
  if (body.avatar !== undefined) {
    if (body.avatar !== null) own(me, body.avatar, 'avatar', /^image\//, MAX_FACE);
    if (me.avatar) forget(me.avatar);
    db.run('UPDATE users SET avatar = ? WHERE id = ?', body.avatar, me.id);
  }
  if (body.password !== undefined) {
    if (guesses.blocked('p' + me.id)) no(429, 'Too many wrong tries. Wait 10 minutes.');
    if (!await checkPassword(String(body.old || '').slice(0, 200), me.pass)) { guesses.hit('p' + me.id); no(403, 'Your current password is wrong'); }
    db.run('UPDATE users SET pass = ? WHERE id = ?', await hashPassword(password(body.password)), me.id);
    db.run('DELETE FROM sessions WHERE user = ? AND hash != ?', me.id, me.hash);
    for (const c of [...conns]) if (c.user.id === me.id && c.session !== me.hash) c.ws.close(4001);
  }
  tellUsers();
  return { ok: true };
});
on('PATCH', '/api/place', async ({ me, body }) => {
  may(me, 'place'); const changed = ['name', 'gifKey', 'soundKey', 'previews'].filter(k => body[k] !== undefined).map(k => ({ name: 'the name', gifKey: 'the GIF key', soundKey: 'the sound key', previews: 'link previews' })[k]);
  const save = (k, v) => db.run('INSERT INTO settings VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value', k, v);
  if (body.name !== undefined) { const name = str(body.name, 40, 'The name'); save('place', name); tell({ t: 'place', name }); }
  if (body.gifKey !== undefined) { const key = str(body.gifKey, 200, 'The key', 0); if (!/^[\w-]*$/.test(key)) no(400, 'That doesn\'t look like a key'); save('gif_key', key); tell({ t: 'gifs', key }); }
  if (body.soundKey !== undefined) { const key = str(body.soundKey, 200, 'The key', 0); if (!/^\w*$/.test(key)) no(400, 'That doesn\'t look like a key'); found.clear(); if (key) await searchSounds(key, 'horn', 1); save('sound_key', key); tell({ t: 'web', on: !!key }); }
  if (body.previews !== undefined) { save('previews', body.previews ? '1' : '0'); tell({ t: 'previews', on: !!body.previews }); }
  if (changed.length) social.log(me, `changed ${changed.join(' and ')} of this place`); return { ok: true };
});

// Invites and members
const newInvite = (by, uses, days, extra = {}) => {
  const code = token(12);
  db.run('INSERT INTO invites (code, by, uses, expires, reset, setup) VALUES (?, ?, ?, ?, ?, ?)', code, by, uses, Date.now() + days * DAY, extra.reset ?? null, extra.setup ? 1 : 0);
  return code;
};
on('GET', '/api/invites', ({ me }) => { may(me, 'invite'); return { invites: db.all('SELECT code, by, uses, expires FROM invites WHERE uses > 0 AND expires > ? AND reset IS NULL AND setup = 0 ORDER BY expires', Date.now()) }; });
on('POST', '/api/invites', ({ me, body }) => { may(me, 'invite'); const uses = Math.min(100, int(body.uses ?? 1)), days = Math.min(30, int(body.days ?? 7)), code = newInvite(me.id, uses, days); social.log(me, `made an invite link for ${uses}, good for ${days} ${days === 1 ? 'day' : 'days'}`); return { code }; });
on('DELETE', '/api/invites/:code', ({ me, args }) => { may(me, 'invite'); social.log(me, 'cancelled an invite link'); db.run('DELETE FROM invites WHERE code = ? AND reset IS NULL AND setup = 0', args[0]); return { ok: true }; });
const member = id => db.get('SELECT * FROM users WHERE id = ?', int(id)) || no(404, 'No such person');
on('POST', '/api/users/:id/:what', ({ me, args: [id, what], body }) => {
  may(me, 'people');
  const them = member(id);
  above(me, them);
  if (what === 'reset' && RANK[me.role] < 1) no(403, 'Only an admin can do that');
  const DID = { reset: 'made a new password link for', kick: 'kicked', ban: 'banned', unban: 'unbanned' }; if (DID[what]) social.log(me, `${DID[what]} ${them.name}`);
  if (what === 'reset') return { code: newInvite(me.id, 1, 1, { reset: them.id }) };
  if (what === 'kick') throwOut(them.id, 'You were kicked out. You can sign in again.');
  else if (what === 'ban') {
    db.run('UPDATE users SET banned = 1 WHERE id = ?', them.id);
    db.run('DELETE FROM invites WHERE by = ? OR reset = ?', them.id, them.id); db.run('DELETE FROM hooks WHERE by = ?', them.id);
    throwOut(them.id, 'You have been banned.');
  } else if (what === 'unban') db.run('UPDATE users SET banned = 0 WHERE id = ?', them.id);
  else if (what === 'role') {
    if (me.role !== 'owner') no(403, 'Only the owner can do that');
    db.run('UPDATE users SET role = ? WHERE id = ?', body.role === 'admin' ? 'admin' : 'member', them.id); social.log(me, body.role === 'admin' ? `made ${them.name} an admin` : `made ${them.name} a member`);
    refresh(them.id); tellReady(them.id);
  } else if (what === 'can') {
    if (me.role !== 'owner') no(403, 'Only the owner can do that');
    social.setCan(me, them, body.can); refresh(them.id); tellReady(them.id);
  } else no(404, 'Not found');
  tellUsers();
  return { ok: true };
});
/** After somebody may do more or less, they are told how many reports are waiting. */
const tellReady = id => { for (const c of conns) if (c.user.id === id) send(c, { t: 'reports', n: social.reports(c.user) }); };
const refresh = id => { const u = db.get('SELECT * FROM users WHERE id = ?', id); for (const c of conns) if (c.user.id === id) c.user = u; };

// Servers: the master and its slaves
const owner = u => u.role === 'owner' || no(403, 'Only the owner can do that'), onMaster = () => cluster.MASTER || no(400, 'This only works while the master is in charge');
const serverName = (v, id) => { const name = str(v, 30, 'The name'); if (cluster.view().list.some(s => s.id !== id && s.name.toLowerCase() === name.toLowerCase())) no(409, 'There is already a server with that name'); return name; };
on('POST', '/api/servers', ({ me, body }) => {
  owner(me); onMaster(); if (!web(HERE_URL)) no(400, 'Set PUBLIC_URL in this server\'s .env first, so slaves can find it');
  if (db.get('SELECT COUNT(*) n FROM slaves').n >= 10) no(400, 'That is enough slaves'); const name = serverName(body.name);
  return { key: cluster.manage.add(name), url: HERE_URL };
});
on('POST', '/api/servers/return', ({ me }) => { owner(me); return cluster.manage.takeBack() ? { ok: true } : no(400, 'The master can\'t be reached yet'); });
on('POST', '/api/servers/:id/handover', ({ me, args }) => { owner(me); onMaster(); return cluster.manage.handOver(int(args[0])) ? { ok: true } : no(400, 'That slave isn\'t ready yet'); });
on('PATCH', '/api/servers/:id', ({ me, args, body }) => { owner(me); onMaster(); const id = args[0] === '0' ? 0 : int(args[0]);   // the master is 0
  if (body.name !== undefined) { if (!cluster.manage.rename(id, serverName(body.name, id))) no(404, 'Not found'); } else cluster.manage.move(id, body.by < 0 ? -1 : 1);
  return { ok: true };
});
on('DELETE', '/api/servers/:id', ({ me, args }) => { owner(me); onMaster(); cluster.manage.remove(int(args[0])); social.bare('s' + int(args[0])); return { ok: true }; });
const web = u => { try { return new URL(u).protocol === 'https:' || PLAIN; } catch { return false; } }, PLAIN = process.env.SERVERS_OVER_HTTP === '1';

// Channels
const channelName = v => str(v, 32, 'The channel name').replace(/\s+/g, ' ');
on('POST', '/api/channels', ({ me, body }) => {
  may(me, 'channels');
  const kind = body.kind === 'voice' ? 'voice' : 'text';
  const name = channelName(body.name);
  if (db.get("SELECT COUNT(*) n FROM channels WHERE kind != 'dm'").n >= 100) no(400, 'That is enough channels');
  const id = Number(db.run("INSERT INTO channels (id, name, kind, pos) SELECT ?, ?, ?, COALESCE(MAX(pos), 0) + 1 FROM channels WHERE kind != 'dm'", db.nextId('channels'), name, kind).lastInsertRowid);
  if (body.private) setPeople(id, me, true, body.people); social.log(me, `made the ${body.private ? 'private ' : ''}channel ${name}`); tellChannels();
  return { id };
});
/** Who can see a channel. Whoever chooses can't lock themselves out, and anyone left out is taken out of its call. */
function setPeople(id, me, closed, list) {
  const ids = [...new Set([me.id, ...(Array.isArray(list) ? list : []).slice(0, 500).map(int)])]; ids.forEach(member);
  db.tx(() => { db.run('UPDATE channels SET private = ? WHERE id = ?', closed ? 1 : 0, id); db.run('DELETE FROM members WHERE channel = ?', id); if (closed) for (const u of ids) db.run('INSERT INTO members (channel, user) VALUES (?, ?)', id, u); });
  const c = channel(id); for (const x of conns) if (x.voice?.channel === id && !mayEnter(x.user, c)) hangUp(x);
}
function hangUp(x) { const id = x.voice.channel; x.voice = null; send(x, { t: 'moved' }); livekit('RemoveParticipant', room(id), { identity: String(x.user.id) }).catch(e => console.error('could not end their call:', e.message)); }
on('PATCH', '/api/channels/:id', ({ me, args, body }) => {
  may(me, 'channels');
  const c = enter(me, args[0]);
  if (c.kind === 'dm') no(400, 'Private chats have no name'); const was = c.private ? peopleIn({ id: c.id, kind: 'dm', a: null }) : null;
  if (body.name !== undefined) { const name = channelName(body.name); if (name !== c.name) { db.run('UPDATE channels SET name = ? WHERE id = ?', name, c.id); social.log(me, `renamed the channel ${c.name} to ${name}`); social.note(me, c, `renamed this channel from ${c.name} to ${name}`); } }
  if (body.private !== undefined) { setPeople(c.id, me, !!body.private, body.people); social.log(me, `${body.private ? 'chose who can see' : 'opened to everyone'} the channel ${c.name}`); }
  tellChannels(); tellVoices();
  if (body.private !== undefined) { const now = body.private ? peopleIn({ id: c.id, kind: 'dm', a: null }) : null; if (!now !== !was) social.note(me, c, now ? 'made this channel private' : 'opened this channel to everyone'); if (now && was) social.cameAndWent(me, c, now.filter(u => !was.includes(u)), was.filter(u => !now.includes(u))); }
  return { ok: true };
});
on('DELETE', '/api/channels/:id', ({ me, args }) => {
  may(me, 'channels');
  const c = enter(me, args[0]);
  if (c.kind === 'dm') no(400, 'Private chats can\'t be deleted');
  social.log(me, `deleted the channel ${c.name}`);
  wipe(c);
  return { ok: true };
});
/** Takes a channel or a group away, with everything in it. */
function wipe(c) {
  const files = db.all('SELECT f.id FROM files f JOIN messages m ON m.id = f.message WHERE m.channel = ?', c.id);
  clearPads(c.id); const music = db.all('SELECT file FROM tracks WHERE channel = ?', c.id); db.run('DELETE FROM tracks WHERE channel = ?', c.id); music.forEach(t => forget(t.file)); mixing.delete(c.id);
  files.forEach(f => forget(f.id));
  db.run('DELETE FROM channels WHERE id = ?', c.id); social.bare('c' + c.id);
  for (const x of conns) if (x.voice?.channel === c.id) x.voice = null;
  livekit('DeleteRoom', room(c.id), {}).catch(() => {});
  tellChannels(); tellVoices();
}
on('POST', '/api/dm', ({ me, body }) => {
  const them = member(body.user);
  if (them.id === me.id) no(400, 'That\'s you');
  const [a, b] = [me.id, them.id].sort((x, y) => x - y);
  db.run("INSERT INTO channels (id, name, kind, a, b) VALUES (?, '', 'dm', ?, ?) ON CONFLICT DO NOTHING", db.nextId('channels'), a, b);
  const c = db.get('SELECT * FROM channels WHERE a = ? AND b = ?', a, b);
  for (const x of conns) if (mayEnter(x.user, c)) send(x, { t: 'channels', channels: channelsFor(x.user) });
  return { id: c.id };
});

// Groups: private chats of more than two. Everybody in one can rename it and bring others in, and only leave by themselves.
const GROUP = 25;
const group = (me, id) => { const c = enter(me, id); return isGroup(c) ? c : no(400, 'That is not a group'); };
const guests = (me, list) => { const ids = [...new Set((Array.isArray(list) ? list : []).slice(0, 100).map(int))].filter(id => id !== me.id); for (const id of ids) if (member(id).banned) no(400, 'They are no longer here'); return ids.length ? ids : no(400, 'Choose who should be in it'); };
const groupName = v => str(v ?? '', 32, 'The name', 0);
on('POST', '/api/groups', ({ me, body }) => {
  const ids = guests(me, body.users), name = groupName(body.name); if (ids.length < 2) no(400, 'A group needs at least two others');
  if (ids.length >= GROUP) no(400, `A group can have ${GROUP} people at most`);
  if (db.get('SELECT COUNT(*) n FROM members WHERE user = ?', me.id).n >= 100) no(400, 'You are in enough groups');
  const id = db.tx(() => { const id = db.nextId('channels'); db.run("INSERT INTO channels (id, name, kind) VALUES (?, ?, 'dm')", id, name); for (const u of [me.id, ...ids]) db.run('INSERT INTO members (channel, user) VALUES (?, ?)', id, u); return id; });
  tellChannels(); return { id };
});
on('POST', '/api/groups/:id/people', ({ me, args, body }) => {
  const c = group(me, args[0]), now = peopleIn(c), ids = guests(me, body.users).filter(id => !now.includes(id));
  if (now.length + ids.length > GROUP) no(400, `A group can have ${GROUP} people at most`);
  db.tx(() => { for (const u of ids) { db.run('INSERT INTO members (channel, user) VALUES (?, ?)', c.id, u); const n = db.get('SELECT COALESCE(MAX(id), 0) n FROM messages WHERE channel = ?', c.id).n; markRead(u, c.id, n); db.run('UPDATE reads SET base = ? WHERE user = ? AND channel = ?', n, u, c.id); } });   // what was said before isn't news
  tellChannels(); tellVoices(); social.cameAndWent(me, c, ids, []); return { ok: true };
});
on('PATCH', '/api/groups/:id', ({ me, args, body }) => { const c = group(me, args[0]), name = groupName(body.name); db.run('UPDATE channels SET name = ? WHERE id = ?', name, c.id); tellChannels(); if (name !== c.name) social.note(me, c, name ? `named this group ${name}` : 'took the name off this group'); return { ok: true }; });
on('DELETE', '/api/groups/:id', ({ me, args }) => {   // leaving. The last one out takes everything with them
  const c = group(me, args[0]); db.run('DELETE FROM members WHERE channel = ? AND user = ?', c.id, me.id);
  for (const x of conns) if (x.user.id === me.id && x.voice?.channel === c.id) hangUp(x);
  if (peopleIn(c).length) { tellChannels(); tellVoices(); social.note(me, c, 'left the group'); } else wipe(c);
  return { ok: true };
});

// Messages
on('GET', '/api/channels/:id/messages', ({ me, args, query }) => {
  const c = enter(me, args[0]);
  const older = (id, n) => db.all('SELECT * FROM messages WHERE channel = ? AND thread IS NULL AND id < ? ORDER BY id DESC LIMIT ?', c.id, id, n), newer = (id, n) => db.all('SELECT * FROM messages WHERE channel = ? AND thread IS NULL AND id > ? ORDER BY id LIMIT ?', c.id, id, n);
  if (query.get('after')) { const rows = newer(int(query.get('after')), 51); return { later: rows.length > 50, messages: messageViews(rows.slice(0, 50)) }; }
  if (query.get('around')) {   // a stretch of history, for jumping to something found by searching
    const id = int(query.get('around')), up = older(id + 1, 26), down = newer(id, 26);
    return { more: up.length > 25, later: down.length > 25, messages: messageViews([...up.slice(0, 25).reverse(), ...down.slice(0, 25)]) };
  }
  const rows = older(query.get('before') ? int(query.get('before')) : Number.MAX_SAFE_INTEGER, 51);
  return { more: rows.length > 50, later: false, seen: social.seenIn(me, c), messages: messageViews(rows.slice(0, 50).reverse()) };
});
/** Finds messages holding every word, newest first, only in places you can enter. "from:name" narrows it to one person. */
on('GET', '/api/search', ({ me, query }) => {
  if (searches.hit('u' + me.id)) no(429, 'Slow down a little');
  const words = str(query.get('q') ?? '', 100, 'The search').toLowerCase().split(/\s+/), who = [], look = [];
  for (const w of words.slice(0, 10)) (/^from:./.test(w) ? who : look).push(w.replace(/^from:@?/, ''));
  const one = query.get('channel') ? enter(me, query.get('channel')).id : null, before = query.get('before') ? int(query.get('before')) : Number.MAX_SAFE_INTEGER;
  const rows = db.all(`SELECT m.* FROM messages m JOIN channels c ON c.id = m.channel WHERE ${SEES} AND m.note IS NULL AND m.id < ? ${one ? 'AND m.channel = ?' : ''}
    ${who.map(() => 'AND m.user IN (SELECT id FROM users WHERE low(name) = ?)').join(' ')}
    ${look.map(() => "AND (instr(low(m.text), ?) OR instr(low(json_extract(m.gif, '$.title')), ?) OR EXISTS (SELECT 1 FROM files f WHERE f.message = m.id AND instr(low(f.name), ?)))").join(' ')}
    ORDER BY m.id DESC LIMIT 31`, me.id, before, ...(one ? [one] : []), ...who, ...look.flatMap(w => [w, w, w]));
  return { more: rows.length > 30, messages: messageViews(rows.slice(0, 30)) };
});
/** The newest Windows and Android apps on GitHub, asked for at most every ten minutes. If GitHub can't be reached, the last one known. */
const REPO = 'https://github.com/jezzabronz/shittalk', RELEASES = process.env.RELEASES_URL || 'https://api.github.com/repos/jezzabronz/shittalk/releases?per_page=100';
let windows = { version: '0.1.5', size: 121622672, url: REPO + '/releases/download/windows-v0.1.5/Shittalk-Setup-0.1.5.exe' }, android = { version: '0.1.1', size: 568992, url: REPO + '/releases/download/android-v0.1.1/Shittalk-0.1.1.apk' }, appsAt = 0, asking;
async function askApps() {
  try {
    const r = await fetch(RELEASES, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'shittalk' }, signal: AbortSignal.timeout(5000) }); if (!r.ok) throw new Error('GitHub answered ' + r.status);
    const all = await r.json(), newest = (tag, file) => all.filter(x => !x.draft).flatMap(x => { const v = tag.exec(x.tag_name)?.[1], a = v && x.assets.find(f => f.state === 'uploaded' && file.test(f.name) && f.browser_download_url.startsWith(REPO + '/releases/download/')); return a ? [{ version: v, size: a.size, url: a.browser_download_url }] : []; }).sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }))[0];
    windows = newest(/^windows-v(\d+\.\d+\.\d+)$/, /^[\w.-]+\.exe$/) || windows; android = newest(/^android-v(\d+\.\d+\.\d+)$/, /^[\w.-]+\.apk$/) || android;
  } catch (e) { console.error('Could not look up the newest apps:', e.message); }
  appsAt = Date.now();
}
const lookUp = async () => { if (Date.now() - appsAt > 600_000) await (asking ??= askApps().finally(() => { asking = null; })); };
on('GET', '/api/windows-app', async () => { await lookUp(); return windows; }, true);   // open, for people who just got an invite link
on('GET', '/api/android-app', async () => { await lookUp(); return android; }, true);
/** GIFs stay where they are: KLIPY's rules don't allow copies, so only the address is kept, and only theirs is accepted. */
function gifOf(g) {
  if (g == null) return null;
  let u; try { u = new URL(g.url); } catch { /* handled below */ }
  if (!u || u.protocol !== 'https:' || u.port || u.username || !GIF_HOSTS.includes(u.hostname) || g.url.length > 600) no(400, 'That GIF can\'t be used here');
  const side = v => Math.max(1, Math.min(2000, Math.round(+v) || 200));
  return JSON.stringify({ url: u.href, w: side(g.w), h: side(g.h), title: String(g.title || '').slice(0, 200) });
}
on('POST', '/api/channels/:id/messages', ({ me, args, body }) => {
  const c = enter(me, args[0]);
  if (posts.hit('u' + me.id)) no(429, 'Slow down a little');
  const files = Array.isArray(body.files) ? body.files.slice(0, 10) : [], gif = body.sticker ? social.stickerOf(body.sticker) : gifOf(body.gif), made = social.cardOf(body.card);
  const text = str(body.text ?? '', 4000, 'The message', files.length || gif || made ? 0 : 1);
  reach(me, c);
  if (body.reply && message(body.reply).channel !== c.id) no(400, 'You can only reply in the same channel');
  return { message: post(c, me, { text, files, gif, reply: body.reply, thread: body.thread ? social.rootOf(body.thread, c) : null, ...made }) };
});
/** In a chat of two, the other has to be there and want to hear from you. */
function reach(me, c) { if (c.kind !== 'dm' || isGroup(c)) return; const them = member(c.a === me.id ? c.b : c.a); if (them.banned) no(403, 'They are no longer here'); if (social.apart(me.id, them.id)) no(403, 'This message can\'t be delivered'); }
/** Puts a message in a channel, and tells whoever should know. later is set when it waited for its time: whoever wrote it may not be looking now, so nothing counts as read. */
function post(c, me, { text, files = [], gif = null, reply, thread, card = null, remind = null, hook = null, later = null }) {
  const id = db.tx(() => {
    if (later) { db.run('DELETE FROM later WHERE id = ?', later); files.forEach(f => db.run("UPDATE files SET used = NULL WHERE id = ? AND used = 'later'", f)); }
    files.forEach(f => own(me, f, 'message'));
    const at = Date.now(), id = Number(db.run('INSERT INTO messages (channel, user, text, reply, at, gif, thread, card, remind, expires, hook, later) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', c.id, me.id, text, reply || null, at, gif, thread?.id ?? null, card, remind, c.expire ? at + c.expire * 1000 : null, hook, later).lastInsertRowid);
    files.forEach(f => db.run('UPDATE files SET message = ? WHERE id = ?', id, f));
    if (!hook && !thread && !later) markRead(me.id, c.id, id);
    return id;
  });
  const m = messageViews([message(id)])[0], only = thread ? social.inThread(thread) : undefined;
  tell({ t: 'message', message: m, ...(only && { to: only }) }, audience(c));
  if (thread) tell({ t: 'changed', message: messageViews([message(thread.id)])[0] }, audience(c)); else if (!hook && !later) social.tellSeen(me, c, id);
  notify(c, me, text || (card ? JSON.parse(card).title : ''), files.length, gif, { only, as: hook, thread: thread?.id });
  social.look(id); return m;
}
on('PATCH', '/api/messages/:id', ({ me, args, body }) => {
  const m = message(args[0]), c = enter(me, m.channel);
  if (m.user !== me.id || m.hook || m.note) no(403, 'You can only edit your own messages');
  const hasFiles = db.get("SELECT 1 FROM files WHERE message = ? AND used IS NOT 'preview'", m.id), text = str(body.text, 4000, 'The message', hasFiles || m.gif || m.card ? 0 : 1);
  db.run('UPDATE messages SET text = ?, edited = ? WHERE id = ?', text, Date.now(), m.id); const other = social.linkIn(text) !== social.linkIn(m.text); if (other) social.unlook(m.id);
  tell({ t: 'changed', message: messageViews([message(m.id)])[0] }, audience(c)); if (other) social.look(m.id);
  return { ok: true };
});
on('DELETE', '/api/messages/:id', ({ me, args }) => {
  const m = message(args[0]), c = enter(me, m.channel); if (m.note) no(403, 'This line can\'t be deleted');
  if (m.user !== me.id && (c.kind === 'dm' || !can(me, 'messages'))) no(403, 'You can only delete your own messages');
  if (m.user !== me.id) social.log(me, `deleted a message from ${member(m.user).name} in ${c.name}`); social.remove(m);
  return { ok: true };
});
on('POST', '/api/messages/:id/react', ({ me, args, body }) => {
  const m = message(args[0]), c = enter(me, m.channel), e = emoji(body.emoji);
  if (posts.hit('r' + me.id)) no(429, 'Slow down a little');
  if (!db.run('DELETE FROM reactions WHERE message = ? AND user = ? AND emoji = ?', m.id, me.id, e).changes) {
    const kinds = db.all('SELECT DISTINCT emoji FROM reactions WHERE message = ?', m.id).map(x => x.emoji);
    if (kinds.length >= 20 && !kinds.includes(e)) no(400, 'That message has enough reactions');
    db.run('INSERT INTO reactions VALUES (?, ?, ?)', m.id, me.id, e);
  }
  tell({ t: 'changed', message: messageViews([message(m.id)])[0] }, audience(c));
  return { ok: true };
});
const markRead = (user, c, last) => db.run('INSERT INTO reads (user, channel, last) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET last = MAX(last, excluded.last)', user, c, last);

// Files. Only these kinds are ever shown in the page. Anything else can only be downloaded.
const SHOWN = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'video/mp4', 'video/webm', 'video/quicktime', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/flac']);
const filePath = id => path.join(DATA, 'files', id);
function own(me, id, used, type, max = Infinity) {
  const f = db.get('SELECT * FROM files WHERE id = ? AND user = ? AND message IS NULL AND used IS NULL', String(id), me.id) || no(400, 'That file is missing. Try adding it again.');
  if (type && !type.test(f.type)) no(400, 'That kind of file can\'t be used here');
  if (f.size > max) no(400, `That file is too big (${Math.round(max / 1048576)} MB at most)`);
  db.run('UPDATE files SET used = ? WHERE id = ?', used, f.id);
  return f;
}
function forget(id) { db.run('DELETE FROM files WHERE id = ?', id); fs.rm(filePath(id), { force: true }, () => {}); }
// Big files come in pieces, because Cloudflare and other proxies turn away requests over 100 MB, and so that a hiccup costs one piece and not the lot.
const coming = new Map();   // id → { user, name, type, total, size, busy, seen }
const partPath = id => filePath(id) + '.part';
async function upload(req, me, query) {
  const tooBig = () => no(413, `That file is too big (${Math.round(MAX_FILE / 1048576)} MB at most)`), length = +(req.headers['content-length'] || 0); let id = query.get('part'), p = id && coming.get(id);
  if (id) {
    if (!p || p.user !== me.id) no(404, 'That upload was interrupted. Try again.'); if (p.busy) no(409, 'Still working on the last piece');
    if (+query.get('at') !== p.size) { req.resume(); return { part: id, at: p.size }; }   // the answer to an earlier piece got lost: carry on from here
  } else {
    if (uploads.hit('u' + me.id)) no(429, 'That is a lot of files. Wait a few minutes.');
    const name = str((query.get('name') || 'file').replace(/[\u0000-\u001f\u007f/\\\u202a-\u202e\u2066-\u2069]/g, ' '), 300, 'The file name').slice(-120), given = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase(), total = query.has('total') ? int(query.get('total')) : null;
    if (length > MAX_FILE || total > MAX_FILE) tooBig(); if ([...coming.values()].filter(x => x.user === me.id).length >= 20) no(429, 'Too many uploads at once. Wait for some to finish.');
    id = token(18); p = { user: me.id, name, type: SHOWN.has(given) ? given : 'application/octet-stream', total, size: 0 }; coming.set(id, p);
  }
  const from = p.size, most = p.total ?? MAX_FILE; let size = from; p.busy = true; p.seen = Date.now();
  try {
    await pipeline(req, new Transform({ transform(b, _, done) { size += b.length; done(size > most ? new Oops(413, 'That file is too big') : null, b); } }), fs.createWriteStream(partPath(id), { flags: from ? 'r+' : 'w', start: from }));
    if (size === from) no(400, 'That file is empty');
  } catch (e) { if (!from) { coming.delete(id); fs.rm(partPath(id), { force: true }, () => {}); } throw e; } finally { p.busy = false; p.seen = Date.now(); }
  p.size = size; if (p.total !== null && size < p.total) return { part: id, at: size };
  coming.delete(id); fs.truncateSync(partPath(id), size); fs.renameSync(partPath(id), filePath(id));
  db.run('INSERT INTO files (id, user, name, type, size, at) VALUES (?, ?, ?, ?, ?, ?)', id, me.id, p.name, p.type, size, Date.now());
  return { id, name: p.name, type: p.type, size };
}
/** Uploads nobody finished, including those from before a restart. */
function sweepParts() {
  for (const [id, p] of coming) if (!p.busy && Date.now() - p.seen > 3_600_000) coming.delete(id);
  for (const f of fs.readdirSync(path.join(DATA, 'files'))) if (f.endsWith('.part') && !coming.has(f.slice(0, -5))) fs.rm(path.join(DATA, 'files', f), { force: true }, () => {});
}
function download(req, res, me, id) {
  const f = db.get('SELECT f.*, COALESCE(m.channel, p.channel, k.channel) channel FROM files f LEFT JOIN messages m ON m.id = f.message LEFT JOIN pads p ON p.file = f.id LEFT JOIN tracks k ON k.file = f.id WHERE f.id = ?', id);
  if (!f || (f.channel ? !mayEnter(me, channel(f.channel)) : (!f.used || f.used === 'later') && f.user !== me.id) || ['look', 'icon'].includes(f.used) && !social.maySee(me, f)) no(404, 'That file is gone');
  if (!cluster.exists(f)) no(404, 'That file hasn\'t been copied to this server yet');
  const head = {
    'content-type': f.type, 'cache-control': 'private, max-age=31536000, immutable', 'accept-ranges': 'bytes', 'content-security-policy': "default-src 'none'; sandbox",
    'content-disposition': (SHOWN.has(f.type) ? 'inline' : 'attachment') + `; filename*=UTF-8''${encodeURIComponent(f.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))}`,
  };
  const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  let start = 0, end = f.size - 1, code = 200;
  if (r && (r[1] || r[2])) {
    if (r[1]) { start = +r[1]; if (r[2]) end = Math.min(end, +r[2]); } else start = Math.max(0, f.size - +r[2]);
    if (start > end) { res.writeHead(416, { ...SAFE, 'content-range': `bytes */${f.size}` }).end(); return; }
    code = 206; head['content-range'] = `bytes ${start}-${end}/${f.size}`;
  }
  res.writeHead(code, { ...SAFE, ...head, 'content-length': end - start + 1 });
  if (req.method === 'HEAD') return res.end();
  pipeline(fs.createReadStream(filePath(id), { start, end }), res).catch(() => {});
}

// Soundboard
on('POST', '/api/sounds', ({ me, body }) => {
  if (db.get('SELECT COUNT(*) n FROM sounds').n >= 200) no(400, 'The soundboard is full');
  const name = str(body.name, 24, 'The name'), e = emoji(body.emoji || '🔊');
  const f = own(me, body.file, 'sound', /^(audio|video)\//, MAX_SOUND);
  db.run('INSERT INTO sounds (id, name, emoji, file, user) VALUES (?, ?, ?, ?, ?)', db.nextId('sounds'), name, e, f.id, me.id);
  tell({ t: 'sounds', sounds: sounds() });
  return { ok: true };
});
// ---------- Sounds from Freesound ----------
// The key has to stay secret, so the server does the searching. The sounds themselves go straight from Freesound to everyone's browser.
const FREESOUND = process.env.FREESOUND_URL || 'https://freesound.org/apiv2/search/text/', found = new Map();
const webSound = u => typeof u === 'string' && /^https:\/\/cdn\.freesound\.org\/previews\/\d+\/\d+_\d+-[hl]q\.mp3$/.test(u) ? u : no(400, 'That sound can\'t be used here');
const licence = u => /zero/.test(u) ? 'CC0' : /by-nc/.test(u) ? 'CC BY-NC' : /\/by\//.test(u) ? 'CC BY' : /sampling/.test(u) ? 'Sampling+' : 'see its page';
async function searchSounds(key, q, page) {
  const id = JSON.stringify([q.toLowerCase(), page]), old = found.get(id); if (old && Date.now() - old.at < 600_000) return old.out;
  let r; try { r = await fetch(FREESOUND + '?' + new URLSearchParams({ query: q, filter: 'duration:[0.1 TO 15]', sort: q ? 'score' : 'downloads_desc', fields: 'id,name,username,license,duration,previews,url', page_size: 30, page }), { headers: { authorization: 'Token ' + key }, signal: AbortSignal.timeout(8000) }); } catch { no(502, 'Can\'t reach Freesound right now'); }
  if (r.status === 401 || r.status === 403) no(400, 'Freesound doesn\'t accept the key set up here'); if (r.status === 429) no(429, 'Freesound\'s limit is used up for now. Try again later.'); if (!r.ok) no(502, 'Freesound isn\'t answering properly. Try again soon.');
  const m = await r.json().catch(() => no(502, 'Freesound isn\'t answering properly. Try again soon.'));
  const out = { more: !!m.next, sounds: (m.results || []).flatMap(s => { try { return [{ name: String(s.name).replace(/\.(wav|mp3|ogg|flac|aiff?|m4a)$/i, '').replace(/[_]+/g, ' ').trim().slice(0, 80) || 'Sound', url: webSound(s.previews?.['preview-hq-mp3']), by: String(s.username).slice(0, 60), licence: licence(String(s.license)), page: /^https:\/\/freesound\.org\//.test(s.url) ? s.url : null, long: +s.duration || 0 }]; } catch { return []; } }) };
  found.set(id, { at: Date.now(), out }); if (found.size > 300) found.delete(found.keys().next().value); return out;
}
on('GET', '/api/web-sounds', async ({ me, query }) => {
  if (searches.hit('u' + me.id)) no(429, 'Slow down a little'); const key = db.setting('sound_key') || no(400, 'Online sounds aren\'t set up here yet');
  return searchSounds(key, str(query.get('q') ?? '', 100, 'The search', 0), Math.max(1, Math.min(50, +query.get('page') | 0)));
});
on('POST', '/api/web-sounds', ({ me, body }) => {
  if (db.get('SELECT COUNT(*) n FROM links').n >= 300) no(400, 'The soundboard is full');
  const url = webSound(body.url), name = str(body.name, 24, 'The name'), e = emoji(body.emoji || '🌐'); if (db.get('SELECT 1 FROM links WHERE url = ?', url)) no(409, 'That one is already on the soundboard');
  db.run('INSERT INTO links (id, name, emoji, url, credit, user) VALUES (?, ?, ?, ?, ?, ?)', db.nextId('links'), name, e, url, String(body.credit || '').slice(0, 120), me.id); tell({ t: 'sounds', sounds: sounds() });
  return { ok: true };
});
on('DELETE', '/api/sounds/:id', ({ me, args }) => {
  if (args[0].startsWith('-')) {
    const s = db.get('SELECT * FROM links WHERE id = ?', int(args[0].slice(1))) || no(404, 'That sound is gone'); if (s.user !== me.id) may(me, 'messages');
    db.run('DELETE FROM links WHERE id = ?', s.id); tell({ t: 'sounds', sounds: sounds() }); return { ok: true };
  }
  const s = db.get('SELECT * FROM sounds WHERE id = ?', int(args[0])) || no(404, 'That sound is gone');
  if (s.user !== me.id) may(me, 'messages');
  db.run('DELETE FROM sounds WHERE id = ?', s.id);
  forget(s.file);
  tell({ t: 'sounds', sounds: sounds() });
  return { ok: true };
});

// Loops. Everyone's app plays its own copy of the pads against this shared beat, so nothing drifts on its way through the call.
const PADS = 8, LEAD = 350;   // how long everyone gets to hear about a change before it happens, in ms
const beatClock = () => performance.timeOrigin + performance.now();   // never jumps, unlike the time of day
const barOf = bpm => 240_000 / bpm;
const padsOf = c => db.all('SELECT id, slot, name, file, user, bars, bpm, volume, live, at FROM pads WHERE channel = ? ORDER BY slot', c);
const loopOf = c => db.get('SELECT * FROM loops WHERE channel = ?', c) || (db.run('INSERT INTO loops VALUES (?, 96, ?, NULL)', c, beatClock()), db.get('SELECT * FROM loops WHERE channel = ?', c));
const loopView = c => { const l = loopOf(c); return { t: 'loop', channel: c, bpm: l.bpm, start: l.start, pads: padsOf(c).map(p => ({ ...p, live: !!p.live })) }; };
const inCall = c => x => x.voice?.channel === c;
const tellLoop = c => tell(loopView(c), inCall(c));
const isPlaying = c => padsOf(c).some(p => p.bars && (p.live || p.at > beatClock()));
/** When the next change may happen: on the next bar, or right away with a fresh beat if all is quiet. */
function nextBar(c) {
  const l = loopOf(c), soon = beatClock() + LEAD;
  const m = mixOf(c), kept = [m.a, m.b].some(d => d.sync && d.playing);   // a deck is keeping this beat, so don't start a new one
  if (!isPlaying(c) && !kept) { db.run('UPDATE loops SET start = ? WHERE channel = ?', soon, c); return soon; }
  return l.start + Math.ceil((soon - l.start) / barOf(l.bpm)) * barOf(l.bpm);
}
function setPad(p, live) { if (!!p.live !== live) db.run('UPDATE pads SET at = ?, live = ? WHERE id = ?', nextBar(p.channel), live ? 1 : 0, p.id); }
function setTempo(c, bpm) {
  const l = loopOf(c); if (l.bpm === bpm) return;
  if (!isPlaying(c)) return void db.run('UPDATE loops SET bpm = ? WHERE channel = ?', bpm, c);
  const at = nextBar(c), bars = Math.round((at - l.start) / barOf(l.bpm));   // keep counting bars from the same place
  db.run('UPDATE loops SET bpm = ?, start = ? WHERE channel = ?', bpm, at - bars * barOf(bpm), c);
  db.run('UPDATE pads SET at = ? WHERE channel = ? AND live = 1', at, c);
}
// ---------- The mixing deck ----------
// Two decks anyone in the call can work. The server only keeps where each one is; the apps do the playing.
const CRATE = 40, blankDeck = () => ({ track: null, pos: 0, at: 0, rate: 1, playing: false, cue: 0, loop: null, sync: false, vol: .8, low: .5, mid: .5, high: .5, filter: 0 }), mixing = new Map();
const mixOf = c => { let m = mixing.get(c); if (!m) { const kept = db.get('SELECT state FROM decks WHERE channel = ?', c); mixing.set(c, m = kept ? JSON.parse(kept.state) : { a: blankDeck(), b: blankDeck(), x: .5 }); } return m; };
const mixView = c => ({ t: 'mix', channel: c, ...mixOf(c) }), crateView = c => ({ t: 'crate', channel: c, tracks: db.all('SELECT id, name, file, user, long, bpm, first, peaks FROM tracks WHERE channel = ? ORDER BY name COLLATE NOCASE', c) });
const tellMix = c => { db.run('INSERT INTO decks VALUES (?, ?) ON CONFLICT DO UPDATE SET state = excluded.state', c, JSON.stringify(mixOf(c))); tell(mixView(c), inCall(c)); };
const trackOf = d => d.track ? db.get('SELECT * FROM tracks WHERE id = ?', d.track) : null;
function deckAt(d, t) { if (!d.playing) return d.pos; let p = d.pos + Math.max(0, t - d.at) / 1000 * d.rate; if (d.loop && d.pos < d.loop.to && p >= d.loop.to) p = d.loop.from + (p - d.loop.from) % (d.loop.to - d.loop.from); return p; }
/** Pins a deck to where it will be a moment from now, so that everyone makes the change together. */
function pin(d, wait = LEAD) { const at = beatClock() + wait; d.pos = Math.max(0, deckAt(d, at)); d.at = at; }
/** Matches a deck's speed, and its beat if it is moving, to the other deck. If that one is quiet, or following too, to the loops. */
function lineUp(c, k) {
  const m = mixOf(c), d = m[k], o = m[k === 'a' ? 'b' : 'a'], t = trackOf(d), ot = trackOf(o); if (!d.sync || !t?.bpm) return;
  const other = o.playing && !o.sync && ot?.bpm && deckAt(o, beatClock()) < ot.long, l = loopOf(c), goal = other ? ot.bpm * o.rate : l.bpm; let rate = goal / t.bpm; while (rate > 1.42) rate /= 2; while (rate < .7) rate *= 2; d.rate = rate; if (!d.playing) return;
  const beat = other ? (deckAt(o, d.at) - ot.first) * ot.bpm / 60 : (d.at - l.start) * l.bpm / 60_000, mine = (d.pos - t.first) * t.bpm / 60, half = t.bpm * rate / goal, off = ((beat * half - mine) % 1 + 1.5) % 1 - .5; d.pos += off * 60 / t.bpm; if (d.pos < 0) d.pos += 60 / t.bpm;
}
/** The other deck follows along if it is set to. */
const lineUpOther = (c, k) => { const o = k === 'a' ? 'b' : 'a', d = mixOf(c)[o]; if (d.sync && d.playing) { pin(d); lineUp(c, o); } else if (d.sync) lineUp(c, o); };
function workDeck(c, m) {
  const all = mixOf(c), span = (v, lo, hi) => Number.isFinite(+v) ? Math.max(lo, Math.min(hi, +v)) : no(400, 'That can\'t be used'); if (m.do === 'fade') { all.x = span(m.v, 0, 1); return; }
  if (!['a', 'b'].includes(m.k)) return; const k = m.k, d = all[k];
  if (m.do === 'load') { const t = db.get('SELECT * FROM tracks WHERE id = ? AND channel = ?', int(m.track), c) || no(404, 'That track is gone'); Object.assign(d, { track: t.id, pos: 0, at: 0, rate: 1, playing: false, cue: 0, loop: null }); lineUp(c, k); return; }
  if (m.do === 'set') { if (['vol', 'low', 'mid', 'high'].includes(m.what)) d[m.what] = span(m.v, 0, 1); else if (m.what === 'filter') d.filter = Math.abs(+m.v) < .04 ? 0 : span(m.v, -1, 1); return; }
  const t = trackOf(d); if (!t) return; const here = Math.min(t.long, deckAt(d, beatClock())), going = d.playing && here < t.long - .02;
  if (m.do === 'play') { if (going) return; Object.assign(d, { pos: here >= t.long - .02 ? 0 : here, at: beatClock() + LEAD, playing: true }); lineUp(c, k); }
  else if (m.do === 'pause') Object.assign(d, { pos: here, playing: false });
  else if (m.do === 'cue') { if (going) Object.assign(d, { pos: d.cue, playing: false, loop: null }); else d.cue = d.pos = here; }   // moving: back to the mark. Still: the mark is here.
  else if (m.do === 'seek') { d.pos = span(m.v, 0, t.long); d.loop = null; if (going) { d.at = beatClock() + LEAD; lineUp(c, k); } else d.playing = false; }
  else if (m.do === 'rate') { if (going) pin(d); d.sync = false; d.rate = span(m.v, .7, 1.42); }
  else if (m.do === 'nudge') { if (!going) return; pin(d); d.pos = Math.max(0, d.pos + span(m.v, -.1, .1)); d.sync = false; return; }
  else if (m.do === 'sync') { d.sync = !d.sync && !!t.bpm; if (going) pin(d); lineUp(c, k); }
  else if (m.do === 'loop') { if (going) pin(d); if (d.loop) d.loop = null; else { const beat = 60 / (t.bpm || 120), n = [1, 2, 4, 8, 16].includes(m.v) ? m.v : 4, from = Math.max(0, t.first + Math.floor((d.pos - t.first) / beat + .02) * beat), to = from + beat * n; if (to <= t.long) d.loop = { from, to }; } }
  if (m.do !== 'loop') lineUpOther(c, k);
}
function clearPads(c) { const files = db.all('SELECT file FROM pads WHERE channel = ?', c); db.run('DELETE FROM pads WHERE channel = ?', c); files.forEach(f => forget(f.file)); }
/** Pads stop a minute after the last person leaves, and are gone after an hour. */
function sweepLoops() {
  if (!cluster.leading) return;
  const now = beatClock();
  for (const l of db.all('SELECT * FROM loops')) {
    if ([...conns].some(inCall(l.channel))) { if (l.empty) db.run('UPDATE loops SET empty = NULL WHERE channel = ?', l.channel); continue; }
    if (l.empty && now - l.empty > 60_000) { const m = mixOf(l.channel); if (m.a.playing || m.b.playing) { for (const d of [m.a, m.b]) { d.pos = Math.max(0, deckAt(d, l.empty)); d.playing = false; } tellMix(l.channel); } }
    if (!l.empty) db.run('UPDATE loops SET empty = ? WHERE channel = ?', now, l.channel);
    else if (now - l.empty > LOOPS_KEPT) { clearPads(l.channel); db.run('DELETE FROM loops WHERE channel = ?', l.channel); } else if (now - l.empty > 60_000) db.run('UPDATE pads SET live = 0 WHERE channel = ?', l.channel);
  }
}
const LOOPS_KEPT = +(process.env.LOOPS_KEPT_MS || 3_600_000);
setInterval(sweepLoops, Math.min(30_000, LOOPS_KEPT)).unref();
const present = (me, c) => [...conns].some(x => x.user.id === me.id && inCall(c)(x)) || no(400, 'Join the call first');
const pad = (me, id) => { const p = db.get('SELECT * FROM pads WHERE id = ?', int(id)) || no(404, 'That pad is gone'); enter(me, p.channel); return p; };
on('POST', '/api/channels/:id/pads', ({ me, args, body }) => {
  const c = enter(me, args[0]); present(me, c.id);
  const bars = [0, 1, 2, 4].includes(body.bars) ? body.bars : no(400, 'That length can\'t be used'), bpm = tempo(body.bpm), name = str(body.name, 24, 'The name');
  const taken = padsOf(c.id).map(p => p.slot), free = [body.slot, ...Array(PADS).keys()].find(s => Number.isInteger(s) && s >= 0 && s < PADS && !taken.includes(s)) ?? no(400, 'All the pads are full. Delete one first.');
  const f = own(me, body.file, 'loop', /^audio\/wav$/, MAX_SOUND), at = bars ? nextBar(c.id) : 0;
  db.run('INSERT INTO pads (channel, slot, name, file, user, bars, bpm, live, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', c.id, free, name, f.id, me.id, bars, bpm, bars ? 1 : 0, at);
  tellLoop(c.id);
  return { ok: true };
});
on('DELETE', '/api/pads/:id', ({ me, args }) => {
  const p = pad(me, args[0]);
  if (p.user !== me.id) may(me, 'messages');
  db.run('DELETE FROM pads WHERE id = ?', p.id); forget(p.file); tellLoop(p.channel);
  return { ok: true };
});
on('POST', '/api/pads/:id/keep', ({ me, args, body }) => {
  const p = pad(me, args[0]), name = str(body.name, 24, 'The name'), e = emoji(body.emoji || '🔁');
  if (db.get('SELECT COUNT(*) n FROM sounds').n >= 200) no(400, 'The soundboard is full');
  const f = db.get('SELECT * FROM files WHERE id = ?', p.file), id = token(18);
  fs.copyFileSync(filePath(f.id), filePath(id));
  db.run('INSERT INTO files (id, user, name, type, size, at, used) VALUES (?, ?, ?, ?, ?, ?, ?)', id, me.id, f.name, f.type, f.size, Date.now(), 'sound');
  db.run('INSERT INTO sounds (id, name, emoji, file, user) VALUES (?, ?, ?, ?, ?)', db.nextId('sounds'), name, e, id, me.id);
  tell({ t: 'sounds', sounds: sounds() });
  return { ok: true };
});
on('POST', '/api/channels/:id/tracks', ({ me, args, body }) => {
  const c = enter(me, args[0]); present(me, c.id); if (db.get('SELECT COUNT(*) n FROM tracks WHERE channel = ?', c.id).n >= CRATE) no(400, `There is room for ${CRATE} tracks. Delete one first.`);
  const name = str(body.name, 80, 'The name'), long = +body.long, bpm = beats(body.bpm), first = +body.first; if (!(long > .5 && long <= 601)) no(400, 'Tracks can be up to 10 minutes long'); if (!(first >= 0 && first < 5) || !/^[0-9a-z]{300}$/.test(body.peaks)) no(400, 'That track can\'t be used');
  const f = own(me, body.file, 'track', /^audio\//); db.run('INSERT INTO tracks (channel, name, file, user, long, bpm, first, peaks) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', c.id, name, f.id, me.id, long, bpm, first, body.peaks); tell(crateView(c.id), inCall(c.id));
  return { ok: true };
});
const aTrack = (me, id) => { const t = db.get('SELECT * FROM tracks WHERE id = ?', int(id)) || no(404, 'That track is gone'); enter(me, t.channel); return t; };
on('PATCH', '/api/tracks/:id', ({ me, args, body }) => {
  const t = aTrack(me, args[0]); present(me, t.channel); const bpm = body.bpm === undefined ? t.bpm : beats(body.bpm), beat = 60 / (bpm || 120), first = body.first === undefined ? t.first : ((+body.first || 0) % beat + beat) % beat;
  db.run('UPDATE tracks SET bpm = ?, first = ? WHERE id = ?', bpm, first, t.id); tell(crateView(t.channel), inCall(t.channel)); for (const k of ['a', 'b']) { const d = mixOf(t.channel)[k]; if (d.track === t.id && d.sync) { if (d.playing) pin(d); lineUp(t.channel, k); } } tellMix(t.channel);
  return { ok: true };
});
on('DELETE', '/api/tracks/:id', ({ me, args }) => {
  const t = aTrack(me, args[0]); if (t.user !== me.id) may(me, 'messages'); const m = mixOf(t.channel), on = ['a', 'b'].filter(k => m[k].track === t.id); if (on.some(k => m[k].playing && deckAt(m[k], beatClock()) < t.long)) no(400, 'That track is playing. Stop it first.');
  for (const k of on) Object.assign(m[k], { track: null, pos: 0, playing: false, loop: null, cue: 0, rate: 1 }); db.run('DELETE FROM tracks WHERE id = ?', t.id); forget(t.file); tell(crateView(t.channel), inCall(t.channel)); if (on.length) tellMix(t.channel);
  return { ok: true };
});
const beats = v => +v === 0 ? 0 : +v >= 40 && +v <= 240 ? Math.round(v * 100) / 100 : no(400, 'The beat goes from 40 to 240 a minute');
const tempo = v => Number.isInteger(v) && v >= 60 && v <= 180 ? v : no(400, 'The speed goes from 60 to 180');

// Calls
on('POST', '/api/channels/:id/call', ({ me, args }) => {
  const c = enter(me, args[0]);
  if (c.kind === 'text') no(400, 'This channel is for text');
  return { token: livekitToken(lkKey, lkSecret, { roomJoin: true, room: room(c.id), canPublish: true, canSubscribe: true, canPublishData: false }, { identity: String(me.id), name: me.name }) };
});

// Notifications
on('POST', '/api/push', ({ req, me, body }) => {
  let host; try { const u = new URL(body.endpoint); host = u.protocol === 'https:' && !u.port && u.hostname; } catch { /* handled below */ }
  if (!host || !PUSH_HOSTS.test(host) || String(body.endpoint).length > 1000 || typeof body.keys?.p256dh !== 'string' || typeof body.keys?.auth !== 'string') no(400, 'This browser\'s notifications aren\'t supported');
  db.run('INSERT INTO push (endpoint, user, keys, phone) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET user = excluded.user, keys = excluded.keys, phone = excluded.phone', body.endpoint, me.id, JSON.stringify({ p256dh: body.keys.p256dh.slice(0, 200), auth: body.keys.auth.slice(0, 100) }), body.phone || /Android|iPhone|iPad|iPod|ShittalkApp/.test(req.headers['user-agent'] || '') ? 1 : 0);
  return { ok: true };
});
on('DELETE', '/api/push', ({ me, body }) => { db.run('DELETE FROM push WHERE endpoint = ? AND user = ?', String(body.endpoint), me.id); return { ok: true }; });

// ---------- Web server ----------
const SAFE = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'cross-origin-resource-policy': 'same-origin' };
const GIF_HOSTS = ['static.klipy.com', 'static1.klipy.com', 'static2.klipy.com'];
const csp = framed => `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: ${GIF_HOSTS.map(h => 'https://' + h).join(' ')}; media-src 'self' blob: https://cdn.freesound.org; font-src 'self'; connect-src 'self' https://api.klipy.com https://cdn.freesound.org${cluster.urls().map(u => ' ' + new URL(u).origin).join('')}; manifest-src 'self'; worker-src 'self' blob:; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors ${framed ? "'self'" : "'none'"}`;   // only our own page may hold a chat in a frame
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', woff2: 'font/woff2', webmanifest: 'application/manifest+json', mp3: 'audio/mpeg', wasm: 'application/wasm', json: 'application/json' };
const PUBLIC = path.join(HERE, 'public');
const statics = new Map(fs.readdirSync(PUBLIC).filter(n => TYPES[n.split('.').pop()]).map(n => ['/' + n, n]));
statics.set('/', 'index.html');
const reply = (res, code, body, head = {}) => res.writeHead(code, { ...SAFE, 'content-type': 'application/json', 'cache-control': 'no-store', ...head }).end(JSON.stringify(body));

async function readBody(req) {
  let size = 0; const parts = [];
  for await (const b of req) { if ((size += b.length) > 100_000) no(413, 'That is too much at once'); parts.push(b); }
  if (!size) return {};
  try { const o = JSON.parse(Buffer.concat(parts)); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return no(400, 'That made no sense'); }
}
// Another website can't make your browser act here: it can't send this header, and its address wouldn't match.
const sameSite = req => { const o = req.headers.origin; if (!o) return true; try { return new URL(o).host === req.headers.host; } catch { return false; } };

async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/health') return reply(res, 200, cluster.health(), { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' });
    if (url.pathname.startsWith('/cluster')) return handFile(req, res, /^\/cluster\/files\/([\w-]{10,60})$/.exec(url.pathname)?.[1]);
    if (/^\/(rtc|api|files)(\/|$)/.test(url.pathname) && !cluster.leading) throw db.moved();
    if (/^\/rtc(\/|$)/.test(url.pathname)) { if (!sessionOf(req)) no(401, 'Sign in first'); return passOn(req, res); }
    if (req.method === 'GET' || req.method === 'HEAD') {
      const file = statics.get(url.pathname);
      if (file) {
        const kind = file.split('.').pop();
        const framed = kind === 'html' && url.searchParams.has('pane'); let body = fs.readFileSync(path.join(PUBLIC, file));
        if (/^(html|js|css|webmanifest)$/.test(kind) && !file.startsWith('livekit')) body = body.toString().replaceAll('{{v}}', encodeURIComponent(VERSION)).replaceAll('{{app}}', APP);
        return res.writeHead(200, { ...SAFE, 'content-type': TYPES[kind], ...(framed && { 'x-frame-options': 'SAMEORIGIN' }), 'content-security-policy': csp(framed), 'permissions-policy': 'camera=(self), microphone=(self), display-capture=(self), geolocation=()', 'cache-control': url.searchParams.has('v') && VERSION !== 'dev' ? 'public, max-age=31536000, immutable' : 'no-cache' }).end(req.method === 'HEAD' ? undefined : body);
      }
    }
    const me = sessionOf(req);
    const f = /^\/files\/([\w-]{10,60})$/.exec(url.pathname);
    if (f && /^(GET|HEAD)$/.test(req.method)) return download(req, res, me || no(401, 'Sign in first'), f[1]);
    if (url.pathname === '/api/export' && req.method === 'GET') return await social.export(res, me || no(401, 'Sign in first'));
    const hook = /^\/api\/hooks\/[\w-]+\/[\w-]+$/.test(url.pathname) && req.method === 'POST';   // carries its own key, and never uses a cookie
    if (!hook && req.method !== 'GET' && (req.headers['x-shittalk'] !== '1' || !sameSite(req))) no(403, 'Not allowed');
    if (url.pathname === '/api/files' && req.method === 'POST') return reply(res, 200, await upload(req, me || no(401, 'Sign in first'), url.searchParams));
    for (const r of routes) {
      const m = r.method === req.method && r.re.exec(url.pathname);
      if (!m) continue;
      if (!r.open && !me) no(401, 'Sign in first');
      const body = req.method === 'GET' ? {} : await readBody(req); if (!cluster.leading) throw db.moved();   // it may have changed while the rest came in
      const { head, ...out } = await r.run({ req, me, args: m.slice(1), query: url.searchParams, body, from: address(req) });
      return reply(res, 200, out, head);
    }
    no(404, 'Not found');
  } catch (e) {
    if (!(e instanceof Oops) && e.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(req.method, url.pathname, e);
    if (!res.headersSent) reply(res, e instanceof Oops ? e.code : 500, { error: e instanceof Oops ? e.message : 'Something went wrong on the server', ...(e.leader !== undefined && { leader: e.leader }) }, req.complete ? {} : { connection: 'close' });
    else res.destroy();
  }
}

/** Another of our servers fetching the contents of a file. */
function handFile(req, res, id) {
  if (!cluster.mayFetch(req)) no(401, 'Not allowed'); const f = id && req.method === 'GET' && db.get('SELECT * FROM files WHERE id = ?', id); if (!f || !cluster.exists(f)) no(404, 'Not here');
  const start = Math.min(+/^bytes=(\d+)-$/.exec(req.headers.range || '')?.[1] || 0, f.size - 1);
  res.writeHead(start ? 206 : 200, { ...SAFE, 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'content-length': f.size - start, ...(start && { 'content-range': `bytes ${start}-${f.size - 1}/${f.size}` }) });
  pipeline(fs.createReadStream(filePath(id), { start }), res).catch(() => {});
}

// ---------- Passing calls on to LiveKit, so everything uses one address ----------
function passOn(req, res) {
  const { cookie, ...headers } = req.headers;
  const out = http.request({ host: MEDIA.hostname, port: MEDIA.port, path: req.url, method: req.method, headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  out.on('error', () => res.headersSent ? res.destroy() : reply(res, 502, { error: 'The call server is not answering' }));
  req.pipe(out);
}
function passUpgrade(req, socket, head) {
  const { cookie, ...headers } = req.headers;
  const out = http.request({ host: MEDIA.hostname, port: MEDIA.port, path: req.url, headers });
  out.on('upgrade', (r, up, first) => {
    socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(r.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
    if (first.length) socket.write(first);
    if (head.length) up.write(head);
    up.pipe(socket).pipe(up);
    const end = () => { up.destroy(); socket.destroy(); };
    for (const s of [up, socket]) { s.on('error', end); s.on('close', end); s.setTimeout(0); s.setNoDelay(true); }
  });
  out.on('response', r => { socket.write(`HTTP/1.1 ${r.statusCode} ${r.statusMessage}\r\nconnection: close\r\n\r\n`); r.pipe(socket); });
  out.on('error', () => socket.end('HTTP/1.1 502 Bad Gateway\r\nconnection: close\r\n\r\n'));
  out.end();
}

const wss = new WebSocketServer({ noServer: true, maxPayload: 16_384 });
function upgrade(req, socket, head) {
  socket.on('error', () => socket.destroy());
  const where = new URL(req.url, 'http://x').pathname;
  if (where === '/cluster') return cluster.upgrade(req, socket, head) || socket.end('HTTP/1.1 401 Unauthorized\r\nx-shittalk: key\r\nconnection: close\r\n\r\n');
  if (!cluster.leading) return socket.end('HTTP/1.1 503 Service Unavailable\r\nconnection: close\r\n\r\n');
  const me = sessionOf(req);
  if (!me || !sameSite(req)) return socket.end('HTTP/1.1 401 Unauthorized\r\nconnection: close\r\n\r\n');
  if (/^\/rtc(\/|$)/.test(where)) return passUpgrade(req, socket, head);
  if (where !== '/live') return socket.end('HTTP/1.1 404 Not Found\r\nconnection: close\r\n\r\n');
  wss.handleUpgrade(req, socket, head, ws => connected(ws, me, /[?&]on=phone\b/.test(req.url), String(req.headers['user-agent'] || ''), /[?&]pane=1\b/.test(req.url)));
}

function connected(ws, me, phone, ua, pane) {
  const c = { ws, phone, pane, device: deviceName(ua, phone), app: /Electron\/|ShittalkApp\//.test(ua), at: Date.now(), user: me, session: me.hash, voice: null, visible: false, alive: true };
  conns.add(c);
  send(c, readyFor(c));
  tellOnline();
  ws.on('pong', () => { c.alive = true; });
  ws.on('error', () => {});
  ws.on('message', raw => { try { heard(c, JSON.parse(raw)); } catch (e) { if (!(e instanceof Oops) && !(e instanceof SyntaxError)) console.error('live message:', e); } });
  ws.on('close', () => {
    conns.delete(c);
    if (c.voice) tellVoices();
    tellOnline();
  });
}

/** Everything somebody needs to begin with. */
function readyFor(c) {
  const me = bySession(c.session) || c.user;
  return {
    t: 'ready', app: APP, version: VERSION, place: place(), me: { ...userView(me), ...social.mine(me) }, emojis: social.emojis(), icons: social.icons(me), reports: social.reports(me), previews: db.setting('previews') !== '0', users: users(), ...presence(), channels: channelsFor(me), unread: unread(me),
    sounds: sounds(), voices: voices().filter(v => mayEnter(me, channel(v.channel))), gifKey: db.setting('gif_key') || '', webSounds: !!db.setting('sound_key'), pushKey: vapid.publicKey, maxFile: MAX_FILE, maxSound: MAX_SOUND,
    pass: passFor(c.session), servers: cluster.view(),
  };
}

function heard(c, m) {
  if (!cluster.leading) return;
  if (m.t === 'visible') { c.visible = !!m.on; c.at = Date.now(); tellOnline(); }
  else if (m.t === 'idle') { c.idle = !!m.on; if (!c.idle) c.at = Date.now(); tellOnline(); }
  else if (m.t === 'here') { c.at = Date.now(); tellOnline(); }
  else if (m.t === 'clock') send(c, { t: 'clock', sent: +m.sent, now: beatClock() });
  else if (m.t === 'read') { const ch = enter(c.user, m.channel), last = int(m.last), was = db.get('SELECT last FROM reads WHERE user = ? AND channel = ?', c.user.id, ch.id)?.last || 0; if (last > was) { markRead(c.user.id, ch.id, last); social.tellSeen(c.user, ch, last); } }
  else if (m.t === 'typing') {
    if (typers.hit('u' + c.user.id)) return;
    const ch = enter(c.user, m.channel);
    tell({ t: 'typing', channel: ch.id, user: c.user.id }, x => x.user.id !== c.user.id && mayEnter(x.user, ch));
  } else if (m.t === 'voice') {
    const was = c.voice?.channel;
    if (m.channel) {
      const ch = enter(c.user, m.channel);
      if (ch.kind === 'text') return;
      if (was !== ch.id) for (const x of conns) if (x !== c && x.user.id === c.user.id && x.voice) { x.voice = null; send(x, { t: 'moved' }); }   // one call per person
      const ring = ch.kind === 'dm' && was !== ch.id && ![...conns].some(x => x.voice?.channel === ch.id);
      c.voice = { channel: ch.id, muted: !!m.muted, deaf: !!m.deaf, video: !!m.video, screen: !!m.screen, rec: !!m.rec };
      if (ring && Date.now() - (c.rang || 0) > 5000) {
        c.rang = Date.now();
        const others = peopleIn(ch).filter(id => id !== c.user.id);
        const wanted = id => { const u = db.get('SELECT * FROM users WHERE id = ?', id); return !!u && !social.hushed(u, ch, c.user.id, true); };
        tell({ t: 'ring', channel: ch.id, user: c.user.id }, x => others.includes(x.user.id) && wanted(x.user.id));
        for (const other of others.filter(wanted)) if (db.get('SELECT notify FROM users WHERE id = ? AND banned = 0', other)?.notify !== 'none') push(other, { title: `${c.user.name} is calling${isGroup(ch) ? ` in ${ch.name || 'a group'}` : ''}`, body: 'Tap to answer', channel: ch.id, tag: 'ring' + ch.id, from: c.user.name, face: c.user.avatar || '', hue: c.user.hue }, 40);   // no use ringing later
      }
      if (was !== ch.id) { db.run('UPDATE loops SET empty = NULL WHERE channel = ?', ch.id); send(c, loopView(ch.id)); send(c, crateView(ch.id)); send(c, mixView(ch.id)); }
    } else c.voice = null;
    tellVoices(); tellOnline();
  } else if (m.t === 'honk') {
    const s = c.voice && (m.web ? { web: { url: webSound(m.web.url), name: str(m.web.name, 80, 'The name') } } : m.sound < 0 ? db.get('SELECT id FROM links WHERE id = ?', int(-m.sound)) : db.get('SELECT id FROM sounds WHERE id = ?', int(m.sound)));
    if (!s) return;
    if (honks.hit('u' + c.user.id)) return send(c, { t: 'error', text: "That's enough. Wait a few seconds." });
    tell({ t: 'honk', ...(s.web ? { web: s.web } : { sound: m.sound < 0 ? -s.id : s.id }), user: c.user.id }, x => x.voice?.channel === c.voice.channel);
  } else if (m.t === 'hush') {
    if (c.voice && !turns.hit('u' + c.user.id)) tell({ t: 'hush' }, inCall(c.voice.channel));
  } else if (m.t === 'mix') {
    const here = c.voice?.channel; if (!here) return; if (!turns.hit('u' + c.user.id)) workDeck(here, m); tellMix(here);
  } else if (m.t === 'note') {   // the synth: notes go to the others in the call, whose apps play them
    const here = c.voice?.channel, now = beatClock(), part = (v, d = 0) => Math.round(Math.max(0, Math.min(1, +v || d)) * 1000) / 1000, s = m.s || {}; if (!here || !Array.isArray(m.n) || (m.on ? notes : noteEnds).hit('u' + c.user.id)) return;
    tell({ t: 'note', user: c.user.id, part: Number.isInteger(m.part) && m.part > 0 && m.part <= 16 ? m.part : 0, on: !!m.on, n: [...new Set(m.n.slice(0, 128))].filter(n => Number.isInteger(n) && n >= 0 && n < 128).slice(0, 24), v: part(m.v), at: Math.abs(m.at - now) < 3000 ? +m.at : now, first: Math.abs(m.first - now) < DAY ? +m.first : now,
      s: { k: Number.isInteger(s.k) && s.k >= 0 && s.k < 9 ? s.k : 0, arp: [1, 2, 3].includes(s.arp) ? s.arp : 0, rate: [4, 8, 16].includes(s.rate) ? s.rate : 8, tone: part(s.tone), attack: part(s.attack), release: part(s.release), echo: part(s.echo), space: part(s.space) } }, x => x !== c && inCall(here)(x));
  } else if (['pad', 'volume', 'tempo', 'quiet'].includes(m.t)) {   // working the loop pads
    const here = c.voice?.channel; if (!here) return;
    if (mixes.hit('u' + c.user.id)) return send(c, loopView(here));   // puts their screen right again
    if (m.t === 'tempo') { setTempo(here, tempo(m.bpm)); const x = mixOf(here); if (x.a.sync || x.b.sync) { for (const k of ['a', 'b']) if (x[k].sync) { if (x[k].playing) pin(x[k]); lineUp(here, k); } tellMix(here); } }
    else if (m.t === 'quiet') { const at = nextBar(here); db.run('UPDATE pads SET live = 0, at = ? WHERE channel = ? AND live = 1', at, here); }
    else {
      const p = pad(c.user, m.id); if (p.channel !== here) return;
      if (m.t === 'volume') db.run('UPDATE pads SET volume = ? WHERE id = ?', Math.max(0, Math.min(1, +m.volume || 0)), p.id);
      else if (p.bars) setPad(p, !!m.live);
      else {   // a snippet plays once, on the next beat if something is looping
        const l = loopOf(here), soon = beatClock() + LEAD / 2, beat = barOf(l.bpm) / 4;
        return tell({ t: 'hit', id: p.id, user: c.user.id, at: isPlaying(here) ? l.start + Math.ceil((soon - l.start) / beat) * beat : soon }, inCall(here));
      }
    }
    tellLoop(here);
  }
}

setInterval(() => tell({ t: 'beat' }), 5000).unref();   // so that apps notice when this server is gone
setInterval(() => { for (const c of conns) { if (!c.alive) c.ws.terminate(); else { c.alive = false; c.ws.ping(); } } }, 12_000).unref();   // someone whose connection vanished is offline within half a minute
setInterval(tellOnline, Math.min(5000, STILL / 4)).unref();
function tidy() {
  if (!cluster.leading) return;
  sweepParts();
  for (const f of db.all('SELECT id FROM files WHERE message IS NULL AND (used IS NULL OR used = ?) AND at < ?', 'message', Date.now() - DAY)) forget(f.id);
  social.orphans();
  db.run('DELETE FROM sessions WHERE seen < ?', Date.now() - 60 * DAY);
  db.run('DELETE FROM invites WHERE uses < 1 OR expires < ?', Date.now());
}
setInterval(tidy, DAY / 4).unref();

/** A certificate for trying it at home. Browsers warn about it once, but then allow the microphone and camera. */
function homeCertificate() {
  const key = path.join(DATA, 'home.key'), crt = path.join(DATA, 'home.crt'), alt = `subjectAltName=DNS:localhost,IP:127.0.0.1${/^[\d.]+$/.test(ADDRESS) ? ',IP:' + ADDRESS : ''}`;
  if (!fs.existsSync(crt)) execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '800', '-subj', `/CN=${APP}`, '-addext', alt, '-keyout', key, '-out', crt], { stdio: 'ignore' });
  return { key: fs.readFileSync(key), cert: fs.readFileSync(crt) };
}

if (command === 'reset') {
  if (MASTER_URL) { console.log('This is a slave. Run this on the master.'); process.exit(1); }
  const u = db.get('SELECT * FROM users WHERE name = ?', name || '');
  console.log(u ? `Open this to choose a new password for ${u.name} (works once, for a day):\n${link('', newInvite(null, 1, 1, { reset: u.id }))}` : 'No such person. Use: reset <name>');
  process.exit(u ? 0 : 1);
}

const social = makeSocial({ db, on, no, str, int, enter, message, channel, tell, audience, conns, send, tellUsers, refresh, may, member, mayEnter, peopleIn, push, own, forget, filePath, leading: () => cluster.leading, messageViews, post, reach, posts, isGroup, owner, onMaster, servers: () => cluster.view().list, tellChannels, emoji, SAFE });

// ---------- The master and its slaves ----------
db.moved = () => Object.assign(new Oops(503, 'Another server is in charge right now'), { leader: cluster.leader });
if (MASTER_URL && (!web(MASTER_URL) || !web(HERE_URL) || !MASTER_KEY)) { console.error('A slave needs MASTER_URL and PUBLIC_URL, both starting with https, and MASTER_KEY in its .env.'); process.exit(1); }
let refreshing; const secs = (k, usual) => +(process.env[k] || usual) * 1000;
const cluster = makeCluster({
  db, filePath, version: VERSION, here: HERE_URL, masterUrl: MASTER_URL, key: MASTER_KEY, plain: PLAIN, beat: secs('BEAT_SECONDS', 2), takeover: secs('TAKEOVER_SECONDS', 20), back: secs('RETURN_SECONDS', 120),
  busy: () => [...conns].some(c => c.voice),
  led(moved) { vapid = JSON.parse(db.setting('vapid')); setVapid(); passSecret = db.setting('pass_secret'); mixing.clear(); found.clear(); if (moved) for (const l of db.all('SELECT channel FROM loops')) { const m = mixOf(l.channel); if (m.a.playing || m.b.playing) { m.a.playing = m.b.playing = false; tellMix(l.channel); } } if (moved) db.run('UPDATE pads SET live = 0'); tidy(); welcome(); },
  left(url) { for (const c of [...conns]) { send(c, { t: 'move', url }); c.ws.close(4010); } conns.clear(); },
  merged() { clearTimeout(refreshing); refreshing = setTimeout(() => { mixing.clear(); for (const c of [...conns]) { const u = bySession(c.session); if (!u) { c.ws.close(4001); continue; } c.user = u; send(c, readyFor(c)); } }, 300); },
  drawn(view) { tell({ t: 'servers', servers: view }); },
});
function welcome() {   // a new server, with nobody on it yet
  if (MASTER_URL || db.get('SELECT 1 FROM users')) return;
  const home = TRIAL ? `https://${ADDRESS || 'localhost'}:${TRIAL}` : ADDRESS ? `http://${ADDRESS}:${PORT}` : '';
  db.run('DELETE FROM invites WHERE setup = 1');
  console.log(`\nOpen this to set it up. It works once, and makes you the owner:\n\n  ${link(home, newInvite(null, 1, 7, { setup: true }))}\n`);
}
const plain = http.createServer(handle).on('upgrade', upgrade).listen(PORT, () => {
  console.log(`${APP} ${VERSION} on port ${PORT}`);
  cluster.start();
});
plain.requestTimeout = 30 * 60_000;
if (TRIAL) https.createServer(homeCertificate(), handle).on('upgrade', upgrade).listen(TRIAL, () => console.log(`Home trial on port ${TRIAL} (https)`));
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { cluster.stop(); for (const c of conns) c.ws.close(1001); db.close(); process.exit(0); });
