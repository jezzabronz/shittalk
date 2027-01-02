// One master and its slaves. A slave keeps a full copy, and takes over when the master is gone.
//
// - Triggers note every changed row in `changes`. The newest note replaces the older one, so it never grows past the data itself.
// - A slave always does the calling, so it needs no open port for this. Over that one connection it receives the leader's
//   changes, or hands back its own after it has been in charge.
// - Whoever leads is the only one that serves people. The others send them on to it.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { token, hash } from './auth.js';

const TABLES = { settings: ['key'], users: ['id'], slaves: ['id'], channels: ['id'], members: ['channel', 'user'], messages: ['id'], sessions: ['hash'], invites: ['code'], files: ['id'], reactions: ['message', 'user', 'emoji'], reads: ['user', 'channel'], tracks: ['id'], decks: ['channel'], links: ['id'], sounds: ['id'], loops: ['channel'], pads: ['id'], push: ['endpoint'], votes: ['message', 'user', 'choice'], mutes: ['user', 'channel'], blocks: ['user', 'other'], hooks: ['id'], reports: ['id'], log: ['id'], emojis: ['id'], later: ['id'], looks: ['user', 'channel'], icons: ['what'] };
const UNIQUE = { users: ['name'], channels: ['a', 'b'], links: ['url'], pads: ['channel', 'slot'] };
const OWN = "'livekit_key', 'livekit_secret'";   // each server has its own call server
const NEVER_BACK = new Set(['vapid', 'pass_secret']);
const APART = 1_000_000;   // what a slave adds while it leads gets numbers far from the master's, in case both are adding at once

