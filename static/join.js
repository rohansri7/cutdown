const $ = id => document.getElementById(id);
const scanned = /^#\d{6}$/.test(location.hash);
if (scanned) { // the QR code carries the code, so there's only a name to type
  $('code').value = location.hash.slice(1);
  $('code').hidden = $('codeLabel').hidden = true;
  history.replaceState(null, '', '/join');
}
$('join').onsubmit = async e => {
  e.preventDefault();
  const button = e.target.querySelector('button');
  button.disabled = true; $('error').textContent = '';
  try {
    const r = await fetch('/api/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: $('code').value, name: $('name').value, browser: true }) });
    if (r.ok) { location.replace('/'); return; }
    const b = await r.json().catch(() => ({}));
    $('error').textContent = typeof b.detail === 'string' ? b.detail : 'That didn’t work. Check the code and try again.';
    $('code').hidden = $('codeLabel').hidden = false;
  } catch { $('error').textContent = 'Can’t reach the computer. Check that you’re on the same Wi-Fi.'; }
  button.disabled = false;
};
