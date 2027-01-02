import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import { begin, Server, Person, wire, until, rest } from './servers.js';

let all, M, A, B, rex, ann, file, late, line;
before(async () => {
  all = await begin(18210); ({ M, rex, ann, file } = all);
});
after(async () => { line?.close(); await all.end(); });

test('only the owner can add a slave, and a wrong key gets nothing', async () => {
  assert.equal((await ann.call(M, 'POST', '/api/servers', { name: 'Mine' })).status, 403);
  for (const authorization of ['', 'Bearer nope', 'Bearer sts_' + 'a'.repeat(48)]) {
    assert.match((await new Promise(r => new WebSocket(M.url.replace('http', 'ws') + '/cluster', { headers: { authorization } }).on('error', r))).message, /401/);
    assert.equal((await fetch(M.url + '/cluster/files/' + file.id, { headers: { authorization } })).status, 401);
  }
});
test('slaves copy everything, but not the call server\'s key', async () => {
  A = await all.slave('a', 'Garage', 18211); B = await all.slave('b', 'Cloud', 18212); await until('both ready', () => rex.state(A.id) === 'ready' && rex.state(B.id) === 'ready');
  assert.deepEqual(rex.servers().list.map(s => [s.name, s.kind]), [['Master', 'master'], ['Garage', 'slave'], ['Cloud', 'slave']]); assert.equal(ann.state(A.id), 'ready', 'everyone sees it');
  for (const s of [A, B]) {
    assert.deepEqual(s.texts(), ['before any slave', 'with a file']); assert.equal(fs.statSync(path.join(s.dir, 'files', file.id)).size, 3e6);
    const mine = s.peek("SELECT value FROM settings WHERE key = 'livekit_secret'")[0].value; assert.ok(mine && mine !== M.peek("SELECT value FROM settings WHERE key = 'livekit_secret'")[0].value);
    assert.equal(s.peek("SELECT value FROM settings WHERE key = 'vapid'")[0].value, M.peek("SELECT value FROM settings WHERE key = 'vapid'")[0].value);
  }
  const { code } = await rex.call(M, 'POST', '/api/invites', { uses: 1, days: 1 }), cat = new Person(); await cat.call(M, 'POST', '/api/join', { code, name: 'Cat', password: 'long enough 3' });
  const crowd = M.peek('SELECT id FROM users').map(u => u.id), { id: g } = await rex.call(M, 'POST', '/api/groups', { users: crowd, name: 'Crew' }); await until('the group arrives', () => [A, B].every(s => s.peek('SELECT user FROM members WHERE channel = ?', g).length === 3));
  assert.ok(!M.peek('SELECT hash FROM slaves').some(x => x.hash.startsWith('sts_')), 'keys are not kept');
  const { message: m } = await rex.say(M, 'then this'); await ann.call(M, 'POST', `/api/messages/${m.id}/react`, { emoji: '🐶' }); const x = await rex.say(M, 'oops'); await rex.call(M, 'DELETE', '/api/messages/' + x.message.id);
  await until('it arrives', () => A.texts().at(-1) === 'then this' && B.peek('SELECT 1 FROM reactions').length === 1);
});
test('every server shows its version, and all can be named', async () => {
  assert.deepEqual(rex.servers().list.map(s => s.version), ['9.9.1', '9.9.2', '9.9.3']); const name = (who, id, name) => who.call(M, 'PATCH', '/api/servers/' + id, { name });
  assert.equal((await name(ann, 0, 'Mine')).status, 403); assert.equal((await name(rex, 0, 'garage')).status, 409); assert.equal((await name(rex, 99, 'Nobody')).status, 404); assert.equal((await name(rex, 0, ' ')).status, 400);
  assert.equal((await name(rex, 0, 'Home')).status, 200); assert.equal((await name(rex, B.id, 'Attic')).status, 200); await until('everyone sees it', () => ann.servers().list.map(s => s.name).join() === 'Home,Garage,Attic');
  assert.equal((await M.health()).name, 'Home'); await until('the slave knows its new name', async () => (await B.health()).name === 'Attic');
});
test('a slave doesn\'t serve people while the master does, but says where to go', async () => {
  const r = await ann.call(A, 'POST', '/api/login', { name: 'Ann', password: 'long enough 2' }); assert.equal(r.status, 503); assert.equal(r.leader, A.env.MASTER_URL);
  assert.match((await new Promise(r => new WebSocket(A.url.replace('http', 'ws') + '/live', { headers: { cookie: 'st=x' } }).on('error', r))).message, /503/);
  assert.equal((await ann.move(A)).status, 503); assert.equal((await fetch(A.url + '/')).status, 200);
});
test('a quick restart moves nobody', async () => {
  await M.stop('SIGTERM'); await rest(500); await M.start(); await M.leads(); await rest(1500); assert.equal((await A.health()).leading, false); await rex.live(M); await ann.live(M);
  await until('both are back', () => rex.state(A.id) === 'ready' && rex.state(B.id) === 'ready');
});
test('the master dies: the first slave takes over, and people stay signed in and can post', async () => {
  await M.stop(); await A.leads(); await rest(1500); const h = await B.health(); assert.equal(h.leading, false, 'only one of them'); assert.equal(h.leader, A.url);
  assert.equal((await new Person().call(A, 'POST', '/api/handoff', { pass: 'f'.repeat(64) + '-' + 'a'.repeat(43) })).status, 401);
  for (const p of [rex, ann]) { assert.equal((await p.move(A)).status, 200); const r = await p.live(A); assert.equal(r.servers.here, A.id); }
  assert.equal(ann.state(0), 'off'); assert.deepEqual(ann.servers().list.map(s => [s.name, s.version]), [['Home', '9.9.1'], ['Garage', '9.9.2'], ['Attic', '9.9.3']], 'also known here'); assert.equal(ann.state(A.id), 'leading'); await until('the other is ready', () => ann.state(B.id) === 'ready');
  assert.equal((await ann.say(A, 'on the garage')).status, 200); assert.equal((await ann.call(A, 'GET', '/files/' + file.id)).data.length, 3e6);
  await until('it goes on to the second', () => B.texts().includes('on the garage'));
});
test('that slave dies too: the next one takes over with everything said so far', async () => {
  await A.stop(); await B.leads(); assert.equal((await ann.move(B)).status, 200); await ann.live(B); await rex.move(B); await rex.live(B);
  assert.ok(B.texts().includes('on the garage')); await ann.say(B, 'on the cloud');
  const f = await ann.call(B, 'POST', '/api/files?name=late.bin', new Uint8Array(2e6).fill(9)); await ann.say(B, 'file made on the cloud', 1, { files: [f.id] }); late = f.id;
});
test('the master returns: it collects everything, even from the slave that is still gone, and people move back', async () => {
  ann.closed = 0; ann.got.length = 0; ann.ws.send(JSON.stringify({ t: 'voice', channel: 2 })); await rest(100); await M.start(); await rest(4500);
  assert.equal((await M.health()).leading, false, 'not while someone is in a call'); assert.equal((await M.health()).leader, B.url); ann.ws.send(JSON.stringify({ t: 'voice', channel: null }));
  await until('told to move', () => ann.closed === 4010); assert.equal(ann.got.find(m => m.t === 'move').url, M.url); await M.leads();
  const all = ['before any slave', 'with a file', 'then this', 'on the garage', 'on the cloud', 'file made on the cloud']; assert.deepEqual(M.texts(), all);
  assert.equal(fs.statSync(path.join(M.dir, 'files', late)).size, 2e6); assert.equal((await B.health()).leading, false);
  await rex.live(M); await ann.live(M); await A.start(); await until('all is well', () => rex.state(A.id) === 'ready' && rex.state(B.id) === 'ready');
  for (const s of [M, A, B]) assert.deepEqual(s.texts(), all, s.name); assert.equal(fs.statSync(path.join(A.dir, 'files', late)).size, 2e6); assert.equal((await A.health()).leading, false);
});
test('nothing crashed', () => all.calm());
