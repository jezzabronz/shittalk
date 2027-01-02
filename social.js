// Pins, threads, polls and events, statuses, who may do what, blocking and reports, emoji of your own, webhooks, link previews and your data.
import fs from 'node:fs';
import { token, hash, same, limiter } from './auth.js';
import { preview, outside } from './preview.js';
import { sendZip } from './zip.js';

const MAY = { invite: 'invite people', channels: 'change channels', messages: 'delete messages', people: 'kick and ban', place: 'change this place' };
const TIMES = [0, 3600, 86_400, 604_800, 2_592_000], MINUTE = 60_000;

export function makeSocial(x) {
  const { db, on, no, str, int, enter, message, channel, tell, audience, conns, send, tellUsers, refresh, may, member, mayEnter, peopleIn, push, own, forget, filePath, leading, messageViews, post, reach, posts, isGroup, owner, onMaster, servers, tellChannels, SAFE } = x;
  const calls = limiter(30, MINUTE), fast = limiter(40, 10_000), exports = limiter(3, 10 * MINUTE), tries = limiter(60, MINUTE);
  const json = s => { try { return JSON.parse(s); } catch { return null; } };
  const show = m => tell({ t: 'changed', message: messageViews([message(m.id)])[0] }, audience(channel(m.channel)));
  const toUser = (id, m) => tell(m, c => c.user.id === id);
  const s = {};

  // ---------- What was done by whom ----------
  s.log = (me, what) => db.run('INSERT INTO log (id, at, who, what) VALUES (?, ?, ?, ?)', token(9), Date.now(), me.id, what.slice(0, 300));
  on('GET', '/api/log', ({ me }) => { if (me.role === 'member') no(403, 'Only an admin can do that'); return { log: db.all('SELECT at, who, what FROM log ORDER BY at DESC LIMIT 200') }; });

  /** A line in the chat itself that says what somebody changed there. It isn't news: no notification, and nothing to read. */
  s.note = (me, c, text) => { const at = Date.now(), id = Number(db.run('INSERT INTO messages (channel, user, text, at, expires, note) VALUES (?, ?, ?, ?, ?, 1)', c.id, me.id, text.slice(0, 300), at, c.expire ? at + c.expire * 1000 : null).lastInsertRowid); tell({ t: 'message', message: messageViews([message(id)])[0] }, audience(channel(c.id))); };
  const named = ids => ids.map(i => member(i).name).join(', ');
  s.cameAndWent = (me, c, came, went) => { if (came.length) s.note(me, c, `added ${named(came)}`); if (went.length) s.note(me, c, `removed ${named(went)}`); };

  // ---------- Status, do not disturb and quiet hours ----------
  s.busy = u => u.dnd === -1 || u.dnd > Date.now();
  s.quiet = u => {
    const q = json(u.quiet); if (!q) return false; let now;
    try { const p = new Intl.DateTimeFormat('en-GB', { timeZone: q.zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()), n = k => +p.find(x => x.type === k).value; now = n('hour') * 60 + n('minute'); } catch { return false; }
    return q.from < q.to ? now >= q.from && now < q.to : now >= q.from || now < q.to;
  };
  s.view = u => { const st = json(u.status); return { dnd: s.busy(u), can: u.can ? u.can.split(',') : [], status: st && (!st.until || st.until > Date.now()) ? st : null }; };
  s.mine = u => ({ notify: u.notify, dndUntil: u.dnd, quiet: json(u.quiet), receipts: !!u.receipts, phoneToo: !!u.phone_too, pcToo: !!u.pc_too, blocks: db.all('SELECT other FROM blocks WHERE user = ?', u.id).map(b => b.other), mutes: mutes(u.id), later: queued(u.id), looks: Object.fromEntries(db.all('SELECT channel, look FROM looks WHERE user = ?', u.id).map(l => [l.channel, json(l.look)])) });
  const until = v => { const n = Math.trunc(+v || 0); return n > Date.now() && n < Date.now() + 366 * 1440 * MINUTE ? n : 0; };
  s.change = (me, b) => {
    if (b.status !== undefined) {
      const text = b.status ? str(b.status.text ?? '', 60, 'The status', 0) : '', e = b.status?.emoji ? x.emoji(b.status.emoji) : '';
      db.run('UPDATE users SET status = ? WHERE id = ?', text || e ? JSON.stringify({ text, emoji: e, until: until(b.status.until) }) : null, me.id);
    }
    if (b.dnd !== undefined) db.run('UPDATE users SET dnd = ? WHERE id = ?', b.dnd === -1 ? -1 : until(b.dnd), me.id);
    if (b.quiet !== undefined) {
      let q = null;
      if (b.quiet) { const at = v => Number.isInteger(v) && v >= 0 && v < 1440 ? v : no(400, 'That is not a time'), zone = str(b.quiet.zone, 60, 'The time zone'); try { new Intl.DateTimeFormat('en', { timeZone: zone }); } catch { no(400, 'Unknown time zone'); } q = { from: at(b.quiet.from), to: at(b.quiet.to), zone }; if (q.from === q.to) no(400, 'Quiet hours need to start and end at different times'); }
      db.run('UPDATE users SET quiet = ? WHERE id = ?', q && JSON.stringify(q), me.id);
    }
    if (b.receipts !== undefined) db.run('UPDATE users SET receipts = ? WHERE id = ?', b.receipts ? 1 : 0, me.id);
    if (b.phoneToo !== undefined) db.run('UPDATE users SET phone_too = ? WHERE id = ?', b.phoneToo ? 1 : 0, me.id);
    if (b.pcToo !== undefined) db.run('UPDATE users SET pc_too = ? WHERE id = ?', b.pcToo ? 1 : 0, me.id);
    refresh(me.id); s.tellMine(me.id);
  };
  s.tellMine = id => { const u = db.get('SELECT * FROM users WHERE id = ?', id); if (u) toUser(id, { t: 'mine', me: s.mine(u) }); };

  // ---------- Muting a chat ----------
  const mutes = id => Object.fromEntries(db.all('SELECT channel, level, until FROM mutes WHERE user = ? AND (until = 0 OR until > ?)', id, Date.now()).map(m => [m.channel, { level: m.level, until: m.until }]));
  on('POST', '/api/channels/:id/mute', ({ me, args, body }) => {
    const c = enter(me, args[0]);
    if (['none', 'mentions'].includes(body.level)) db.run('INSERT INTO mutes (user, channel, level, until) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET level = excluded.level, until = excluded.until', me.id, c.id, body.level, until(body.until)); else db.run('DELETE FROM mutes WHERE user = ? AND channel = ?', me.id, c.id);
    s.tellMine(me.id); return { ok: true };
  });
  const blocked = (a, b) => !!db.get('SELECT 1 FROM blocks WHERE user = ? AND other = ?', a, b);
  s.apart = (a, b) => blocked(a, b) || blocked(b, a);
  /** Whether somebody wants to be left alone: by everyone, in this chat or by this person. */
  s.hushed = (u, c, from, named) => {
    if (s.busy(u) || s.quiet(u) || blocked(u.id, from)) return true;
    const m = db.get('SELECT level FROM mutes WHERE user = ? AND channel = ? AND (until = 0 OR until > ?)', u.id, c.id, Date.now());
    return !!m && (m.level === 'none' || !named);
  };

  // ---------- Who has read what ----------
  /** Only people who can open this chat, and only from what was said after they came. Before 0.18.2 nothing marked that point, so there the time they joined decides. */
  s.seenIn = (me, c) => me.receipts ? Object.fromEntries(db.all(`SELECT u.*, r.last FROM reads r JOIN users u ON u.id = r.user WHERE r.channel = ? AND u.receipts = 1 AND u.banned = 0 AND r.last > r.base
    AND COALESCE((SELECT at FROM messages WHERE id = r.last), u.created + 1) > u.created`, c.id).filter(u => mayEnter(u, c)).map(u => [u.id, u.last])) : {};
  s.tellSeen = (me, c, last) => { if (me.receipts) tell({ t: 'seen', channel: c.id, user: me.id, last }, o => !!o.user.receipts && o.user.id !== me.id && mayEnter(o.user, c)); };

  // ---------- Pins ----------
  on('GET', '/api/channels/:id/pins', ({ me, args }) => ({ messages: messageViews(db.all('SELECT * FROM messages WHERE channel = ? AND pinned IS NOT NULL ORDER BY pinned DESC', enter(me, args[0]).id)) }));
  on('POST', '/api/messages/:id/pin', ({ me, args, body }) => {
    const m = message(args[0]), c = enter(me, m.channel);
    if (body.on && !m.pinned && db.get('SELECT COUNT(*) n FROM messages WHERE channel = ? AND pinned IS NOT NULL', c.id).n >= 50) no(400, 'There are 50 pinned messages here already. Unpin one first.');
    if (m.note) no(400, 'This line can\'t be pinned'); db.run('UPDATE messages SET pinned = ? WHERE id = ?', body.on ? m.pinned || Date.now() : null, m.id); show(m); if (!!body.on !== !!m.pinned) s.note(me, c, body.on ? 'pinned a message' : 'unpinned a message'); return { ok: true };
  });

  // ---------- Threads ----------
  s.rootOf = (id, c) => { const m = message(id); if (m.channel !== c.id || m.thread || m.note) no(400, 'You can\'t start a thread there'); return m; };
  s.inThread = m => [...new Set([m.user, ...db.all('SELECT DISTINCT user FROM messages WHERE thread = ?', m.id).map(r => r.user)])];
  on('GET', '/api/messages/:id/thread', ({ me, args }) => { const m = message(args[0]); enter(me, m.channel); return { messages: messageViews([m, ...db.all('SELECT * FROM (SELECT * FROM messages WHERE thread = ? ORDER BY id DESC LIMIT 500) ORDER BY id', m.id)]) }; });

  // ---------- Polls and events ----------
  s.cardOf = c => {
    if (c == null) return null;
    if (c.kind === 'poll') { const options = (Array.isArray(c.options) ? c.options : []).slice(0, 10).map(o => str(o, 80, 'A choice', 0)).filter(Boolean); if (new Set(options).size < 2) no(400, 'A poll needs at least two different choices'); return { card: JSON.stringify({ kind: 'poll', title: str(c.title, 200, 'The question'), options: [...new Set(options)], many: !!c.many }), remind: null }; }
    if (c.kind !== 'event') no(400, 'Unknown kind');
    const at = Math.trunc(+c.at || 0), before = [0, 10, 60, 1440].includes(c.remind) ? c.remind : null; if (at < Date.now() || at > Date.now() + 5 * 366 * 1440 * MINUTE) no(400, 'Choose a time in the future');
    return { card: JSON.stringify({ kind: 'event', title: str(c.title, 200, 'The name'), at, where: str(c.where ?? '', 200, 'The place', 0) }), remind: before === null ? null : Math.max(Date.now(), at - before * MINUTE) };
  };
  s.more = m => {
    const r = m.thread ? null : db.get('SELECT COUNT(*) n, MAX(at) last FROM messages WHERE thread = ?', m.id), card = json(m.card);
    if (card) { const n = card.kind === 'poll' ? card.options.length : 3; card.votes = Array.from({ length: n }, () => []); for (const v of db.all('SELECT user, choice FROM votes WHERE message = ?', m.id)) card.votes[v.choice]?.push(v.user); }
    return { ...(m.pinned && { pinned: true }), ...(m.thread && { thread: m.thread }), ...(r?.n && { replies: r }), ...(card && { card }), ...(m.expires && { expires: m.expires }), ...(m.preview && { preview: json(m.preview) }), ...(m.hook && { hook: m.hook }), ...(m.note && { note: true }) };
  };
  on('POST', '/api/messages/:id/vote', ({ me, args, body }) => {
    const m = message(args[0]), c = enter(me, m.channel), card = json(m.card) || no(400, 'That is not a poll'), n = body.choice; if (fast.hit('v' + me.id)) no(429, 'Slow down a little');
    if (!Number.isInteger(n) || n < 0 || n >= (card.kind === 'poll' ? card.options.length : 3)) no(400, 'That is not one of the choices');
    db.tx(() => { const had = db.run('DELETE FROM votes WHERE message = ? AND user = ? AND choice = ?', m.id, me.id, n).changes; if (had) return; if (!card.many) db.run('DELETE FROM votes WHERE message = ? AND user = ?', m.id, me.id); db.run('INSERT INTO votes (message, user, choice) VALUES (?, ?, ?)', m.id, me.id, n); });
    show(m); return { ok: true };
  });
  function remind() {
    for (const m of db.all('SELECT * FROM messages WHERE remind <= ?', Date.now())) {
      db.run('UPDATE messages SET remind = NULL WHERE id = ?', m.id); const e = json(m.card), c = channel(m.channel); if (!e || !c || Date.now() > e.at + 60 * MINUTE) continue;
      for (const id of new Set([m.user, ...db.all('SELECT user FROM votes WHERE message = ? AND choice < 2', m.id).map(v => v.user)])) {
        const u = db.get('SELECT * FROM users WHERE id = ? AND banned = 0', id); if (!u || !mayEnter(u, c) || s.busy(u)) continue;
        toUser(id, { t: 'remind', channel: c.id, message: m.id, title: e.title, at: e.at, where: e.where }); const left = Math.round((e.at - Date.now()) / MINUTE);
        push(id, { title: e.title, body: (left < 2 ? 'Starting now' : left < 90 ? `In ${left} minutes` : `In ${Math.round(left / 60)} hours`) + (e.where ? `, ${e.where}` : ''), channel: c.id, tag: 'e' + m.id }, 3600);
      }
    }
  }

  // ---------- Messages that go by themselves ----------
  /** Takes a message away, with its files and everything said in its thread. */
  s.remove = m => {
    const c = channel(m.channel), all = [...db.all('SELECT * FROM messages WHERE thread = ?', m.id), m];
    for (const r of all) { db.all('SELECT id FROM files WHERE message = ?', r.id).forEach(f => forget(f.id)); db.run('DELETE FROM messages WHERE id = ?', r.id); }
    tell({ t: 'gone', id: m.id, channel: c.id, ...(m.thread && { thread: m.thread }) }, audience(c));
    const root = m.thread && db.get('SELECT * FROM messages WHERE id = ?', m.thread); if (root) show(root);
  };
  on('POST', '/api/channels/:id/expire', ({ me, args, body }) => {
    const c = enter(me, args[0]), n = TIMES.includes(body.seconds) ? body.seconds : no(400, 'Choose one of the times'); if (c.kind !== 'dm') may(me, 'channels');
    db.run('UPDATE channels SET expire = ? WHERE id = ?', n, c.id); if (c.kind !== 'dm') s.log(me, n ? `made new messages in ${c.name} disappear after ${n / 3600} hours` : `stopped messages in ${c.name} from disappearing`); tellChannels(); if (n !== c.expire) s.note(me, channel(c.id), n ? `made new messages disappear after ${{ 3600: 'an hour', 86400: 'a day', 604800: 'a week', 2592000: '30 days' }[n]}` : 'stopped messages from disappearing'); return { ok: true };
  });
  s.sweep = () => {
    if (!leading()) return;
    try { for (const m of db.all('SELECT * FROM messages WHERE expires <= ? LIMIT 500', Date.now())) if (db.get('SELECT 1 FROM messages WHERE id = ?', m.id)) s.remove(m); remind(); goOut(); } catch (e) { console.error('sweeping:', e.message); }
  };
  setInterval(s.sweep, +(process.env.SWEEP_MS || 10_000)).unref();

  // ---------- Blocking and reporting ----------
  on('POST', '/api/blocks', ({ me, body }) => {
    const them = member(body.user); if (them.id === me.id) no(400, 'That\'s you');
    if (body.on) db.run('INSERT INTO blocks (user, other) VALUES (?, ?) ON CONFLICT DO NOTHING', me.id, them.id); else db.run('DELETE FROM blocks WHERE user = ? AND other = ?', me.id, them.id);
    s.tellMine(me.id); return { ok: true };
  });
  const waiting = () => db.get('SELECT COUNT(*) n FROM reports WHERE done = 0').n, watches = u => u.role !== 'member' || s.view(u).can.includes('people');
  s.reports = u => watches(u) ? waiting() : 0;
  const tellReports = () => tell({ t: 'reports', n: waiting() }, c => watches(c.user));
  on('POST', '/api/messages/:id/report', ({ me, args, body }) => {
    const m = message(args[0]); enter(me, m.channel); if (m.user === me.id) no(400, 'That is your own message'); if (fast.hit('p' + me.id)) no(429, 'Slow down a little');
    if (db.get('SELECT 1 FROM reports WHERE message = ? AND by = ? AND done = 0', m.id, me.id)) return { ok: true };
    const card = json(m.card), text = m.text || card?.title || db.all('SELECT name FROM files WHERE message = ? AND used IS NOT ?', m.id, 'preview').map(f => f.name).join(', ') || 'A GIF or sticker';
    db.run('INSERT INTO reports (id, message, channel, about, by, text, reason, at, done) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)', token(9), m.id, m.channel, m.user, me.id, text.slice(0, 1000), str(body.reason ?? '', 300, 'The reason', 0), Date.now());
    tellReports(); return { ok: true };
  });
  on('GET', '/api/reports', ({ me }) => { may(me, 'people'); return { reports: db.all('SELECT * FROM reports WHERE done = 0 ORDER BY at DESC LIMIT 100').map(r => ({ ...r, canSee: mayEnter(me, channel(r.channel)), private: channel(r.channel)?.kind === 'dm', gone: !db.get('SELECT 1 FROM messages WHERE id = ?', r.message) })) }; });
  on('POST', '/api/reports/:id/done', ({ me, args, body }) => {
    may(me, 'people'); const r = db.get('SELECT * FROM reports WHERE id = ? AND done = 0', args[0]) || no(404, 'Somebody already dealt with that');
    const m = body.remove && db.get('SELECT * FROM messages WHERE id = ?', r.message); if (m) s.remove(m);   // a reported message may go, even from a private chat: somebody in it asked for help
    db.run('UPDATE reports SET done = 1 WHERE id = ?', r.id); s.log(me, `${m ? 'deleted a reported message' : 'closed a report'} about ${member(r.about).name}`); tellReports(); return { ok: true };
  });

  // ---------- What members may do ----------
  s.setCan = (me, them, list) => { const can = Object.keys(MAY).filter(k => Array.isArray(list) && list.includes(k)); db.run('UPDATE users SET can = ? WHERE id = ?', can.join(','), them.id); s.log(me, can.length ? `let ${them.name} ${can.map(k => MAY[k]).join(', ')}` : `took back everything ${them.name} was allowed to do`); };

  // ---------- Emoji and stickers of our own ----------
  s.emojis = () => db.all('SELECT id, name, file, user, sticker FROM emojis ORDER BY name');
  s.isEmoji = e => /^:[\w-]{2,24}:$/.test(e) && !!db.get('SELECT 1 FROM emojis WHERE name = ? AND sticker = 0', e.slice(1, -1));
  const tellEmojis = () => tell({ t: 'emojis', emojis: s.emojis() });
  on('POST', '/api/emojis', ({ me, body }) => {
    const name = str(body.name, 24, 'The name', 2).toLowerCase(), sticker = body.sticker ? 1 : 0; if (!/^[\w-]+$/.test(name)) no(400, 'Use letters, numbers, dashes and underscores for the name');
    if (db.get('SELECT 1 FROM emojis WHERE name = ?', name)) no(409, 'There is already one with that name'); if (db.get('SELECT COUNT(*) n FROM emojis').n >= 300) no(400, 'That is enough. Delete some first.');
    own(me, body.file, 'emoji', /^image\//, sticker ? 2_097_152 : 1_048_576); db.run('INSERT INTO emojis (id, name, file, user, sticker) VALUES (?, ?, ?, ?, ?)', token(9), name, body.file, me.id, sticker); tellEmojis(); return { ok: true };
  });
  on('DELETE', '/api/emojis/:id', ({ me, args }) => { const e = db.get('SELECT * FROM emojis WHERE id = ?', args[0]) || no(404, 'That one is gone'); if (e.user !== me.id) { may(me, 'messages'); s.log(me, `deleted the ${e.sticker ? 'sticker' : 'emoji'} ${e.name}`); } db.run('DELETE FROM emojis WHERE id = ?', e.id); forget(e.file); tellEmojis(); return { ok: true }; });
  s.stickerOf = id => { const e = db.get('SELECT * FROM emojis WHERE id = ? AND sticker = 1', String(id)) || no(404, 'That sticker is gone'); return JSON.stringify({ url: '/files/' + e.file, w: 180, h: 180, title: e.name }); };

  // ---------- Webhooks ----------
  const hookable = (me, id) => { may(me, 'channels'); const c = enter(me, id); return c.kind === 'dm' ? no(400, 'Webhooks are for channels') : c; };
  on('GET', '/api/channels/:id/hooks', ({ me, args }) => ({ hooks: db.all('SELECT id, name, by, created FROM hooks WHERE channel = ? ORDER BY created', hookable(me, args[0]).id) }));
  on('POST', '/api/channels/:id/hooks', ({ me, args, body }) => {
    const c = hookable(me, args[0]), name = str(body.name, 32, 'The name'), id = token(9), key = token(24); if (db.get('SELECT COUNT(*) n FROM hooks WHERE channel = ?', c.id).n >= 20) no(400, 'That is enough webhooks');
    db.run('INSERT INTO hooks (id, channel, name, hash, by, created) VALUES (?, ?, ?, ?, ?, ?)', id, c.id, name, hash(key), me.id, Date.now()); s.log(me, `made the webhook ${name} in ${c.name}`); s.note(me, c, `made the webhook ${name}`); return { id, path: `/api/hooks/${id}/${key}` };
  });
  on('DELETE', '/api/hooks/:id', ({ me, args }) => { const w = db.get('SELECT * FROM hooks WHERE id = ?', args[0]) || no(404, 'That webhook is gone'); hookable(me, w.channel); db.run('DELETE FROM hooks WHERE id = ?', w.id); s.log(me, `deleted the webhook ${w.name}`); s.note(me, channel(w.channel), `deleted the webhook ${w.name}`); return { ok: true }; });
  /** Another program posts here. The key in the address is all it needs, so there is no session and no cookie involved. */
  on('POST', '/api/hooks/:id/:key', ({ args, body, from }) => {
    if (tries.blocked(from)) no(429, 'Too many tries'); const w = db.get('SELECT * FROM hooks WHERE id = ?', args[0]); if (!w || !same(w.hash, hash(args[1]))) { tries.hit(from); no(404, 'No such webhook'); }
    if (calls.hit(w.id)) no(429, 'At most 30 messages a minute'); post(channel(w.channel), member(w.by), { text: str(body.text ?? body.content ?? body.message, 4000, 'The text'), hook: w.name }); return { ok: true };
  }, true);

  // ---------- Link previews ----------
  const ok = process.env.PREVIEWS_ANYWHERE === '1' ? () => true : outside; let looking = 0;   // that setting is for the tests only
  s.linkIn = text => /(?:^|\s)(https?:\/\/[^\s<>"|]+)/.exec(text.replace(/```[\s\S]*?```|`[^`\n]+`|\|\|[\s\S]+?\|\|/g, ' '))?.[1].replace(/[.,!?:;'")\]]+$/, '');
  s.look = async id => {
    const before = db.get('SELECT * FROM messages WHERE id = ?', id), url = before && s.linkIn(before.text); if (!url || db.setting('previews') === '0' || looking >= 5) return; looking++;
    try {
      const p = await preview(url, ok), now = p && leading() && db.get('SELECT * FROM messages WHERE id = ?', id); if (!now || s.linkIn(now.text) !== url) return;
      let image = null; if (p.image) { image = token(18); fs.writeFileSync(filePath(image), p.image.body); db.run('INSERT INTO files (id, user, name, type, size, at, message, used) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', image, now.user, 'preview', p.image.type, p.image.body.length, Date.now(), id, 'preview'); }
      db.run('UPDATE messages SET preview = ? WHERE id = ?', JSON.stringify({ url, title: p.title, text: p.text, site: p.site, image }), id); show(now);
    } catch { /* no preview, then */ } finally { looking--; }
  };
  s.unlook = id => { db.all("SELECT id FROM files WHERE message = ? AND used = 'preview'", id).forEach(f => forget(f.id)); db.run('UPDATE messages SET preview = NULL WHERE id = ?', id); };

  // ---------- Messages for later ----------
  const fileRows = ids => ids.map(i => db.get('SELECT id, name, type, size FROM files WHERE id = ?', i)).filter(Boolean), YEAR = 366 * 1440 * MINUTE;
  const queued = id => db.all('SELECT * FROM later WHERE user = ? ORDER BY at', id).map(l => ({ id: l.id, channel: l.channel, text: l.text, at: l.at, files: fileRows(json(l.files) || []), ...(l.problem && { problem: l.problem }) }));
  const moment = v => Number.isSafeInteger(v) && v > Date.now() && v < Date.now() + YEAR ? v : no(400, 'Choose a time in the future, within a year');
  const wait = (me, id) => db.get('SELECT * FROM later WHERE id = ? AND user = ?', id, me.id) || no(404, 'That message is not waiting any more');
  on('POST', '/api/channels/:id/later', ({ me, args, body }) => {
    const c = enter(me, args[0]); if (posts.hit('u' + me.id)) no(429, 'Slow down a little'); reach(me, c);
    const files = Array.isArray(body.files) ? [...new Set(body.files.slice(0, 10).map(String))] : [], text = str(body.text ?? '', 4000, 'The message', files.length ? 0 : 1), at = moment(body.at);
    if (body.reply && message(body.reply).channel !== c.id) no(400, 'You can only reply in the same channel'); if (db.get('SELECT COUNT(*) n FROM later WHERE user = ?', me.id).n >= 50) no(400, 'You already have 50 messages waiting');
    const id = token(9); db.tx(() => { files.forEach(f => own(me, f, 'later')); db.run('INSERT INTO later (id, user, channel, text, files, reply, at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, me.id, c.id, text, JSON.stringify(files), body.reply || null, at); });
    s.tellMine(me.id); return { id };
  });
  on('PATCH', '/api/later/:id', ({ me, args, body }) => {
    const l = wait(me, args[0]), text = body.text === undefined ? l.text : str(body.text, 4000, 'The message', l.files === '[]' ? 1 : 0), at = body.at === undefined ? l.at : moment(body.at);
    db.run('UPDATE later SET text = ?, at = ?, problem = ? WHERE id = ?', text, at, body.at === undefined ? l.problem : null, l.id); s.tellMine(me.id); return { ok: true };
  });
  on('DELETE', '/api/later/:id', ({ me, args }) => { db.run('DELETE FROM later WHERE id = ?', wait(me, args[0]).id); s.orphans(); s.tellMine(me.id); return { ok: true }; });
  on('POST', '/api/later/:id/now', ({ me, args }) => { const l = wait(me, args[0]); if (posts.hit('u' + me.id)) no(429, 'Slow down a little'); const why = sendOff(l); s.tellMine(me.id); return why ? no(400, why) : { ok: true }; });
  /** Sends one. If that can't be done, it stays, and says why. */
  function sendOff(l) {
    const u = db.get('SELECT * FROM users WHERE id = ?', l.user), c = channel(l.channel);
    try { if (u.banned || !mayEnter(u, c)) no(403, 'You are no longer in that chat'); reach(u, c); post(c, u, { text: l.text, files: json(l.files) || [], reply: l.reply, later: l.id }); }
    catch (e) { if (!db.get('SELECT 1 FROM later WHERE id = ?', l.id)) { console.error('after sending:', e.message); return; } const ours = Number.isInteger(e.code); if (!ours) console.error('sending later:', e); const why = ours ? e.message : 'Something went wrong'; db.run('UPDATE later SET problem = ? WHERE id = ?', why, l.id); return why; }
  }
  function goOut() {
    // Two servers that couldn't see each other may both have sent one. Then the first stays, with whatever belongs to it.
    for (const d of db.all('SELECT MIN(id) keep, later FROM messages WHERE later IS NOT NULL GROUP BY later HAVING COUNT(*) > 1')) for (const m of db.all('SELECT * FROM messages WHERE later = ? AND id != ?', d.later, d.keep)) { db.run('UPDATE files SET message = ? WHERE message = ?', d.keep, m.id); db.run('UPDATE messages SET thread = ? WHERE thread = ?', d.keep, m.id); db.run('UPDATE messages SET reply = ? WHERE reply = ?', d.keep, m.id); s.remove(m); show({ ...m, id: d.keep }); }
    for (const l of db.all('SELECT * FROM later WHERE at <= ? AND problem IS NULL ORDER BY at LIMIT 50', Date.now())) {
      const why = sendOff(l); s.tellMine(l.user); if (!why) continue;
      toUser(l.user, { t: 'late', channel: l.channel, why }); push(l.user, { title: 'A message for later was not sent', body: why, channel: l.channel, tag: 'l' + l.id }, 86_400);
    }
  }

  // ---------- How a chat looks ----------
  const PATTERNS = ['', 'glow', 'dots', 'squares'];
  const looksWith = pic => [db.all("SELECT user FROM looks WHERE json_extract(look, '$.pic') = ?", pic), db.all("SELECT * FROM channels WHERE json_extract(look, '$.pic') = ?", pic)];
  s.maySee = (me, f) => { if (f.used === 'icon') return f.user === me.id || db.all('SELECT what FROM icons WHERE icon = ?', f.id).some(i => iconFor(me, i.what)); const [own, shared] = looksWith(f.id); return f.user === me.id || own.some(l => l.user === me.id) || shared.some(c => mayEnter(me, c)); };
  /** Takes away pictures no chat uses any more, and files of messages that won't be sent. */
  s.orphans = () => { for (const f of db.all(`SELECT id FROM files f WHERE message IS NULL AND (used = 'look' AND NOT EXISTS (SELECT 1 FROM looks WHERE json_extract(look, '$.pic') = f.id) AND NOT EXISTS (SELECT 1 FROM channels WHERE json_extract(look, '$.pic') = f.id)
    OR used = 'icon' AND NOT EXISTS (SELECT 1 FROM icons WHERE icon = f.id) OR used = 'later' AND NOT EXISTS (SELECT 1 FROM later l, json_each(l.files) e WHERE e.value = f.id))`)) forget(f.id); };
  on('POST', '/api/channels/:id/look', ({ me, args, body }) => {
    const c = enter(me, args[0]), all = !!body.everyone, b = body.look; if (fast.hit('l' + me.id)) no(429, 'Slow down a little'); if (all && c.kind !== 'dm') may(me, 'channels'); let look = null;
    if (b) {
      const mine = json(db.get('SELECT look FROM looks WHERE user = ? AND channel = ?', me.id, c.id)?.look), part = (v, max, usual) => Number.isInteger(v) && v >= 0 && v <= max ? v : usual; look = {};
      if (Number.isInteger(b.hue) && b.hue >= 0 && b.hue < 360) look.hue = b.hue;
      if (b.pic) { look.pic = String(b.pic); look.shade = part(b.shade, 90, 30); look.blur = part(b.blur, 20, 0); look.solid = part(b.solid, 100, 84); if (![mine?.pic, json(c.look)?.pic].includes(look.pic)) own(me, look.pic, 'look', /^image\//, 10_485_760); } else if (PATTERNS.includes(b.back) && b.back) look.back = b.back;
    }
    const kept = look && JSON.stringify(look);
    if (all) { db.run('UPDATE channels SET look = ? WHERE id = ?', kept, c.id); if (look) db.run('DELETE FROM looks WHERE user = ? AND channel = ?', me.id, c.id); if (c.kind !== 'dm') s.log(me, `changed how ${c.name} looks for everyone`); }
    else if (look) db.run('INSERT INTO looks (user, channel, look) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET look = excluded.look', me.id, c.id, kept); else db.run('DELETE FROM looks WHERE user = ? AND channel = ?', me.id, c.id);
    s.orphans(); s.tellMine(me.id); if (all) { tellChannels(); if (kept !== c.look) s.note(me, c, look ? 'changed how this chat looks' : 'set this chat back to the usual look'); } return { ok: true };
  });

  // ---------- Icons for channels, groups, servers and the whole place ----------
  const iconFor = (me, what) => what[0] !== 'c' || mayEnter(me, channel(what.slice(1)));
  s.icons = me => Object.fromEntries(db.all('SELECT what, icon FROM icons').filter(i => iconFor(me, i.what)).map(i => [i.what, i.icon]));
  const tellIcons = () => { for (const c of conns) send(c, { t: 'icons', icons: s.icons(c.user) }); };
  /** For something that is gone. The next channel may get its number. */
  s.bare = what => { if (db.run('DELETE FROM icons WHERE what = ?', what).changes) tellIcons(); s.orphans(); };
  on('POST', '/api/icons/:what', ({ me, args: [what], body }) => {
    const [, kind, id] = /^(c|s)(\d{1,9})$/.exec(what) || []; if (fast.hit('i' + me.id)) no(429, 'Slow down a little'); let name = 'this place';
    if (what === 'place') may(me, 'place');
    else if (kind === 's') { owner(me); onMaster(); name = 'the server ' + (servers().find(x => x.id === +id) || no(404, 'Not found')).name; }
    else if (kind === 'c') { const c = enter(me, id); what = 'c' + c.id; name = c.name; if (c.kind === 'dm') { if (!isGroup(c)) no(400, 'A chat of two shows the other person'); } else may(me, 'channels'); }
    else no(404, 'Not found'); if (kind === 's') what = 's' + +id;
    const icon = body.file ? String(body.file) : body.emoji ? 'e:' + x.emoji(body.emoji) : null; if (body.file) own(me, icon, 'icon', /^image\//, 2_097_152);
    if (icon) db.run('INSERT INTO icons (what, icon) VALUES (?, ?) ON CONFLICT DO UPDATE SET icon = excluded.icon', what, icon); else db.run('DELETE FROM icons WHERE what = ?', what);
    s.orphans(); tellIcons(); if (kind !== 'c' || channel(id).kind !== 'dm') s.log(me, `changed the icon of ${name}`); if (kind === 'c') s.note(me, channel(id), icon ? 'changed the icon' : 'removed the icon'); return { ok: true };
  });

  // ---------- Every picture and file of a chat ----------
  const KINDS = { media: "(f.type LIKE 'image/%' OR f.type LIKE 'video/%')", sound: "f.type LIKE 'audio/%'", files: "f.type NOT LIKE 'image/%' AND f.type NOT LIKE 'video/%' AND f.type NOT LIKE 'audio/%'" };
  on('GET', '/api/channels/:id/files', ({ me, args, query }) => {
    const c = enter(me, args[0]), kind = Object.hasOwn(KINDS, query.get('kind')) ? KINDS[query.get('kind')] : no(400, 'Choose what to look for'), before = query.get('before') ? int(query.get('before')) : Number.MAX_SAFE_INTEGER;
    let rows = db.all(`SELECT f.id, f.name, f.type, f.size, m.id message, m.thread, m.user, m.at, m.hook FROM files f JOIN messages m ON m.id = f.message WHERE m.channel = ? AND m.id < ? AND f.used IS NOT 'preview' AND ${kind} ORDER BY m.id DESC, f.rowid LIMIT 61`, c.id, before);
    const more = rows.length > 60; if (more) { const last = rows.at(-1).message; rows = rows.filter(r => r.message !== last); }   // a message's files stay together
    return { more, files: rows };
  });

  // ---------- Your data ----------
  s.export = async (res, me) => {
    if (exports.hit('u' + me.id)) no(429, 'You just did that. Wait 10 minutes.');
    const name = c => c.kind !== 'dm' ? '#' + c.name : 'Private: ' + (c.name || peopleIn(c).filter(i => i !== me.id).map(i => db.get('SELECT name FROM users WHERE id = ?', i)?.name).join(', ')), names = new Map(), when = t => t && new Date(t).toISOString();
    const files = [], left = []; let total = 0;
    for (const f of db.all("SELECT * FROM files WHERE user = ? AND used IS NOT 'preview' ORDER BY at", me.id)) { const file = `files/${f.id.slice(0, 8)}-${f.name.replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(-80)}`; if (total + f.size > 3.5e9 || files.length > 60_000 || !fs.existsSync(filePath(f.id))) { left.push(f.name); continue; } total += f.size; files.push({ name: file, path: filePath(f.id), message: f.message }); }
    const messages = db.all('SELECT * FROM messages WHERE user = ? AND hook IS NULL AND note IS NULL ORDER BY id', me.id).map(m => { if (!names.has(m.channel)) names.set(m.channel, name(channel(m.channel))); return { in: names.get(m.channel), at: when(m.at), text: m.text, edited: when(m.edited) || undefined, poll_or_event: json(m.card) || undefined, gif: json(m.gif)?.url, files: files.filter(f => f.message === m.id).map(f => f.name) }; });
    const data = { name: me.name, role: me.role, joined: when(me.created), status: json(me.status), messages, reactions: db.all('SELECT r.emoji, r.message FROM reactions r WHERE r.user = ?', me.id), votes: db.all('SELECT message, choice FROM votes WHERE user = ?', me.id), waiting_to_be_sent: queued(me.id).map(l => ({ in: name(channel(l.channel)), at: when(l.at), text: l.text, files: l.files.map(f => f.name) })), files_left_out: left };
    res.writeHead(200, { ...SAFE, 'content-type': 'application/zip', 'cache-control': 'no-store', 'content-disposition': `attachment; filename="my-data.zip"` }); await sendZip(res, [{ name: 'my-data.json', body: Buffer.from(JSON.stringify(data, null, 2)) }, ...files]);
  };
  return s;
}
