const q = new URLSearchParams(location.search), box = document.getElementById('server'), bad = document.querySelector('.bad'), go = document.querySelector('button');
box.value = q.get('server') || '';
if (q.get('problem')) { document.querySelector('h1').textContent = 'No connection'; document.getElementById('say').textContent = 'It may be your internet, or the server may be off. Try again in a moment.'; bad.textContent = q.get('problem'); go.textContent = 'Try again'; }
document.querySelector('form').addEventListener('submit', async e => { e.preventDefault(); go.disabled = true; bad.textContent = ''; try { bad.textContent = await window.shell.server(box.value); } finally { go.disabled = false; } });
