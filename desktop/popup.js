window.shell.cards(list => document.getElementById('cards').replaceChildren(...list.map(c => {
  const b = document.createElement('button'), i = new Image(), t = document.createElement('b'), s = document.createElement('span');
  i.src = 'icon.png'; i.alt = ''; t.textContent = c.title; s.textContent = c.text; b.append(i, t, s); b.onclick = () => window.shell.card(c.id); return b;
})));
