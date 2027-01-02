import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';

const PORT = 18110, base = `http://127.0.0.1:${PORT}`, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-'));
let proc, out = '';
const code = s => /join=([\w-]+)/.exec(s)[1];
class Person {
  async call(method, url, body, head = {}) {
    const raw = body instanceof Uint8Array;
    const r = await fetch(base + url, { method, headers: { 'x-shittalk': '1', cookie: this.cookie || '', ...head }, body: raw ? body : body && JSON.stringify(body) });
    const set = r.headers.get('set-cookie'); if (set) { this.set = set; this.cookie = set.split(';')[0]; }
    const text = await r.text(); let json = {}; try { json = JSON.parse(text); } catch { /* a file */ }
    return { status: r.status, text, head: r.headers, ...json };
  }
  get = (u, h) => this.call('GET', u, undefined, h);
  post = (u, b = {}, h) => this.call('POST', u, b, h);
  live() {
    this.got = [];
    this.ws = new WebSocket(base.replace('http', 'ws') + '/live', { headers: { cookie: this.cookie } });
    this.ws.on('message', d => this.got.push(JSON.parse(d)));
    this.ws.on('close', c => { this.closed = c; });
    this.ws.on('error', () => {});
    return this.wait(m => m.t === 'ready');
  }
  async wait(match, ms = 2000) {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 10))) { const m = this.got.find(match); if (m) return m; }
    throw new Error('nothing like that arrived: ' + match);
  }
  say = m => this.ws.send(JSON.stringify(m));
}
const owner = new Person(), ann = new Person(), bob = new Person(), nobody = new Person();
const rest = (ms = 150) => new Promise(r => setTimeout(r, ms));
let ids, text, voice;

before(async () => {
  proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], { env: { ...process.env, AWAY_SECONDS: '1', RELEASES_URL: 'http://127.0.0.1:18119/', FREESOUND_URL: 'http://127.0.0.1:18118/', PORT, DATA_DIR: dir, LIVEKIT_URL: 'http://127.0.0.1:1', MAX_UPLOAD_MB: '1', LOOPS_KEPT_MS: '700' } });
  proc.stdout.on('data', d => { out += d; }); proc.stderr.on('data', d => { out += d; });
  for (let i = 0; i < 200 && !/join=/.test(out); i++) await rest(25);
  const first = code(out);
  assert.equal((await owner.post('/api/join', { code: first, name: 'Rex', password: 'short' })).status, 400);
  assert.equal((await owner.post('/api/join', { code: first, name: 'Rex', password: 'long enough 1' })).status, 200);
  assert.equal((await nobody.post('/api/join', { code: first, name: 'Eve', password: 'long enough 1' })).status, 404);
  const { code: c } = await owner.post('/api/invites', { uses: 2, days: 1 });
  assert.equal((await ann.post('/api/join', { code: c, name: 'rex', password: 'long enough 2' })).status, 409);
  await ann.post('/api/join', { code: c, name: 'Ann', password: 'long enough 2' });
  await bob.post('/api/join', { code: c, name: 'Bob', password: 'long enough 3' });
  assert.equal((await nobody.post('/api/join', { code: c, name: 'Eve', password: 'long enough 1' })).status, 404, 'used up');
  const r = await owner.live(); await ann.live(); await bob.live();
  ids = Object.fromEntries((await bob.wait(m => m.t === 'ready')).users.map(u => [u.name, u.id]));
  text = r.channels.find(c => c.kind === 'text').id; voice = r.channels.find(c => c.kind === 'voice').id;
  assert.equal(r.sounds.length, 5);
});
after(() => { proc.kill(); fs.rmSync(dir, { recursive: true, force: true }); });

