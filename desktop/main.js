const { app, dialog, BrowserWindow, Tray, Menu, ipcMain, shell, session, desktopCapturer, screen, nativeImage, powerMonitor } = require('electron');
const fs = require('node:fs'), path = require('node:path'), { pathToFileURL } = require('node:url');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.setAppUserModelId('nz.shittalk.desktop');
if (process.env.SHITTALK_DATA) app.setPath('userData', process.env.SHITTALK_DATA);
if (!app.requestSingleInstanceLock()) app.quit();

const WINDOWS = process.platform === 'win32', HOME = pathToFileURL(__dirname).href + '/', FILE = path.join(app.getPath('userData'), 'settings.json');
let settings = { server: '', servers: [], popups: true, sound: true, close: 'ask' };   // servers: the others that can take over from this one. close: ask, tray or quit
try { settings = { ...settings, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch { /* first start */ }
const save = change => { Object.assign(settings, change); fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(settings, null, 2)); };

let win, tray, popup, quitting = false, told = false, asking = false, call = {};
const icon = nativeImage.createFromPath(path.join(__dirname, 'icon.png'));
const web = (preload = 'preload.js') => ({ preload: path.join(__dirname, preload), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true });
const origin = u => { try { return new URL(u).origin; } catch { return ''; } };
const local = u => !!u?.startsWith(HOME);
const ours = u => !!settings.server && [settings.server, ...settings.servers].includes(origin(u));
const safe = u => { try { const x = new URL(u); return x.protocol === 'https:' || /(^|\.)localhost$/.test(x.hostname); } catch { return false; } };
// Only the chosen server's own page, or our own screens, may ask for anything.
const from = (e, test) => e.senderFrame && e.senderFrame === e.sender.mainFrame && test(e.senderFrame.url);
const on = (name, test, go) => ipcMain.handle(name, (e, ...a) => { if (!from(e, test)) throw new Error('Not allowed'); return go(...a); });
const tell = (...a) => { if (win && ours(win.webContents.getURL())) win.webContents.send(...a); };
const keys = require('./keys')((what, state) => tell('key', what, state));

function show() { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
function screenPage(problem) { win.loadFile('setup.html', { query: { server: settings.server, ...(problem && { problem }) } }); }
function visit(hash = '') { win.loadURL(settings.server + '/' + hash).catch(() => {}); }

function open() {
  win = new BrowserWindow({ width: 1280, height: 820, minWidth: 380, minHeight: 480, title: 'Sh!tTalk', icon, backgroundColor: '#17181b', show: false, autoHideMenuBar: true, webPreferences: web() });
  win.removeMenu();
  const w = win.webContents;
  win.once('ready-to-show', () => { if (!process.argv.includes('--hidden')) win.show(); });
  win.on('close', e => { if (quitting) return; e.preventDefault(); closing(); });
  w.on('will-navigate', (e, url) => { if (!ours(url)) { e.preventDefault(); outside(url); } });
  w.setWindowOpenHandler(({ url }) => { if (ours(url)) w.downloadURL(url); else outside(url); return { action: 'deny' }; });
  w.on('did-fail-load', (e, code, text, url, main) => { if (main && code !== -3 && !local(url)) elsewhere(); });
  w.on('before-input-event', (e, k) => { if (k.type !== 'keyDown') return; if (k.key === 'F5' || k.control && k.key.toLowerCase() === 'r') { e.preventDefault(); w.reload(); } else if (k.key === 'F11') win.setFullScreen(!win.isFullScreen()); else if (k.control && k.shift && k.key.toLowerCase() === 'i') w.toggleDevTools(); });
  w.on('did-navigate', () => { keys.set({}); call = {}; menu(); });
  if (settings.server) visit(); else screenPage();
}
/** The cross: quit, or keep running by the clock? */
async function closing() {
  let how = settings.close;
  if (how !== 'tray' && how !== 'quit') {
    if (asking) return; asking = true;
    const { response, checkboxChecked } = await dialog.showMessageBox(win, {
      type: 'question', title: 'Sh!tTalk', message: 'Quit Sh!tTalk, or keep it running?', noLink: true, buttons: ['Keep running', 'Quit', 'Cancel'], defaultId: 0, cancelId: 2, checkboxLabel: 'Don\'t ask again',
      detail: 'If it keeps running, it sits next to the clock and you still get popups and calls.' + (call.on ? ' You\'re in a call: quitting ends it.' : ''),
    }).finally(() => { asking = false; });
    how = ['tray', 'quit'][response]; if (!how) return;
    if (checkboxChecked) save({ close: how });
  } else if (how === 'tray' && !told && settings.popups) { told = true; pop({ title: 'Still running', text: 'Sh!tTalk is by the clock. Right-click it to quit.' }); }
  if (how === 'tray') win.hide(); else { quitting = true; app.quit(); }
}
/** The server is gone. Is one of the others in charge? */
async function elsewhere() {
  const said = await Promise.all([settings.server, ...settings.servers].map(async u => { try { const r = await fetch(u + '/health', { signal: AbortSignal.timeout(4000) }); return r.ok && (await r.json()).leading === true ? u : ''; } catch { return ''; } })), up = said.find(Boolean);
  if (up && up !== settings.server) win.loadURL(up + '/').catch(() => {}); else screenPage('Can\'t reach ' + settings.server.replace('https://', '') + ' right now.');
}
const outside = url => { if (/^https?:$/.test((() => { try { return new URL(url).protocol; } catch { return ''; } })())) shell.openExternal(url); };

// ---------- By the clock ----------
function menu() {
  if (!tray) return;
  tray.setToolTip(call.on ? `Sh!tTalk, in a call${call.muted ? ', muted' : ''}` : 'Sh!tTalk');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Sh!tTalk', click: show }, { type: 'separator' },
    { label: 'Mute', type: 'checkbox', checked: !!call.muted, enabled: !!call.on, click: () => tell('key', 'mute') },
    { label: 'Stop hearing', type: 'checkbox', checked: !!call.deaf, enabled: !!call.on, click: () => tell('key', 'deafen') }, { type: 'separator' },
    { label: 'Use a different server', click: () => { show(); screenPage(); } },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
}

// ---------- Popups ----------
const cards = [], waiting = new Map(); let card = 0, asked = 0, ready = false;
const WIDE = 380, tall = c => c.reply ? 188 : 96, whole = n => Number.isSafeInteger(n) && n > 0 ? n : null;
function pop({ title, text, channel, thread, reply, suggest }) {
  const now = { title: String(title || '').slice(0, 80), text: String(text || '').slice(0, 220), channel: whole(channel), thread: whole(thread), suggest: (Array.isArray(suggest) ? suggest : []).filter(s => typeof s === 'string' && s).slice(0, 3).map(s => s.slice(0, 40)) };
  now.reply = reply === true && !!now.channel;
  let c = now.reply && cards.find(x => x.reply && !x.sent && x.channel === now.channel && x.thread === now.thread);   // one card for each chat, showing what was said last
  if (c) Object.assign(c, now); else { c = { id: ++card, ...now }; cards.push(c); if (cards.length > 3) cards.splice(Math.max(0, cards.findIndex(x => !x.held && !x.typed)), 1); }
  if (!popup) {
    popup = new BrowserWindow({ width: WIDE, height: 120, show: false, frame: false, transparent: true, resizable: false, movable: false, focusable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true, webPreferences: web() });
    popup.setAlwaysOnTop(true, 'screen-saver'); popup.loadFile('popup.html'); popup.webContents.once('did-finish-load', () => { ready = true; deal(); });
    popup.on('blur', () => popup.setFocusable(false));
  } else deal();
  leave(c);
}
/** It goes away by itself, but not while you point at it or are typing. */
function leave(c, after = c.typed ? 60_000 : c.reply ? 10_000 : 7000) { clearTimeout(c.timer); if (!c.held) c.timer = setTimeout(() => drop(c.id), after); }
function drop(id) { const i = cards.findIndex(c => c.id === id); if (i >= 0) { clearTimeout(cards[i].timer); cards.splice(i, 1); deal(); } }
function deal() {
  if (!ready) return;
  if (!cards.length) { popup.setFocusable(false); popup.hide(); return popup.webContents.send('cards', []); }
  const height = cards.reduce((n, c) => n + tall(c), 8), area = screen.getPrimaryDisplay().workArea;
  popup.setBounds({ x: area.x + area.width - WIDE - 12, y: area.y + area.height - height - 8, width: WIDE, height });
  popup.webContents.send('cards', cards.map(({ id, title, text, reply, suggest }) => ({ id, title, text, reply, suggest }))); if (!popup.isVisible()) popup.showInactive();
}
/** The page sends it, because that is where you are signed in. Gives back what went wrong, or nothing. */
function answer(id, text) {
  const c = cards.find(x => x.id === id); if (!c?.reply || typeof text !== 'string' || !text.trim()) return 'That message is gone'; if (!win || !ours(win.webContents.getURL())) return 'Sh!tTalk isn\'t connected';
  return new Promise(ok => { const n = ++asked, t = setTimeout(() => done('No answer from the server'), 12_000), done = problem => { clearTimeout(t); waiting.delete(n); if (!problem) { c.sent = true; c.held = false; popup.setFocusable(false); leave(c, 1500); } ok(problem); }; waiting.set(n, done); tell('answer', { n, channel: c.channel, thread: c.thread, text: text.trim().slice(0, 4000) }); });
}

// ---------- Sharing the screen ----------
let choose;
async function pick(request, answer) {
  if (!ours(request.frame?.url || request.securityOrigin)) return answer(null);
  choose?.(null);
  const picker = new BrowserWindow({ parent: win, modal: true, width: 860, height: 620, title: 'Share your screen', icon, backgroundColor: '#17181b', show: false, autoHideMenuBar: true, minimizable: false, maximizable: false, webPreferences: web() });
  picker.removeMenu();
  let done = false; const finish = streams => { if (done) return; done = true; choose = null; try { answer(streams); } catch { /* it was cancelled */ } if (!picker.isDestroyed()) picker.close(); };
  let list = [];
  choose = id => { const source = id && list.find(s => s.id === id); if (!source) return finish(null); finish({ video: source, ...(request.audioRequested && WINDOWS && settings.sound && { audio: 'loopback' }) }); };
  picker.on('closed', () => finish(null));
  sources = async () => { list = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 400, height: 225 }, fetchWindowIcons: true }); return { sound: WINDOWS && request.audioRequested ? settings.sound : null, list: list.filter(s => s.name !== 'Share your screen').map(s => ({ id: s.id, name: s.name, screen: s.id.startsWith('screen'), picture: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL(), icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : '' })) }; };
  await picker.loadFile('picker.html'); if (!picker.isDestroyed()) picker.show();
}
let sources = async () => ({ list: [] });

