import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { begin, Person, until, rest } from './servers.js';

Object.assign(process.env, { SWEEP_MS: '100' });
let all, M, rex, ann, bob, ids, text = 1;
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(40)]);
const call = (p, m, u, b) => p.call(M, m, '/api' + u, b), post = (p, u, b = {}) => call(p, 'POST', u, b), get = (p, u) => call(p, 'GET', u);
const msg = async (p, t, more, c = text) => { for (;;) { const r = await post(p, `/channels/${c}/messages`, { text: t, ...more }); if (r.status === 429) await rest(500); else return r.message || r; } };   // there is a limit to how fast people can talk
const wait = (p, f) => until('it arrives', () => p.got.find(f));
const file = (p, type = 'image/png', body = png) => fetch(M.url + '/api/files?name=a.png', { method: 'POST', headers: { 'x-shittalk': '1', cookie: p.cookies.master, 'content-type': type }, body }).then(r => r.json()).then(r => r.id);

before(async () => {
  all = await begin(18330); ({ M, rex, ann } = all); bob = new Person();
  const { code } = await post(rex, '/invites', { uses: 1, days: 1 }); await post(bob, '/join', { code, name: 'Bob', password: 'long enough 3' });
  ids = Object.fromEntries((await bob.live(M)).users.map(u => [u.name, u.id]));
});
after(async () => { bob?.ws?.terminate(); await all?.end(); });

