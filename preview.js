// What a link leads to: a title, a few words and a picture. Strangers decide which addresses are asked for, so nothing on this server's own network may ever be reached.
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';

const inside = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) inside.addSubnet(a, n, 'ipv4');
const world = new net.BlockList(); world.addSubnet('2000::', 3, 'ipv6');   // the only part of IPv6 that is the internet
const tunnels = new net.BlockList(); for (const [a, n] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) tunnels.addSubnet(a, n, 'ipv6');
/** Whether an address is out on the internet. */
export const outside = ip => net.isIPv4(ip) ? !inside.check(ip, 'ipv4') : net.isIPv6(ip) && world.check(ip, 'ipv6') && !tunnels.check(ip, 'ipv6');

/** The address is checked at the moment of connecting, so a name can't point somewhere else a moment later. */
const lookup = ok => (host, o, done) => dns.lookup(host, { ...o, all: true }, (e, list) => {
  if (e) return done(e); if (!list.length || !list.every(x => ok(x.address))) return done(new Error('not on the internet'));
  if (o.all) done(null, list); else done(null, list[0].address, list[0].family);
});
function get(address, accept, most, ok, signal, hops = 0) {
  return new Promise((yes, no) => {
    const u = new URL(address), host = u.hostname.replace(/^\[|\]$/g, '');
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.port && ok === outside) return no(new Error('not that kind of address'));
    if (net.isIP(host) && !ok(host)) return no(new Error('not on the internet'));
    const r = (u.protocol === 'https:' ? https : http).request(u, { agent: false, signal, lookup: lookup(ok), headers: { accept, 'accept-encoding': 'identity', 'accept-language': 'en', 'user-agent': 'Mozilla/5.0 (compatible; LinkPreview/1.0)' } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.destroy(); if (hops > 3) return no(new Error('sent around in circles')); let to; try { to = new URL(res.headers.location, u).href; } catch (e) { return no(e); } return get(to, accept, most, ok, signal, hops + 1).then(yes, no); }
      const type = (res.headers['content-type'] || '').toLowerCase(); if (res.statusCode !== 200) { res.destroy(); return no(new Error('answered ' + res.statusCode)); }
      const parts = []; let size = 0, over = false; const end = () => yes({ url: u.href, type, over, body: Buffer.concat(parts) });
      res.on('data', b => { if (over) return; size += b.length; if (size > most) { over = true; end(); res.destroy(); } else parts.push(b); }); res.on('end', () => over || end()); res.on('error', no);
    });
    r.on('error', no); r.end();
  });
}
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
const plain = (s, n) => s && s.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (all, d, x, name) => { const c = d ? +d : x ? parseInt(x, 16) : 0; return c ? c <= 0x10ffff ? String.fromCodePoint(c) : '' : NAMED[name] ?? all; }).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\s]+/g, ' ').trim().slice(0, n);
const KINDS = [['image/png', b => b.readUInt32BE(0) === 0x89504e47], ['image/jpeg', b => b[0] === 0xff && b[1] === 0xd8], ['image/gif', b => b.toString('latin1', 0, 4) === 'GIF8'], ['image/webp', b => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP']];

export function read(html) {
  const meta = {}; html = html.replace(/<!--[\s\S]*?-->/g, '');
  for (const [tag] of html.matchAll(/<meta\s[^>]{1,3000}>/gi)) { const at = {}; for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) at[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4]; const k = (at.property || at.name || '').toLowerCase(); if (k && at.content && !(k in meta)) meta[k] = at.content; }
  return { title: plain(meta['og:title'] || meta['twitter:title'] || /<title[^>]*>([^<]{1,1000})/i.exec(html)?.[1], 200) || '', text: plain(meta['og:description'] || meta['twitter:description'] || meta.description, 300) || '', site: plain(meta['og:site_name'], 60) || '', image: plain(meta['og:image:secure_url'] || meta['og:image'] || meta['twitter:image'], 2000) || '' };
}
/** Null if there is nothing worth showing. */
export async function preview(address, ok = outside) {
  const signal = AbortSignal.timeout(8000), page = await get(address, 'text/html,application/xhtml+xml', 600_000, ok, signal); if (!/^(text\/html|application\/xhtml)/.test(page.type)) return null;
  const old = /charset=["']?(iso-8859-1|windows-1252|latin1)/i.test(page.type + page.body.toString('latin1', 0, 2048)), found = read(page.body.toString(old ? 'latin1' : 'utf8')); if (!found.title) return null;
  let image = null;
  if (found.image) try { const r = await get(new URL(found.image, page.url).href, 'image/*', 2_000_000, ok, signal), kind = !r.over && r.body.length > 16 && KINDS.find(([, is]) => is(r.body)); if (kind) image = { type: kind[0], body: r.body }; } catch { /* without a picture, then */ }
  return { title: found.title, text: found.text, site: found.site || new URL(page.url).hostname.replace(/^www\./, ''), image };
}
