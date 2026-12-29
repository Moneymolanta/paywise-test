// Keeps this browser's Paywise data in step with the server. Loads before the app.
(() => {
  const META = 'paywise_sync', SKIP = [META, 'paywise_last_account'];
  const keys = () => Object.keys(localStorage).filter((k) => k.startsWith('paywise_') && !SKIP.includes(k)).sort();
  const snapshot = () => Object.fromEntries(keys().map((k) => [k, localStorage.getItem(k)]));
  const hash = (o) => { let h = 5381; for (const c of JSON.stringify(o)) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0; return h; };
  const meta = () => JSON.parse(localStorage.getItem(META) || 'null');
  const mark = (version, data) => localStorage.setItem(META, JSON.stringify({ version, hash: hash(data) }));
  const backup = () => localStorage.setItem('backup_paywise', JSON.stringify(snapshot()));
  let ready = false, busy = false, stopped = false;

  // Synchronous on purpose: the newest data must be in place before the app reads it
  try {
    const x = new XMLHttpRequest();
    x.open('GET', '/api/state', false);
    x.send();
    const server = JSON.parse(x.responseText), m = meta(), dirty = m && hash(snapshot()) !== m.hash;
    if (server.version && (!m || m.version !== server.version)) {
      if (dirty || (!m && keys().length)) backup();
      if (dirty) alert('Another device saved newer data. Your unsaved changes here were set aside.');
      keys().forEach((k) => localStorage.removeItem(k));
      Object.entries(server.data).forEach(([k, v]) => localStorage.setItem(k, v));
      mark(server.version, snapshot());
    } else if (!server.version) localStorage.removeItem(META);
    ready = true;
  } catch (e) { console.error('Sync unavailable', e); }

  const flush = async () => {
    if (stopped) return true;
    if (!ready || busy) return false;
    const data = snapshot(), m = meta();
    if (!Object.keys(data).length || (m && m.hash === hash(data))) return true;
    busy = true;
    try {
      const r = await fetch('/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: m ? m.version : 0, data }) });
      if (r.redirected) { location.assign('/login'); return false; }
      if (r.status === 409) { stopped = true; location.reload(); return false; } // load step backs up and pulls
      if (!r.ok) return false;
      mark((await r.json()).version, data);
      return true;
    } catch { return false; } finally { busy = false; }
  };
  setInterval(flush, 3000);
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) return flush();
    const m = meta();
    if (!m || hash(snapshot()) !== m.hash) return flush();
    const r = await fetch('/api/state');
    if (r.redirected) return location.assign('/login');
    if ((await r.json()).version !== m.version) location.reload();
  });
  window.paywiseFlush = flush;
  window.paywiseClear = () => { stopped = true; [...keys(), META, 'backup_paywise'].forEach((k) => localStorage.removeItem(k)); };
})();
