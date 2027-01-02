// {{v}}
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
// Shown when this server doesn't answer. It looks for another one that is in charge, and goes there.
const away = () => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>{{app}}</title>
<style>body{font:17px/1.5 system-ui;background:#0b0c0e;color:#f1f1ee;display:grid;place-content:center;min-height:90vh;margin:0;padding:20px;text-align:center}ol{list-style:none;padding:0;margin:20px 0;display:grid;gap:8px;text-align:left}li{display:flex;gap:14px;justify-content:space-between;background:#24262b;border-radius:12px;padding:10px 16px}li span{color:#a0a3ab}a{color:#d6f24a}</style>
<h1 style="font-size:24px;margin:0">{{app}} can't reach this server</h1><p id="t">Trying again.</p><ol id="l"></ol><p><a href="/">Try now</a></p>
<script>
const read=(s,k)=>{try{return JSON.parse(s.getItem(k))}catch{return null}},S=read(localStorage,'servers')||{},list=(S.list||[]).filter(s=>s.url),b64=o=>btoa(Array.from(new TextEncoder().encode(JSON.stringify(o)),b=>String.fromCharCode(b)).join('')).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
const ask=async u=>{try{const r=await fetch(u+'/health',{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(4000)}),h=r.ok&&await r.json();return h&&h.ok?h:null}catch{return null}};
if(list.length>1)t.textContent='Looking for another one that is in charge.';
(async function look(){const all=list.length?list:[{name:'This server',url:location.origin}],said=await Promise.all(all.map(s=>ask(s.url)));
if(list.length>1)l.replaceChildren(...all.map((s,i)=>{const e=document.createElement('li'),b=document.createElement('b'),x=document.createElement('span');b.textContent=s.name;x.textContent=said[i]?said[i].leading?'In charge':'Ready':'Not reachable';e.append(b,x);return e}));
const i=said.findIndex(h=>h&&h.leading);if(i>=0){const u=new URL(all[i].url).origin;if(u===location.origin)return location.reload();const more=/(?:join|c)=[\\w-]+/.exec(location.hash),carry=read(sessionStorage,'carry');sessionStorage.removeItem('carry');const prefs={};for(const k of ['call','look','emoji','tone','hotkeys','beside','people','people-voice']){const v=localStorage.getItem(k);if(v==null)continue;if(k==='call'){const c=read(localStorage,k)||{};delete c.mic;delete c.camera;delete c.speaker;prefs[k]=JSON.stringify(c)}else prefs[k]=v}return location.replace(u+'/#from='+b64({pass:S.pass,carry,prefs})+(more?'&'+more[0]:''))}
setTimeout(look,3000)})();
</script>`, { headers: { 'content-type': 'text/html; charset=utf-8' } });
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(Promise.race([fetch(e.request).then(r => r.status >= 500 ? away() : r, away), new Promise(ok => setTimeout(() => ok(away()), 10_000))]));   // a proxy in front answers with an error of its own when the server is gone
});
self.addEventListener('push', e => {
  let n = {}; try { n = e.data.json(); } catch { /* show the plain one */ }
  e.waitUntil(self.registration.showNotification(n.title || '{{app}}', { body: n.body || 'Something new', tag: n.tag, renotify: !!n.tag, icon: '/icon-192.png', badge: '/badge.png', data: { channel: n.channel, thread: n.thread }, ...(/^c\d+$/.test(n.tag) && { actions: [{ action: 'reply', type: 'text', title: 'Reply', placeholder: 'Message' }] }) }));
});
// Answered right in the notification. Browsers that can't do that show a plain button, which opens the chat.
async function answer({ channel, thread }, text, tag) {
  let why = 'No connection';
  try { const r = await fetch(`/api/channels/${channel}/messages`, { method: 'POST', headers: { 'x-shittalk': '1', 'content-type': 'application/json' }, body: JSON.stringify({ text: text.slice(0, 4000), ...(thread && { thread }) }) }); if (r.ok) return; why = (await r.json()).error || why; } catch { /* said below */ }
  return self.registration.showNotification('Your reply was not sent', { body: `${why}: ${text}`, tag, icon: '/icon-192.png', badge: '/badge.png', data: { channel } });
}
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const channel = e.notification.data?.channel, said = e.action === 'reply' && e.reply?.trim(); if (said) return e.waitUntil(answer(e.notification.data, said, e.notification.tag));
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find(c => c.frameType !== 'nested');
    if (!open) return self.clients.openWindow('/' + (channel ? '#c=' + channel : ''));
    open.postMessage({ channel });
    return open.focus();
  })());
});