test('nothing works without signing in', async () => {
  for (const [m, u] of [['GET', '/api/hello'], ['GET', `/api/channels/${text}/messages`], ['POST', `/api/channels/${text}/messages`], ['POST', '/api/files?name=x'], ['GET', '/files/aaaaaaaaaaaaaaaa'], ['GET', '/rtc/validate'], ['POST', `/api/channels/${voice}/call`]]) assert.equal((await nobody.call(m, u, m === 'POST' ? {} : undefined)).status, 401, u);
  const ws = new WebSocket(base.replace('http', 'ws') + '/live'); assert.match((await new Promise(r => ws.on('error', r))).message, /401/);
  for (const bad of ['/server.js', '/../server.js', '/..%2fserver.js', '/data/shittalk.db']) assert.notEqual((await nobody.get(bad)).status, 200, bad);
});
test('another website can\'t act for you', async () => {
  assert.equal((await ann.post('/api/dm', { user: ids.Bob }, { 'x-shittalk': '' })).status, 403);
  assert.equal((await ann.post('/api/dm', { user: ids.Bob }, { origin: 'https://evil.example' })).status, 403);
  const ws = new WebSocket(base.replace('http', 'ws') + '/live', { headers: { cookie: ann.cookie, origin: 'https://evil.example' } }); assert.match((await new Promise(r => ws.on('error', r))).message, /401/);
  assert.match(ann.set, /HttpOnly; SameSite=Strict/);
  const page = await nobody.get('/'); assert.match(page.head.get('content-security-policy'), /script-src 'self' 'wasm-unsafe-eval';/); assert.doesNotMatch(page.text, /\{\{/);
});
test('chat: send, reply, react, edit, delete, unread', async () => {
  const { message: m } = await ann.post(`/api/channels/${text}/messages`, { text: ' <b>hi</b> @Bob ' });
  assert.equal(m.text, '<b>hi</b> @Bob'); await bob.wait(x => x.t === 'message' && x.message.id === m.id);
  const { message: r } = await bob.post(`/api/channels/${text}/messages`, { text: 'yo', reply: m.id }); assert.equal(r.reply.user, ids.Ann);
  assert.equal((await bob.post(`/api/messages/${m.id}/react`, { emoji: '🐶' })).status, 200);
  assert.deepEqual((await ann.wait(x => x.t === 'changed')).message.reactions, { '🐶': [ids.Bob] });
  assert.equal((await bob.post(`/api/messages/${m.id}/react`, { emoji: '<b>' })).status, 400);
  assert.equal((await bob.call('PATCH', `/api/messages/${m.id}`, { text: 'mine now' })).status, 403);
  assert.equal((await bob.call('DELETE', `/api/messages/${m.id}`)).status, 403);
  assert.equal((await ann.call('PATCH', `/api/messages/${m.id}`, { text: 'hello' })).status, 200);
  const ready = async p => { p.ws.close(); await rest(50); return p.live(); };
  assert.equal((await ready(owner)).unread[text], 2); owner.say({ t: 'read', channel: text, last: r.id }); await rest();
  assert.equal((await ready(owner)).unread[text], undefined);
  assert.equal((await owner.call('DELETE', `/api/messages/${m.id}`)).status, 200, 'an admin can');
  assert.equal((await ann.get(`/api/channels/${text}/messages`)).messages.find(x => x.id === r.id).reply.id, 0);
});
test('a phone or a computer, whichever was used last, and a phone put away counts as left', async () => {
  const phone = new Person(); phone.cookie = bob.cookie; phone.live = function () { this.got = []; this.ws = new WebSocket(base.replace('http', 'ws') + '/live?on=phone', { headers: { cookie: this.cookie } }); this.ws.on('message', d => this.got.push(JSON.parse(d))); return this.wait(m => m.t === 'ready'); };
  const now = f => ann.wait(m => m.t === 'online' && f(m), 4000), B = ids.Bob, on = (p, i) => m => m.online.includes(B) && m.phones.includes(B) === p && m.idle.includes(B) === i; ann.got.length = 0;
  await phone.live(); phone.say({ t: 'visible', on: true }); await now(on(true, false)); ann.got.length = 0; bob.say({ t: 'here' }); await now(on(false, false)); ann.got.length = 0; phone.say({ t: 'here' }); await now(on(true, false));
  ann.got.length = 0; bob.say({ t: 'idle', on: true }); phone.say({ t: 'visible', on: false }); await rest(300); assert.ok(!ann.got.some(m => m.t === 'online' && m.idle.includes(B)), 'not at once'); await now(m => m.idle.includes(B));
  ann.got.length = 0; phone.say({ t: 'visible', on: true }); await now(on(true, false)); ann.got.length = 0; phone.ws.close(); await now(on(false, true)); ann.got.length = 0; bob.say({ t: 'idle', on: false }); await now(on(false, false));
});
test('orange only when every device somebody is here with lies untouched', async () => {
  const two = new Person(); two.cookie = bob.cookie; await two.live(); const seen = on => ann.wait(m => m.t === 'online' && m.idle.includes(ids.Bob) === on); ann.got.length = 0;
  bob.say({ t: 'idle', on: true }); await rest(); assert.ok(!ann.got.some(m => m.t === 'online'), 'the other one is in use');
  two.say({ t: 'idle', on: true }); await seen(true); ann.got.length = 0; bob.say({ t: 'idle', on: false }); await seen(false);
  bob.say({ t: 'idle', on: true }); await seen(true); ann.got.length = 0; two.ws.close(); await rest(); bob.say({ t: 'idle', on: false }); const m = await seen(false); assert.ok(m.online.includes(ids.Bob));
});
test('every device somebody is here with, and how each is doing', async () => {
  const pc = new Person(), cell = new Person(), ua = { Windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Electron/40.0', Android: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/140 Mobile Safari/537.36' };
  const join = async (p, agent, q = '') => { assert.equal((await p.post('/api/login', { name: 'Bob', password: 'long enough 3' })).status, 200); p.got = []; p.ws = new WebSocket(base.replace('http', 'ws') + '/live' + q, { headers: { cookie: p.cookie, 'user-agent': agent } }); p.ws.on('message', d => p.got.push(JSON.parse(d))); await p.wait(m => m.t === 'ready'); };
  const see = (name, f) => ann.wait(m => m.t === 'online' && m.devices[ids.Bob]?.some(d => d.name === name && f(d)), 4000);
  ann.got.length = 0; await join(pc, ua.Windows); await join(cell, ua.Android, '?on=phone'); cell.say({ t: 'visible', on: true });
  await see('Windows PC', d => d.app && !d.phone && d.state === 'active'); await see('Android phone', d => !d.app && d.phone && d.state === 'active');
  ann.got.length = 0; pc.say({ t: 'idle', on: true }); const m = await see('Windows PC', d => d.state === 'away');
  assert.equal(m.devices[ids.Bob].find(d => d.name === 'Android phone').state, 'active', 'each has its own'); assert.ok(!m.idle.includes(ids.Bob));
  ann.got.length = 0; cell.say({ t: 'visible', on: false }); await see('Android phone', d => d.state === 'behind'); await see('Android phone', d => d.state === 'away');
  ann.got.length = 0; pc.say({ t: 'voice', channel: voice }); await see('Windows PC', d => d.call); ann.got.length = 0; pc.say({ t: 'voice', channel: null }); await see('Windows PC', d => !d.call);
  const { id: dm } = await pc.post('/api/dm', { user: ids.Rex }); ann.got.length = 0; pc.say({ t: 'voice', channel: dm }); await rest(300);
  assert.ok(!ann.got.some(m => m.t === 'online' && m.devices[ids.Bob].some(d => d.call)), 'a private call stays private'); pc.say({ t: 'voice', channel: null });
  assert.ok(!JSON.stringify(m.devices).includes('session'));
  ann.got.length = 0; pc.ws.close(); cell.ws.close(); await ann.wait(m => m.t === 'online' && !m.devices[ids.Bob]?.some(d => d.name !== 'Computer'), 4000);
});
test('search, history and GIFs', async () => {
  const say = (p, t, c = text, more = {}) => p.post(`/api/channels/${c}/messages`, { text: t, ...more }), find = (p, q, more = '') => p.get('/api/search?q=' + encodeURIComponent(q) + more), texts = r => r.messages.map(m => m.text);
  const { message: a } = await say(ann, 'The ÉCLAIR van is 100% late_again'); await say(bob, 'an éclair for me'); await say(owner, 'chatting in the call', voice);
  assert.deepEqual(texts(await find(owner, 'éclair')), ['an éclair for me', a.text]); assert.deepEqual(texts(await find(owner, 'VAN éclair')), [a.text]); assert.deepEqual(texts(await find(owner, 'éclair from:bob')), ['an éclair for me']);
  assert.deepEqual(texts(await find(owner, '100%')), [a.text]); assert.equal((await find(owner, 'e_a')).messages.length, 1); assert.equal((await find(owner, 'e%a')).messages.length, 0); assert.equal((await find(owner, "' OR 1=1 --")).messages.length, 0);
  assert.equal((await find(owner, 'chatting', '&channel=' + text)).messages.length, 0); assert.equal((await find(owner, 'chatting', '&channel=' + voice)).messages.length, 1); assert.equal((await find(owner, ' ')).status, 400); assert.equal((await nobody.get('/api/search?q=van')).status, 401);
  const { id: dm } = await ann.post('/api/dm', { user: ids.Bob }); await say(ann, 'secret eclipse', dm); assert.equal((await find(bob, 'eclipse')).messages.length, 1); assert.equal((await find(owner, 'eclipse')).messages.length, 0, 'private stays private'); assert.equal((await find(owner, 'eclipse', '&channel=' + dm)).status, 404);
  const gif = { url: 'https://static.klipy.com/ii/a/b/cat.gif', w: 300, h: 200, title: 'Cat falls off a piano' }, { message: g } = await say(bob, '', text, { gif }); assert.deepEqual(g.gif, gif); assert.equal((await find(owner, 'piano')).messages[0].id, g.id);
  for (const url of ['http://static.klipy.com/a.gif', 'https://evil.example/a.gif', 'https://static.klipy.com.evil.example/a', 'https://static.klipy.com:99/a', 'javascript:alert(1)', 7]) assert.equal((await say(bob, 'x', text, { gif: { ...gif, url } })).status, 400, String(url));
  const around = await owner.get(`/api/channels/${text}/messages?around=${a.id}`); assert.ok(around.messages.some(m => m.id === a.id)); assert.equal(around.later, false); assert.ok((await owner.get(`/api/channels/${text}/messages?after=${a.id}`)).messages.every(m => m.id > a.id));
  assert.equal((await ann.call('PATCH', '/api/place', { gifKey: 'abcdefghijk' })).status, 403); assert.equal((await owner.call('PATCH', '/api/place', { gifKey: '<script>' })).status, 400); await owner.call('PATCH', '/api/place', { gifKey: 'abcdefghijk' }); assert.equal((await bob.wait(x => x.t === 'gifs')).key, 'abcdefghijk');
});
test('the newest Windows and Android apps are offered', async () => {
  const file = (v, more = {}) => ({ tag_name: 'windows-v' + v, draft: false, prerelease: true, assets: [{ name: `Shittalk-Setup-${v}.exe`, state: 'uploaded', size: 5, browser_download_url: `https://github.com/jezzabronz/shittalk/releases/download/windows-v${v}/Shittalk-Setup-${v}.exe` }], ...more }); let asked = 0;
  const evil = file('0.99.0'); evil.assets[0].browser_download_url = 'https://evil.example/a.exe';
  const droid = (v, name = `Shittalk-${v}.apk`) => ({ tag_name: 'android-v' + v, draft: false, assets: [{ name, state: 'uploaded', size: 6, browser_download_url: `https://github.com/jezzabronz/shittalk/releases/download/android-v${v}/${name}` }] });
  const hub = http.createServer((q, r) => { asked++; r.end(JSON.stringify([droid('0.1.0'), droid('0.2.0'), droid('0.3.0', 'notes.txt'), file('0.9.0'), file('0.10.0'), file('0.2.0'), file('0.11.0', { draft: true }), file('0.12.0', { assets: [] }), { ...file('9.0.0'), tag_name: 'v9.0.0' }, evil])); }); await new Promise(ok => hub.listen(18119, '127.0.0.1', ok));
  try { const all = await Promise.all([ann, bob, owner].map(p => p.get('/api/windows-app'))); for (const w of all) assert.equal(w.version, '0.10.0'); assert.match(all[0].url, /0\.10\.0\.exe$/); const a = await ann.get('/api/android-app'); assert.equal(a.version, '0.2.0'); assert.match(a.url, /android-v0\.2\.0\/Shittalk-0\.2\.0\.apk$/); assert.equal(asked, 1); for (const u of ['/api/windows-app', '/api/android-app']) assert.equal((await nobody.get(u)).status, 200, 'also with only an invite link'); } finally { hub.close(); }
});
test('synth notes reach only the others in the call, tidied up', async () => {
  for (const p of [ann, bob, owner]) { if (!p.ws || p.ws.readyState !== 1) await p.live(); p.say({ t: 'voice', channel: p === owner ? null : voice }); } await rest(); for (const p of [ann, bob, owner]) p.got.length = 0;
  ann.say({ t: 'note', on: true, n: [60, 60, 200, -1, 'x', 64.5, 67], v: 9, at: 5, first: 'soon', s: { k: 99, arp: 7, rate: 3, tone: 'high', echo: .25, evil: '<b>' } });
  const m = await bob.wait(x => x.t === 'note'); assert.deepEqual(m.n, [60, 67]); assert.equal(m.v, 1); assert.equal(m.user, ids.Ann); assert.ok(m.at > 1e12 && m.first > 1e12); assert.deepEqual(m.s, { k: 0, arp: 0, rate: 8, tone: 0, attack: 0, release: 0, echo: .25, space: 0 });
  owner.say({ t: 'note', on: true, n: [50], v: 1 }); ann.say({ t: 'note', on: true, n: 'all' }); await rest(); assert.equal(bob.got.filter(x => x.t === 'note').length, 1); assert.equal(owner.got.filter(x => x.t === 'note').length, 0); assert.equal(ann.got.filter(x => x.t === 'note').length, 0);
  for (let i = 0; i < 900; i++) ann.say({ t: 'note', on: true, n: [60], v: 1 }); ann.say({ t: 'note', on: false, n: [60] }); await rest(300); assert.ok(bob.got.filter(x => x.t === 'note' && x.on).length <= 801); assert.ok(bob.got.some(x => x.t === 'note' && !x.on), 'letting go still gets through');
});
test('online sounds: searched by the server, played from their own address', async () => {
  const url = n => `https://cdn.freesound.org/previews/414/${n}_6938106-hq.mp3`; let last, asked = 0;
  const hub = http.createServer((q, r) => { asked++; last = q; if (q.headers.authorization !== 'Token goodkey') { r.writeHead(401); return r.end('{}'); } r.end(JSON.stringify({ next: 'x', results: [{ id: 1, name: 'Air_Horn.wav', username: 'Zed', license: 'http://creativecommons.org/publicdomain/zero/1.0/', duration: 1.6, previews: { 'preview-hq-mp3': url(1) }, url: 'https://freesound.org/s/1/' }, { id: 2, name: 'evil', username: 'x', license: '', duration: 1, previews: { 'preview-hq-mp3': 'https://evil.example/a.mp3' }, url: 'javascript:1' }] })); }); await new Promise(ok => hub.listen(18118, '127.0.0.1', ok));
  try {
    assert.equal((await ann.get('/api/web-sounds?q=horn')).status, 400); assert.equal((await ann.call('PATCH', '/api/place', { soundKey: 'goodkey' })).status, 403); assert.equal((await owner.call('PATCH', '/api/place', { soundKey: 'badkey' })).status, 400); assert.equal((await owner.call('PATCH', '/api/place', { soundKey: 'goodkey' })).status, 200);
    const told = await bob.wait(x => x.t === 'web'); assert.deepEqual(told, { t: 'web', on: true }, 'the key itself stays secret');
    const r = await ann.get('/api/web-sounds?q=air'); assert.deepEqual(r.sounds, [{ name: 'Air Horn', url: url(1), by: 'Zed', licence: 'CC0', page: 'https://freesound.org/s/1/', long: 1.6 }]); assert.equal(r.more, true); const n = asked; await bob.get('/api/web-sounds?q=AIR'); assert.equal(asked, n, 'remembered for a while'); assert.equal((await nobody.get('/api/web-sounds?q=air')).status, 401);
    assert.equal((await ann.post('/api/web-sounds', { url: 'https://evil.example/a.mp3', name: 'x' })).status, 400); assert.equal((await ann.post('/api/web-sounds', { url: url(1), name: 'Horn', credit: 'by Zed' })).status, 200); assert.equal((await bob.post('/api/web-sounds', { url: url(1), name: 'Horn' })).status, 409);
    const s = (await bob.wait(x => x.t === 'sounds' && x.sounds.some(y => y.url))).sounds.find(y => y.url); assert.ok(s.id < 0); assert.equal(s.url, url(1));
    for (const p of [ann, bob]) p.say({ t: 'voice', channel: voice, rec: p === ann }); await bob.wait(x => x.t === 'voice' && x.voices.some(v => v.user === ids.Ann && v.rec)); bob.got.length = 0; ann.say({ t: 'honk', sound: s.id }); assert.equal((await bob.wait(x => x.t === 'honk')).sound, s.id);
    bob.got.length = 0; ann.say({ t: 'honk', web: { url: 'https://evil.example/a.mp3', name: 'x' } }); ann.say({ t: 'honk', web: { url: url(5), name: 'Boing' } }); assert.deepEqual((await bob.wait(x => x.t === 'honk')).web, { url: url(5), name: 'Boing' }); assert.equal(bob.got.filter(x => x.t === 'honk').length, 1);
    assert.equal((await bob.call('DELETE', '/api/sounds/' + s.id)).status, 403); assert.equal((await ann.call('DELETE', '/api/sounds/' + s.id)).status, 200); assert.equal((await ann.call('DELETE', '/api/sounds/' + s.id)).status, 404);
  } finally { hub.close(); }
});
test('mixing deck: shared, in step, and only for people in the call', async () => {
  for (const p of [ann, bob]) p.say({ t: 'voice', channel: voice }); await rest(); const up = async p => (await p.call('POST', '/api/files?name=a.wav', new Uint8Array(500), { 'content-type': 'audio/wav' })).id, peaks = 'a'.repeat(300), add = async (p, o = {}) => p.post(`/api/channels/${voice}/tracks`, { file: await up(p), name: 'Song', long: 200, bpm: 120, first: .1, peaks, ...o });
  assert.equal((await add(owner)).status, 400, 'not in the call'); assert.equal((await add(ann, { long: 900 })).status, 400); assert.equal((await add(ann, { peaks: '<b>' })).status, 400); assert.equal((await add(ann)).status, 200); assert.equal((await add(bob, { name: 'Tune', bpm: 100, first: .3 })).status, 200);
  const { tracks } = await ann.wait(x => x.t === 'crate' && x.tracks.length === 2), song = tracks.find(t => t.name === 'Song'), tune = tracks.find(t => t.name === 'Tune');
  const act = async (p, m) => { bob.got.length = 0; p.say({ t: 'mix', ...m }); return bob.wait(x => x.t === 'mix'); }, at = (d, t) => d.pos + (t - d.at) / 1000 * d.rate, phase = (d, t, when) => (((at(d, when) - t.first) * t.bpm / 60) % 1 + 1) % 1;
  await act(ann, { do: 'load', k: 'a', track: song.id }); await act(ann, { do: 'load', k: 'b', track: tune.id }); let m = await act(ann, { do: 'play', k: 'a' }); assert.ok(m.a.playing && m.a.at > Date.now() - 1000);
  await rest(); await act(bob, { do: 'play', k: 'b' }); m = await act(bob, { do: 'sync', k: 'b' }); assert.ok(Math.abs(m.b.rate - 1.2) < 1e-9); const T = m.b.at + 5000, gap = Math.abs(phase(m.a, song, T) - phase(m.b, tune, T)); assert.ok(Math.min(gap, 1 - gap) < 1e-6, 'beats line up: ' + gap);
  m = await act(ann, { do: 'rate', k: 'a', v: 1.1 }); assert.ok(Math.abs(m.b.rate * 100 - 132) < 1e-6, 'the synced deck follows'); { const T = m.b.at + 5000, g = Math.abs(phase(m.a, song, T) - phase(m.b, tune, T)); assert.ok(Math.min(g, 1 - g) < 1e-6); }
  m = await act(ann, { do: 'loop', k: 'a', v: 4 }); assert.ok(Math.abs(m.a.loop.to - m.a.loop.from - 2) < 1e-9); m = await act(ann, { do: 'fade', v: 9 }); assert.equal(m.x, 1); m = await act(ann, { do: 'set', k: 'a', what: 'pos', v: 5 }); assert.notEqual(m.a.pos, 5); m = await act(ann, { do: 'set', k: 'a', what: 'filter', v: -.02 }); assert.equal(m.a.filter, 0);
  assert.equal((await bob.call('DELETE', '/api/tracks/' + song.id)).status, 403); assert.equal((await ann.call('DELETE', '/api/tracks/' + song.id)).status, 400, 'still playing'); m = await act(ann, { do: 'pause', k: 'a' }); assert.equal(m.a.playing, false); assert.equal((await ann.call('DELETE', '/api/tracks/' + song.id)).status, 200); assert.equal((await ann.get('/files/' + song.file)).status, 404);
  const n = bob.got.length; owner.say({ t: 'mix', do: 'fade', v: 0 }); await rest(); assert.equal(bob.got.filter(x => x.t === 'mix' && x.x === 0).length, 0); await act(bob, { do: 'pause', k: 'b' });
  const spare = await owner.post('/api/channels', { name: 'spare', kind: 'voice' }), sid = spare.id ?? spare.channel?.id ?? (await ann.wait(x => x.t === 'channels' && x.channels.some(c => c.name === 'spare'))).channels.find(c => c.name === 'spare').id;
  ann.say({ t: 'voice', channel: sid }); await rest(); const file = await up(ann); assert.equal((await ann.post(`/api/channels/${sid}/tracks`, { file, name: 'Gone', long: 9, bpm: 0, first: 0, peaks })).status, 200); assert.equal((await ann.get('/files/' + file)).status, 200); assert.equal((await owner.call('DELETE', '/api/channels/' + sid)).status, 200); assert.equal((await ann.get('/files/' + file)).status, 404, 'music goes with its channel');
});
test('big files arrive in pieces, survive a lost answer, and stay within the limit', async () => {
  const whole = new Uint8Array(900_000).map((_, i) => i * 7 % 251), send = (p, q, a, b) => p.call('POST', '/api/files?' + q, whole.slice(a, b), { 'content-type': 'audio/wav' });
  let r = await send(ann, 'name=big.wav&total=900000', 0, 400_000); assert.equal(r.at, 400_000); const id = r.part; assert.equal((await ann.get('/files/' + id)).status, 404);
  assert.equal((await send(bob, `part=${id}&at=400000`, 400_000, 800_000)).status, 404, 'only for whoever started it');
  await send(ann, `part=${id}&at=400000`, 400_000, 800_000); r = await send(ann, `part=${id}&at=400000`, 400_000, 800_000); assert.deepEqual([r.part, r.at], [id, 800_000], 'a repeated piece is not added twice');
  assert.equal((await send(ann, `part=${id}&at=800000`, 0, 200_000)).status, 413, 'more than promised'); r = await send(ann, `part=${id}&at=800000`, 800_000, 900_000); assert.equal(r.id, id); assert.equal(r.size, 900_000);
  const got = new Uint8Array(fs.readFileSync(path.join(dir, 'files', id))); assert.deepEqual(got, whole); assert.equal((await send(ann, 'name=x&total=2000000', 0, 10)).status, 413);
});
test('every emoji can be used to react', async () => {
  const all = JSON.parse(fs.readFileSync(new URL('../public/emoji.json', import.meta.url))).flatMap(e => [e[0], ...(e[3] || [])]); assert.ok(all.length > 3000, String(all.length));
  const ok = e => e.length <= 16 && /\p{Extended_Pictographic}|\p{Regional_Indicator}|[0-9#*]\uFE0F?\u20E3/u.test(e) && !/[\p{L}<>&]/u.test(e.replace('ℹ', ''));   // the same rule as the server
  assert.deepEqual(all.filter(e => !ok(e)), []);
});
test('private chats stay private', async () => {
  const { id } = await ann.post('/api/dm', { user: ids.Bob });
  assert.equal((await bob.post('/api/dm', { user: ids.Ann })).id, id);
  const f = await ann.call('POST', '/api/files?name=secret.png', new Uint8Array(20).fill(1), { 'content-type': 'image/png' });
  assert.equal((await owner.get('/files/' + f.id)).status, 404, 'not sent yet');
  const { message: m } = await ann.post(`/api/channels/${id}/messages`, { text: 'psst', files: [f.id] });
  await bob.wait(x => x.message?.id === m.id); assert.equal((await bob.get('/files/' + f.id)).status, 200);
  for (const [w, u, b] of [['GET', `/api/channels/${id}/messages`], ['POST', `/api/channels/${id}/messages`, { text: 'x' }], ['POST', `/api/channels/${id}/call`, {}], ['POST', `/api/messages/${m.id}/react`, { emoji: '👀' }], ['DELETE', `/api/messages/${m.id}`], ['GET', '/files/' + f.id]]) assert.equal((await owner.call(w, u, b)).status, 404, w + u);
  ann.say({ t: 'typing', channel: id }); ann.say({ t: 'voice', channel: id }); await bob.wait(x => x.t === 'ring'); await rest();
  assert.ok(!owner.got.some(x => x.message?.id === m.id || x.t === 'ring' || x.t === 'typing' && x.channel === id || x.t === 'voice' && x.voices.some(v => v.channel === id)));
  owner.say({ t: 'voice', channel: id }); await rest(); assert.ok(!bob.got.some(x => x.t === 'voice' && x.voices.some(v => v.user === ids.Rex)));
  ann.say({ t: 'voice', channel: null });
});
test('people can rename themselves, and sign in with the new name', async () => {
  const change = name => bob.call('PATCH', '/api/me', { name });
  assert.equal((await change('ANN')).status, 409); assert.equal((await change('everyone')).status, 409); assert.equal((await change('two words')).status, 400); assert.equal((await change('x')).status, 400);
  ann.got.length = 0; assert.equal((await change('Robert')).status, 200); await ann.wait(m => m.t === 'users' && m.users.some(u => u.id === ids.Bob && u.name === 'Robert'));
  const again = new Person(); assert.equal((await again.post('/api/login', { name: 'Bob', password: 'long enough 3' })).status, 401); assert.equal((await again.post('/api/login', { name: 'robert', password: 'long enough 3' })).status, 200);
  assert.equal((await change('bob')).status, 200, 'another way to write it is fine'); assert.equal((await change('Bob')).status, 200);
});
test('files: type, size, ranges and clean-up', async () => {
  const put = (n, type, body = new Uint8Array(100).fill(7)) => bob.call('POST', `/api/files?name=${encodeURIComponent(n)}`, body, { 'content-type': type });
  const html = await put('../../x.html', 'text/html'); await bob.post(`/api/channels/${text}/messages`, { text: '', files: [html.id] });
  const got = await ann.get('/files/' + html.id); assert.equal(got.head.get('content-type'), 'application/octet-stream'); assert.match(got.head.get('content-disposition'), /^attachment/); assert.match(got.head.get('content-security-policy'), /sandbox/);
  assert.equal((await put('a.svg', 'image/svg+xml')).type, 'application/octet-stream');
  assert.equal((await put('big', 'image/png', new Uint8Array(1048577))).status, 413); assert.equal((await put('none', 'image/png', new Uint8Array(0))).status, 400);
  const part = await ann.get('/files/' + html.id, { range: 'bytes=10-19' }); assert.equal(part.status, 206); assert.equal(part.head.get('content-range'), 'bytes 10-19/100'); assert.equal(part.text.length, 10);
  assert.equal((await ann.get('/files/' + html.id, { range: 'bytes=200-' })).status, 416);
  assert.equal((await ann.post(`/api/channels/${text}/messages`, { text: 'mine?', files: [html.id] })).status, 400, 'not her file');
  const m = (await bob.get(`/api/channels/${text}/messages`)).messages.at(-1); await bob.call('DELETE', `/api/messages/${m.id}`); await rest(50);
  assert.equal((await ann.get('/files/' + html.id)).status, 404); assert.ok(!fs.existsSync(path.join(dir, 'files', html.id)));
});
test('members can\'t do admin things, and admins can\'t touch the owner', async () => {
  for (const [w, u, b] of [['GET', '/api/invites'], ['POST', '/api/invites', {}], ['POST', '/api/channels', { name: 'x' }], ['DELETE', `/api/channels/${text}`], ['PATCH', '/api/place', { name: 'x' }], ['POST', `/api/users/${ids.Bob}/ban`, {}], ['POST', `/api/users/${ids.Ann}/role`, { role: 'admin' }]]) assert.equal((await ann.call(w, u, b)).status, 403, u);
  await owner.post(`/api/users/${ids.Ann}/role`, { role: 'admin' });
  assert.equal((await ann.post('/api/channels', { name: 'walks', kind: 'text' })).status, 200);
  assert.ok((await ann.post('/api/invites', { uses: 1, days: 1 })).code, 'a new admin can invite');
  for (const what of ['ban', 'kick', 'reset', 'role']) assert.equal((await ann.post(`/api/users/${ids.Rex}/${what}`)).status, 403, what);
  assert.equal((await ann.post(`/api/users/${ids.Bob}/role`, { role: 'admin' })).status, 403);
});
test('calls: only for voice channels, one per person, with sounds', async () => {
  assert.equal((await ann.post(`/api/channels/${text}/call`)).status, 400);
  const { token } = await ann.post(`/api/channels/${voice}/call`), c = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
  assert.deepEqual([c.sub, c.video.room, c.video.roomJoin, c.video.roomAdmin], [String(ids.Ann), 'ch-' + voice, true, undefined]);
  const ann2 = new Person(); ann2.cookie = ann.cookie; const { sounds } = await ann2.live();
  ann.say({ t: 'voice', channel: voice }); bob.say({ t: 'voice', channel: voice, muted: true }); await owner.wait(x => x.t === 'voice' && x.voices.filter(v => v.channel === voice).length === 2);
  ann2.say({ t: 'voice', channel: voice }); await ann.wait(x => x.t === 'moved');
  ann2.say({ t: 'honk', sound: sounds[0].id }); await bob.wait(x => x.t === 'honk' && x.user === ids.Ann); assert.ok(!owner.got.some(x => x.t === 'honk'), 'not in the call');
  for (let i = 0; i < 12; i++) ann2.say({ t: 'honk', sound: sounds[0].id }); await ann2.wait(x => x.t === 'error');
  ann2.ws.close(); await owner.wait(x => x.t === 'voice' && x.voices.length === 1);
});
test('loops: on the beat, only for the call, and gone after everyone leaves', async () => {
  const wav = (p, n = 1000) => p.call('POST', '/api/files?name=a.wav', new Uint8Array(n).fill(3), { 'content-type': 'audio/wav' });
  const last = (p, ok = () => true) => p.got.filter(x => x.t === 'loop' && ok(x)).at(-1);
  for (const p of [ann, bob, owner]) { p.ws.close(); await rest(30); await p.live(); }
  const f = await wav(ann), body = { file: f.id, name: 'Boots', bars: 2, bpm: 120 };
  assert.equal((await ann.post(`/api/channels/${voice}/pads`, body)).status, 400, 'not in the call');
  ann.say({ t: 'voice', channel: voice }); bob.say({ t: 'voice', channel: voice }); await bob.wait(x => x.t === 'loop'); await ann.wait(x => x.t === 'loop');
  ann.say({ t: 'tempo', bpm: 120 }); await bob.wait(x => x.t === 'loop' && x.bpm === 120);
  for (const bad of [{ bars: 3 }, { bpm: 500 }, { name: '' }]) assert.equal((await ann.post(`/api/channels/${voice}/pads`, { ...body, ...bad })).status, 400);
  assert.equal((await ann.post(`/api/channels/${voice}/pads`, body)).status, 200);
  const a = await bob.wait(x => x.t === 'loop' && x.pads.length === 1), p = a.pads[0]; assert.ok(p.live); assert.equal(p.at, a.start, 'the first pad starts the beat');
  assert.equal((await bob.get('/files/' + f.id)).status, 200);
  await ann.post(`/api/channels/${voice}/pads`, { ...body, file: (await wav(ann)).id, name: 'Cats', bars: 1 }); await rest();
  const b = last(bob), q = b.pads[1]; assert.equal(b.start, a.start); const off = (q.at - b.start) / 2000; assert.ok(Math.abs(off - Math.round(off)) < 1e-6 && off >= 1, 'the second waits for a bar');
  ann.got.length = 0; bob.say({ t: 'tempo', bpm: 90 }); const c = await ann.wait(x => x.t === 'loop' && x.bpm === 90); assert.equal(c.bpm, 90); const at = c.pads[0].at, bar = 240000 / 90; assert.equal(c.pads[1].at, at);
  assert.ok(Math.abs((at - b.start) / 2000 - (at - c.start) / bar) < 1e-3, 'still the same bar after a change of speed');
  bob.say({ t: 'pad', id: p.id, live: false }); bob.say({ t: 'volume', id: p.id, volume: 9 }); bob.say({ t: 'tempo', bpm: 9999 }); await rest();
  assert.equal(last(ann).pads[0].live, false); assert.equal(last(ann).pads[0].volume, 1); assert.equal(last(ann).bpm, 90);
  owner.say({ t: 'pad', id: p.id, live: true }); await rest(); assert.equal(last(ann).pads[0].live, false, 'not in the call'); assert.ok(!last(owner));
  const before = bob.got.length; bob.say({ t: 'clock', sent: 5 }); assert.equal((await bob.wait(x => x.t === 'clock')).sent, 5); assert.ok(before);
  await ann.post(`/api/channels/${voice}/pads`, { ...body, file: (await wav(ann)).id, name: 'Burp', bars: 0 }); await rest(); const s = last(bob).pads[2]; assert.equal(s.live, false);
  bob.say({ t: 'pad', id: s.id }); const hit = await ann.wait(x => x.t === 'hit'); assert.equal(hit.id, s.id);
  assert.equal((await ann.post(`/api/pads/${s.id}/keep`, { name: 'Burp' })).status, 200); const kept = (await bob.wait(x => x.t === 'sounds' && x.sounds.some(y => y.name === 'Burp'))).sounds.find(y => y.name === 'Burp');
  assert.equal((await bob.call('DELETE', `/api/pads/${s.id}`)).status, 403, 'not his');
  assert.equal((await ann.call('DELETE', `/api/pads/${s.id}`)).status, 200); assert.equal((await bob.get('/files/' + kept.file)).status, 200, 'the kept copy stays');
  for (let i = 0; i < 6; i++) assert.equal((await ann.post(`/api/channels/${voice}/pads`, { ...body, file: (await wav(ann)).id })).status, 200);
  assert.equal((await ann.post(`/api/channels/${voice}/pads`, { ...body, file: (await wav(ann)).id })).status, 400, 'full');
  bob.say({ t: 'quiet' }); await rest(); assert.ok(last(ann).pads.every(x => !x.live));
  const { id: dm } = await ann.post('/api/dm', { user: ids.Bob }); ann.say({ t: 'voice', channel: dm }); await ann.wait(x => x.t === 'loop' && x.channel === dm); const g = await wav(ann);
  assert.equal((await ann.post(`/api/channels/${dm}/pads`, { ...body, file: g.id })).status, 200); assert.equal((await bob.get('/files/' + g.id)).status, 200); assert.equal((await owner.get('/files/' + g.id)).status, 404, 'private');
  ann.say({ t: 'voice', channel: null }); bob.say({ t: 'voice', channel: null }); await rest(2600);
  assert.equal((await bob.get('/files/' + f.id)).status, 404, 'cleared'); assert.ok(!fs.existsSync(path.join(dir, 'files', f.id)));
});
test('people get colours that are easy to tell apart', async () => {
  const hues = (await owner.wait(x => x.t === 'ready')).users.map(u => u.hue);
  for (const a of hues) for (const b of hues) if (a !== b) assert.ok(Math.min(Math.abs(a - b), 360 - Math.abs(a - b)) > 60, hues.join()); assert.equal(new Set(hues).size, 3);
});
test('groups: private chats of more than two', async () => {
  for (const p of [ann, bob, owner]) { p.ws.close(); await rest(30); await p.live(); }
  assert.equal((await ann.post('/api/groups', { users: [ids.Bob] })).status, 400, 'two people already have a chat');
  const { code } = await owner.post('/api/invites', { uses: 1, days: 1 }), cat = new Person(); await cat.post('/api/join', { code, name: 'Cat', password: 'long enough 4' }); const catId = (await cat.live()).me.id;
  const { id } = await ann.post('/api/groups', { users: [ids.Bob, catId, ids.Bob], name: 'Crew' }); assert.ok(id);
  const c = (await bob.wait(m => m.t === 'channels' && m.channels.some(c => c.id === id))).channels.find(c => c.id === id); assert.deepEqual([c.kind, c.group, c.name, c.with], ['dm', true, 'Crew', [ids.Ann, ids.Bob, catId]]);
  const f = await ann.call('POST', '/api/files?name=g.png', new Uint8Array(20).fill(1), { 'content-type': 'image/png' }), { message: m } = await ann.post(`/api/channels/${id}/messages`, { text: 'groupsecret', files: [f.id] });
  await bob.wait(x => x.message?.id === m.id); await cat.wait(x => x.message?.id === m.id); assert.equal((await cat.get('/files/' + f.id)).status, 200);
  for (const [w, u, b] of [['GET', `/api/channels/${id}/messages`], ['POST', `/api/channels/${id}/messages`, { text: 'x' }], ['POST', `/api/channels/${id}/call`, {}], ['DELETE', `/api/messages/${m.id}`], ['GET', '/files/' + f.id], ['PATCH', '/api/groups/' + id, { name: 'x' }], ['POST', `/api/groups/${id}/people`, { users: [ids.Rex] }], ['DELETE', '/api/groups/' + id], ['DELETE', '/api/channels/' + id]]) assert.equal((await owner.call(w, u, b)).status, 404, 'even the owner of the place: ' + w + u);
  assert.equal((await owner.get('/api/search?q=groupsecret')).messages.length, 0); assert.equal((await cat.get('/api/search?q=groupsecret')).messages.length, 1);
  ann.say({ t: 'voice', channel: id }); await bob.wait(x => x.t === 'ring' && x.channel === id); await cat.wait(x => x.t === 'ring' && x.channel === id); await rest();
  assert.ok(!owner.got.some(x => x.message?.id === m.id || x.t === 'ring' || x.t === 'channels' && x.channels.some(c => c.id === id) || x.t === 'voice' && x.voices.some(v => v.channel === id)));
  assert.equal((await bob.call('PATCH', '/api/groups/' + id, { name: '' })).status, 200);
  assert.equal((await bob.post(`/api/groups/${id}/people`, { users: [ids.Rex] })).status, 200); await owner.wait(x => x.t === 'channels' && x.channels.some(c => c.id === id));
  owner.ws.close(); const r = await owner.live(); assert.ok(!r.unread[id], 'what was said before is not news'); assert.equal((await owner.get(`/api/channels/${id}/messages`)).messages.filter(m => !m.note).length, 1);
  ann.got.length = 0; assert.equal((await ann.call('DELETE', '/api/groups/' + id)).status, 200); await ann.wait(x => x.t === 'moved'); assert.equal((await ann.get(`/api/channels/${id}/messages`)).status, 404); assert.equal((await ann.get('/files/' + f.id)).status, 404);
  for (const p of [bob, cat, owner]) assert.equal((await p.call('DELETE', '/api/groups/' + id)).status, 200);
  await rest(50); assert.ok(!fs.existsSync(path.join(dir, 'files', f.id)), 'the last one out takes it all along');
  const { message: dmMsg } = await ann.post(`/api/channels/${(await ann.post('/api/dm', { user: ids.Bob })).id}/messages`, { text: 'still works' }); assert.ok(dmMsg.id);
  await owner.post(`/api/users/${catId}/ban`); cat.ws.close();
});
test('notifications only go to real push services', async () => {
  const keys = { p256dh: 'x', auth: 'y' };
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://10.1.1.1/x', 'https://fcm.googleapis.com.evil.example/x', 'https://fcm.googleapis.com:99/x', 'nope']) assert.equal((await bob.post('/api/push', { endpoint, keys })).status, 400, endpoint);
  assert.equal((await bob.post('/api/push', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys })).status, 200);
});
test('new password link, kick and ban', async () => {
  const { code: c } = await owner.post(`/api/users/${ids.Bob}/reset`); assert.equal((await nobody.get('/api/invite/' + c)).reset, 'Bob');
  assert.ok(!(await owner.get('/api/invites')).invites.some(i => i.code === c));
  const bob2 = new Person(); assert.equal((await bob2.post('/api/join', { code: c, password: 'brand new pass' })).status, 200); await rest();
  assert.equal((await bob.get('/api/hello')).status, 401, 'old sessions end'); assert.equal(bob.closed, 4001);
  await bob2.live(); await owner.post(`/api/users/${ids.Bob}/kick`); await rest(); assert.equal(bob2.closed, 4001); assert.equal((await bob2.get('/api/hello')).status, 401);
  assert.equal((await bob2.post('/api/login', { name: 'bob', password: 'brand new pass' })).status, 200);
  await owner.post(`/api/users/${ids.Bob}/ban`); assert.equal((await bob2.get('/api/hello')).status, 401);
  assert.equal((await bob2.post('/api/login', { name: 'Bob', password: 'brand new pass' })).status, 403);
});
test('guessing passwords and flooding get stopped', async () => {
  let last; for (let i = 0; i < 9; i++) last = await nobody.post('/api/login', { name: 'Rex', password: 'wrong' + i }); assert.equal(last.status, 429);
  const all = await Promise.all(Array.from({ length: 16 }, () => ann.post(`/api/channels/${text}/messages`, { text: 'spam' }))); assert.ok(all.some(r => r.status === 429));
});
test('secrets are not readable by others, and nothing crashed', () => {
  assert.equal(fs.statSync(path.join(dir, 'shittalk.db')).mode & 0o77, 0); assert.equal(fs.statSync(path.join(dir, 'livekit', 'livekit.yaml')).mode & 0o77, 0);
  assert.doesNotMatch(out, /Error|at \w+ \(/, out); assert.equal(proc.exitCode, null);
});
