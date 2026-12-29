(() => {
  const post = async (url, body) => {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    if (!r.ok || r.redirected) throw new Error('Request failed. Reload and sign in again.');
    return r.status === 204 ? null : r.json();
  };
  const refresh = async () => {
    const r = await fetch('/api/transactions');
    if (r.redirected) return location.assign('/login');
    if (r.ok) window.dispatchEvent(new CustomEvent('paywise-bank', { detail: await r.json() }));
  };
  const bar = document.createElement('div');
  bar.className = 'no-print';
  bar.style.cssText = 'position:fixed;right:12px;bottom:70px;z-index:40;display:flex;gap:6px';
  const button = (label, fn) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = 'padding:8px 12px;border-radius:10px;border:1px solid #5d7a69;background:#fff;color:#1f2421;font-size:12px';
    b.onclick = () => Promise.resolve(fn()).catch((e) => alert(e.message));
    bar.appendChild(b);
  };
  button('Connect bank', async () => {
    const { link_token } = await post('/api/link-token');
    window.Plaid.create({ token: link_token, onSuccess: (public_token) => post('/api/exchange', { public_token }).then(refresh).catch((e) => alert(e.message)) }).open();
  });
  button('Sync', () => post('/api/sync').then(refresh));
  button('Disconnect', async () => { if (confirm('Disconnect all banks?')) { await post('/api/disconnect'); await refresh(); } });
  button('Sign out', async () => {
    if (!(await window.paywiseFlush())) throw new Error('Changes are not saved to the server yet. Try again.');
    await post('/api/logout');
    window.paywiseClear();
    location.assign('/login');
  });
  document.body.appendChild(bar);
  const s = document.createElement('script');
  s.src = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js';
  document.head.appendChild(s);
  window.addEventListener('paywise-bank-ready', refresh);
  setInterval(refresh, 60000);
  refresh();
})();
