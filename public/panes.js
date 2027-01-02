// More than one chat at a time. The first is the page itself. Every other one is this same page in a frame, showing just that chat (?pane=its number), so everything works there too.
// Sounds, calls, notifications and counting what is unread stay with the page around them.
const MOST = 4, NARROW = 320;
export function makePanes({ h, desk, main, S, chan, title, toast, changed }) {
  const open = new Map(), P = { wanted: 0, desktop: !!window.desktop };   // channel → { frame, told }
  const keep = () => localStorage.setItem('panes', JSON.stringify([...open.keys()]));
  /** How many chats fit, the first one counted. */
  const room = () => innerWidth <= 760 ? 1 : Math.max(1, Math.min(MOST, Math.floor(desk.clientWidth / NARROW) * (desk.clientHeight >= 620 ? 2 : 1)));
  function arrange() {
    const fits = room(), all = [...open.values()], n = Math.min(fits, all.length + 1), w = desk.clientWidth;
    all.forEach((p, i) => { p.frame.hidden = i + 1 >= fits; });
    desk.dataset.show = n < 2 ? 1 : n === 2 ? (w >= 2 * NARROW ? 2 : 'pile') : n === 3 ? (w >= 1500 ? 'row3' : 3) : w >= 2200 ? 'row4' : 4;
    document.body.classList.toggle('tiled', n > 1);
  }
  new ResizeObserver(() => { const was = desk.dataset.show; arrange(); if (was && was !== desk.dataset.show) changed(); }).observe(desk);
  const inside = p => { try { return p.frame.contentWindow?.pane; } catch { return null; } };
  const saveDraft = (id, p) => { const t = inside(p)?.draft(); if (t != null) S.drafts[id] = t; };
  P.has = id => open.has(id); P.ids = () => [...open.keys()]; P.room = () => room() > open.size + 1;
  P.add = id => {
    const c = chan(id); if (!c || c.kind === 'voice') return false; if (id === S.here) return true; if (open.has(id)) { P.focus(id); return true; }
    if (!P.room()) { toast(open.size + 1 >= MOST ? `${MOST} chats is the most that can be open at once` : 'There is no room for another chat. Make the window bigger.'); return false; }
    P.wanted = id; put(id); keep(); changed(); return true;
  };
  function put(id) { const frame = h('iframe', { src: '/?pane=' + id, title: title(chan(id)), allow: 'microphone; camera; fullscreen; clipboard-write' }); open.set(id, { frame, told: false }); desk.append(frame); arrange(); }
  P.close = id => { const p = open.get(id); if (!p) return; saveDraft(id, p); open.delete(id); p.frame.remove(); arrange(); keep(); changed(); };
  P.restore = ids => { for (const id of ids || []) if (open.size < MOST - 1 && id !== S.here && !open.has(id) && chan(id) && chan(id).kind !== 'voice') put(id); keep(); changed(); };
  P.kept = () => { try { const l = JSON.parse(localStorage.getItem('panes')); return Array.isArray(l) ? l : []; } catch { return []; } };
  P.tidy = () => { for (const id of P.ids()) if (!chan(id)) P.close(id); };
  P.clear = () => { for (const p of open.values()) p.frame.remove(); open.clear(); arrange(); };
  P.focus = id => { const p = open.get(id); p?.frame.focus(); if (p) inside(p)?.focus(); };
  P.saveDrafts = () => { for (const [id, p] of open) saveDraft(id, p); };
  /** Whether a frame counts what is unread there, and whether somebody can see it. */
  P.counts = id => !!open.get(id)?.told; P.shown = id => !!open.get(id)?.told && !open.get(id).frame.hidden;
  P.thread = id => [...open.values()].some(p => !p.frame.hidden && inside(p)?.thread() === id);
  // ---------- What the frames ask for ----------
  P.draft = id => S.drafts[id] || '';
  P.unread = (id, n) => { const p = open.get(id); if (!p) return; if (!p.told) { p.told = true; changed(); } if ((S.unread[id] || 0) === n) return; if (n) S.unread[id] = n; else delete S.unread[id]; changed(); };
  /** Push to talk and the synth keys work wherever you clicked last. */
  P.key = e => dispatchEvent(new KeyboardEvent(e.type, { code: e.code, key: e.key, repeat: e.repeat, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, metaKey: e.metaKey }));
  // ---------- Dragging a chat here from the list ----------
  const drop = h('div', { id: 'drop' }, 'Drop it here to open it beside'); desk.append(drop); let held = 0;
  P.drag = id => ({ draggable: true, ondragstart: e => { held = id; e.dataTransfer.effectAllowed = 'copy'; e.dataTransfer.setData('text/plain', title(chan(id))); setTimeout(() => document.body.classList.add('placing')); }, ondragend: () => { held = 0; document.body.classList.remove('placing'); } });
  drop.addEventListener('dragover', e => { if (held) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  drop.addEventListener('drop', e => { e.preventDefault(); const id = held; held = 0; document.body.classList.remove('placing'); if (id) P.add(id); });
  return P;
}
