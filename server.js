const express = require('express'), helmet = require('helmet'), { rateLimit } = require('express-rate-limit');
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const { Configuration, PlaidApi, PlaidEnvironments } = require('plaid/legacy');

// One-time setup: node server.js hash "your long password"
const scrypt = (pw, salt) => crypto.scryptSync(pw, salt, 64);
if (process.argv[2] === 'hash') {
  const salt = crypto.randomBytes(16).toString('hex');
  console.log(`PASSWORD_HASH=${salt}:${scrypt(process.argv[3], salt).toString('hex')}`);
  console.log(`DATA_KEY=${crypto.randomBytes(32).toString('hex')}`);
  process.exit();
}

const { PLAID_CLIENT_ID, PLAID_SECRET, PLAID_ENV = 'sandbox', PASSWORD_HASH, DATA_KEY, APP_URL = 'http://localhost:3000' } = process.env;
if (!PLAID_CLIENT_ID || !PLAID_SECRET || !PASSWORD_HASH || !/^[0-9a-f]{64}$/.test(DATA_KEY || '')) throw new Error('Missing settings in .env');

const plaid = new PlaidApi(new Configuration({
  basePath: PlaidEnvironments[PLAID_ENV],
  baseOptions: { headers: { 'PLAID-CLIENT-ID': PLAID_CLIENT_ID, 'PLAID-SECRET': PLAID_SECRET } },
}));

// Bank tokens and transactions are encrypted on disk (AES-256-GCM)
const FILE = path.join(__dirname, 'data.enc'), key = Buffer.from(DATA_KEY, 'hex');
function load(file = FILE, empty = { items: [] }) {
  if (!fs.existsSync(file)) return empty;
  const b = fs.readFileSync(file);
  const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]));
}
function save(data, file = FILE) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(JSON.stringify(data)), c.final()]);
  fs.writeFileSync(file + '.tmp', Buffer.concat([iv, c.getAuthTag(), enc]), { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
}

// Run changes one at a time so they can't overwrite each other
let queue = Promise.resolve();
const locked = (fn) => { const run = queue.then(fn); queue = run.catch(() => {}); return run; };

const sync = () => locked(async () => {
  const data = load();
  for (const item of data.items) {
    let cursor = item.cursor, more = true;
    const tx = { ...item.tx };
    while (more) {
      const { data: r } = await plaid.transactionsSync({ access_token: item.token, cursor });
      for (const t of [...r.added, ...r.modified]) {
        tx[t.transaction_id] = { id: t.transaction_id, date: t.date, name: t.merchant_name || t.name, amount: t.amount,
          category: t.personal_finance_category?.primary, detail: t.personal_finance_category?.detailed };
      }
      for (const t of r.removed) delete tx[t.transaction_id];
      cursor = r.next_cursor; more = r.has_more;
    }
    Object.assign(item, { cursor, tx });
  }
  save(data);
});

const app = express();
app.set('trust proxy', 1);
app.use(helmet({ referrerPolicy: { policy: 'same-origin' }, contentSecurityPolicy: false, crossOriginEmbedderPolicy: false, crossOriginOpenerPolicy: false }));

// Webhook: public, so verify Plaid's signature before acting
app.post('/plaid/webhook', rateLimit({ windowMs: 60000, limit: 60 }), express.raw({ type: '*/*', limit: '100kb' }), async (req, res) => {
  try {
    const { decodeProtectedHeader, importJWK, jwtVerify } = await import('jose');
    const token = req.get('plaid-verification');
    const { kid, alg } = decodeProtectedHeader(token);
    if (alg !== 'ES256') throw new Error('bad alg');
    const { data } = await plaid.webhookVerificationKeyGet({ key_id: kid });
    if (data.key.expired_at) throw new Error('expired key');
    const { payload } = await jwtVerify(token, await importJWK(data.key, 'ES256'), { algorithms: ['ES256'], maxTokenAge: '5 min' });
    const hash = crypto.createHash('sha256').update(req.body).digest('hex');
    if (hash !== payload.request_body_sha256) throw new Error('bad body');
    res.sendStatus(200);
    sync().catch((e) => console.error('sync failed', e.response?.data?.error_code || e.message));
  } catch { res.sendStatus(401); }
});

// Home screen icon files contain nothing private, so they load without sign-in
for (const f of ['manifest.webmanifest', 'icon-192.png', 'icon-512.png']) {
  app.get('/' + f, (req, res) => res.sendFile(path.join(__dirname, 'public', f)));
}

// Login
const sessions = new Map();
const sid = (req) => /(?:^|; )sid=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];
const cookie = { httpOnly: true, sameSite: 'strict', secure: APP_URL.startsWith('https://'), path: '/' };
app.use((req, res, next) => (req.method !== 'GET' && req.get('origin') !== APP_URL ? res.sendStatus(403) : next()));
app.get('/login', (req, res) => res.send('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><form method="post" style="font:16px system-ui;max-width:280px;margin:25vh auto;display:grid;gap:12px"><b>Paywise</b><input type="password" name="password" autocomplete="current-password" placeholder="Password" required style="font:inherit;padding:10px"><button style="font:inherit;padding:10px">Sign in</button></form>'));
app.post('/login', rateLimit({ windowMs: 15 * 60000, limit: 10 }), express.urlencoded({ extended: false }), (req, res) => {
  const [salt, hash] = PASSWORD_HASH.split(':');
  if (!crypto.timingSafeEqual(scrypt(String(req.body.password || ''), salt), Buffer.from(hash, 'hex'))) return res.status(401).send('Wrong password. <a href="/login">Try again</a>');
  const id = crypto.randomBytes(32).toString('hex');
  sessions.set(id, Date.now() + 30 * 60000);
  res.cookie('sid', id, cookie).redirect('/');
});
app.use((req, res, next) => (sessions.get(sid(req)) > Date.now() ? next() : res.redirect('/login')));
// App data shared between devices, encrypted like the bank data
const STATE = path.join(__dirname, 'state.enc');
app.get('/api/state', (req, res) => res.set('Cache-Control', 'no-store').json(load(STATE, { version: 0, data: {} })));
app.put('/api/state', express.json({ limit: '8mb' }), async (req, res) => {
  const { version, data } = req.body || {};
  const valid = data && Object.entries(data).every(([k, v]) => k.startsWith('paywise_') && typeof v === 'string');
  if (!valid) return res.sendStatus(400);
  await locked(() => {
    const cur = load(STATE, { version: 0, data: {} });
    const same = Object.keys(data).length === Object.keys(cur.data).length && Object.keys(data).every((k) => data[k] === cur.data[k]);
    if (same) return res.json({ version: cur.version });
    if (version !== cur.version) return res.status(409).json({ version: cur.version });
    save({ version: cur.version + 1, data }, STATE);
    res.json({ version: cur.version + 1 });
  });
});
app.use(express.json({ limit: '10kb' }));

