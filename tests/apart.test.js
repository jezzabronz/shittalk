import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import { begin, Server, Person, wire, until, rest } from './servers.js';

process.env.SWEEP_MS = '300';
let all, M, A, B, rex, ann, file, late, line;
before(async () => {
  all = await begin(18230); ({ M, rex, ann, file } = all);
  line = wire(18239, 18230); A = await all.slave('a', 'Garage', 18231, 'http://127.0.0.1:18239'); B = await all.slave('b', 'Cloud', 18232); await until('ready', () => rex.state(A.id) === 'ready' && rex.state(B.id) === 'ready');
});
after(async () => { line?.close(); await all.end(); });

test('a slave that can\'t see the master keeps still if another slave can', async () => { line.cut(); await rest(5000); assert.equal((await A.health()).leading, false); assert.equal((await B.health()).leading, false); line.mend(); await until('back', () => rex.state(A.id) === 'ready'); });
test('both in charge at once: what both sides wrote is kept, and settings follow the master', async () => {
  await B.stop(); const { message: m } = await ann.say(M, 'first words'); await until('copied', () => A.texts().includes('first words')); const due = await ann.call(M, 'POST', '/api/channels/1/later', { text: 'sent by both', at: Date.now() + 9000 }), pet = await rex.call(M, 'POST', '/api/icons/c1', { emoji: '🐶' }); assert.equal(due.status + pet.status, 400); await until('copied too', () => A.peek('SELECT 1 FROM later').length && A.peek('SELECT 1 FROM icons').length); line.cut(); await A.leads();
  const far = new Person(); far.pass = ann.pass; assert.equal((await far.move(A)).status, 200); const boss = new Person(); boss.pass = rex.pass; await boss.move(A);
  await rex.say(M, 'said at home'); await far.say(A, 'said far away'); await far.call(A, 'PATCH', '/api/messages/' + m.id, { text: 'first words, edited far away' });
  await rex.call(M, 'PATCH', '/api/place', { name: 'Home name' }); await boss.call(A, 'PATCH', '/api/place', { name: 'Far name' });
  await far.call(A, 'PATCH', '/api/me', { hue: 123 });
  const bobs = []; for (const [p, s] of [[rex, M], [boss, A]]) { const { code } = await p.call(s, 'POST', '/api/invites', { uses: 1, days: 1 }), bob = new Person(); assert.equal((await bob.call(s, 'POST', '/api/join', { code, name: 'Bob', password: 'long enough 3' })).status, 200); bobs.push(bob); }
  const dm1 = await rex.call(M, 'POST', '/api/dm', { user: 2 }), dm2 = await far.call(A, 'POST', '/api/dm', { user: 1 }); assert.notEqual(dm1.id, dm2.id); await rex.say(M, 'psst home', dm1.id); await far.say(A, 'psst far', dm2.id);
  await until('each sends it', () => [M, A].every(s => s.texts().includes('sent by both')));
  rex.got.length = 0; line.mend(); await until('one in charge again', async () => !(await A.health()).leading); await M.leads();
  await until('those at home see it without reloading', () => rex.got.some(x => x.t === 'ready')); await until('ready', () => rex.state(A.id) === 'ready');
  for (const s of [M, A]) {
    const t = s.texts(); for (const x of ['said at home', 'said far away', 'first words, edited far away', 'psst home', 'psst far']) assert.ok(t.includes(x), s.name + ' ' + x);
    assert.equal(s.peek("SELECT value FROM settings WHERE key = 'place'")[0].value, 'Home name'); assert.equal(s.peek('SELECT hue FROM users WHERE id = 2')[0].hue, 123);
    await until('only one stays', () => s.texts().filter(x => x === 'sent by both').length === 1); assert.equal(s.peek('SELECT 1 FROM later').length, 0);
    assert.deepEqual(s.peek("SELECT name FROM users WHERE name LIKE 'Bob%' ORDER BY name").map(x => x.name), ['Bob', 'Bob-2']); assert.equal(s.peek("SELECT id FROM channels WHERE kind = 'dm'").length, 1);
    assert.equal(s.peek('SELECT id FROM messages WHERE channel = ?', dm1.id).length, 2); assert.equal(s.peek('PRAGMA foreign_key_check').length, 0);
  }
});
test('nothing crashed', () => all.calm());
