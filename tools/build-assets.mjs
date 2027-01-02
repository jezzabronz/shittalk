// Makes public/icons.svg and copies the libraries the page needs. Run after npm install.
import fs from 'node:fs';
const names = 'hash volume-2 mic mic-off headphones headphone-off video video-off monitor-up monitor-off phone phone-off settings plus send-horizontal paperclip smile-plus reply pencil trash-2 x menu users user-plus megaphone camera message-square maximize-2 arrow-left bell play square link shield crown loader-circle repeat circle palette user house ellipsis layers download minus search arrow-down piano globe scissors disc-3 pause skip-back upload volume-x server arrow-up pin pin-off messages-square bell-off moon chart-column calendar check lock flag ban eye timer type webhook file-text images clock arrow-right paintbrush columns-2'.split(' ');
const find = n => { const f = `node_modules/lucide-static/icons/${n}.svg`; if (!fs.existsSync(f)) throw new Error('no icon ' + n); return fs.readFileSync(f, 'utf8'); };
fs.writeFileSync('public/icons.svg', `<svg xmlns="http://www.w3.org/2000/svg">${names.map(n => `<symbol id="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${/<svg[^>]*>([\s\S]*)<\/svg>/.exec(find(n))[1].replace(/\s*\n\s*/g, '')}</symbol>`).join('\n')}
<symbol id="a-pc" viewBox="0 0 16 16" fill="currentColor"><rect x="1" y="2" width="14" height="9.4" rx="1.8"/><rect x="7" y="11" width="2" height="2"/><rect x="4" y="12.6" width="8" height="1.7" rx=".85"/></symbol>
<symbol id="a-phone" viewBox="0 0 16 16" fill="currentColor"><path fill-rule="evenodd" d="M5.8 1h4.4A1.8 1.8 0 0 1 12 2.8v10.4a1.8 1.8 0 0 1-1.8 1.8H5.8A1.8 1.8 0 0 1 4 13.2V2.8A1.8 1.8 0 0 1 5.8 1Zm.7 11.4a.7.7 0 0 0 0 1.4h3a.7.7 0 0 0 0-1.4Z"/></symbol></svg>\n`);
fs.copyFileSync('node_modules/@fontsource-variable/onest/files/onest-latin-wght-normal.woff2', 'public/onest.woff2');
fs.writeFileSync('public/livekit.js', fs.readFileSync('node_modules/livekit-client/dist/livekit-client.umd.js', 'utf8').replace(/\n\/\/# sourceMappingURL=.*/, ''));
const noise = 'node_modules/@sapphi-red/web-noise-suppressor/';
for (const [from, to] of [['index.js', 'noise.js'], ['rnnoise/workletProcessor.js', 'noise-worklet.js']]) fs.writeFileSync('public/' + to, fs.readFileSync(noise + 'dist/' + from, 'utf8').replace(/\n\/\/# sourceMappingURL=.*/, ''));
for (const f of ['rnnoise.wasm', 'rnnoise_simd.wasm']) fs.copyFileSync(noise + 'dist/' + f, 'public/' + f);
fs.copyFileSync(noise + 'LICENSE', 'licences/web-noise-suppressor.txt');
fs.copyFileSync('node_modules/@fontsource-variable/onest/LICENSE', 'licences/onest.txt');
fs.copyFileSync('node_modules/lucide-static/LICENSE', 'licences/lucide.txt');
fs.copyFileSync(fs.existsSync('node_modules/livekit-client/LICENSE') ? 'node_modules/livekit-client/LICENSE' : '/dev/null', 'licences/livekit-client.txt');
// Every emoji: the character, what to search for, its group, and its five skin tones if it has them.
const all = JSON.parse(fs.readFileSync('node_modules/emojibase-data/en/compact.json', 'utf8')).filter(e => e.group != null && e.group !== 2).sort((a, b) => a.order - b.order);
const tones = e => { const t = [1, 2, 3, 4, 5].map(n => e.skins?.find(s => { const x = [...s.unicode].filter(c => /[\u{1F3FB}-\u{1F3FF}]/u.test(c)); return x.length && x.every(c => c.codePointAt(0) === 0x1F3FA + n); })?.unicode); return t.every(Boolean) ? [t] : []; };
fs.writeFileSync('public/emoji.json', JSON.stringify(all.map(e => [e.unicode, [e.label, ...e.tags || []].join(' ').toLowerCase(), e.group, ...tones(e)])));
// Windows shows flags as letters, and older systems miss the newest emoji. These are only downloaded when needed.
fs.copyFileSync('node_modules/country-flag-emoji-polyfill/dist/TwemojiCountryFlags.woff2', 'public/flags.woff2');
fs.copyFileSync('node_modules/@fontsource/noto-color-emoji/files/noto-color-emoji-emoji-400-normal.woff2', 'public/emoji.woff2');
fs.copyFileSync('node_modules/emojibase-data/LICENSE', 'licences/emojibase.txt');
fs.copyFileSync('node_modules/country-flag-emoji-polyfill/LICENSE.md', 'licences/country-flag-emoji.txt');
fs.copyFileSync('node_modules/@fontsource/noto-color-emoji/LICENSE', 'licences/noto-color-emoji.txt');
