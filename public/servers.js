// The master and its slaves, as this app sees them: who is in charge, who is there, and moving to another when this one is gone.
const read = (store, k) => { try { return JSON.parse(store.getItem(k)); } catch { return null; } };
const pack = o => btoa(Array.from(new TextEncoder().encode(JSON.stringify(o)), b => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unpack = s => { try { return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)))); } catch { return null; } };
const origin = u => { try { return new URL(u).origin; } catch { return ''; } };
const DEVICES = ['mic', 'camera', 'speaker'];   // these have different names at every address

export function makeServers({ changed, carry, desktop, old }) {
  const kept = read(localStorage, 'servers') || {}, sv = { list: kept.list || [], here: null, held: false, lost: false, leading: null, going: false };
  let pass = kept.pass || '', blocked = false, looking = null;
  document.addEventListener('securitypolicyviolation', e => { if (e.effectiveDirective === 'connect-src') blocked = true; });   // this page is older than the server it asked for
  const keep = () => localStorage.setItem('servers', JSON.stringify({ pass, list: sv.list.map(({ id, name, kind, url }) => ({ id, name, kind, url })) }));

  sv.take = (view, p) => { if (!view) return; Object.assign(sv, view, { lost: false }); sv.leading = view.here; if (p) pass = p; keep(); desktop?.servers?.(sv.list.map(s => s.url).filter(Boolean)); changed(); };
  sv.signedOut = () => { pass = ''; keep(); };
  sv.drop = () => { if (sv.lost) return; sv.lost = true; changed(); };
  sv.me = () => sv.list.find(s => s.id === sv.here);
  sv.away = () => sv.here > 0;

  const ask = async url => { try { const r = await fetch(url + '/health', { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(4000) }); const h = r.ok && await r.json(); return h?.ok ? h : null; } catch { return null; } };
  /** Asks every server who is in charge, and goes there if it isn't this one. Says whether it is this one. */
  sv.seek = hint => looking ||= (async () => {
    blocked = false; const mine = location.origin, all = [...new Set([mine, ...sv.list.map(s => origin(s.url)), origin(hint)].filter(Boolean))], said = await Promise.all(all.map(ask));
    if (sv.lost) { for (const s of sv.list) { const h = said[all.indexOf(origin(s.url))]; s.state = h ? h.leading ? 'leading' : h.ready ? 'ready' : 'waiting' : 'off'; } changed(); }
    if (said[0]?.leading) return true;
    const to = said.findIndex(h => h?.leading); if (to > 0) sv.go(all[to]);
    else if (blocked && navigator.serviceWorker?.controller) { sessionStorage.setItem('carry', JSON.stringify(carry())); sv.going = true; location.reload(); }   // the page for when nothing answers may ask anyone
    return false;
  })().finally(() => { looking = null; });
  sv.go = url => {
    if (sv.going) return; if (desktop && !desktop.servers) return old();
    sv.going = true; const more = /(?:join|c)=[\w-]+/.exec(location.hash)?.[0];
    location.href = url + '/#from=' + pack({ pass, carry: carry(), prefs: prefs() }) + (more ? '&' + more : ''); setTimeout(() => { sv.going = false; }, 10_000);
  };
  const prefs = () => Object.fromEntries(Object.keys(localStorage).filter(k => /^(call|look|emoji|tone|hotkeys|beside|people|people-voice)$/.test(k)).map(k => { if (k !== 'call') return [k, localStorage.getItem(k)]; const c = read(localStorage, k) || {}; for (const d of DEVICES) delete c[d]; return [k, JSON.stringify(c)]; }));

  /** Someone coming from another of our servers brings a pass, so they don't have to sign in, and what they were doing. */
  sv.arrive = async api => {
    const m = /from=([\w-]+)&?/.exec(location.hash), bag = m && unpack(m[1]); if (!m) { const c = read(sessionStorage, 'arrived'); sessionStorage.removeItem('arrived'); return c; }
    if (!bag) { history.replaceState(null, '', '/'); return null; }
    let r = {}; if (bag.pass) try { r = await api('POST', '/handoff', { pass: bag.pass }); } catch (e) { if (!e.code || e.code >= 500) { await new Promise(ok => setTimeout(ok, 1500)); return sv.arrive(api); } }
    history.replaceState(null, '', '/' + location.hash.replace(m[0], '').replace(/^#$/, ''));
    if (!r.ok) return null; if (bag.carry) sessionStorage.setItem('arrived', JSON.stringify(bag.carry));
    if (!r.already) for (const [k, v] of Object.entries(bag.prefs || {})) if (typeof v === 'string' && /^(call|look|emoji|tone|hotkeys|beside|people|people-voice)$/.test(k)) { const own = k === 'call' && read(localStorage, k) || {}; localStorage.setItem(k, k === 'call' ? JSON.stringify({ ...JSON.parse(v), ...Object.fromEntries(DEVICES.filter(d => own[d]).map(d => [d, own[d]])) }) : v); }
    location.reload(); return new Promise(() => {});   // so that everything starts with these settings
  };
  return sv;
}