app.post('/api/logout', (req, res) => { sessions.delete(sid(req)); res.clearCookie('sid', cookie).sendStatus(204); });
app.post('/api/link-token', async (req, res) => {
  const { data } = await plaid.linkTokenCreate({
    user: { client_user_id: 'owner' }, client_name: 'Paywise', products: ['transactions'],
    country_codes: ['US'], language: 'en',
    ...(APP_URL.startsWith('https://') && { webhook: `${APP_URL}/plaid/webhook` }),
  });
  res.json({ link_token: data.link_token });
});
app.post('/api/exchange', async (req, res) => {
  const { data } = await plaid.itemPublicTokenExchange({ public_token: String(req.body.public_token) });
  await locked(() => { const d = load(); d.items.push({ token: data.access_token, tx: {} }); save(d); });
  await sync();
  res.sendStatus(204);
});
app.post('/api/sync', async (req, res) => { await sync(); res.sendStatus(204); });
app.get('/api/transactions', (req, res) => res.set('Cache-Control', 'no-store').json(load().items.flatMap((i) => Object.values(i.tx))));
app.post('/api/disconnect', async (req, res) => {
  await locked(async () => {
    for (const i of load().items) await plaid.itemRemove({ access_token: i.token });
    save({ items: [] });
  });
  res.sendStatus(204);
});
app.use(express.static(path.join(__dirname, 'public')));
app.use((err, req, res, next) => { console.error(err.response?.data?.error_code || err.message); res.status(500).json({ error: 'Request failed' }); });
app.listen(process.env.PORT || 3000, '127.0.0.1', () => console.log(`Open ${APP_URL}`));
