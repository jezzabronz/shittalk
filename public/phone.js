// What this page and the Android app say to each other. Only there inside that app.
export function makePhone(on) {
  const app = window.phoneApp; if (!app) return null;
  const phone = { version: /ShittalkApp\/([\d.]+)/.exec(navigator.userAgent)?.[1] || '0', on: false, why: '' }, saves = new Map(); let left, made = 0, told;
  phone.tell = (t, more) => app.postMessage(JSON.stringify({ t, ...more }));
  /** The same news isn't told twice, because every change on the page comes past here. */
  phone.call = now => { const s = JSON.stringify(now); if (s !== told) { told = s; phone.tell('call', now); } };
  /** While it isn't on the screen, its notifications make the noise. */
  phone.quiet = () => phone.on && document.hidden;
  phone.look = () => phone.tell('look', { color: getComputedStyle(document.querySelector('#app').hidden ? document.body : document.querySelector('#main')).backgroundColor.replace(/^rgba?\((\d+), (\d+), (\d+).*$/, (_, ...c) => '#' + c.slice(0, 3).map(x => (+x).toString(16).padStart(2, '0')).join('')), dark: document.documentElement.dataset.look !== 'light' });
  phone.unpush = () => Promise.race([new Promise(ok => { left = ok; phone.tell('unpush'); }), new Promise(ok => setTimeout(ok, 6000))]);
  /** Puts something this page made in the phone's Downloads, a piece at a time. */
  phone.save = async (blob, name) => {
    const id = ++made, PIECE = 600_000;
    for (let at = 0; at === 0 || at < blob.size; at += PIECE) {
      const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1] || ''); r.onerror = no; r.readAsDataURL(blob.slice(at, at + PIECE)); });
      await new Promise(ok => { saves.set(id, ok); phone.tell('save', { id, data, ...(at === 0 && { name, type: blob.type }), end: at + PIECE >= blob.size }); });
    }
    saves.delete(id);
  };
  app.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.t === 'saved') saves.get(m.id)?.(); else if (m.t === 'unpushed') { phone.on = false; left?.(); }
    else { if (m.t === 'pushed') { phone.on = m.on; phone.why = m.why; } on[m.t]?.(m); }
  };
  new MutationObserver(() => requestAnimationFrame(phone.look)).observe(document.documentElement, { attributeFilter: ['data-look'] });
  phone.look(); return phone;
}
