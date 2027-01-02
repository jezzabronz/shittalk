// Threads, pins, polls and events, statuses, muting, blocking, reports, emoji of our own, webhooks and voice messages: everything about them on the page.
export function makeMore(x) {
  const { h, fill, icon, tap, toast, api, attempt, sheet, sure, S, user, chan, title, face, upload, messageView, isAdmin, can, picker, pickPeople, groupSheet, editChannel, profile, recorder, open, redraw, touch, clock, $, size, square, ownIcon } = x;
  const M = { thread: null }, HOUR = 3_600_000, dot = h => String(h).padStart(2, '0');
  const when = t => new Date(t).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const choose = (label, name, list, now, onchange) => h('label', null, label, h('select', { name, onchange }, list.map(([v, t]) => h('option', { value: v, selected: String(v) === String(now) }, t))));
  const tick = (label, on, props) => h('label.tickbox', null, h('input', { type: 'checkbox', checked: on, ...props }), h('span', null, label));
  const line = (glyph, name, hint, go) => h('button.way', { type: 'button', onclick: go }, icon(glyph), h('span', null, h('b', null, name), hint && h('small', null, hint)));
  const tomorrow = () => new Date().setHours(24, 0, 0, 0);

  // ---------- Status and being left alone ----------
  const status = u => u.status && (!u.status.until || u.status.until > Date.now()) ? u.status : null;
  M.statusLine = u => { const s = status(u); return (s || u.dnd) && h('small.status', null, u.dnd && h('span.dnd', { title: 'Do not disturb' }, icon('moon')), s ? [s.emoji && h('span.emo', null, M.emoji(s.emoji)), s.emoji && ' ', s.text] : 'Do not disturb'); };
  const quietNow = () => { const q = S.me.quiet, d = new Date(), n = d.getHours() * 60 + d.getMinutes(); return !!q && (q.from < q.to ? n >= q.from && n < q.to : n >= q.from || n < q.to); };
  const busy = () => S.me.dndUntil === -1 || S.me.dndUntil > Date.now();
  const muted = id => { const m = S.me.mutes?.[id]; return m && (!m.until || m.until > Date.now()) ? m.level : null; };
  M.blocked = id => !!S.me.blocks?.includes(id);
  M.muted = muted;
  /** Whether a message shouldn't make a noise. */
  M.hush = (m, named) => busy() || quietNow() || !m.hook && M.blocked(m.user) || muted(m.channel) === 'none' || muted(m.channel) === 'mentions' && !named;
  M.calm = () => busy() || quietNow();
  M.statusSheet = () => {
    const s = status(S.me); let emoji = s?.emoji || '';
    const pic = h('button.btn', { type: 'button', 'aria-label': 'Emoji', onclick: () => picker(e => { emoji = e; show(); }) }), show = () => fill(pic, emoji ? h('span.emo', null, M.emoji(emoji)) : icon('smile-plus')); show();
    const d = sheet('Your status', () => [h('form', { style: { display: 'grid', gap: '14px' }, onsubmit: e => { e.preventDefault(); const f = e.target, n = f.clear.value; save({ status: { text: f.text.value, emoji, until: n === 'day' ? tomorrow() : +n ? Date.now() + n * HOUR : 0 } }); } },
      h('div.line', null, pic, h('input', { name: 'text', value: s?.text || '', maxLength: 60, placeholder: 'At work, asleep, gone fishing', 'aria-label': 'What are you up to?', style: { flex: '1', width: 'auto' } })),
      h('div.chips', null, [['💼', 'At work'], ['🎮', 'Gaming'], ['😴', 'Asleep'], ['🏖️', 'On holiday']].map(([e, t]) => h('button', { type: 'button', onclick: ev => { emoji = e; ev.target.closest('form').text.value = t; show(); } }, `${e} ${t}`))),
      choose('Clear it', 'clear', [[0, 'When I change it'], [1, 'In an hour'], [4, 'In 4 hours'], ['day', 'Tomorrow']], 0), h('div.line', null, h('button.btn.zing', null, 'Save'), s && h('button.btn', { type: 'button', onclick: () => save({ status: null }) }, 'Clear it now'))),
    h('h3', null, 'Do not disturb'), h('p.hint', null, busy() ? `On${S.me.dndUntil > 0 ? ` until ${when(S.me.dndUntil)}` : ''}. Nothing makes a sound or shows up, and nobody can ring you.` : 'No sounds, no notifications and no ringing. Others see a moon by your name.'),
    h('div.line', null, busy() ? h('button.btn', { onclick: () => save({ dnd: 0 }) }, 'Turn off') : [['For an hour', () => Date.now() + HOUR], ['Until tomorrow', tomorrow], ['Until I turn it off', () => -1]].map(([t, v]) => h('button.btn', { onclick: () => save({ dnd: v() }) }, t)))]);
    const save = b => attempt(async () => { await api('PATCH', '/me', b); d.close(); });
  };
  /** In Settings, Notifications. */
  M.quietSetting = d => { const q = S.me.quiet, t = n => `${dot(Math.floor(n / 60))}:${dot(n % 60)}`, set = quiet => attempt(async () => { await api('PATCH', '/me', { quiet }); S.me.quiet = quiet; d().redraw(); });
    return [h('h3', null, 'Quiet hours'), h('p.hint', null, 'Every day, no sounds and notifications between these times.'), h('form.line', { onsubmit: e => { e.preventDefault(); const n = v => { const [a, b] = v.split(':'); return a * 60 + +b; }, f = e.target; set({ from: n(f.from.value), to: n(f.to.value), zone: Intl.DateTimeFormat().resolvedOptions().timeZone }); } },
      h('input', { type: 'time', name: 'from', required: true, value: t(q?.from ?? 1380), 'aria-label': 'From' }), 'to', h('input', { type: 'time', name: 'to', required: true, value: t(q?.to ?? 420), 'aria-label': 'To' }), h('button.btn', null, q ? 'Change' : 'Turn on'), q && h('button.btn', { type: 'button', onclick: () => set(null) }, 'Turn off'))]; };
  M.receiptSetting = d => tick('Show others what I have read. If you turn this off, you can\'t see what they have read either', S.me.receipts !== false, { onchange: e => attempt(async () => { await api('PATCH', '/me', { receipts: e.target.checked }); S.me.receipts = e.target.checked; if (!e.target.checked) for (const l of S.logs.values()) l.seen = {}; redraw(); d().redraw(); }) });

  // ---------- Everything about one chat ----------
  M.chatSheet = id => {
    const c = chan(id), lvl = muted(id), private_ = c.kind === 'dm', d = sheet(title(c), () => [
      line('pin', 'Pinned messages', null, () => { d.close(); pins(id); }), line('images', 'Pictures and files', 'Everything that was sent here', () => { d.close(); M.gallery(id); }), line('paintbrush', 'Colour and background', null, () => { d.close(); M.lookSheet(id); }), (c.group || !private_ && can('channels')) && line('smile-plus', 'Icon', 'A picture or an emoji, for everyone', () => { d.close(); M.iconSheet('c' + id, title(c)); }),
      line(lvl ? 'bell-off' : 'bell', 'Notifications', lvl === 'none' ? 'Muted' : lvl ? 'Only when somebody mentions you' : 'As in your settings', () => { d.close(); muteSheet(id); }),
      (private_ || can('channels')) && line('timer', 'Disappearing messages', c.expire ? `New ones go after ${spell(c.expire)}` : 'Off', () => { d.close(); expireSheet(id); }),
      c.group && line('users', 'People in this group', null, () => { d.close(); groupSheet(id); }),
      !private_ && can('channels') && [line('pencil', 'Name, and who can see it', c.private ? 'Private' : null, () => { d.close(); editChannel(c.kind, c); }), line('webhook', 'Webhooks', 'Let other programs post here', () => { d.close(); hooks(id); })]].flat());
  };
  const spell = s => ({ 3600: 'an hour', 86400: 'a day', 604800: 'a week', 2592000: '30 days' })[s];
  const muteSheet = id => { const c = chan(id), set = (level, hours) => attempt(async () => { await api('POST', `/channels/${id}/mute`, { level, until: hours ? Date.now() + hours * HOUR : 0 }); d.close(); });
    const d = sheet('Notifications here', () => [h('p.hint', null, muted(id) ? 'This chat is muted now.' : `What ${title(c)} tells you, on all your devices.`), h('button.btn', { onclick: () => set('all') }, 'As in my settings'), h('button.btn', { onclick: () => set('mentions') }, 'Only when I\'m mentioned'), h('button.btn', { onclick: () => set('none', 1) }, 'Mute for an hour'), h('button.btn', { onclick: () => set('none', 8) }, 'Mute for 8 hours'), h('button.btn', { onclick: () => set('none') }, 'Mute until I change it')]); };
  const expireSheet = id => { const c = chan(id), d = sheet('Disappearing messages', () => [h('p.hint', null, 'New messages and their files are deleted for everyone after a while. What is here already stays, and people can still take screenshots.'), ...[0, 3600, 86400, 604800, 2592000].map(s => h('button.btn', { 'aria-pressed': String((c.expire || 0) === s), class: (c.expire || 0) === s ? 'zing' : '', onclick: () => attempt(async () => { await api('POST', `/channels/${id}/expire`, { seconds: s }); d.close(); }) }, s ? `After ${spell(s)}` : 'Off'))]); };
  async function pins(id) {
    const r = await attempt(() => api('GET', `/channels/${id}/pins`)); if (!r) return;
    const d = sheet('Pinned messages', () => r.messages.length ? r.messages.map(m => h('button.hit', { onclick: () => { d.close(); M.go(m); } }, face(user(m.user), 30), h('span', null, h('span.head', null, h('b', null, m.hook || user(m.user).name), h('time', null, when(m.at))), h('span.text', null, M.brief(m))))) : h('p.hint', null, 'Nothing is pinned here yet. Point at a message, choose the three dots, then Pin it.'));
  }
  M.brief = m => m.text || m.card?.title || m.gif?.title || m.files.map(f => f.name).join(', ') || 'GIF';
  M.go = async m => { if (x.elsewhere(m)) return; await x.jump(m.channel, m.thread || m.id); if (m.thread) M.openThread(m.thread); };
  async function hooks(id) {
    const list = (await attempt(() => api('GET', `/channels/${id}/hooks`)))?.hooks; if (!list) return;
    const d = sheet('Webhooks', () => [h('p.hint', null, 'A webhook is an address where another program, such as Home Assistant, can post messages into this channel.'), ...list.map(w => h('div.line', null, h('span.grow1', null, w.name), h('button.btn', { onclick: async () => { if (await sure(`Delete ${w.name}?`, 'Whatever uses it can\'t post here any more.', 'Delete') && await attempt(() => api('DELETE', '/hooks/' + w.id))) { list.splice(list.indexOf(w), 1); d.redraw(); } } }, 'Delete'))),
      h('form.line', { onsubmit: e => { e.preventDefault(); attempt(async () => { const r = await api('POST', `/channels/${id}/hooks`, { name: e.target.name.value }); d.close(); made(r.path); }); } }, h('input', { name: 'name', required: true, maxLength: 32, placeholder: 'Name, such as Home Assistant', 'aria-label': 'Name', style: { flex: '1', width: 'auto' } }), h('button.btn.zing', null, 'Make one'))]);
    const made = p => { const url = location.origin + p; sheet('Your webhook', () => [h('p', null, 'Copy this address now. It is shown only once, and anyone who has it can post here.'), h('input', { value: url, readOnly: true, 'aria-label': 'Address', onfocus: e => e.target.select() }), h('button.btn.zing', { onclick: async () => { try { await navigator.clipboard.writeText(url); toast('Copied'); } catch { toast('Select the address and copy it'); } } }, icon('link'), 'Copy'), h('p.hint', null, 'Send it a POST with JSON, like this:'), h('pre.sample', null, '{"text": "The front door is open"}')]); };
  }

  // ---------- On a message ----------
  M.emoji = e => { const own = /^:([\w-]+):$/.exec(e), it = own && S.emojis.find(o => !o.sticker && o.name === own[1]); return it ? h('img.own', { src: '/files/' + it.file, alt: e, title: e }) : e; };
  M.tools = m => { const c = chan(m.channel), mine = m.user === S.me.id && !m.hook; return [!m.thread && tap('messages-square', 'Reply in a thread', () => M.openThread(m.id)), tap('ellipsis', 'More', () => {
    const go = (w, b) => () => attempt(async () => { await api('POST', `/messages/${m.id}/${w}`, b); d.close(); });
    const d = sheet('This message', () => [!m.thread && line(m.pinned ? 'pin-off' : 'pin', m.pinned ? 'Unpin it' : 'Pin it', m.pinned ? null : 'Everyone here finds it under the three dots at the top', go('pin', { on: !m.pinned })),
      m.text && line('file-text', 'Copy the text', null, async () => { try { await navigator.clipboard.writeText(m.text); toast('Copied'); } catch { toast('Your browser didn\'t allow it'); } d.close(); }),
      !mine && m.user !== S.me.id && line('flag', 'Report it', 'To whoever looks after this place', () => { d.close(); report(m, c); }), !mine && !m.hook && line('ban', M.blocked(m.user) ? `Unblock ${user(m.user).name}` : `Block ${user(m.user).name}`, null, () => { d.close(); M.block(m.user); })]);
  })]; };
  const report = (m, c) => { const d = sheet('Report this message', () => [h('p', null, `Admins will see what ${user(m.user).name} wrote here${c.kind === 'dm' ? ', but nothing else from this private chat' : ''}, and that you reported it.`), h('form', { style: { display: 'grid', gap: '14px' }, onsubmit: e => { e.preventDefault(); attempt(async () => { await api('POST', `/messages/${m.id}/report`, { reason: e.target.reason.value }); toast('Reported. Thank you.'); d.close(); }); } }, h('label', null, 'What is wrong with it?', h('input', { name: 'reason', maxLength: 300, placeholder: 'Optional' })), h('button.btn.stop', null, 'Report'))]); };
  M.block = async id => { const on = !M.blocked(id), n = user(id).name; if (on && !await sure(`Block ${n}?`, 'You won\'t see their messages, and they can\'t message or ring you privately. In calls you still hear them. They aren\'t told.', 'Block')) return; attempt(async () => { await api('POST', '/blocks', { user: id, on }); toast(on ? `${n} is blocked` : `${n} is unblocked`); }); };
  const opened = new Set();
  /** What is shown instead of a message from somebody you blocked. */
  M.hidden = m => !m.hook && M.blocked(m.user) && !opened.has(m.id) && h('button.gone', { onclick: () => { opened.add(m.id); redraw(); M.drawThread(); } }, 'A message from somebody you blocked. Show it');
  M.extras = m => [m.card && card(m), m.preview && look(m.preview), m.replies && h('button.replies', { onclick: () => M.openThread(m.id) }, icon('messages-square'), `${m.replies.n} ${m.replies.n === 1 ? 'reply' : 'replies'}`, h('span.hint', null, `last ${when(m.replies.last)}`))];
  const look = p => h('a.look', { href: p.url, target: '_blank', rel: 'noopener noreferrer' }, h('span', null, h('small', null, p.site), h('b', null, p.title), p.text && h('span', null, p.text)), p.image && h('img', { src: '/files/' + p.image, alt: '', loading: 'lazy', onload: x.settle }));
  function card(m) {
    const c = m.card, poll = c.kind === 'poll', names = poll ? c.options : ['Going', 'Maybe', 'Can\'t'], all = new Set(c.votes.flat()).size;
    return h('div.card', null, h('div.line', null, icon(poll ? 'chart-column' : 'calendar'), h('b', null, c.title)), !poll && h('p', null, when(c.at), c.where && `, ${c.where}`), poll && h('p.hint', null, c.many ? 'Choose as many as you like' : 'Choose one'),
      ...names.map((n, i) => { const v = c.votes[i], on = v.includes(S.me.id); return h('button.vote', { 'aria-pressed': String(on), title: v.map(u => user(u).name).join(', '), style: { '--part': all ? v.length / all * 100 + '%' : '0%' }, onclick: () => attempt(() => api('POST', `/messages/${m.id}/vote`, { choice: i })) }, h('span', null, n), on && icon('check'), h('b', null, String(v.length))); }), all > 0 && h('p.hint', null, names.map((n, i) => c.votes[i].length && `${n}: ${c.votes[i].map(u => user(u).name).join(', ')}`).filter(Boolean).join('. ')));
  }
  /** Under the last message you wrote: who has read it. */
  M.seenBy = log => { const mine = log.list.findLast(m => m.user === S.me.id && !m.hook && !m.note); if (!mine || log.later) return null; const who = Object.entries(log.seen || {}).filter(([u, last]) => +u !== S.me.id && last >= mine.id && S.users.has(+u)).map(([u]) => user(+u).name); return who.length ? h('div.seen', { title: who.join(', ') }, icon('eye'), `Seen by ${who.length > 4 ? `${who.length} people` : who.join(', ')}`) : null; };

  // ---------- A thread ----------
  M.openThread = async id => {
    const r = await attempt(() => api('GET', `/messages/${id}/thread`)); if (!r) return; M.thread?.d.close();
    const log = h('div.threadlog'), area = h('textarea.field', { rows: 1, maxLength: 4000, placeholder: 'Reply in this thread', 'aria-label': 'Reply in this thread', onkeydown: e => { if (e.key === 'Enter' && !e.shiftKey && !touch && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } } });
    const form = h('form.line', { onsubmit: async e => { e.preventDefault(); const text = area.value.trim(); if (!text || form.busy) return; form.busy = true; const got = await attempt(() => api('POST', `/channels/${r.messages[0].channel}/messages`, { text, thread: id })); form.busy = false; if (got) { area.value = ''; M.inThread(got.message); } } }, area, h('button.btn.zing', { 'aria-label': 'Send' }, icon('send-horizontal')));
    const d = sheet('Thread', () => [log, form], 'thread'); M.thread = { id, d, log, list: r.messages }; d.done = () => { if (M.thread?.d === d) M.thread = null; }; M.drawThread(true); if (!touch) area.focus();
  };
  M.drawThread = end => { const t = M.thread; if (!t) return; const low = end || t.log.scrollHeight - t.log.scrollTop - t.log.clientHeight < 80; fill(t.log, t.list.map(m => messageView(m, true, true))); if (low) t.log.scrollTop = t.log.scrollHeight; };
  M.inThread = m => { const t = M.thread; if (t?.id === m.thread && !t.list.some(x => x.id === m.id)) { t.list.push(m); M.drawThread(); } return t?.id === m.thread; };
  M.changed = m => { const t = M.thread, i = t ? t.list.findIndex(x => x.id === m.id) : -1; if (i >= 0) { t.list[i] = m; M.drawThread(); } };
  M.gone = id => { const t = M.thread; if (!t) return; if (t.id === id) return t.d.close(); if (t.list.some(x => x.id === id)) { t.list = t.list.filter(x => x.id !== id); M.drawThread(); } };

  // ---------- Adding things ----------
  M.addSheet = format => { const d = sheet('Add something', () => [line('video', 'Video message', null, () => { d.close(); recorder(); }), line('chart-column', 'Poll', 'Ask everyone here to choose', () => { d.close(); pollSheet(); }), line('calendar', 'Event', 'With a reminder for whoever comes', () => { d.close(); eventSheet(); }), line('clock', 'Send later', 'Write now, and choose when it goes', () => { d.close(); M.laterNew(); }), line('type', 'Formatting', 'Bold, quotes, spoilers and more', () => { d.close(); formatSheet(format); })]); };
  const send = body => api('POST', `/channels/${S.here}/messages`, { text: '', ...body });
  function pollSheet() {
    const box = h('div', { style: { display: 'grid', gap: '8px' } }), add = () => { if (box.children.length < 10) box.append(h('input', { name: 'o', maxLength: 80, placeholder: `Choice ${box.children.length + 1}`, 'aria-label': `Choice ${box.children.length + 1}` })); }; add(); add();
    const d = sheet('New poll', () => h('form', { style: { display: 'grid', gap: '14px' }, onsubmit: e => { e.preventDefault(); const f = e.target; attempt(async () => { await send({ card: { kind: 'poll', title: f.q.value, options: [...box.children].map(i => i.value), many: f.many.checked } }); d.close(); }); } }, h('label', null, 'Question', h('input', { name: 'q', required: true, maxLength: 200, placeholder: 'Which night?' })), box, h('button.btn', { type: 'button', onclick: () => { add(); box.lastChild.focus(); } }, icon('plus'), 'Another choice'), tick('People can choose more than one', false, { name: 'many' }), h('button.btn.zing', null, 'Post it')));
  }
  function eventSheet() {
    const t = new Date(Date.now() + 24 * HOUR), local = `${t.getFullYear()}-${dot(t.getMonth() + 1)}-${dot(t.getDate())}T19:00`;
    const d = sheet('New event', () => h('form', { style: { display: 'grid', gap: '14px' }, onsubmit: e => { e.preventDefault(); const f = e.target; attempt(async () => { await send({ card: { kind: 'event', title: f.q.value, at: new Date(f.at.value).getTime(), where: f.where.value, ...(f.remind.value && { remind: +f.remind.value }) } }); d.close(); }); } }, h('label', null, 'What', h('input', { name: 'q', required: true, maxLength: 200, placeholder: 'Barbecue' })), h('label', null, 'When', h('input', { type: 'datetime-local', name: 'at', required: true, value: local })), h('label', null, 'Where', h('input', { name: 'where', maxLength: 200, placeholder: 'Optional' })),
      choose('Remind whoever is going, or might be', 'remind', [[60, 'An hour before'], [10, '10 minutes before'], [1440, 'A day before'], [0, 'When it starts'], ['', 'Don\'t']], 60), h('button.btn.zing', null, 'Post it')));
  }
  function formatSheet(wrap) {
    const d = sheet('Formatting', () => [h('p.hint', null, 'Select some of your message first, or choose one and type. You can also type these signs yourself.'), ...[['**', '**', 'Bold'], ['*', '*', 'Italic'], ['~~', '~~', 'Crossed out'], ['||', '||', 'Spoiler, hidden until clicked'], ['`', '`', 'Code'], ['```\n', '\n```', 'Code block'], ['> ', '', 'Quote']].map(([a, b, t]) => h('button.btn', { onclick: () => { d.close(); wrap(a, b); } }, t, h('code.hint', null, `${a.trim()}text${b.trim()}`)))]);
  }
  M.voice = () => {
    if (!navigator.mediaDevices || !window.MediaRecorder) return toast('Recording needs a secure address, one starting with https');
    const MAX = 300, to = S.here; let stream, rec, parts = [], blob, timer, n = 0, state = 'wait', url;
    const d = sheet('Voice message', () => state === 'done' ? [h('audio', { src: url, controls: true, style: { width: '100%' } }), h('div.line', null, h('button.btn.zing', { onclick: async e => { const b = e.currentTarget; b.disabled = true; await attempt(async () => { const f = await upload(blob, `Voice message.${/mp4/.test(blob.type) ? 'm4a' : /ogg/.test(blob.type) ? 'ogg' : 'webm'}`).done; await api('POST', `/channels/${to}/messages`, { text: '', files: [f.id] }); d.close(); }); b.disabled = false; } }, icon('send-horizontal'), 'Send'), h('button.btn', { onclick: begin }, 'Record again'))]
      : [h('p.clock', { role: 'timer' }, state === 'rec' ? `${Math.floor(n / 60)}:${dot(n % 60)}` : 'Getting your microphone'), h('button.btn.stop', { disabled: state !== 'rec', onclick: () => rec.stop() }, icon('square'), 'Stop')]);
    const hangup = () => { clearInterval(timer); stream?.getTracks().forEach(t => t.stop()); stream = null; };
    async function begin() {
      state = 'wait'; d.redraw(); try { const s = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: x.call.prefs.mic || undefined, echoCancellation: true, noiseSuppression: true } }); if (!d.open) return s.getTracks().forEach(t => t.stop()); stream = s; } catch { d.close(); return toast('Your browser is blocking the microphone, or there isn\'t one'); }
      const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find(t => MediaRecorder.isTypeSupported(t)); parts = []; n = 0; rec = new MediaRecorder(stream, { ...(type && { mimeType: type }), audioBitsPerSecond: 48_000 }); rec.ondataavailable = e => parts.push(e.data);
      rec.onstop = () => { hangup(); if (!d.open) return; blob = new Blob(parts, { type: (rec.mimeType || type || 'audio/webm').split(';')[0] }); URL.revokeObjectURL(url); url = URL.createObjectURL(blob); state = 'done'; d.redraw(); }; rec.start(1000); state = 'rec'; d.redraw(); timer = setInterval(() => { if (++n >= MAX) rec.stop(); else d.querySelector('.clock').textContent = `${Math.floor(n / 60)}:${dot(n % 60)}`; }, 1000);
    }
    d.done = () => { hangup(); URL.revokeObjectURL(url); }; begin();
  };

  // ---------- Messages for later ----------
  const local = t => { const d = new Date(t); return `${d.getFullYear()}-${dot(d.getMonth() + 1)}-${dot(d.getDate())}T${dot(d.getHours())}:${dot(d.getMinutes())}`; };
  const at = (days, hour) => { const d = new Date(); d.setDate(d.getDate() + days); return d.setHours(hour, 0, 0, 0); };
  /** Quick times, and a box for any other. */
  const times = value => { const box = h('input', { type: 'datetime-local', name: 'at', required: true, value: local(value), 'aria-label': 'When' }), now = new Date(), day = (8 - now.getDay()) % 7 || 7;
    return [h('div.chips', null, [['In an hour', () => Date.now() + HOUR], now.getHours() < 19 && ['Tonight', () => at(0, 20)], ['Tomorrow morning', () => at(1, 9)], day > 1 && ['Monday morning', () => at(day, 9)]].filter(Boolean).map(([t, v]) => h('button', { type: 'button', onclick: () => { box.value = local(v()); } }, t))), h('label', null, 'When', box)]; };
  const words = (value, needed) => h('textarea.field', { name: 'text', rows: 3, maxLength: 4000, required: needed, 'aria-label': 'Message', placeholder: 'Message' }, value);
  M.laterNew = () => {
    const id = S.here, area = $('#composer textarea'), before = area.value.trim(), files = S.adding, reply = S.reply?.id; if (files.some(f => !f.id)) return toast('Still uploading. One moment.');
    const d = sheet('Send later', () => h('form.stack', { onsubmit: e => { e.preventDefault(); const f = e.target, b = f.querySelector('.zing'); b.disabled = true; attempt(async () => { await api('POST', `/channels/${id}/later`, { text: f.text.value.trim(), files: files.map(x => x.id), reply, at: new Date(f.at.value).getTime() }); d.close(); x.sent(id, before); toast(`It goes ${when(new Date(f.at.value))}`); }).finally(() => { b.disabled = false; }); } },
      words(before, !files.length), files.length > 0 && h('p.hint', null, `With ${files.map(f => f.name).join(', ')}`), times(Date.now() + HOUR), h('p.hint', null, 'Your server sends it, so you don\'t need to be here. You can still change it until then.'), h('button.btn.zing', null, icon('clock'), 'Send it then')));
  };
  const waiting = id => (S.me.later || []).filter(l => l.channel === id);
  M.drawLater = () => { const b = $('#later'), list = waiting(S.here), bad = list.some(l => l.problem); b.hidden = !list.length; b.classList.toggle('bad', bad); b.onclick = () => M.laterSheet(S.here); fill(b, icon('clock'), bad ? 'A message could not be sent' : list.length > 1 ? `${list.length} messages go later` : list.length ? `A message goes ${when(list[0].at)}` : ''); if (laters?.open && !laters.contains(document.activeElement?.closest('input, textarea'))) laters.redraw(); };
  let laters;
  M.laterSheet = id => {
    let edit = 0; const go = f => attempt(async () => { await f(); edit = 0; laters?.redraw(); });
    const d = laters = sheet('Waiting to be sent', () => { const list = waiting(id); if (!list.length) return h('p.hint', null, 'Nothing is waiting here any more.');
      return list.map(l => h('div.card', null, edit === l.id ? h('form.stack', { onsubmit: e => { e.preventDefault(); const f = e.target; go(() => api('PATCH', '/later/' + l.id, { text: f.text.value.trim(), at: new Date(f.at.value).getTime() })); } }, words(l.text, !l.files.length), times(Math.max(l.at, Date.now() + 300_000)), h('div.line', null, h('button.btn.zing', null, 'Save'), h('button.btn', { type: 'button', onclick: () => { edit = 0; d.redraw(); } }, 'Cancel')))
        : [h('p', null, h('b', null, when(l.at))), l.problem && h('p.bad', null, `Not sent: ${l.problem}`), l.text && h('p.words', null, l.text), l.files.length > 0 && h('p.hint', null, l.files.map(f => f.name).join(', ')), h('div.line', null, h('button.btn', { onclick: () => { edit = l.id; d.redraw(); } }, 'Change'), h('button.btn', { onclick: () => go(() => api('POST', `/later/${l.id}/now`)) }, l.problem ? 'Try again' : 'Send now'), h('button.btn', { onclick: async () => { if (await sure('Delete this message?', 'It won\'t be sent.', 'Delete')) go(() => api('DELETE', '/later/' + l.id)); } }, 'Delete'))]));
    }); d.done = () => { laters = null; };
  };

  // ---------- Every picture and file of a chat ----------
  M.gallery = id => {
    const KIND = { media: 'Pictures and videos', sound: 'Sounds', files: 'Files' }, got = {}; let kind = 'media', busy = false;
    const load = async () => { if (busy) return; busy = true; const k = kind, g = got[k], r = await attempt(() => api('GET', `/channels/${id}/files?` + new URLSearchParams({ kind: k, ...(g && { before: g.last }) }))); busy = false; if (!r) return; const all = [...(g?.all || []), ...r.files]; got[k] = { all, more: r.more, last: r.files.at(-1)?.message, list: all.filter(f => f.hook || !M.blocked(f.user)) }; if (d.open) d.redraw(); if (k !== kind && !got[kind]) load(); };
    const month = t => new Date(t).toLocaleDateString([], { month: 'long', year: 'numeric' }), who = f => `${f.hook || user(f.user).name}, ${when(f.at)}`, show = f => { d.close(); M.go({ channel: id, id: f.message, thread: f.thread }); };
    const thumb = (f, i) => h('button.thumb', { type: 'button', title: `${f.name}. ${who(f)}`, 'aria-label': f.name, onclick: () => big(i) }, f.type.startsWith('video/') ? [h('video', { src: `/files/${f.id}#t=0.1`, preload: 'metadata', muted: true, playsInline: true, tabIndex: -1 }), icon('play')] : h('img', { src: '/files/' + f.id, alt: '', loading: 'lazy', decoding: 'async' }));
    const row = f => h('div.row', null, h('div.line', null, icon(kind === 'sound' ? 'volume-2' : 'file-text'), h('span.grow1', null, h('b', null, f.name), h('small.hint', null, `${who(f)}, ${size(f.size)}`)), tap('message-square', 'Show it in the chat', () => show(f)), h('a.ghost', { href: '/files/' + f.id, download: f.name, title: 'Download', 'aria-label': `Download ${f.name}` }, icon('download'))), kind === 'sound' && h('audio', { src: '/files/' + f.id, controls: true, preload: 'none' }));
    const d = sheet('Pictures and files', () => { const g = got[kind], out = []; let was, grid;
      g?.list.forEach((f, i) => { const m = month(f.at); if (m !== was) { out.push(h('h3', null, m)); was = m; grid = h(kind === 'media' ? 'div.thumbs' : 'div.rows'); out.push(grid); } grid.append(kind === 'media' ? thumb(f, i) : row(f)); });
      return [h('div.seg', null, Object.entries(KIND).map(([k, t]) => h('button', { type: 'button', 'aria-pressed': String(kind === k), onclick: () => { kind = k; d.redraw(); if (!got[k]) load(); } }, t))), ...out, !g ? h('p.hint', null, 'Loading') : !g.list.length && !g.more && h('p.hint', null, 'Nothing here yet.'), g?.more && h('button.btn', { type: 'button', onclick: load }, 'Older')]; }, 'wide');
    /** One of them, big, with the arrows to go on. */
    function big(i) {
      const list = got.media.list, f = () => list[i], move = by => { if (!list[i + by]) return; i += by; v.redraw(); v.querySelector('h2').textContent = f().name; };
      const v = sheet(f().name, () => [h('div.stagepic', null, f().type.startsWith('video/') ? h('video', { src: '/files/' + f().id, controls: true, autoplay: true, playsInline: true }) : h('img', { src: '/files/' + f().id, alt: f().name })), h('div.line', null, tap('arrow-left', 'Newer', () => move(-1), { disabled: i === 0 }), tap('arrow-right', 'Older', () => move(1), { disabled: i === list.length - 1 }), h('span.grow1.hint', null, who(f())), tap('message-square', 'Show it in the chat', () => { v.close(); show(f()); }), h('a.ghost', { href: '/files/' + f().id, download: f().name, title: 'Download', 'aria-label': 'Download' }, icon('download')))], 'bigpic');
      v.addEventListener('keydown', e => { if (e.target.closest('video')) return; if (e.key === 'ArrowLeft') move(-1); else if (e.key === 'ArrowRight') move(1); });
    }
    load();
  };

  // ---------- How a chat looks ----------
  const HUES = [[null, 'Usual'], [0, 'Red'], [25, 'Orange'], [45, 'Gold'], [140, 'Green'], [175, 'Teal'], [215, 'Blue'], [260, 'Violet'], [325, 'Pink']], BACKS = [['', 'None'], ['glow', 'Glow'], ['dots', 'Dots'], ['squares', 'Squares']];
  /** Puts a look on the chat, or on the little example. */
  const dress = (e, l) => {
    e.classList.toggle('tinted', l?.hue != null); e.classList.toggle('pictured', !!l?.pic); for (const [b] of BACKS) if (b) e.classList.toggle('back-' + b, !l?.pic && l?.back === b);
    for (const [k, v] of [['--tone', l?.hue], ['--pic', l?.pic && `url("/files/${l.pic}")`], ['--shade', l?.pic && (l.shade ?? 30) + '%'], ['--soft', l?.pic && (l.blur || 0) + 'px'], ['--solid', l?.pic && (l.solid ?? 84) + '%']]) if (v != null && v !== false && v !== undefined && v !== '') e.style.setProperty(k, v); else e.style.removeProperty(k);
  };
  const lookOf = id => S.me.looks?.[id] || chan(id)?.look || null;
  M.wear = () => { const l = lookOf(S.here), key = JSON.stringify(l); if (M.worn === key) return; M.worn = key; dress($('#main'), l); };
  M.lookSheet = id => {
    const c = chan(id), all = c.kind === 'dm' || can('channels'), look = { ...lookOf(id) }, pick = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => { const f = pick.files[0]; pick.value = ''; if (f) attempt(async () => { const up = await upload(await wall(f), 'background.jpg').done; Object.assign(look, { pic: up.id, shade: look.shade ?? 30, blur: look.blur ?? 0 }); delete look.back; if (d.open) d.redraw(); }); } });
    const save = everyone => attempt(async () => { await api('POST', `/channels/${id}/look`, { look, everyone }); d.close(); }), drop = everyone => attempt(async () => { await api('POST', `/channels/${id}/look`, { look: null, everyone }); d.close(); });
    const one = (mine, first, name, text) => h('div.eg', { class: mine ? 'mine' : '' }, !mine && h('b', null, name), h('span', null, text)), show = () => dress(sample, look), sample = h('div.wearing', { 'aria-hidden': 'true' }, one(false, true, 'Ann', 'How does this look?'), one(true, true, S.me.name, 'Much better'), h('span.btn.zing', null, 'Send'));
    const slide = (label, k, max, usual) => h('label', null, label, h('input', { type: 'range', min: 0, max, value: look[k] ?? usual, oninput: e => { look[k] = +e.target.value; show(); } }));
    const d = sheet('Colour and background', () => { show(); return [sample, h('h3', null, 'Colour'), h('div.tones', null, HUES.map(([n, t]) => h('button', { type: 'button', title: t, 'aria-label': t, 'aria-pressed': String((look.hue ?? null) === n), class: n == null ? 'usual' : '', style: { '--tone': n ?? 0 }, onclick: () => { if (n == null) delete look.hue; else look.hue = n; d.redraw(); } }))),
      h('h3', null, 'Background'), h('div.chips', null, BACKS.map(([b, t]) => h('button', { type: 'button', 'aria-pressed': String(!look.pic && (look.back || '') === b), onclick: () => { delete look.pic; if (b) look.back = b; else delete look.back; d.redraw(); } }, t)), h('button', { type: 'button', 'aria-pressed': String(!!look.pic), onclick: () => pick.click() }, look.pic ? 'Another picture' : 'Your own picture'), pick),
      look.pic && [slide('Fade the picture', 'shade', 90, 30), slide('Blur it', 'blur', 20, 0), slide('Message blocks, from see-through to solid', 'solid', 100, 84)],
      h('div.line', null, h('button.btn.zing', { onclick: () => save(false) }, 'Save for me'), all && h('button.btn', { onclick: () => save(true) }, 'Save for everyone here')), all && h('p.hint', null, 'Whoever chose a look just for themselves keeps it.'),
      (S.me.looks?.[id] || c.look && all) && h('div.line', null, S.me.looks?.[id] && h('button.btn', { onclick: () => drop(false) }, c.look ? 'Use everyone\'s look' : 'Back to normal'), c.look && all && h('button.btn', { onclick: () => drop(true) }, 'Remove it for everyone'))].flat(); });
  };
  /** An icon for a channel, a group, a server or the place. */
  M.iconSheet = (what, name) => {
    const set = body => attempt(async () => { await api('POST', '/icons/' + what, body); d.close(); }), pick = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => { const f = pick.files[0]; pick.value = ''; if (f) attempt(async () => { const up = await upload(await square(f), 'icon.jpg').done; await set({ file: up.id }); }); } });
    const d = sheet(`Icon for ${name}`, () => [S.icons[what] && h('div.line', { style: { 'justify-content': 'center' } }, ownIcon(what, 84)), h('button.btn.zing', { onclick: () => pick.click() }, icon('images'), 'Choose a picture'), pick, h('button.btn', { onclick: () => picker(e => set({ emoji: e })) }, icon('smile-plus'), 'Choose an emoji'), S.icons[what] && h('button.btn', { onclick: () => set({}) }, 'Back to the usual one')]);
  };
  /** A background doesn't need more than this. It also leaves out where a photo was taken. */
  async function wall(f) { const i = await createImageBitmap(f), k = Math.min(1, 1920 / Math.max(i.width, i.height)), c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(i.width * k)), height: Math.max(1, Math.round(i.height * k)) }); c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); return new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('That picture can\'t be used')), 'image/jpeg', .84)); }

  // ---------- Emoji and stickers of our own, in the picker ----------
  M.ownPage = (d, done, sticker) => {
    const list = S.emojis.filter(e => sticker || !e.sticker), part = on => list.filter(e => !!e.sticker === on), cells = (l, go) => h('div.emojis.ours', { class: l[0]?.sticker ? 'big' : '' }, l.map(e => h('button', { type: 'button', title: e.name, 'aria-label': e.name, onclick: () => { d().close(); go(e); } }, h('img', { src: '/files/' + e.file, alt: '' }))));
    return [h('div.scroll', null, part(false).length > 0 && [h('h3', null, 'Emoji'), cells(part(false), e => done(`:${e.name}:`))], sticker && part(true).length > 0 && [h('h3', null, 'Stickers'), cells(part(true), e => sticker(e.id))], !list.length && h('p.hint', null, 'None yet. Add a picture, and everyone here can use it.')), h('div.line', null, h('button.btn', { type: 'button', onclick: () => { d().close(); addOwn(); } }, icon('plus'), 'Add one'), list.length > 0 && h('button.btn', { type: 'button', onclick: () => { d().close(); manage(); } }, 'Change'))];
  };
  function addOwn() {
    const d = sheet('New emoji or sticker', () => h('form', { style: { display: 'grid', gap: '14px' }, onsubmit: e => { e.preventDefault(); const f = e.target, b = f.querySelector('.zing'); b.disabled = true; attempt(async () => { const sticker = f.kind.value === 'sticker', pic = await small(f.pic.files[0], sticker ? 360 : 96), up = await upload(pic, 'emoji').done; await api('POST', '/emojis', { name: f.name.value, file: up.id, sticker }); toast('Added'); d.close(); }).finally(() => { b.disabled = false; }); } },
      h('label', null, 'Picture', h('input', { type: 'file', name: 'pic', accept: 'image/png,image/jpeg,image/gif,image/webp', required: true })), h('label', null, 'Name', h('input', { name: 'name', required: true, minLength: 2, maxLength: 24, pattern: '[A-Za-z0-9_\\-]+', placeholder: 'happy-dog', autocapitalize: 'none', spellcheck: false })), choose('Use it as', 'kind', [['emoji', 'Emoji, small and in the text'], ['sticker', 'Sticker, big and on its own']], 'emoji'), h('button.btn.zing', null, 'Add it')));
  }
  /** Still pictures are made smaller. Moving ones stay as they are. */
  async function small(f, side) { if (f.type === 'image/gif' || f.type === 'image/webp' && f.size < 1_000_000) return f; const i = await createImageBitmap(f), k = Math.min(1, side / Math.max(i.width, i.height)), c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(i.width * k)), height: Math.max(1, Math.round(i.height * k)) }); c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); return new Promise(ok => c.toBlob(ok, 'image/png')); }
  const manage = () => { const d = sheet('Our emoji and stickers', () => S.emojis.map(e => h('div.line', null, h('img.own', { src: '/files/' + e.file, alt: '' }), h('span.grow1', null, e.name, e.sticker ? h('span.hint', null, ' sticker') : ''), (e.user === S.me.id || can('messages')) && h('button.btn', { onclick: async () => { if (await sure(`Delete ${e.name}?`, 'It also goes from messages that used it.', 'Delete') && await attempt(() => api('DELETE', '/emojis/' + e.id))) setTimeout(d.redraw, 150); } }, 'Delete')))); };

  // ---------- Looking after the place ----------
  const CAN = [['invite', 'Invite people'], ['channels', 'Make, change and delete channels'], ['messages', 'Delete other people\'s messages and sounds'], ['people', 'Kick and ban members, and handle reports'], ['place', 'Change the name and the keys of this place']];
  /** In a member's profile, for the owner. */
  M.allow = u => [h('p.hint', null, 'Or let them do only some of it:'), h('form', { style: { display: 'grid', gap: '10px' }, onsubmit: e => { e.preventDefault(); const list = [...e.target.querySelectorAll('input:checked')].map(i => i.value); attempt(async () => { await api('POST', `/users/${u.id}/can`, { can: list }); toast('Saved'); }); } }, ...CAN.map(([k, t]) => tick(t, u.can?.includes(k), { value: k })), h('button.btn', null, 'Save'))];
  let got = null;
  M.watchPage = d => {
    if (!got) { got = {}; Promise.all([can('people') ? api('GET', '/reports').catch(() => null) : null, isAdmin() ? api('GET', '/log').catch(() => null) : null]).then(([r, l]) => { got = { reports: r?.reports, log: l?.log }; d().redraw(); }); }
    const done = (r, remove) => attempt(async () => { await api('POST', `/reports/${r.id}/done`, { remove }); got = null; d().redraw(); });
    return [can('people') && [h('h3', null, 'Reports'), !got.reports ? h('p.hint', null, 'Loading') : got.reports.length ? got.reports.map(r => h('div.card', null, h('p', null, h('b', null, user(r.about).name), ` in ${r.private ? 'a private chat' : chan(r.channel) ? title(chan(r.channel)) : 'a channel'}, ${when(r.at)}`), h('p', null, r.text), h('p.hint', null, `Reported by ${user(r.by).name}${r.reason ? `: ${r.reason}` : ''}`), h('div.line', null, !r.gone && h('button.btn.stop', { onclick: () => done(r, true) }, 'Delete the message'), h('button.btn', { onclick: () => done(r) }, r.gone ? 'It is gone. Close' : 'Leave it'), h('button.btn', { onclick: () => { d().close(); profile(r.about); } }, 'Their profile')))) : h('p.hint', null, 'Nothing to look at.')],
      isAdmin() && [h('h3', null, 'What admins did'), !got.log ? h('p.hint', null, 'Loading') : got.log.length ? h('ol.log', null, got.log.map(l => h('li', null, h('time', null, when(l.at)), h('span', null, h('b', null, user(l.who).name), ' ' + l.what)))) : h('p.hint', null, 'Nothing yet.')]];
  };
  M.freshWatch = () => { got = null; };
  M.dataSetting = () => [h('h3', null, 'Your data'), h('p.hint', null, 'Everything you wrote and sent here, in one zip file.'), x.phone ? h('p.hint', null, 'Open this place in a browser to download it.') : h('a.btn', { href: '/api/export', download: '' }, icon('download'), 'Download my data')];
  M.remind = m => { toast(`${m.title}: ${new Date(m.at) - Date.now() < 90_000 ? 'starting now' : when(m.at)}${m.where ? `, ${m.where}` : ''}`, ['Show', () => open(m.channel)]); };
  return M;
}
