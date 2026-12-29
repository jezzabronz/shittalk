// Makes public/icons.svg and copies the libraries the page needs. Run after npm install.
import fs from 'node:fs';
const names = 'hash volume-2 mic mic-off headphones headphone-off video video-off monitor-up monitor-off phone phone-off settings plus send-horizontal paperclip smile-plus reply pencil trash-2 x menu users user-plus megaphone camera message-square maximize-2 arrow-left bell play square link shield crown loader-circle repeat circle palette user house ellipsis layers download minus'.split(' ');
const find = n => { const f = `node_modules/lucide-static/icons/${n}.svg`; if (!fs.existsSync(f)) throw new Error('no icon ' + n); return fs.readFileSync(f, 'utf8'); };
fs.writeFileSync('public/icons.svg', `<svg xmlns="http://www.w3.org/2000/svg">${names.map(n => `<symbol id="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${/<svg[^>]*>([\s\S]*)<\/svg>/.exec(find(n))[1].replace(/\s*\n\s*/g, '')}</symbol>`).join('\n')}</svg>\n`);
fs.copyFileSync('node_modules/@fontsource-variable/onest/files/onest-latin-wght-normal.woff2', 'public/onest.woff2');
fs.writeFileSync('public/livekit.js', fs.readFileSync('node_modules/livekit-client/dist/livekit-client.umd.js', 'utf8').replace(/\n\/\/# sourceMappingURL=.*/, ''));
const noise = 'node_modules/@sapphi-red/web-noise-suppressor/';
for (const [from, to] of [['index.js', 'noise.js'], ['rnnoise/workletProcessor.js', 'noise-worklet.js']]) fs.writeFileSync('public/' + to, fs.readFileSync(noise + 'dist/' + from, 'utf8').replace(/\n\/\/# sourceMappingURL=.*/, ''));
for (const f of ['rnnoise.wasm', 'rnnoise_simd.wasm']) fs.copyFileSync(noise + 'dist/' + f, 'public/' + f);
fs.copyFileSync(noise + 'LICENSE', 'licences/web-noise-suppressor.txt');
fs.copyFileSync('node_modules/@fontsource-variable/onest/LICENSE', 'licences/onest.txt');
fs.copyFileSync('node_modules/lucide-static/LICENSE', 'licences/lucide.txt');
fs.copyFileSync(fs.existsSync('node_modules/livekit-client/LICENSE') ? 'node_modules/livekit-client/LICENSE' : '/dev/null', 'licences/livekit-client.txt');
