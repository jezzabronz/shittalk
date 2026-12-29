const main = document.querySelector('main'), tick = document.querySelector('input'), label = document.querySelector('label');
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
document.getElementById('no').onclick = () => window.shell.choose(null); addEventListener('keydown', e => e.key === 'Escape' && window.shell.choose(null));
window.shell.sources().then(({ sound, list }) => {
  if (typeof sound === 'boolean') { label.hidden = false; tick.checked = sound; }
  const part = (title, items) => { if (!items.length) return []; const s = el('section'); for (const i of items) { const b = el('button'), p = el('img', 'pic'), n = el('div', 'name'); p.alt = ''; if (i.picture) p.src = i.picture; if (i.icon) { const c = el('img'); c.src = i.icon; c.alt = ''; n.append(c); } n.append(el('span', '', i.name)); b.append(p, n); b.onclick = () => window.shell.choose(i.id, label.hidden ? undefined : tick.checked); s.append(b); } return [el('h2', '', title), s]; };
  main.replaceChildren(...part('Screens', list.filter(x => x.screen)), ...part('Windows', list.filter(x => !x.screen))); if (!list.length) main.replaceChildren(el('p', '', 'Nothing to share was found.'));
}, () => main.replaceChildren(el('p', 'bad', 'Could not look up your screens.')));