test('every picture and file of a chat', async () => {
  const { id } = await post(rex, '/channels', { name: 'album', kind: 'text' }); const { DatabaseSync } = await import('node:sqlite'), d = new DatabaseSync(path.join(M.dir, 'shittalk.db')); d.exec('PRAGMA busy_timeout = 3000');   // straight into the database, because there is a limit to how many files people can send
  for (let i = 0; i < 7; i++) { const m = await msg(rex, 'pictures', {}, id); for (let k = 0; k < 10; k++) d.prepare("INSERT INTO files (id, user, name, type, size, at, message, used) VALUES (?, ?, 'a.png', 'image/png', 1, 1, ?, 'message')").run(`album-picture-${i}-${k}`, ids.Rex, m.id); } d.close();
  const doc = await file(ann, 'application/pdf'), m = await msg(ann, '', { files: [doc] }, id), list = (q, p = bob) => get(p, `/channels/${id}/files?${q}`), a = await list('kind=media'); assert.equal(a.files.length, 60); assert.equal(a.more, true);
  const b = await list('kind=media&before=' + a.files.at(-1).message); assert.equal(b.files.length, 10); assert.equal(b.more, false); assert.equal(new Set([...a.files, ...b.files].map(f => f.id)).size, 70, 'none twice, none missing');
  assert.deepEqual((await list('kind=files')).files.map(f => [f.id, f.message, f.user]), [[doc, m.id, ids.Ann]]); assert.equal((await list('kind=sound')).files.length, 0); assert.equal((await list('kind=toString')).status, 400);
  await call(rex, 'PATCH', '/channels/' + id, { private: true, people: [] }); assert.equal((await list('kind=media')).status, 404);
});
test('messages for later', async () => {
  const { id: dm } = await post(ann, '/dm', { user: ids.Bob }); await post(ann, `/channels/${dm}/expire`, { seconds: 0 }); const later = (p, b, c = dm) => post(p, `/channels/${c}/later`, b), mine = async p => (await p.live(M)).me.later;
  for (const b of [{ text: 'x', at: Date.now() - 1 }, { text: 'x', at: Date.now() + 400 * 864e5 }, { text: 'x' }, { text: '', at: Date.now() + 9e5 }]) assert.equal((await later(ann, b)).status, 400);
  const f = await file(ann), { id } = await later(ann, { text: 'good morning', files: [f], at: Date.now() + 9e5 }); assert.equal((await ann.call(M, 'GET', '/files/' + f)).status, 200); assert.equal((await bob.call(M, 'GET', '/files/' + f)).status, 404, 'not before it is sent');
  assert.equal((await mine(ann))[0].files[0].id, f); assert.equal((await mine(bob)).length, 0); for (const [w, u, b] of [['PATCH', '', { text: 'mine now' }], ['DELETE', ''], ['POST', '/now', {}]]) assert.equal((await call(bob, w, `/later/${id}${u}`, b)).status, 404);
  const { message: unseen } = await post(bob, `/channels/${dm}/messages`, { text: 'are you there' }); assert.ok(unseen); const before = (await ann.live(M)).unread[dm]; assert.ok(before > 0);
  bob.got.length = 0; await call(ann, 'PATCH', '/later/' + id, { at: Date.now() + 400 }); const got = (await wait(bob, x => x.message?.text === 'good morning')).message; assert.equal(got.files[0].id, f); assert.equal((await bob.call(M, 'GET', '/files/' + f)).status, 200);
  assert.equal((await mine(ann)).length, 0); assert.equal((await ann.live(M)).unread[dm], before, 'what she hasn\'t seen stays unread'); await rest(300); assert.equal(M.peek("SELECT 1 FROM messages WHERE text = 'good morning'").length, 1, 'once');
  await later(ann, { text: 'never', at: Date.now() + 300 }); await post(bob, '/blocks', { user: ids.Ann, on: true }); await wait(ann, x => x.t === 'late'); const [stuck] = await mine(ann); assert.match(stuck.problem, /delivered/); assert.equal((await post(ann, `/later/${stuck.id}/now`)).status, 400);
  await post(bob, '/blocks', { user: ids.Ann, on: false }); assert.equal((await post(ann, `/later/${stuck.id}/now`)).status, 200); assert.equal((await mine(ann)).length, 0);
  const g = await file(ann), z = await later(ann, { text: '', files: [g], at: Date.now() + 9e5 }); await call(ann, 'DELETE', '/later/' + z.id); await rest(50); assert.ok(!fs.existsSync(path.join(M.dir, 'files', g)), 'its file goes too');
  await later(bob, { text: 'nobody', at: Date.now() + 9e5 }, text); assert.match((await ann.call(M, 'GET', '/api/channels/' + text + '/messages')).data.toString(), /^(?!.*nobody)/);
});
test('how a chat looks, for one or for all', async () => {
  const { id: dm } = await post(ann, '/dm', { user: ids.Bob }), look = (p, l, everyone, c = dm) => post(p, `/channels/${c}/look`, { look: l, everyone }), pic = await file(ann), there = f => fs.existsSync(path.join(M.dir, 'files', f)), sees = async (p, f) => (await p.call(M, 'GET', '/files/' + f)).status;
  assert.equal((await look(ann, { hue: 215, pic, shade: 50, blur: 999, solid: 0, junk: 'x' })).status, 200); assert.deepEqual((await ann.live(M)).me.looks[dm], { hue: 215, pic, shade: 50, blur: 0, solid: 0 }); assert.equal(await sees(bob, pic), 404, 'hers alone'); assert.deepEqual((await bob.live(M)).me.looks, {});
  assert.equal((await look(ann, { hue: 215, pic }, true)).status, 200); assert.equal((await bob.live(M)).channels.find(c => c.id === dm).look.pic, pic); assert.equal(await sees(bob, pic), 200); assert.equal(await sees(rex, pic), 404, 'not for who isn\'t in it'); assert.ok(!(dm in (await ann.live(M)).me.looks));
  assert.equal((await look(bob, { pic, hue: 1 })).status, 200, 'the same picture, for himself'); await look(ann, null, true); await rest(50); assert.ok(there(pic), 'he still uses it'); await look(bob, null); await rest(50); assert.ok(!there(pic));
  assert.equal((await look(bob, { hue: 5 }, true, text)).status, 403); assert.equal((await look(bob, { pic: await file(bob, 'application/pdf') })).status, 400); assert.equal((await look(bob, { pic: await file(ann) })).status, 400, 'not somebody else\'s'); await look(bob, { back: 'url(x)', hue: 9999 }); assert.deepEqual((await bob.live(M)).me.looks[dm], {});
});
test('icons', async () => {
  const set = (p, what, b) => post(p, '/icons/' + what, b), f = await file(rex), { id } = await post(rex, '/channels', { name: 'hidden', kind: 'text', private: true, people: [] });
  assert.equal((await set(rex, 'c' + id, { file: f })).status, 200); assert.equal((await rex.live(M)).icons['c' + id], f); assert.ok(!('c' + id in (await bob.live(M)).icons)); assert.equal((await bob.call(M, 'GET', '/files/' + f)).status, 404);
  for (const w of ['c' + text, 'place', 's0']) { assert.equal((await set(bob, w, { emoji: '🐶' })).status, 403, w); assert.equal((await set(rex, w, { emoji: '🐶' })).status, 200, w); } assert.equal((await bob.live(M)).icons.s0, 'e:🐶'); for (const w of ['s99', 'x1', 'c0']) assert.notEqual((await set(rex, w, { emoji: '🐶' })).status, 200, w);
  await post(ann, '/emojis', { name: 'party', file: await file(ann) }); const { id: g } = await post(ann, '/groups', { users: [ids.Bob, ids.Rex], name: 'Us' }); assert.equal((await set(bob, 'c' + g, { emoji: ':party:' })).status, 200); const { id: dm } = await post(ann, '/dm', { user: ids.Bob }); assert.equal((await set(ann, 'c' + dm, { emoji: '🐶' })).status, 400); assert.equal((await set(ann, 'c' + g, { emoji: 'words' })).status, 400);
  await call(rex, 'DELETE', '/channels/' + id); await rest(50); assert.ok(!fs.existsSync(path.join(M.dir, 'files', f))); assert.ok(!('c' + id in (await rex.live(M)).icons)); await set(rex, 'place', {}); assert.ok(!('place' in (await rex.live(M)).icons));
});
test('the chat says who changed what', async () => {
  const { id: g } = await post(ann, '/groups', { users: [ids.Bob, ids.Rex], name: 'Trip' }), notes = async (c, p = ann) => (await get(p, `/channels/${c}/messages`)).messages.filter(m => m.note).map(m => [m.user, m.text]), before = (await rex.live(M)).unread[g] || 0;
  const pic = await file(bob); await call(bob, 'PATCH', '/groups/' + g, { name: 'Big trip' }); await call(bob, 'PATCH', '/groups/' + g, { name: 'Big trip' }); await post(ann, `/channels/${g}/look`, { look: { hue: 5 }, everyone: true }); await post(bob, `/channels/${g}/look`, { look: { hue: 9 } }); await post(ann, '/icons/c' + g, { emoji: '🐶' }); await post(ann, `/channels/${g}/expire`, { seconds: 3600 }); await post(ann, `/channels/${g}/mute`, { level: 'none' });
  assert.deepEqual(await notes(g), [[ids.Bob, 'named this group Big trip'], [ids.Ann, 'changed how this chat looks'], [ids.Ann, 'changed the icon'], [ids.Ann, 'made new messages disappear after an hour']], 'what is only for yourself stays quiet, and so does no change'); assert.equal((await rex.live(M)).unread[g] || 0, before, 'not unread'); assert.ok(pic);
  const one = (await get(ann, `/channels/${g}/messages`)).messages.find(m => m.text === 'changed the icon'); for (const [w, u, b] of [['DELETE', ''], ['PATCH', '', { text: 'nothing to see' }]]) assert.equal((await call(ann, w, `/messages/${one.id}${u}`, b)).status, 403); assert.equal((await post(ann, `/messages/${one.id}/pin`, { on: true })).status, 400); assert.equal((await post(ann, `/channels/${g}/messages`, { text: 'x', thread: one.id })).status, 400); assert.equal((await get(ann, '/search?q=disappear')).messages.length, 0);
  await call(rex, 'DELETE', '/groups/' + g); assert.deepEqual((await notes(g)).at(-1), [ids.Rex, 'left the group']); await post(ann, `/groups/${g}/people`, { users: [ids.Rex] }); assert.deepEqual((await notes(g)).at(-1), [ids.Ann, 'added Rex']);
  const { id: c } = await post(rex, '/channels', { name: 'plans', kind: 'text' }), set = b => call(rex, 'PATCH', '/channels/' + c, b); await set({ name: 'plans', private: true, people: [ids.Ann] }); await set({ private: true, people: [ids.Bob] }); await set({ private: true, people: [ids.Bob] }); await set({ private: false }); await set({ name: 'ideas' });
  assert.deepEqual((await notes(c)).map(n => n[1]), ['made this channel private', 'added Bob', 'removed Ann', 'opened this channel to everyone', 'renamed this channel from plans to ideas']);
});
test('somebody new has seen nothing yet, least of all private chats', async () => {
  const { id: dm } = await post(ann, '/dm', { user: ids.Bob }); await msg(ann, 'between us', {}, dm); await msg(ann, 'said before', {}); const { code } = await post(rex, '/invites', { uses: 1, days: 1 }), cat = new Person(); await rest(20); await post(cat, '/join', { code, name: 'Cat', password: 'long enough 4' });
  const r = await cat.live(M), id = r.me.id, seen = async c => (await get(ann, `/channels/${c}/messages`)).seen; assert.deepEqual(r.unread, {}); for (const c of [dm, text]) assert.ok(!(id in await seen(c)), 'not seen');
  const { DatabaseSync } = await import('node:sqlite'), d = new DatabaseSync(path.join(M.dir, 'shittalk.db')); d.exec('PRAGMA busy_timeout = 3000'); d.prepare('UPDATE reads SET base = 0 WHERE user = ?').run(id); for (const c of [dm, text]) assert.ok(!(id in await seen(c)), 'nor with what older versions wrote');
  const m = await msg(ann, 'said after', {}); await msg(ann, 'more between us', {}, dm); cat.ws.send(JSON.stringify({ t: 'read', channel: text, last: m.id })); cat.ws.send(JSON.stringify({ t: 'read', channel: dm, last: m.id + 1 })); await rest(200); assert.equal((await seen(text))[id], m.id); assert.ok(!(id in await seen(dm)));
  d.prepare('UPDATE reads SET last = 99999999 WHERE user = ? AND channel = ?').run(id, dm); d.close(); assert.ok(!(id in await seen(dm)), 'whatever is written down');
  const { id: g } = await post(ann, '/groups', { users: [ids.Bob, ids.Rex], name: 'Old' }); await msg(ann, 'before Cat', {}, g); await post(ann, `/groups/${g}/people`, { users: [id] }); assert.ok(!(id in await seen(g))); assert.equal((await get(cat, `/channels/${dm}/messages`)).status, 404); cat.ws.terminate();
});
test('the phone and the PC are notified as the switches say', async () => {
  const net = await import('node:net'), crypto = await import('node:crypto'), { DatabaseSync } = await import('node:sqlite'), { WebSocket } = await import('ws'), got = { phone: 0, pc: 0 }, ears = [], d = new DatabaseSync(path.join(M.dir, 'shittalk.db')); d.exec('PRAGMA busy_timeout = 3000');
  const e = crypto.createECDH('prime256v1'); e.generateKeys(); const keys = { p256dh: e.getPublicKey('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
  // Two places that only count who knocks. They stand in for what Google and Microsoft run.
  for (const k of ['phone', 'pc']) { const real = `https://fcm.googleapis.com/fcm/send/${k}`, s = net.createServer(c => { got[k]++; c.destroy(); }); await new Promise(ok => s.listen(0, '127.0.0.1', ok)); ears.push(s); assert.equal((await post(bob, '/push', { endpoint: real, keys, phone: k === 'phone' })).status, 200); assert.equal(d.prepare('SELECT phone FROM push WHERE endpoint = ?').get(real).phone, k === 'phone' ? 1 : 0); d.prepare('UPDATE push SET endpoint = ? WHERE endpoint = ?').run(`https://127.0.0.1:${s.address().port}/${k}`, real); }
  const knocks = async () => { got.phone = got.pc = 0; await msg(ann, 'knock', {}); await rest(250); return [got.phone, got.pc].map(n => n > 0 ? 1 : 0).join(''); }, set = b => call(bob, 'PATCH', '/me', b), see = (ws, on) => ws.send(JSON.stringify({ t: 'visible', on }));
  await bob.live(M); see(bob.ws, false); await rest(50); assert.equal(await knocks(), '11', 'not open anywhere: both'); see(bob.ws, true); await rest(50); assert.equal(await knocks(), '00', 'open on the PC');
  await set({ phoneToo: true }); assert.equal(await knocks(), '10', 'the phone too'); await set({ pcToo: true }); assert.equal(await knocks(), '11'); await set({ phoneToo: false }); assert.equal(await knocks(), '01');
  const held = new WebSocket(M.url.replace('http', 'ws') + '/live?on=phone', { headers: { cookie: bob.cookies.master, origin: M.url } }); await new Promise((ok, no) => { held.on('open', ok); held.on('error', no); }); see(held, true); await rest(50); await set({ phoneToo: true }); assert.equal(await knocks(), '01', 'in use on the phone: only the PC');
  held.terminate(); await set({ notify: 'none' }); assert.equal(await knocks(), '00', 'nothing means nothing'); await set({ notify: 'all', phoneToo: false, pcToo: false }); const me = (await bob.live(M)).me; assert.equal(me.phoneToo, false); assert.equal(me.pcToo, false); d.exec("DELETE FROM push"); d.close(); for (const s of ears) s.close();
});
test('a chat in a frame: only on our own page, and no device of its own', async () => {
  const { WebSocket } = await import('ws'), plain = await fetch(M.url + '/'), framed = await fetch(M.url + '/?pane=1'); assert.equal(plain.headers.get('x-frame-options'), 'DENY'); assert.match(plain.headers.get('content-security-policy'), /frame-ancestors 'none'/); assert.equal(framed.headers.get('x-frame-options'), 'SAMEORIGIN'); assert.match(framed.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  const r = await ann.live(M); ann.ws.terminate(); await rest(100); const tile = new WebSocket(M.url.replace('http', 'ws') + '/live?pane=1', { headers: { cookie: ann.cookies.master, origin: M.url } }); await new Promise((ok, no) => { tile.on('open', ok); tile.on('error', no); }); await rest(100); assert.ok(!(await bob.live(M)).online.includes(r.me.id), 'a tile alone is nobody'); tile.terminate(); await ann.live(M);
});
test('suggested replies', async () => {
  const { suggest } = await import('../public/suggest.js'); for (const [t, first] of [['Are you coming on Saturday?', 'Yes'], ['thanks mate', 'No worries'], ['where are you', 'On my way'], ['What time?', 'Soon'], ['lol', '😂'], ['how’s it going', 'Good, you?'], ['jump on?', 'Keen!'], ['the shop is shut', '👍'], ['', '👍'], [null, '👍']]) assert.equal(suggest(t)[0], first, String(t));
  assert.equal(suggest('', 1)[0], '❤️'); for (const t of ['x'.repeat(4000), '? '.repeat(2000), 'how '.repeat(1000)]) { const at = Date.now(); assert.equal(suggest(t).length, 3); assert.ok(Date.now() - at < 100, 'quick'); }
});
test('nothing crashed', () => all.calm());