export function makeCluster({ db, dir, filePath, version, here, masterUrl, key, beat = 2000, takeover = 20_000, back = 120_000, plain = false, busy, led, left, merged, drawn }) {
  const raw = db.raw, MASTER = !masterUrl, now = Date.now, log = (...a) => console.log('[servers]', ...a);
  raw.exec(`CREATE TABLE IF NOT EXISTS changes (seq INTEGER PRIMARY KEY AUTOINCREMENT, t TEXT NOT NULL, k TEXT NOT NULL, src INTEGER NOT NULL DEFAULT 0);
    CREATE UNIQUE INDEX IF NOT EXISTS changes_key ON changes (t, k);
    CREATE TABLE IF NOT EXISTS node (k TEXT PRIMARY KEY, v TEXT NOT NULL);`);
  const COLS = {};
  for (const [t, pk] of Object.entries(TABLES)) {
    COLS[t] = raw.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
    for (const [what, row] of [['INSERT', 'NEW'], ['UPDATE', 'NEW'], ['DELETE', 'OLD']]) {
      const k = `json_array(${pk.map(c => `${row}.${c}`).join(', ')})`;
      raw.exec(`DROP TRIGGER IF EXISTS log_${t}_${what}; CREATE TRIGGER log_${t}_${what} AFTER ${what} ON ${t} ${t === 'settings' ? `WHEN ${row}.key NOT IN (${OWN})` : ''}
        BEGIN DELETE FROM changes WHERE t = '${t}' AND k = ${k}; INSERT INTO changes (t, k) VALUES ('${t}', ${k}); END`);
    }
  }
  const schema = createHash('sha256').update(JSON.stringify(COLS)).digest('hex').slice(0, 16);
  const cache = new Map(), q = sql => cache.get(sql) ?? cache.set(sql, raw.prepare(sql)).get(sql);
  const node = (k, v) => { if (v === undefined) { const r = q('SELECT v FROM node WHERE k = ?').get(k); return r ? JSON.parse(r.v) : null; } q('INSERT INTO node VALUES (?, ?) ON CONFLICT DO UPDATE SET v = excluded.v').run(k, JSON.stringify(v)); return v; };
  const top = () => q("SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'changes'), 0) n").get().n;
  const notes = (from, n = 500) => q('SELECT seq, t, k FROM changes WHERE seq > ? ORDER BY seq LIMIT ?').all(from, n);
  const where = t => TABLES[t].map(c => `${c} = ?`).join(' AND ');
  const rowOf = (t, k) => q(`SELECT * FROM ${t} WHERE ${where(t)}`).get(...JSON.parse(k)) ?? null;
  const fill = list => list.map(c => [c.t, c.k, rowOf(c.t, c.k)]);
  if (!node('epoch')) node('epoch', token(9));

  // ---------- Where this server stands ----------
  // leading: serving people. waiting: just started, not sure yet. following: somebody else leads. handing: on its way from one to the other.
  let state = MASTER ? 'waiting' : 'following', leader = null, gone = false;   // leader: the address of whoever leads
  const nameOf = id => id === 0 ? q("SELECT value FROM settings WHERE key = 'master_name'").get()?.value || 'Master' : q('SELECT name FROM slaves WHERE id = ?').get(id)?.name || node('name');
  // 0.13.0 didn't tell its version yet, and nothing older can do this at all.
  const runs = (id, v) => { v = typeof v === 'string' && v ? v.slice(0, 20) : '0.13.0'; if (Number.isInteger(id) && node('runs:' + id) !== v) node('runs:' + id, v); };
  const synced = () => MASTER || !!node('synced');
  const slaves = () => q('SELECT * FROM slaves ORDER BY pos, id').all();
  const me = () => MASTER ? 0 : node('id');
  const rank = id => id === 0 ? 0 : 1 + slaves().findIndex(s => s.id === id);
  const links = new Set();   // slaves that called us
  let up = null;             // our own call to somebody else
  const started = now(); let seen = now(), waited = 0, back0 = now();
  if (!MASTER && !node('synced')) {
    if (raw.prepare('SELECT 1 FROM users').get()) throw new Error('This server already has people on it. A slave has to start with an empty data folder.');
    raw.exec('DELETE FROM changes');   // what every new server starts with is not news to the master
  }
  if (MASTER && !slaves().length) state = 'leading';

  db.guard = () => { if (state !== 'leading') throw db.moved(); };
  db.wrote = () => { if (nudge) return; nudge = setTimeout(() => { nudge = null; feedAll(); if (up?.giving) giveUp(up); }, 15); }; let nudge = null;
  db.nextId = t => Math.max(q(`SELECT COALESCE(MAX(id), 0) n FROM ${t}`).get().n + 1, node('floor:' + t) || 0);

  function lead(fresh) {
    if (state === 'leading') return; const moved = state !== 'waiting';
    if (MASTER) node('held', false); else {
      node('acting', true); node('epoch', token(9));
      if (fresh) raw.exec('BEGIN');
      if (fresh) {
        const apart = APART * Math.max(1, me());
        for (const t of ['messages', 'tracks', 'pads']) { const n = Math.max(q(`SELECT COALESCE(MAX(id), 0) n FROM ${t}`).get().n, q('SELECT seq FROM sqlite_sequence WHERE name = ?').get(t)?.seq ?? 0) + apart; q('DELETE FROM sqlite_sequence WHERE name = ?').run(t); q('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)').run(t, n); }
        for (const t of ['users', 'channels', 'sounds', 'links']) node('floor:' + t, db.nextId(t) + apart);
        raw.exec('COMMIT');
      }
    }
    state = 'leading'; leader = null; gone = false; back0 = now(); log(MASTER ? 'the master is in charge' : `slave "${nameOf(me())}" is in charge`);
    led(moved); draw();
  }
  function follow(url, why) {
    const was = state; state = 'following'; leader = url; seen = now(); if (!MASTER) node('acting', false);
    if (was === 'leading' || was === 'handing') { log('no longer in charge', why || ''); left(url); }
    for (const l of links) if (!l.leading) l.ws.close();   // they call whoever leads now
    draw();
  }

  // ---------- Taking in somebody else's rows ----------
  const exists = f => { try { return fs.statSync(filePath(f.id)).size === f.size; } catch { return false; } };
  const lacking = new Map();   // files whose contents are still to come: id → { size, tries, at }
  const want = f => { if (!lacking.has(f.id) && !exists(f)) lacking.set(f.id, { size: f.size, tries: 0, at: 0 }); };
  const wantAll = () => { for (const f of raw.prepare('SELECT id, size FROM files').all()) want(f); };
  const drop = id => { lacking.delete(id); fs.rm(filePath(id), { force: true }, () => {}); fs.rm(filePath(id) + '.copy', { force: true }, () => {}); };
  const clean = (t, row) => t in TABLES && row && typeof row === 'object' && COLS[t].every(c => c in row) && (t !== 'files' || /^[\w-]{10,60}$/.test(row.id));
  /** Writes a row only if something about it is different, so that nothing is noted as changed that isn't. */
  function put(t, row) {
    const cols = COLS[t], rest = cols.filter(c => !TABLES[t].includes(c));
    q(`INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ON CONFLICT (${TABLES[t].join(', ')}) DO ${rest.length ? `UPDATE SET ${rest.map(c => `${c} = excluded.${c}`).join(', ')} WHERE (${rest.map(c => `${t}.${c}`).join(', ')}) IS NOT (${rest.map(c => `excluded.${c}`).join(', ')})` : 'NOTHING'}`).run(...cols.map(c => row[c]));
    if (t === 'files') want(row);
  }
  const twin = (t, row) => UNIQUE[t] && UNIQUE[t].every(c => row[c] != null) && q(`SELECT * FROM ${t} WHERE ${UNIQUE[t].map(c => `${c} = ?`).join(' AND ')} AND id != ?`).get(...UNIQUE[t].map(c => row[c]), row.id);
  const cut = (t, k) => { const id = JSON.parse(k); if (q(`DELETE FROM ${t} WHERE ${where(t)}`).run(...id).changes && t === 'files') drop(id[0]); };
  function change(work) {   // the rows arrive in an order that only makes sense once they are all in
    raw.exec('PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE');
    try { work(); raw.exec('COMMIT'); } catch (e) { raw.exec('ROLLBACK'); throw e; } finally { raw.exec('PRAGMA foreign_keys = ON'); }
  }
  /** Following: do as the leader did. */
  function copy(rows, fromMaster) {
    const before = top();
    change(() => {
      for (const [t, k, row] of rows) { if (!(t in TABLES)) continue; if (row === null) cut(t, k); else if (clean(t, row)) { const old = twin(t, row); if (old) cut(t, JSON.stringify([old.id])); put(t, row); } }
      settle(before, fromMaster);
    });
  }
  // What came from the master is not news to it. What came from another slave is, if that one never gets to tell.
  const settle = (before, fromMaster) => fromMaster ? q('DELETE FROM changes WHERE seq > ?').run(before) : q('UPDATE changes SET src = 1 WHERE seq > ?').run(before);
  function copyAll(rows, fromMaster) {
    const before = top(), kept = Object.fromEntries(Object.keys(TABLES).map(t => [t, new Set()])); for (const [t, k] of rows) kept[t]?.add(k);
    change(() => {
      for (const [t, pk] of Object.entries(TABLES)) for (const r of raw.prepare(`SELECT json_array(${pk.join(', ')}) k FROM ${t}`).all()) if (!kept[t].has(r.k) && !(t === 'settings' && /"livekit_(key|secret)"/.test(r.k))) cut(t, r.k);
      for (const [t, , row] of rows) if (clean(t, row)) { const old = twin(t, row); if (old) cut(t, JSON.stringify([old.id])); put(t, row); }
      settle(before, fromMaster); if (fromMaster) raw.exec('DELETE FROM changes');
    });
  }
  /** Taking back what happened elsewhere while we were away. Both sides may have changed things: ours goes first, but nothing anybody wrote is lost. */
  function merge(rows, base, who) {
    const before = top(), moved = node('moved:' + who) || {};
    change(() => {
      for (let [t, k, row] of rows) {
        if (!(t in TABLES) || t === 'slaves' || row && !clean(t, row)) continue;
        if (t === 'settings' && (NEVER_BACK.has(JSON.parse(k)[0]) || /^livekit_/.test(JSON.parse(k)[0]))) continue;
        if (row && moved[row.channel] && 'channel' in row) { row = { ...row, channel: moved[row.channel] }; k = JSON.stringify(TABLES[t].map(c => row[c])); }
        if (t === 'channels' && moved[JSON.parse(k)[0]]) continue;
        const ours = q('SELECT 1 FROM changes WHERE t = ? AND k = ? AND seq > ? AND src = 0').get(t, k, base), cur = rowOf(t, k);
        if (!row) { if (cur && (!ours || ['messages', 'reactions', 'sessions', 'push', 'invites', 'files'].includes(t))) cut(t, k); continue; }
        if (t === 'reads') { if (cur) row = { ...row, last: Math.max(row.last, cur.last) }; }
        else if (t === 'invites' && cur) row = { ...row, uses: Math.min(row.uses, cur.uses) };
        else if (ours && !(t === 'messages' && cur && (row.edited || 0) > (cur.edited || 0))) continue;
        const old = twin(t, row);
        if (old) {
          if (t === 'channels') { moved[row.id] = old.id; continue; }   // the same two people started a private chat on both sides
          if (t === 'links') continue;
          if (t === 'users') { let i = 2; const name = row.name; do row = { ...row, name: name.slice(0, 21) + '-' + i++ }; while (twin(t, row)); }
          if (t === 'pads') { const slot = [0, 1, 2, 3, 4, 5, 6, 7].find(slot => !twin(t, { ...row, slot })); if (slot === undefined) continue; row = { ...row, slot }; }
        }
        put(t, row);
      }
      node('moved:' + who, moved);
      for (let i = 0; i < 5; i++) {   // things that belonged to something deleted on our side
        const lost = raw.prepare('PRAGMA foreign_key_check').all().filter(x => x.rowid != null); if (!lost.length) break;
        for (const x of lost) { if (x.table === 'files' && x.parent === 'messages') raw.prepare('UPDATE files SET message = NULL WHERE rowid = ?').run(x.rowid); else if (x.table === 'files') { const f = raw.prepare('SELECT id FROM files WHERE rowid = ?').get(x.rowid); if (f) cut('files', JSON.stringify([f.id])); } else raw.prepare(`DELETE FROM ${x.table} WHERE rowid = ?`).run(x.rowid); }
      }
      q('UPDATE changes SET src = 1 WHERE seq > ?').run(before);
    });
    if (top() > before) { merged(); feedAll(); }
  }

  // ---------- The contents of files ----------
  let pulling = 0;
  function pull() {
    const from = source(); if (!from) return;
    for (const [id, f] of lacking) { if (pulling >= 2) return; if (f.busy || f.at > now()) continue; f.busy = true; pulling++; fetchFile(from, id, f).finally(() => { f.busy = false; pulling--; setImmediate(pull); }); }
  }
  /** Where our missing files are: with whoever leads, or with a slave that is handing things back. */
  const source = () => up?.open && up.url && !up.elsewhere && state !== 'leading' ? { url: up.url, pass: key } : [...links].filter(l => l.leading || l.gaveAll).map(l => ({ url: l.url, pass: l.pull })).find(l => l.url && l.pass) || null;
  async function fetchFile(from, id, f) {
    const part = filePath(id) + '.copy', stop = new AbortController(); let still = setTimeout(() => stop.abort(), 30_000);
    try {
      let have = 0; try { have = fs.statSync(part).size; } catch { /* starting fresh */ } if (have >= f.size) have = 0;
      const r = await fetch(from.url + '/cluster/files/' + id, { headers: { authorization: 'Bearer ' + from.pass, ...(have && { range: `bytes=${have}-` }) }, signal: stop.signal, redirect: 'error' });
      if (r.status === 404) { f.tries++; f.absent = true; f.at = now() + 60_000; return; }
      if (!r.ok || !r.body) throw new Error('answered ' + r.status); if (have && r.status !== 206) have = 0;
      let size = have; const wall = new Transform({ transform(b, _, done) { clearTimeout(still); still = setTimeout(() => stop.abort(), 30_000); size += b.length; done(size > f.size ? new Error('too long') : null, b); } });
      await pipeline(r.body, wall, fs.createWriteStream(part, have ? { flags: 'a' } : {}));
      if (size !== f.size) throw new Error('cut short');
      if (lacking.has(id)) { fs.renameSync(part, filePath(id)); lacking.delete(id); }
    } catch (e) { f.tries++; f.at = now() + Math.min(30_000, 500 * 2 ** f.tries); if (e.message === 'too long') fs.rmSync(part, { force: true }); if (f.tries === 5) log('a file won\'t come over yet:', e.message); } finally { clearTimeout(still); }
  }
  const missing = () => [...lacking.values()].filter(f => !f.absent).length;

  // ---------- Talking ----------
  const say = (l, m) => { if (l?.ws.readyState === 1) l.ws.send(JSON.stringify(m)); };
  function listen(l, heard) {
    l.last = now();
    l.ws.on('message', d => { l.last = now(); try { heard(JSON.parse(d)); } catch (e) { console.error('[servers]', e); l.ws.terminate(); } });
    l.ws.on('error', () => {});
  }

  // Sending our rows to those who follow us. One bundle at a time, the next when the last has been taken in.
  const feedAll = () => { for (const l of links) feed(l); };
  function feed(l) {
    if (!l.fed || l.waiting || !['leading', 'handing'].includes(state)) return;
    const list = notes(l.sent); if (!list.length) return;
    l.waiting = true; l.sent = list.at(-1).seq; say(l, { t: 'rows', rows: fill(list), seq: l.sent });
  }
  async function everything(l) {
    l.fed = false; l.whole = true; const seq = top(), out = [];
    let rows = [], size = 0; const close = () => { if (rows.length) out.push(JSON.stringify({ t: 'part', rows })); rows = []; size = 0; };
    for (const [t, pk] of Object.entries(TABLES)) for (const { k, ...r } of raw.prepare(`SELECT json_array(${pk.join(', ')}) k, * FROM ${t} ${t === 'settings' ? `WHERE key NOT IN (${OWN})` : ''} ORDER BY rowid`).iterate()) { rows.push([t, k, r]); size += 200 + (r.text?.length || 0) + (r.peaks?.length || 0); if (size > 400_000) close(); }
    close(); say(l, { t: 'all' });
    for (const m of out) { if (l.ws.readyState !== 1) return; await new Promise(ok => l.ws.send(m, ok)); }
    l.waiting = true; l.sent = seq; l.fed = true; l.whole = false; say(l, { t: 'whole', seq, epoch: node('epoch') });
  }

  // Somebody calls us.
  const server = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });
  const known = req => { const k = /^Bearer (sts_[\w-]{40,80})$/.exec(req.headers.authorization || '')?.[1]; return k && q('SELECT * FROM slaves WHERE hash = ?').get(hash(k)) || null; };
  const web = u => { try { const x = new URL(u); return (x.protocol === 'https:' || plain && x.protocol === 'http:') && x.origin.length < 200 ? x.origin : ''; } catch { return ''; } };
  function called(ws, row) {
    for (const l of links) if (l.id === row.id) l.ws.terminate();
    const l = { ws, id: row.id, fed: false, waiting: false, sent: 0, acked: 0, missing: 0 };
    listen(l, m => {
      if (m.t === 'hello') hello(l, m);
      else if (m.t === 'beat') { l.missing = m.missing | 0; l.busy = !!m.busy; }
      else if (m.t === 'ack') { l.waiting = false; l.acked = m.seq; l.missing = m.missing | 0; if (l.taking && l.acked >= top()) { l.taking = false; say(l, { t: 'take' }); } feed(l); }
      else if (m.t === 'up' && l.helloed && !l.old) { merge(m.rows, l.base, l.id); say(l, { t: 'uped', seq: m.seq }); }
      else if (m.t === 'upall') { l.gaveAll = true; if (!l.leading) begin(l); }
      else if (m.t === 'gave' && l.asked) { l.asked = false; l.leading = false; l.gaveAll = true; log('taking over again'); free = false; if (state !== 'leading') lead(); say(l, { t: 'lead' }); }
      else if (m.t === 'free' && MASTER) { node('held', false); free = true; }
      draw();
    });
    ws.on('close', () => { links.delete(l); draw(); });
    links.add(l); say(l, { t: 'welcome', id: row.id, name: row.name, version, from: me(), held: MASTER && !!node('held') }); draw();
  }
  let free = false;   // somebody asked for the master to take over right away
  function hello(l, m) {
    runs(l.id, m.version); l.helloed = true; l.old = m.schema !== schema; l.leading = !!m.leading; l.since = now(); l.gaveAll = false; l.fed = false; l.waiting = false; l.url = web(m.url); l.pull = String(m.pull || ''); l.missing = m.missing | 0; l.base = MASTER ? m.base | 0 : 0; l.said = m; l.from = { epoch: m.epoch, seq: m.seq | 0 }; l.synced = !!m.synced;
    if (l.old) { log('a slave runs a different version, so nothing can be copied. Update both.'); return say(l, { t: 'no', why: 'version', stop: state === 'leading' || MASTER, url: here }); }
    if (l.url && state === 'leading') q('UPDATE slaves SET url = ? WHERE id = ? AND url IS NOT ?').run(l.url, l.id, l.url);
    const above = me() === 0 || rank(me()) < rank(l.id);
    if (l.leading && above) { if (state === 'waiting' || state === 'handing' || state === 'following' && MASTER) follow(l.url); return say(l, { t: 'give' }); }
    if (l.leading) return;
    if (m.owes && above && (state === 'leading' || state === 'waiting')) return say(l, { t: 'give' });
    if (state === 'waiting') return;   // begins once we know who leads
    begin(l);
  }
  function begin(l) {
    if (l.old || l.leading || l.fed || l.whole) return;
    if (state !== 'leading') return say(l, { t: 'elsewhere', url: leader });
    if (l.synced && l.from.epoch === node('epoch') && l.from.seq <= top() && !l.gaveAll) { l.sent = l.acked = l.from.seq; l.fed = true; say(l, { t: 'on' }); feed(l); } else everything(l).catch(e => { console.error('[servers]', e); l.ws.terminate(); });
  }

  // We call somebody.
  let dialled = 0, refused = !MASTER && !!node('refused'), wrong = '';
  function dial(url) {
    if (up || !url || now() - dialled < (refused ? 10_000 : beat)) return; dialled = now();
    const ws = new WebSocket(url.replace(/^http/, 'ws') + '/cluster', { headers: { authorization: 'Bearer ' + key }, handshakeTimeout: 4000, maxPayload: 32 * 1024 * 1024 }), l = up = { ws, url, home: url === masterUrl, open: false, giving: false, pull: token(24), rows: null };
    listen(l, m => fromAbove(l, m));
    ws.on('unexpected-response', (_, r) => { if (r.statusCode === 401 && l.home && r.headers['x-shittalk'] === 'key') { if (!refused) log('the master doesn\'t accept this key'); refused = true; node('refused', true); } ws.terminate(); });
    ws.on('close', () => { if (up === l) up = null; draw(); });
  }
  const greet = l => { l.giving = l.sentAll = l.done = false; l.handing = 0; l.gaveAt = 0; l.active = false; say(l, { t: 'hello', url: here, version, schema, leading: state === 'leading', owes: !!q('SELECT 1 FROM changes LIMIT 1').get(), base: node('base') || 0, epoch: node('from')?.epoch, seq: node('from')?.seq, synced: synced(), missing: missing(), pull: l.pull }); };
  function fromAbove(l, m) {
    if (m.t === 'welcome') { l.open = true; runs(l.home ? 0 : m.from, m.version); if (l.home) heldAbove = !!m.held; if (l.home && refused) { refused = false; node('refused', false); } if (l.home || !node('id')) { node('id', m.id); node('name', m.name); } greet(l); }
    else if (m.t === 'beat') heldAbove = !!m.held;
    else if (m.t === 'no') { wrong = 'version'; log('the other server runs a different version, so nothing can be copied. Update both.'); if (m.stop && state === 'leading') follow(l.url, 'because the master is back, with another version'); }
    else if (m.t === 'elsewhere') { l.elsewhere = true; if (state !== 'leading') { if (m.url && m.url !== here) { leader = m.url; seen = now(); l.ws.close(); } else setTimeout(() => l.ws.close(), beat); } }
    else if (m.t === 'give') { l.giving = true; l.given = 0; l.gaveAt = 0; giveUp(l); }
    else if (m.t === 'uped') { l.given = m.seq; l.gaveAt = 0; giveUp(l); }
    else if (m.t === 'giveback') { if (state !== 'leading') return; if (busy() && !m.now) return say(l, { t: 'beat', missing: missing(), busy: true }); state = 'handing'; l.handing = now(); left(l.url); giveUp(l); draw(); }
    else if (m.t === 'lead') { l.handing = 0; follow(l.url, 'because the one before us in the order is back'); greet(l); }
    else if (m.t === 'take') { log('asked to take over'); heldAbove = true; lead(true); greet(l); }
    else if (state === 'leading' || state === 'handing') { /* rows from before we took over */ }
    else if (m.t === 'on') { l.active = true; leader = l.url; seen = now(); wrong = ''; draw(); }
    else if (m.t === 'all') { l.rows = []; seen = now(); }
    else if (m.t === 'part') { l.rows.push(...m.rows); seen = now(); }
    else if (m.t === 'whole') { copyAll(l.rows, l.home); l.rows = null; took(l, m); node('from', { epoch: m.epoch, seq: m.seq }); if (!node('synced')) log('has a full copy now'); node('synced', true); wantAll(); l.active = true; leader = l.url; wrong = ''; draw(); pull(); }
    else if (m.t === 'rows') { copy(m.rows, l.home); took(l, m); node('from', { ...node('from'), seq: m.seq }); pull(); }
  }
  const took = (l, m) => { seen = now(); if (l.home) node('base', m.seq); say(l, { t: 'ack', seq: m.seq, missing: missing() }); };
  /** Hands our own changes up, to be merged. */
  function giveUp(l) {
    if (l.gaveAt) return; const list = notes(l.given);
    if (list.length) { l.gaveAt = now(); return say(l, { t: 'up', rows: fill(list), seq: list.at(-1).seq }); }
    if (state === 'handing' && l.handing && !l.done) { l.done = true; return say(l, { t: 'gave' }); }
    if (!l.sentAll) { l.sentAll = true; say(l, { t: 'upall' }); }
  }

  // ---------- Deciding ----------
  const ask = async url => { try { const r = await fetch(url + '/health', { signal: AbortSignal.timeout(4000), headers: { 'cache-control': 'no-cache' } }); const h = r.ok && await r.json(); return h?.ok ? h : null; } catch { return null; } };
  let deciding = false;
  const stale = () => { if (up && !up.open) { up.ws.terminate(); up = null; } dialled = 0; };   // don't sit waiting for one that isn't there
  async function decide() {
    if (deciding) return; deciding = true;
    try {
      const mine = me(), others = slaves().filter(s => s.id !== mine && s.url), [m, ...rest] = await Promise.all([masterUrl, ...others.map(s => s.url)].map(ask));
      if (state === 'leading' || now() - seen <= takeover) return;
      if (m) { leader = m.leading || !m.leader || m.leader === here ? null : m.leader; stale(); if (m.leader !== here || m.leading) { seen = now() - takeover * .3; return; } }   // it is alive: only our own line to it is bad
      for (const [i, h] of rest.entries()) {
        if (!h) continue; if (h.leading) { leader = others[i].url; stale(); seen = now() - takeover * .3; return; }
        if (h.sees) { seen = now() - takeover * .3; return; }   // someone else can still see the leader
        if (rank(others[i].id) < rank(mine) && h.ready) { waited ||= now(); if (now() - waited < takeover) return; }   // it is that one's turn first
      }
      waited = 0; log(m ? 'the master is waiting for us' : 'the master is gone'); lead(!node('acting'));
    } finally { deciding = false; }
  }
  async function meet() {   // leading, with the master gone: is somebody before us in the order leading too?
    if (deciding) return; deciding = true; try { const r = rank(me()); for (const s of slaves()) if (s.url && s.id !== me() && rank(s.id) < r && (await ask(s.url))?.leading && !up?.open) { stale(); dial(s.url); return; } } finally { deciding = false; }
  }
  let met = 0;
  function tick() {
    const t = now();
    for (const l of [...links, up]) if (l) { if (t - l.last > beat * 5 && (l.open || links.has(l))) l.ws.terminate(); else say(l, { t: 'beat', missing: missing(), busy: busy(), held: MASTER && !!node('held') }); }
    if (MASTER) {
      const boss = [...links].find(l => l.leading && !l.old);
      if (state === 'waiting' && (t - started > beat * 4 || slaves().every(s => [...links].some(l => l.id === s.id && l.helloed)) && !boss)) { if (!boss) { lead(); for (const l of links) if (l.helloed) hello(l, l.said); } }
      if (state === 'handing' && t - back0 > 15_000) { state = 'following'; for (const l of links) l.taking = false; lead(); }   // nobody took it
      if (state === 'following') { if (boss) seen = t; else if (t - seen > takeover) { log('the slave in charge is gone'); node('held', false); lead(); } }
    } else if (state === 'leading') { dial(masterUrl); if (!up?.open && t - met > beat * 5) { met = t; meet(); } }
    else if (state === 'handing') { if (up?.handing && t - up.handing > 15_000 || !up) { state = 'following'; lead(); if (up) up.ws.terminate(); } }
    else {
      if (up?.active) { seen = t; waited = 0; } else if (!up) dial(leader || masterUrl);
      if (leader && !up?.open && t - seen > takeover * .8 && leader !== masterUrl) leader = null;   // that one may be gone: try the master again
      if (t - seen > takeover && synced() && !refused) decide();
    }
    // Taking the lead back from a slave: once we have everything it has, and nobody is in a call there.
    const boss = [...links].find(l => l.leading && l.gaveAll && !l.old);
    if (boss && !missing() && !(MASTER && node('held')) && (free || t - boss.since > (state === 'leading' ? Math.min(back, 5000) : back)) && (free || !boss.busy) && t - (boss.askedAt || 0) > beat * 2) { boss.asked = true; boss.askedAt = t; say(boss, { t: 'giveback', now: free }); }
    pull(); feedAll(); draw();
  }

  // ---------- What people see ----------
  function list() {
    const at = Object.fromEntries([...links].map(l => [l.id, l])), mine = me();
    const stateOf = id => {
      if (id === mine) return state === 'leading' ? 'leading' : 'waiting';
      const l = id === 0 ? up?.home && up.open ? { old: wrong === 'version', missing: 0, back: true, fed: true } : null : at[id]; if (!l) return 'off'; if (l.old) return 'old'; if (l.back) return 'back';
      return l.leading || !l.fed || l.missing || top() - l.acked > 200 ? 'copying' : 'ready';
    };
    const runsOf = id => id === mine ? version : node('runs:' + id) || undefined;
    return [{ id: 0, name: nameOf(0), version: runsOf(0), kind: 'master', url: MASTER ? here : masterUrl, state: stateOf(0) }, ...slaves().map(s => ({ id: s.id, name: s.name, version: runsOf(s.id), kind: 'slave', url: s.url, state: stateOf(s.id), ...(at[s.id]?.missing && { files: at[s.id].missing }) }))];
  }
  const view = () => ({ here: me(), held: MASTER ? !!node('held') : heldAbove, list: list() });
  let heldAbove = false, drawnLast = '';
  function draw() { if (gone) return; const v = JSON.stringify([state, view()]); if (v === drawnLast) return; drawnLast = v; if (state === 'leading') drawn(view()); }
  const health = () => ({ ok: true, server: me(), name: nameOf(me()), leading: state === 'leading', leader: state === 'leading' ? here : leader || (MASTER ? null : masterUrl), sees: state === 'following' && !!up?.active && now() - up.last < beat * 4, ready: synced() && !refused });

  // ---------- The owner's buttons ----------
  const manage = {
    add(name) { const k = 'sts_' + randomBytes(36).toString('base64url'); db.run('INSERT INTO slaves (id, name, hash, url, pos, created) VALUES (?, ?, ?, NULL, (SELECT COALESCE(MAX(pos), 0) + 1 FROM slaves), ?)', Math.max(db.nextId('slaves'), (node('lastSlave') || 0) + 1), name, hash(k), now()); node('lastSlave', raw.prepare('SELECT MAX(id) n FROM slaves').get().n); draw(); return k; },
    rename(id, name) { if (id === 0) db.run("INSERT INTO settings (key, value) VALUES ('master_name', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", name); else if (!db.run('UPDATE slaves SET name = ? WHERE id = ?', name, id).changes) return false; draw(); return true; },
    move(id, by) { const all = slaves(), i = all.findIndex(s => s.id === id), j = i + by; if (i < 0 || !all[j]) return; [all[i], all[j]] = [all[j], all[i]]; db.tx(() => all.forEach((s, n) => q('UPDATE slaves SET pos = ? WHERE id = ?').run(n + 1, s.id))); db.wrote(); draw(); },
    remove(id) { db.run('DELETE FROM slaves WHERE id = ?', id); for (const l of links) if (l.id === id) l.ws.close(); draw(); },
    /** Lets a slave take over on purpose. It gets every last change first. */
    handOver(id) { const l = [...links].find(l => l.id === id); if (!l || !l.fed || l.old || l.missing || lacking.size && missing()) return false; node('held', true); state = 'handing'; back0 = now(); l.taking = true; if (l.acked >= top()) { l.taking = false; say(l, { t: 'take' }); } else feed(l); return true; },
    takeBack() { if (!up?.home || !up.open) return false; say(up, { t: 'free' }); return true; },
  };

  if (!MASTER) { if (node('acting')) { log('was in charge before the restart'); seen = now() - takeover * .7; } }
  const timer = setInterval(tick, Math.min(1000, beat)); if (!MASTER) wantAll(); else if (slaves().length) wantAll();
  return {
    MASTER, get leading() { return state === 'leading'; }, get leader() { return state === 'leading' ? here : leader || (MASTER ? null : masterUrl); }, view, health, manage, exists,
    urls: () => [MASTER ? here : masterUrl, ...slaves().map(s => s.url)].filter(Boolean),
    start() { if (state === 'leading') led(false); tick(); },
    upgrade(req, socket, head) { const row = known(req); if (!row) return false; server.handleUpgrade(req, socket, head, ws => called(ws, row)); return true; },
    /** Another server may fetch a file with its key, or with the pass we gave the master for collecting them. */
    mayFetch: req => !!known(req) || !!up?.pull && req.headers.authorization === 'Bearer ' + up.pull,
    stop() { gone = true; clearInterval(timer); for (const l of [...links, up]) l?.ws.terminate(); },
  };
}
