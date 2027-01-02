import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import { begin, Person, until, rest } from './servers.js';
import { outside, preview, read } from '../preview.js';

Object.assign(process.env, { SWEEP_MS: '100', PREVIEWS_ANYWHERE: '1' });
let all, M, rex, ann, bob, ids, text = 1, page;
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(40)]);
const call = (p, m, u, b) => p.call(M, m, '/api' + u, b), post = (p, u, b = {}) => call(p, 'POST', u, b), get = (p, u) => call(p, 'GET', u);
const msg = async (p, t, more, c = text) => { for (;;) { const r = await post(p, `/channels/${c}/messages`, { text: t, ...more }); if (r.status === 429) await rest(500); else return r.message || r; } };   // there is a limit to how fast people can talk
const wait = (p, f) => until('it arrives', () => p.got.find(f));
const file = (p, type = 'image/png', body = png) => fetch(M.url + '/api/files?name=a.png', { method: 'POST', headers: { 'x-shittalk': '1', cookie: p.cookies.master, 'content-type': type }, body }).then(r => r.json()).then(r => r.id);

before(async () => {
  all = await begin(18310); ({ M, rex, ann } = all); bob = new Person();
  const { code } = await post(rex, '/invites', { uses: 1, days: 1 }); await post(bob, '/join', { code, name: 'Bob', password: 'long enough 3' });
  ids = Object.fromEntries((await bob.live(M)).users.map(u => [u.name, u.id]));
  page = http.createServer((q, r) => { if (q.url === '/pic') { r.setHeader('content-type', 'image/png'); return r.end(png); } if (q.url === '/go') { r.writeHead(302, { location: '/page' }); return r.end(); } r.setHeader('content-type', 'text/html'); r.end('<title>Plain</title><meta property="og:title" content="A &amp; B"><meta name="description" content="Words"><meta content="/pic" property="og:image">'); });
  await new Promise(ok => page.listen(18319, '127.0.0.1', ok));
});
after(async () => { page?.close(); bob?.ws?.terminate(); await all?.end(); });

