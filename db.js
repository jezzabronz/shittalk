import { DatabaseSync } from 'node:sqlite';

export function openDb(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, pass TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member', hue INTEGER NOT NULL DEFAULT 0, avatar TEXT, notify TEXT NOT NULL DEFAULT 'all',
      banned INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (
      hash TEXT PRIMARY KEY, user INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, seen INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS invites (
      code TEXT PRIMARY KEY, by INTEGER REFERENCES users ON DELETE CASCADE, uses INTEGER NOT NULL, expires INTEGER NOT NULL,
      reset INTEGER REFERENCES users ON DELETE CASCADE, setup INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS channels (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, pos INTEGER NOT NULL DEFAULT 0,
      a INTEGER REFERENCES users ON DELETE CASCADE, b INTEGER REFERENCES users ON DELETE CASCADE, UNIQUE (a, b));
    CREATE TABLE IF NOT EXISTS members (   -- who is in a private chat of more than two. Those of two use a and b
      channel INTEGER NOT NULL REFERENCES channels ON DELETE CASCADE, user INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, PRIMARY KEY (channel, user));
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT, channel INTEGER NOT NULL REFERENCES channels ON DELETE CASCADE,
      user INTEGER NOT NULL REFERENCES users, text TEXT NOT NULL, reply INTEGER, at INTEGER NOT NULL, edited INTEGER);
    CREATE INDEX IF NOT EXISTS messages_channel ON messages (channel, id);
    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY, user INTEGER NOT NULL REFERENCES users, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL,
      at INTEGER NOT NULL, message INTEGER REFERENCES messages ON DELETE SET NULL, used TEXT);
    CREATE INDEX IF NOT EXISTS files_message ON files (message);
    CREATE TABLE IF NOT EXISTS reactions (
      message INTEGER NOT NULL REFERENCES messages ON DELETE CASCADE, user INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
      emoji TEXT NOT NULL, PRIMARY KEY (message, user, emoji));
    CREATE TABLE IF NOT EXISTS reads (
      user INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, channel INTEGER NOT NULL REFERENCES channels ON DELETE CASCADE,
      last INTEGER NOT NULL, PRIMARY KEY (user, channel));
    CREATE TABLE IF NOT EXISTS tracks (   -- music for the mixing deck
      id INTEGER PRIMARY KEY AUTOINCREMENT, channel INTEGER NOT NULL REFERENCES channels ON DELETE CASCADE, name TEXT NOT NULL, file TEXT NOT NULL REFERENCES files,
      user INTEGER NOT NULL REFERENCES users, long REAL NOT NULL, bpm REAL NOT NULL, first REAL NOT NULL, peaks TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS decks (channel INTEGER PRIMARY KEY REFERENCES channels ON DELETE CASCADE, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS links (   -- soundboard sounds that stay online: only the address is kept
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, emoji TEXT NOT NULL, url TEXT NOT NULL UNIQUE, credit TEXT NOT NULL, user INTEGER NOT NULL REFERENCES users);
    CREATE TABLE IF NOT EXISTS sounds (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, emoji TEXT NOT NULL, file TEXT NOT NULL REFERENCES files, user INTEGER NOT NULL REFERENCES users);
    CREATE TABLE IF NOT EXISTS loops (
      channel INTEGER PRIMARY KEY REFERENCES channels ON DELETE CASCADE, bpm INTEGER NOT NULL, start REAL NOT NULL, empty REAL);
    CREATE TABLE IF NOT EXISTS pads (
      id INTEGER PRIMARY KEY AUTOINCREMENT, channel INTEGER NOT NULL REFERENCES channels ON DELETE CASCADE, slot INTEGER NOT NULL,
      name TEXT NOT NULL, file TEXT NOT NULL REFERENCES files, user INTEGER NOT NULL REFERENCES users, bars INTEGER NOT NULL, bpm INTEGER NOT NULL,
      volume REAL NOT NULL DEFAULT 0.8, live INTEGER NOT NULL DEFAULT 0, at REAL NOT NULL DEFAULT 0, UNIQUE (channel, slot));
    CREATE TABLE IF NOT EXISTS slaves (   -- servers that keep a copy and can take over, in order
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, url TEXT, pos INTEGER NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS votes (   -- for polls, and for who comes to an event: 0 yes, 1 maybe, 2 no
      message INTEGER NOT NULL REFERENCES messages ON DELETE CASCADE, user INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, choice INTEGER NOT NULL, PRIMARY KEY (message, user, choice));
    CREATE TABLE IF NOT EXISTS mutes (
      user INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, channel INTEGER NOT NULL REFERENCES channels ON DELETE CASCADE, level TEXT NOT NULL, until INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user, channel));
    CREATE TABLE IF NOT EXISTS blocks (
      user INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, other INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, PRIMARY KEY (user, other));
    CREATE TABLE IF NOT EXISTS hooks (   -- addresses where other programs can post
      id TEXT PRIMARY KEY, channel INTEGER NOT NULL REFERENCES channels ON DELETE CASCADE, name TEXT NOT NULL, hash TEXT NOT NULL, by INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS reports (   -- with a copy of the words, because the message may be gone by the time somebody looks
      id TEXT PRIMARY KEY, message INTEGER NOT NULL, channel INTEGER NOT NULL, about INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, by INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
      text TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS log (id TEXT PRIMARY KEY, at INTEGER NOT NULL, who INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, what TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS emojis (   -- emoji and stickers of our own
      id TEXT PRIMARY KEY, name TEXT NOT NULL, file TEXT NOT NULL REFERENCES files, user INTEGER NOT NULL REFERENCES users, sticker INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS later (   -- messages waiting for their time. problem says why one couldn't go
      id TEXT PRIMARY KEY, user INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, channel INTEGER NOT NULL REFERENCES channels ON DELETE CASCADE, text TEXT NOT NULL, files TEXT NOT NULL DEFAULT '[]', reply INTEGER, at INTEGER NOT NULL, problem TEXT);
    CREATE TABLE IF NOT EXISTS looks (   -- how somebody dressed up a chat for themselves. The one for everyone is in channels
      user INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, channel INTEGER NOT NULL REFERENCES channels ON DELETE CASCADE, look TEXT NOT NULL, PRIMARY KEY (user, channel));
    CREATE TABLE IF NOT EXISTS icons (what TEXT PRIMARY KEY, icon TEXT NOT NULL);   -- what: place, c and a channel, or s and a server. icon: a file, or e: and an emoji
    CREATE TABLE IF NOT EXISTS push (
      endpoint TEXT PRIMARY KEY, user INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, keys TEXT NOT NULL);
  `);
  const LATER = {   // columns that came after the first version
    messages: ['gif TEXT', 'pinned INTEGER', 'thread INTEGER', 'card TEXT', 'remind INTEGER', 'expires INTEGER', 'preview TEXT', 'hook TEXT', 'later TEXT', 'note INTEGER'],
    users: ["can TEXT NOT NULL DEFAULT ''", 'status TEXT', 'dnd INTEGER NOT NULL DEFAULT 0', 'quiet TEXT', 'receipts INTEGER NOT NULL DEFAULT 1', 'phone_too INTEGER NOT NULL DEFAULT 0', 'pc_too INTEGER NOT NULL DEFAULT 0'],   // the last two: notify there even while Sh!tTalk is open somewhere
    push: ['phone INTEGER'],
    channels: ['private INTEGER NOT NULL DEFAULT 0', 'expire INTEGER NOT NULL DEFAULT 0', 'look TEXT'],
    reads: ['base INTEGER NOT NULL DEFAULT 0'],   // where somebody came in. Up to there nothing is unread, but that doesn't mean they saw it
  };
  for (const [t, cols] of Object.entries(LATER)) { const has = db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name); for (const c of cols) if (!has.includes(c.split(' ')[0])) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c}`); }
  db.exec(`CREATE INDEX IF NOT EXISTS messages_thread ON messages (thread) WHERE thread IS NOT NULL; CREATE INDEX IF NOT EXISTS messages_expires ON messages (expires) WHERE expires IS NOT NULL;
    CREATE INDEX IF NOT EXISTS messages_remind ON messages (remind) WHERE remind IS NOT NULL; CREATE INDEX IF NOT EXISTS messages_later ON messages (later) WHERE later IS NOT NULL;`);
  db.function('low', { deterministic: true }, s => s == null ? '' : String(s).toLowerCase());   // SQLite's own only knows English letters
  const cache = new Map();
  const q = sql => cache.get(sql) ?? cache.set(sql, db.prepare(sql)).get(sql);
  return {
    raw: db, guard: null, wrote: null, moved: null,
    nextId: t => q(`SELECT COALESCE(MAX(id), 0) + 1 n FROM ${t}`).get().n,
    get: (sql, ...a) => q(sql).get(...a),
    all: (sql, ...a) => q(sql).all(...a),
    run(sql, ...a) { this.guard?.(); const out = q(sql).run(...a); this.wrote?.(); return out; },   // a server that isn't in charge may not write
    setting(key, make) {
      const row = this.get('SELECT value FROM settings WHERE key = ?', key);
      if (row || !make) return row?.value;
      const value = make();
      this.run('INSERT INTO settings VALUES (?, ?)', key, value);
      return value;
    },
    tx(work) {
      this.guard?.();
      db.exec('BEGIN IMMEDIATE');
      try { const out = work(); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    close: () => db.close(),
  };
}
