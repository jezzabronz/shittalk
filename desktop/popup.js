// The cards in the corner. Clicking the message opens the chat. Under it you can answer right away.
const app = window.shell, made = new Map();   // card → what is on the screen, kept while it changes so that nothing you typed is lost
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
function make(c) {
  const box = el('div', 'card'), open = el('button', 'open'), pic = new Image(), title = el('b'), text = el('span'), shut = el('button', 'shut', '×');
  pic.src = 'icon.png'; pic.alt = ''; open.append(pic, title, text); open.onclick = () => app.card(c.id); shut.title = 'Close'; shut.setAttribute('aria-label', 'Close'); shut.onclick = () => app.shut(c.id); box.append(open, shut);
  const card = { box, draw(now) { title.textContent = now.title; text.textContent = now.text; chips?.replaceChildren(...now.suggest.map(s => { const b = el('button', '', s); b.type = 'button'; b.onclick = () => send(s); return b; })); } };
  let chips, area, busy = false; const keep = () => app.hold(c.id, box.matches(':hover') || !!area && document.activeElement === area && document.hasFocus(), !!area?.value.trim());
  box.onmouseenter = box.onmouseleave = keep;
  async function send(words) {
    if (busy || !words.trim()) return; busy = true; app.hold(c.id, true); bad.textContent = ''; for (const b of box.querySelectorAll('.talk button, .talk input')) b.disabled = true;
    const problem = await app.answer(c.id, words.trim()).catch(() => 'Something went wrong'); busy = false; for (const b of box.querySelectorAll('.talk button, .talk input')) b.disabled = false;
    if (problem) { bad.textContent = 'Not sent. ' + problem; if (!area.value) area.value = words; keep(); } else { talk.replaceWith(el('div', 'done', 'Sent: ' + words.trim().slice(0, 80))); area = null; }
  }
  const talk = el('div', 'talk'), bad = el('p', 'bad'); bad.setAttribute('role', 'alert');
  if (c.reply) {
    const form = el('form'), go = el('button', 'zing', 'Send'); area = el('input'); area.type = 'text'; area.maxLength = 4000; area.placeholder = 'Reply'; area.setAttribute('aria-label', 'Reply'); chips = el('div', 'say');
    // This window never takes the keyboard by itself, so that it can't interrupt a game. Only clicking in the box asks for it.
    area.onmousedown = () => { app.type().then(() => area?.focus()); }; area.oninput = area.onfocus = area.onblur = keep; area.onkeydown = e => { if (e.key === 'Escape') app.shut(c.id); };
    form.onsubmit = e => { e.preventDefault(); send(area.value); }; form.append(area, go); talk.append(chips, form, bad); box.classList.add('can'); box.append(talk);
  }
  return card;
}
app.cards(list => {
  for (const id of made.keys()) if (!list.some(c => c.id === id)) { made.get(id).box.remove(); made.delete(id); }
  for (const c of list) { let m = made.get(c.id); if (!m) { made.set(c.id, m = make(c)); document.getElementById('cards').append(m.box); } m.draw(c); }
});
