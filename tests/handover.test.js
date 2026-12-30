import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import { begin, Server, Person, wire, until, rest } from './servers.js';

let all, M, A, B, rex, ann, file, late, line;
before(async () => {
  all = await begin(18250); ({ M, rex, ann, file } = all);
  A = await all.slave('a', 'Garage', 18251); await until('ready', () => rex.state(A.id) === 'ready');
});
after(async () => { line?.close(); await all.end(); });

test('handing over on purpose, and taking back', async () => {
  await rex.live(M); await ann.live(M); await until('ready', () => rex.state(A.id) === 'ready'); assert.equal((await ann.call(M, 'POST', `/api/servers/${A.id}/handover`, {})).status, 403);
  let sent = 0, kept = []; const chatter = (async () => { while (sent < 400 && !ann.closed) { const t = 'busy ' + sent++; if ((await ann.say(M, t)).status === 200) kept.push(t); await rest(5); } })(); ann.closed = 0;
  assert.equal((await rex.call(M, 'POST', `/api/servers/${A.id}/handover`, {})).status, 200); await A.leads(); await chatter; const t = A.texts(); for (const x of kept) assert.ok(t.includes(x), x);
  await rex.move(A); await rex.live(A); await rest(4000); assert.equal((await A.health()).leading, true, 'stays until told'); await until('the master is seen', () => rex.state(0) === 'back'); assert.equal(rex.servers().held, true);
  await rex.say(A, 'during the update'); await M.stop('SIGTERM'); await M.start(); await until('back again', () => rex.state(0) === 'back'); await rest(3000); assert.equal((await A.health()).leading, true, 'even after a restart');
  assert.equal((await rex.call(A, 'POST', '/api/servers/return', {})).status, 200); await M.leads(); assert.ok(M.texts().includes('during the update')); await until('one in charge', async () => !(await A.health()).leading);
});
test('a removed slave gets nothing more and never takes over', async () => {
  await rex.live(M); await until('ready', () => rex.state(A.id) === 'ready'); assert.equal((await rex.call(M, 'DELETE', '/api/servers/' + A.id)).status, 200); await until('gone from the list', () => !rex.servers().list.some(s => s.id === A.id));
  await rex.say(M, 'secret from now on'); await until('it knows', () => /doesn't accept this key/.test(A.out)); assert.ok(!A.texts().includes('secret from now on')); await M.stop(); await rest(5000); assert.equal((await A.health()).leading, false); await M.start(); await M.leads();
});
test('a server with people on it can\'t be turned into a slave by accident', async () => {
  const s = new Server('old', 18253); await s.start(); const code = (await until('link', () => /join=([\w-]+)/.exec(s.out)))[1]; await new Person().call(s, 'POST', '/api/join', { code, name: 'Zed', password: 'long enough 1' }); await s.stop();
  s.env = { MASTER_URL: M.url, MASTER_KEY: 'sts_' + 'a'.repeat(48) }; await assert.rejects(Promise.race([s.start(), new Promise((_, no) => setTimeout(() => no(new Error('stopped')), 2000))])); assert.match(s.out, /already has people/); assert.equal(s.peek('SELECT name FROM users')[0].name, 'Zed');
});
test('nothing crashed', () => all.calm());