app.whenReady().then(() => {
  const s = session.defaultSession, ALLOWED = new Set(['media', 'display-capture', 'fullscreen', 'clipboard-sanitized-write', 'notifications', 'screen-wake-lock', 'speaker-selection', 'midi', 'midiSysex']);   // Electron asks for midiSysex even when a page only wants plain MIDI
  s.setPermissionRequestHandler((w, what, answer, d) => answer(w === win?.webContents && ours(d.requestingUrl) && ALLOWED.has(what)));
  s.setPermissionCheckHandler((w, what, from) => ours(from) && ALLOWED.has(what));
  s.setDisplayMediaRequestHandler((r, a) => { pick(r, a).catch(e => { console.error(e); a(null); }); });

  on('server', local, async text => {
    let u; const typed = String(text).trim(); try { u = new URL(/^https?:\/\//i.test(typed) ? typed : 'https://' + typed); } catch { return 'That doesn\'t look like an address.'; }
    if (!safe(u.href)) return 'The address needs to start with https.';
    try { const r = await fetch(u.origin + '/health', { signal: AbortSignal.timeout(8000) }); if (!r.ok || (await r.json()).ok !== true) throw 0; } catch { return `Can't find Sh!tTalk at ${u.host}.`; }
    save({ server: u.origin, servers: [] }); visit(/^#(join|c)=[\w-]+$/.test(u.hash) ? u.hash : ''); return '';
  });
  on('sources', local, () => sources()); on('choose', local, (id, sound) => { if (typeof sound === 'boolean') save({ sound }); choose?.(id); });
  on('card', local, id => { const c = cards.find(x => x.id === id); drop(id); if (!c) return; show(); if (c.channel) tell('open', c.channel, c.thread); });
  on('shut', local, drop); on('answer', local, answer); on('hold', local, (id, held, text) => { const c = cards.find(x => x.id === id); if (c && !c.sent) { c.held = !!held; c.typed = !!text; leave(c); } });   // text: something is typed but not sent
  on('type', local, () => { if (!popup) return; popup.setFocusable(true); popup.setSkipTaskbar(true); popup.focus(); popup.webContents.focus(); });
  on('answered', ours, (n, problem) => waiting.get(n)?.(problem ? String(problem).slice(0, 120) : ''));
  on('popup', ours, m => { if (settings.popups) pop(m || {}); });
  on('keys', ours, list => keys.set(list));
  on('state', ours, c => { call = { on: !!c?.on, muted: !!c?.muted, deaf: !!c?.deaf }; menu(); });
  on('idle', ours, () => powerMonitor.getSystemIdleTime());   // seconds since the mouse or keyboard was last used
  on('servers', ours, list => { if (Array.isArray(list)) save({ servers: [...new Set(list.filter(safe).map(origin))].filter(u => u !== settings.server).slice(0, 12) }); });
  on('settings', ours, change => {
    if (typeof change?.popups === 'boolean') save({ popups: change.popups });
    if (['ask', 'tray', 'quit'].includes(change?.close)) save({ close: change.close });
    if (typeof change?.tray === 'boolean') save({ close: change.tray ? 'tray' : 'quit' });   // what servers before 0.15.1 send
    if (typeof change?.start === 'boolean' && app.isPackaged) app.setLoginItemSettings({ openAtLogin: change.start, args: ['--hidden'] });
    return { popups: settings.popups, close: settings.close, tray: settings.close !== 'quit', start: app.isPackaged && app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin, version: app.getVersion() };
  });

  open();
  tray = new Tray(icon.resize({ width: 32, height: 32 })); tray.on('click', show); menu();
});
app.on('second-instance', show); app.on('activate', show);
app.on('before-quit', () => { quitting = true; keys.stop(); });
app.on('window-all-closed', () => app.quit());
