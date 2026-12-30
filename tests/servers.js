import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { WebSocket } from 'ws';

export const home = fs.mkdtempSync(path.join(os.tmpdir(), 'st-')), rest = ms => new Promise(r => setTimeout(r, ms));
export const until = async (what, look, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await rest(50)) { const v = await look(); if (v) return v; } throw new Error('never happened: ' + what); };

export class Server {
  constructor(name, port, env = {}) { Object.assign(this, { name, port, env, url: 'http://127.0.0.1:' + port, dir: path.join(home, name), out: '' }); fs.mkdirSync(this.dir); }
  start() {
    this.proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], { env: { ...process.env, PORT: this.port, DATA_DIR: this.dir, PUBLIC_URL: this.url, LIVEKIT_URL: 'http://127.0.0.1:1', SERVERS_OVER_HTTP: '1', BEAT_SECONDS: '.3', TAKEOVER_SECONDS: '2.5', RETURN_SECONDS: '1.5', APP_VERSION: '9.9.' + (this.port % 10 + 1), ...this.env } });
    for (const s of [this.proc.stdout, this.proc.stderr]) s.on('data', d => { this.out += d; }); return until(this.name + ' answers', () => this.health());
  }
  async stop(how = 'SIGKILL') { const gone = new Promise(r => this.proc.once('exit', r)); this.proc.kill(how); await gone; }
  health = () => fetch(this.url + '/health').then(r => r.json()).catch(() => null);
  leads = () => until(this.name + ' leads', async () => (await this.health())?.leading);
  peek(sql, ...a) { const d = new DatabaseSync(path.join(this.dir, 'shittalk.db'), { readOnly: true }); try { return d.prepare(sql).all(...a); } finally { d.close(); } }
  texts = () => this.peek('SELECT text FROM messages ORDER BY id').map(x => x.text);
}
export class Person {
  cookies = {};
  async call(at, method, url, body) {
    const raw = body instanceof Uint8Array, r = await fetch(at.url + url, { method, headers: { 'x-shittalk': '1', cookie: this.cookies[at.name] || '' }, body: raw ? body : body && JSON.stringify(body) });
    const set = r.headers.getSetCookie().find(c => !/Max-Age=0/.test(c)); if (set) this.cookies[at.name] = set.split(';')[0];
    const data = Buffer.from(await r.arrayBuffer()); let json = {}; try { json = JSON.parse(data); } catch { /* a file */ } return { status: r.status, data, ...json };
  }
  async live(at) {
    this.ws?.terminate(); const got = this.got = [], ws = this.ws = new WebSocket(at.url.replace('http', 'ws') + '/live', { headers: { cookie: this.cookies[at.name] } });
    ws.on('message', d => got.push(JSON.parse(d))); ws.on('close', c => { this.closed = c; }); ws.on('error', () => {}); const r = await until('ready', () => got.find(m => m.t === 'ready')); this.pass = r.pass; return r;
  }
  say = (at, text, channel = 1, more) => this.call(at, 'POST', `/api/channels/${channel}/messages`, { text, ...more });
  servers = () => this.got.filter(m => m.servers).at(-1)?.servers;
  state = id => this.servers().list.find(s => s.id === id)?.state;
  move = to => this.call(to, 'POST', '/api/handoff', { pass: this.pass });
}
/** A wire to the master that can be cut. */
export function wire(port, to) {
  const open = new Set(); let cut = false; const s = net.createServer(a => { if (cut) return a.destroy(); const b = net.connect(to, '127.0.0.1'); open.add(a).add(b); a.pipe(b).pipe(a); for (const x of [a, b]) { x.on('error', () => {}); x.on('close', () => { a.destroy(); b.destroy(); }); } }).listen(port, '127.0.0.1');
  return { cut() { cut = true; for (const x of open) x.destroy(); }, mend() { cut = false; }, close: () => { s.close(); for (const x of open) x.destroy(); } };
}
/** A master with two people, and a file. */
export async function begin(port) {
  const M = new Server('master', port), rex = new Person(), ann = new Person(), all = [M];
  await M.start(); const code = (await until('link', () => /join=([\w-]+)/.exec(M.out)))[1];
  await rex.call(M, 'POST', '/api/join', { code, name: 'Rex', password: 'long enough 1' });
  const { code: c } = await rex.call(M, 'POST', '/api/invites', { uses: 5, days: 1 }); await ann.call(M, 'POST', '/api/join', { code: c, name: 'Ann', password: 'long enough 2' });
  await rex.live(M); await ann.live(M); await rex.say(M, 'before any slave');
  const file = await ann.call(M, 'POST', '/api/files?name=big.bin', new Uint8Array(3e6).fill(7)); await ann.say(M, 'with a file', 1, { files: [file.id] });
  const slave = async (name, shown, port, master = M.url) => { const r = await rex.call(M, 'POST', '/api/servers', { name: shown }); assert.equal(r.status, 200, JSON.stringify(r)); const s = new Server(name, port, { MASTER_URL: master, MASTER_KEY: r.key }); all.push(s); await s.start(); s.id = await until('listed', () => rex.servers()?.list.find(x => x.name === shown)?.id); return s; };
  return { M, rex, ann, file, slave, async end() { for (const s of all) s.proc?.kill('SIGKILL'); rex.ws?.terminate(); ann.ws?.terminate(); await rest(100); fs.rmSync(home, { recursive: true, force: true }); }, calm: () => { for (const s of all) assert.doesNotMatch(s.out, /Error|\bat .*\.js:\d/, s.name + s.out); } };
}