test('pins', async () => {
  const m = await msg(ann, 'the address'); assert.equal((await post(bob, `/messages/${m.id}/pin`, { on: true })).status, 200);
  await wait(ann, x => x.t === 'changed' && x.message.id === m.id && x.message.pinned); assert.deepEqual((await get(rex, `/channels/${text}/pins`)).messages.map(x => x.id), [m.id]);
  await post(ann, `/messages/${m.id}/pin`, { on: false }); assert.equal((await get(rex, `/channels/${text}/pins`)).messages.length, 0);
});
test('threads stay out of the chat, and only concern who is in them', async () => {
  const m = await msg(ann, 'root'); bob.got.length = 0; const r = await msg(rex, 'in the thread', { thread: m.id }); assert.equal(r.thread, m.id);
  const told = await wait(bob, x => x.t === 'message' && x.message.id === r.id); assert.deepEqual(told.to.sort(), [ids.Ann, ids.Rex].sort());
  const { messages } = await get(bob, `/channels/${text}/messages`); assert.ok(!messages.some(x => x.id === r.id)); assert.equal(messages.find(x => x.id === m.id).replies.n, 1);
  assert.deepEqual((await get(bob, `/messages/${m.id}/thread`)).messages.map(x => x.text), ['root', 'in the thread']);
  assert.equal((await post(bob, `/channels/${text}/messages`, { text: 'x', thread: r.id })).status, 400, 'no thread in a thread');
  const before = (await bob.live(M)).unread[text] || 0; await msg(rex, 'again', { thread: m.id }); assert.equal((await bob.live(M)).unread[text] || 0, before, 'not unread');
  await call(ann, 'DELETE', '/messages/' + m.id); assert.equal(M.peek('SELECT 1 FROM messages WHERE thread = ?', m.id).length, 0, 'goes with its thread');
});
test('polls and events', async () => {
  for (const card of [{ kind: 'poll', title: 'x', options: ['a'] }, { kind: 'poll', title: 'x', options: ['a', 'a'] }, { kind: 'event', title: 'x', at: 5 }, { kind: 'z' }]) assert.equal((await post(ann, `/channels/${text}/messages`, { card })).status, 400);
  const p = await msg(ann, '', { card: { kind: 'poll', title: 'When?', options: ['Fri', 'Sat'] } }), vote = (who, n) => post(who, `/messages/${p.id}/vote`, { choice: n }), votes = async () => (await get(ann, `/channels/${text}/messages`)).messages.find(x => x.id === p.id).card.votes;
  await vote(ann, 0); await vote(bob, 0); await vote(ann, 1); assert.deepEqual(await votes(), [[ids.Bob], [ids.Ann]], 'one each'); await vote(bob, 0); assert.deepEqual(await votes(), [[], [ids.Ann]], 'taken back'); assert.equal((await vote(ann, 2)).status, 400);
  const e = await msg(ann, '', { card: { kind: 'event', title: 'Barbecue', at: Date.now() + 600_000, where: 'Here', remind: 60 } }); await wait(ann, x => x.t === 'remind' && x.message === e.id); await rest(300);
  assert.equal(ann.got.filter(x => x.t === 'remind').length, 1, 'once'); assert.ok(!bob.got.some(x => x.t === 'remind'), 'only who comes');
});
test('status, do not disturb, quiet hours and muting', async () => {
  await call(ann, 'PATCH', '/me', { status: { text: 'At work', emoji: '💼', until: 0 }, dnd: -1 }); const u = (await wait(bob, x => x.t === 'users' && x.users.some(u => u.name === 'Ann' && u.dnd))).users.find(u => u.name === 'Ann'); assert.equal(u.status.text, 'At work'); assert.ok(!('quiet' in u) && !('pass' in u), 'the rest is nobody\'s business');
  const { id: dm } = await post(bob, '/dm', { user: ids.Ann }); ann.got.length = 0; const ring = async () => { bob.ws.send(JSON.stringify({ t: 'voice', channel: dm })); await rest(250); bob.ws.send(JSON.stringify({ t: 'voice', channel: null })); await rest(50); return ann.got.some(x => x.t === 'ring'); };
  assert.equal(await ring(), false, 'busy'); await call(ann, 'PATCH', '/me', { dnd: 0, status: null }); await bob.live(M); assert.equal(await ring(), true);
  const now = new Date(), min = now.getUTCHours() * 60 + now.getUTCMinutes(); await call(ann, 'PATCH', '/me', { quiet: { from: (min + 1410) % 1440, to: (min + 30) % 1440, zone: 'UTC' } }); ann.got.length = 0; await bob.live(M); assert.equal(await ring(), false, 'quiet hours, also around midnight');
  assert.equal((await call(ann, 'PATCH', '/me', { quiet: { from: 1, to: 2, zone: 'Nowhere/Land' } })).status, 400); await call(ann, 'PATCH', '/me', { quiet: null });
  await post(ann, `/channels/${dm}/mute`, { level: 'none' }); ann.got.length = 0; await bob.live(M); assert.equal(await ring(), false, 'muted'); assert.ok((await ann.live(M)).me.mutes[dm]); await post(ann, `/channels/${dm}/mute`, { level: 'all' });
});
test('read receipts, only between people who share them', async () => {
  const m = await msg(ann, 'seen?'); const read = p => p.ws.send(JSON.stringify({ t: 'read', channel: text, last: m.id })); read(bob); await wait(ann, x => x.t === 'seen' && x.user === ids.Bob && x.last >= m.id);
  assert.ok((await get(ann, `/channels/${text}/messages`)).seen[ids.Bob] >= m.id); await call(bob, 'PATCH', '/me', { receipts: false });
  assert.ok(!(ids.Bob in (await get(ann, `/channels/${text}/messages`)).seen)); assert.deepEqual((await get(bob, `/channels/${text}/messages`)).seen, {}, 'and sees none'); await call(bob, 'PATCH', '/me', { receipts: true });
});
test('private channels', async () => {
  const { id } = await post(rex, '/channels', { name: 'secret', kind: 'text', private: true, people: [ids.Ann] }); await wait(ann, x => x.t === 'channels' && x.channels.some(c => c.id === id)); await rest(50);
  assert.ok(!bob.got.some(x => x.t === 'channels' && x.channels.some(c => c.id === id))); const m = await msg(ann, 'hushhush', {}, id);
  for (const [w, u, b] of [['GET', `/channels/${id}/messages`], ['GET', `/channels/${id}/pins`], ['GET', `/messages/${m.id}/thread`], ['POST', `/messages/${m.id}/pin`, { on: true }], ['POST', `/messages/${m.id}/vote`, { choice: 0 }], ['POST', `/messages/${m.id}/report`, {}], ['POST', `/channels/${id}/mute`, {}], ['POST', `/channels/${id}/expire`, { seconds: 0 }]]) assert.equal((await call(bob, w, u, b)).status, 404, u);
  assert.equal((await get(bob, '/search?q=hushhush')).messages.length, 0); assert.ok(!(await bob.live(M)).unread[id]); assert.equal((await get(ann, '/search?q=hushhush')).messages.length, 1); assert.equal((await get(rex, '/search?q=hushhush')).messages.length, 1);
  await call(rex, 'PATCH', '/channels/' + id, { private: false }); assert.equal((await get(bob, `/channels/${id}/messages`)).status, 200);
});
test('members can be allowed some things, and only those', async () => {
  assert.equal((await post(ann, `/users/${ids.Bob}/can`, { can: ['invite'] })).status, 403); assert.equal((await post(rex, `/users/${ids.Bob}/can`, { can: ['invite', 'nonsense'] })).status, 200);
  assert.ok((await post(bob, '/invites', { uses: 1, days: 1 })).code); for (const [u, b] of [[`/users/${ids.Ann}/ban`], [`/users/${ids.Bob}/can`, { can: ['people'] }], ['/channels', { name: 'x' }], [`/users/${ids.Bob}/role`, { role: 'admin' }]]) assert.equal((await post(bob, u, b)).status, 403, u);
  await post(rex, `/users/${ids.Bob}/can`, { can: ['people'] }); assert.equal((await post(bob, `/users/${ids.Ann}/reset`)).status, 403, 'not into her account'); assert.equal((await post(bob, `/users/${ids.Rex}/kick`)).status, 403); assert.equal((await post(bob, '/invites', {})).status, 403);
  await post(rex, `/users/${ids.Bob}/can`, { can: [] }); assert.equal((await get(bob, '/reports')).status, 403); assert.equal((await get(bob, '/log')).status, 403); assert.ok((await get(rex, '/log')).log.some(l => /let Bob invite people/.test(l.what)));
});
test('blocking and reporting', async () => {
  const { id: dm } = await post(bob, '/dm', { user: ids.Ann }); const bad = await msg(bob, 'rude words', {}, dm); await post(ann, '/blocks', { user: ids.Bob, on: true });
  assert.equal((await post(bob, `/channels/${dm}/messages`, { text: 'more' })).status, 403); assert.ok((await ann.live(M)).me.blocks.includes(ids.Bob)); assert.ok(!('blocks' in (await bob.live(M)).users.find(u => u.name === 'Ann')));
  rex.got.length = 0; assert.equal((await post(ann, `/messages/${bad.id}/report`, { reason: 'rude' })).status, 200); await wait(rex, x => x.t === 'reports' && x.n === 1); const { reports: [r] } = await get(rex, '/reports'); assert.equal(r.text, 'rude words'); assert.equal(r.canSee, false);
  assert.equal((await get(rex, `/channels/${dm}/messages`)).status, 404, 'the chat itself stays closed'); await post(rex, `/reports/${r.id}/done`, { remove: true }); assert.equal(M.peek('SELECT 1 FROM messages WHERE id = ?', bad.id).length, 0); await post(ann, '/blocks', { user: ids.Bob, on: false }); assert.ok((await msg(bob, 'sorry', {}, dm)).id);
});
test('emoji and stickers of our own', async () => {
  assert.equal((await post(ann, '/emojis', { name: 'nope', file: await file(ann, 'text/html') })).status, 400); assert.equal((await post(ann, '/emojis', { name: 'party', file: await file(ann) })).status, 200); assert.equal((await post(bob, '/emojis', { name: 'PARTY', file: await file(bob) })).status, 409);
  const m = await msg(bob, 'hi'); assert.equal((await post(ann, `/messages/${m.id}/react`, { emoji: ':party:' })).status, 200); assert.equal((await post(ann, `/messages/${m.id}/react`, { emoji: ':none:' })).status, 400);
  await post(ann, '/emojis', { name: 'wave', file: await file(ann), sticker: true }); const s = (await ann.live(M)).emojis.find(e => e.sticker); assert.match((await msg(bob, '', { sticker: s.id })).gif.url, /^\/files\//); assert.equal((await call(bob, 'DELETE', '/emojis/' + s.id)).status, 403); assert.equal((await call(ann, 'DELETE', '/emojis/' + s.id)).status, 200);
});
test('disappearing messages', async () => {
  const { id: dm } = await post(ann, '/dm', { user: ids.Bob }); assert.equal((await post(ann, `/channels/${dm}/expire`, { seconds: 5 })).status, 400); assert.equal((await post(bob, `/channels/${text}/expire`, { seconds: 3600 })).status, 403);
  await post(ann, `/channels/${dm}/expire`, { seconds: 3600 }); const f = await file(ann), m = await msg(ann, 'soon gone', { files: [f] }, dm); assert.ok(Math.abs(m.expires - m.at - 3_600_000) < 50);
  const { DatabaseSync } = await import('node:sqlite'), d = new DatabaseSync(path.join(M.dir, 'shittalk.db')); d.exec('PRAGMA busy_timeout = 3000'); d.prepare('UPDATE messages SET expires = 1 WHERE id = ?').run(m.id); d.close();
  await wait(bob, x => x.t === 'gone' && x.id === m.id); await rest(50); assert.ok(!fs.existsSync(path.join(M.dir, 'files', f)));
});
test('webhooks', async () => {
  assert.equal((await post(bob, `/channels/${text}/hooks`, { name: 'x' })).status, 403); const { id, path: p } = await post(rex, `/channels/${text}/hooks`, { name: 'Home' }), send = (u, b) => fetch(M.url + u, { method: 'POST', body: JSON.stringify(b) }).then(r => r.status);
  ann.got.length = 0; assert.equal(await send(p, { text: 'Door open' }), 200); assert.equal((await wait(ann, x => x.message?.hook)).message.hook, 'Home'); assert.equal(await send(p + 'x', { text: 'no' }), 404); assert.equal(await send(p, {}), 400);
  assert.ok(!JSON.stringify(await get(rex, `/channels/${text}/hooks`)).includes(p.split('/').pop()), 'the key is shown once'); assert.equal((await fetch(M.url + '/api/dm', { method: 'POST', body: '{}', headers: { cookie: rex.cookies.master } })).status, 403, 'nothing else got easier');
  await call(rex, 'DELETE', '/hooks/' + id); assert.equal(await send(p, { text: 'x' }), 404);
});
test('link previews, and never from our own network', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', 'x']) assert.ok(!outside(ip), ip); for (const ip of ['1.1.1.1', '2606:4700::1111']) assert.ok(outside(ip), ip);
  for (const u of ['http://127.0.0.1:18319/page', 'http://127.0.0.1/', 'http://localhost/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'file:///etc/passwd', 'http://a:b@1.1.1.1/']) await assert.rejects(preview(u), undefined, u);
  const m = await msg(ann, 'look: http://127.0.0.1:18319/go!'); const p = (await wait(bob, x => x.t === 'changed' && x.message.id === m.id && x.message.preview)).message; assert.equal(p.preview.title, 'A & B'); assert.equal(p.preview.text, 'Words'); assert.ok(p.preview.image); assert.equal(p.files.length, 0);
  assert.equal((await bob.call(M, 'GET', '/files/' + p.preview.image)).status, 200); await call(ann, 'PATCH', '/messages/' + m.id, { text: 'no link' }); assert.equal(M.peek("SELECT 1 FROM files WHERE used = 'preview'").length, 0);
  assert.equal(read('<title>a\u202eb<\/title>').title, 'a b');
});
test('your data, in a zip', async () => {
  const r = await ann.call(M, 'GET', '/api/export'), z = r.data; assert.equal(r.status, 200); const e = z.length - 22; assert.equal(z.readUInt32LE(e), 0x06054b50); let at = z.readUInt32LE(e + 16); const out = {};
  for (let i = 0; i < z.readUInt16LE(e + 10); i++) { const n = z.readUInt16LE(at + 28), name = z.toString('utf8', at + 46, at + 46 + n), size = z.readUInt32LE(at + 20), from = z.readUInt32LE(at + 42), body = z.subarray(from + 30 + n, from + 30 + n + size); assert.equal(crc32(body), z.readUInt32LE(at + 16), name); out[name] = body; at += 46 + n; }
  const mine = JSON.parse(out['my-data.json']); assert.equal(mine.name, 'Ann'); assert.ok(mine.messages.some(m => m.files.some(f => out[f]?.length === 3e6))); assert.ok(!/rude words|hushed|"pass"/.test(out['my-data.json'])); assert.equal((await new Person().call(M, 'GET', '/api/export')).status, 401);
});
test('nothing crashed', () => all.calm());
