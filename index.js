require('dotenv').config();
const express = require('express');
const path = require('path');
const axios = require('axios');
const { createProxyMiddleware } = require('http-proxy-middleware');
const {
  initDb, getDb, verifyPassword, makeToken, makeSessionId,
  ADMIN_EMAIL, SUPPORT_WA
} = require('./db');

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const PORT = Number(process.env.PORT || 3000);
let db;
const authTokens = new Map();

const ok = (res, data) => res.json({ ok: true, ...data });
const err = (res, code, msg) => res.status(code).json({ ok: false, error: msg });

async function getSettings() {
  return db.collection('settings').findOne({ _id: 'global' });
}

async function auth(req, res, next) {
  try {
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : (req.query.token || '');
    if (!token) return err(res, 401, 'NO_TOKEN');
    const usersCol = db.collection('users');
    let user = authTokens.get(token) ? await usersCol.findOne({ _id: authTokens.get(token) }) : null;
    if (!user) {
      user = await usersCol.findOne({ authToken: token });
      if (user) authTokens.set(token, user._id);
    }
    if (!user) return err(res, 401, 'INVALID_TOKEN');
    req.user = user;
    req.token = token;
    next();
  } catch (e) { err(res, 500, e.message); }
}

const adminOnly = (req, res, next) => {
  if ((req.user?.email || '').toLowerCase() !== ADMIN_EMAIL) return err(res, 403, 'ADMIN_ONLY');
  next();
};

app.get('/api/public/settings', async (req, res) => {
  const st = await getSettings();
  ok(res, { supportWa: SUPPORT_WA, channelUrl: st.channelUrl, sessionTtlHours: st.sessionTtlHours });
});

app.get('/api/public/bots', async (req, res) => {
  const bots = await db.collection('bots').find({ active: true }).toArray();
  ok(res, { bots });
});

app.get('/api/public/bots/:slug', async (req, res) => {
  const b = await db.collection('bots').findOne({ slug: req.params.slug, active: true });
  if (!b) return err(res, 404, 'BOT_NOT_FOUND');
  ok(res, { bot: b });
});

app.post('/api/auth/register', async (req, res) => {
  try {
    const { username, email, phone, password } = req.body || {};
    if (!username || !password || (!email && !phone)) return err(res, 400, 'username, password na email/phone vinahitajika');
    const emailNorm = (email || `${phone}@phone.local`).toLowerCase();
    const uname = String(username).trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const usersCol = db.collection('users');
    if (await usersCol.findOne({ $or: [{ email: emailNorm }, { username: uname }] })) return err(res, 409, 'USER_EXISTS');
    const isAdmin = emailNorm === ADMIN_EMAIL;
    const token = makeToken();
    const doc = {
      username: uname, email: emailNorm, phone: String(phone || ''),
      passwordHash: require('./db').hashPassword(password),
      coins: isAdmin ? 1000000 : 0, role: isAdmin ? 'admin' : 'user',
      authToken: token, createdAt: new Date()
    };
    const r = await usersCol.insertOne(doc);
    authTokens.set(token, r.insertedId);
    ok(res, { token, user: { id: r.insertedId, username: doc.username, email: doc.email, phone: doc.phone, coins: doc.coins, role: doc.role } });
  } catch (e) { err(res, 500, e.message); }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { identifier, password } = req.body || {};
    const idNorm = String(identifier || '').trim().toLowerCase();
    const user = await db.collection('users').findOne({ $or: [{ email: idNorm }, { username: idNorm }, { phone: idNorm }] });
    if (!user || !verifyPassword(password, user.passwordHash)) return err(res, 401, 'INVALID_CREDENTIALS');
    const token = makeToken();
    await db.collection('users').updateOne({ _id: user._id }, { $set: { authToken: token, lastLoginAt: new Date() } });
    authTokens.set(token, user._id);
    ok(res, { token, user: { id: user._id, username: user.username, email: user.email, phone: user.phone, coins: user.coins, role: user.role } });
  } catch (e) { err(res, 500, e.message); }
});

app.get('/api/auth/me', auth, (req, res) => {
  const u = req.user;
  ok(res, { user: { id: u._id, username: u.username, email: u.email, phone: u.phone, coins: u.coins, role: u.role } });
});

app.get('/api/user/sessions', auth, async (req, res) => {
  const now = new Date();
  const list = await db.collection('sessions').find({ userId: req.user._id }).sort({ createdAt: -1 }).toArray();
  const out = [];
  for (const s of list) {
    if (['pending','active'].includes(s.status) && s.expiresAt && new Date(s.expiresAt) <= now) {
      await db.collection('sessions').updateOne({ _id: s._id }, { $set: { status: 'expired', expiredAt: now } });
      s.status = 'expired';
    }
    out.push({ id: s._id, sessionId: s.sessionId, botSlug: s.botSlug, phoneNumber: s.phoneNumber, status: s.status, expiresAt: s.expiresAt, followedChannel: !!s.followedChannel });
  }
  ok(res, { sessions: out });
});

app.post('/api/user/pair', auth, async (req, res) => {
  try {
    const { botSlug, phoneNumber } = req.body || {};
    if (!botSlug || !phoneNumber) return err(res, 400, 'botSlug na phoneNumber vinahitajika');
    let digits = String(phoneNumber).replace(/\D/g, '');
    if (digits.startsWith('0')) digits = '255' + digits.slice(1);
    if (digits.length < 10) return err(res, 400, 'Namba si sahihi');
    const bot = await db.collection('bots').findOne({ slug: botSlug, active: true });
    if (!bot) return err(res, 404, 'BOT_NOT_FOUND');
    const st = await getSettings();
    const ttlHours = Number(bot.sessionTtlHours || st.sessionTtlHours || 24);
    let code = '';
    for (const ep of ['/code', '/pair']) {
      for (const body of [{ number: digits }, { phone: digits }]) {
        try {
          const r = await axios.post(`(process.env.BOT_BASE_URL || `http://127.0.0.1:${bot.port}`)${ep}`, body, { timeout: 20000 });
          code = String(r.data?.code || r.data?.pairingCode || r.data?.pairCode || '').trim();
          if (code) break;
        } catch (e) {}
      }
      if (code) break;
    }
    if (!code) return err(res, 502, `BOT_PAIR_FAILED (port ${bot.port})`);
    const sessionId = makeSessionId();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlHours * 3600 * 1000);
    await db.collection('sessions').insertOne({
      sessionId, userId: req.user._id, username: req.user.username,
      botSlug: bot.slug, botPort: bot.port, phoneNumber: digits,
      status: 'pending', pairingCode: code, followedChannel: false,
      createdAt: now, expiresAt
    });
    ok(res, { sessionId, pairingCode: code, expiresAt, channelUrl: bot.channelUrl || st.channelUrl, message: 'Weka code kwenye WhatsApp Linked Devices, kisha bonyeza Nime-link.' });
  } catch (e) { err(res, 500, e.message); }
});

app.post('/api/user/sessions/:sessionId/activate', auth, async (req, res) => {
  const s = await db.collection('sessions').findOne({ sessionId: req.params.sessionId, userId: req.user._id });
  if (!s) return err(res, 404, 'SESSION_NOT_FOUND');
  if (s.status === 'expired' || new Date(s.expiresAt) <= new Date()) return err(res, 403, 'SESSION_EXPIRED');
  await db.collection('sessions').updateOne({ _id: s._id }, { $set: { status: 'active', followedChannel: true, activatedAt: new Date() } });
  ok(res, { sessionId: s.sessionId, status: 'active' });
});

app.get('/api/user/sessions/:sessionId/session-id', auth, async (req, res) => {
  const s = await db.collection('sessions').findOne({ sessionId: req.params.sessionId, userId: req.user._id });
  if (!s) return err(res, 404, 'SESSION_NOT_FOUND');
  if (s.status === 'revoked') return err(res, 403, 'SESSION_REVOKED');
  if (s.status === 'expired' || new Date(s.expiresAt) <= new Date()) return err(res, 403, 'SESSION_EXPIRED');
  const st = await getSettings();
  ok(res, { sessionId: s.sessionId, status: s.status, expiresAt: s.expiresAt, deployConfig: { BOT_SLUG: s.botSlug, SESSION_ID: s.sessionId, OWNER_NUMBER: s.phoneNumber, CHANNEL_URL: st.channelUrl } });
});

app.post('/api/user/sessions/:sessionId/redeploy', auth, async (req, res) => {
  const s = await db.collection('sessions').findOne({ sessionId: req.params.sessionId, userId: req.user._id });
  if (!s) return err(res, 404, 'SESSION_NOT_FOUND');
  if (s.status === 'expired' || new Date(s.expiresAt) <= new Date()) return err(res, 403, 'SESSION_EXPIRED');
  await db.collection('sessions').updateOne({ _id: s._id }, { $inc: { redeployCount: 1 }, $set: { status: 'active', lastRedeployAt: new Date() } });
  ok(res, { message: 'Redeployed', sessionId: s.sessionId, expiresAt: s.expiresAt });
});

app.post('/api/user/sessions/:sessionId/renew', auth, async (req, res) => {
  const s = await db.collection('sessions').findOne({ sessionId: req.params.sessionId, userId: req.user._id });
  if (!s) return err(res, 404, 'SESSION_NOT_FOUND');
  const st = await getSettings();
  const ttl = Number(s.sessionTtlHours || st.sessionTtlHours || 24);
  const base = (s.expiresAt && new Date(s.expiresAt) > new Date()) ? new Date(s.expiresAt) : new Date();
  const newExpiry = new Date(base.getTime() + ttl * 3600 * 1000);
  await db.collection('sessions').updateOne({ _id: s._id }, { $set: { status: 'active', expiresAt: newExpiry } });
  ok(res, { sessionId: s.sessionId, expiresAt: newExpiry });
});

app.delete('/api/user/sessions/:sessionId', auth, async (req, res) => {
  const s = await db.collection('sessions').findOne({ sessionId: req.params.sessionId, userId: req.user._id });
  if (!s) return err(res, 404, 'SESSION_NOT_FOUND');
  await db.collection('sessions').updateOne({ _id: s._id }, { $set: { status: 'revoked', revokedAt: new Date() } });
  ok(res, { sessionId: s.sessionId, status: 'revoked' });
});

app.get('/api/admin/overview', auth, adminOnly, async (req, res) => {
  const [users, bots, sessions, transactions, settings] = await Promise.all([
    db.collection('users').find({}, { projection: { passwordHash: 0, authToken: 0 } }).sort({ createdAt: -1 }).toArray(),
    db.collection('bots').find({}).toArray(),
    db.collection('sessions').find({}).sort({ createdAt: -1 }).limit(200).toArray(),
    db.collection('transactions').find({}).sort({ createdAt: -1 }).limit(200).toArray(),
    getSettings()
  ]);
  ok(res, { users, bots, sessions, transactions, settings });
});

app.post('/api/admin/gift-coins', auth, adminOnly, async (req, res) => {
  const { username, amount, note } = req.body || {};
  const amt = Number(amount);
  if (!username || !amt) return err(res, 400, 'username na amount vinahitajika');
  const target = await db.collection('users').findOne({ username: String(username).trim().toLowerCase() });
  if (!target) return err(res, 404, 'USER_NOT_FOUND');
  await db.collection('users').updateOne({ _id: target._id }, { $inc: { coins: amt } });
  await db.collection('transactions').insertOne({ userId: target._id, username: target.username, amount: amt, type: amt > 0 ? 'admin_gift' : 'admin_deduct', note: note || '', by: req.user.email, createdAt: new Date() });
  ok(res, { username: target.username, amount: amt, coins: target.coins + amt });
});

app.post('/api/admin/bots', auth, adminOnly, async (req, res) => {
  const { slug, name, description, logo, port, priceCoins, sessionTtlHours, channelUrl, active } = req.body || {};
  if (!slug || !name || !port) return err(res, 400, 'slug, name, port vinahitajika');
  const clean = String(slug).toLowerCase().replace(/[^a-z0-9-]/g, '-');
  const st = await getSettings();
  const doc = {
    slug: clean, name, description: description || '', logo: logo || '',
    port: Number(port), priceCoins: Number(priceCoins || 0),
    sessionTtlHours: Number(sessionTtlHours || st.sessionTtlHours || 24),
    channelUrl: channelUrl || st.channelUrl, supportWa: SUPPORT_WA,
    active: active !== false, updatedAt: new Date()
  };
  await db.collection('bots').updateOne({ slug: clean }, { $set: doc, $setOnInsert: { createdAt: new Date() } }, { upsert: true });
  ok(res, { bot: doc });
});

app.patch('/api/admin/settings', auth, adminOnly, async (req, res) => {
  const patch = {};
  ['sessionTtlHours','sessionPriceCoins','redeployPriceCoins','renewPriceCoins'].forEach(k => {
    if (req.body[k] !== undefined) patch[k] = Number(req.body[k]);
  });
  await db.collection('settings').updateOne({ _id: 'global' }, { $set: patch });
  ok(res, { settings: await getSettings() });
});

app.post('/api/admin/sessions/:sessionId/extend', auth, adminOnly, async (req, res) => {
  const hours = Number(req.body?.hours || 24);
  const s = await db.collection('sessions').findOne({ sessionId: req.params.sessionId });
  if (!s) return err(res, 404, 'SESSION_NOT_FOUND');
  const base = (s.expiresAt && new Date(s.expiresAt) > new Date()) ? new Date(s.expiresAt) : new Date();
  const newExpiry = new Date(base.getTime() + hours * 3600 * 1000);
  await db.collection('sessions').updateOne({ _id: s._id }, { $set: { status: 'active', expiresAt: newExpiry } });
  ok(res, { sessionId: s.sessionId, expiresAt: newExpiry });
});

setInterval(async () => {
  try {
    if (!db) return;
    const now = new Date();
    const expired = await db.collection('sessions').find({ status: { $in: ['pending','active'] }, expiresAt: { $lte: now } }).toArray();
    for (const s of expired) {
      await db.collection('sessions').updateOne({ _id: s._id }, { $set: { status: 'expired', expiredAt: now } });
    }
  } catch (e) {}
}, 30000);

app.use((req, res, next) => {
  if (req.method === 'GET' && req.path.startsWith('/go/')) {
    const parts = req.path.split('/');
    const slug = parts[2];
    return db.collection('bots').findOne({ slug, active: true }).then(bot => {
      if (!bot) return res.status(404).send('Bot not found');
      const target = `(process.env.BOT_BASE_URL || `http://127.0.0.1:${bot.port}`)`;
      return createProxyMiddleware({ target, changeOrigin: true, ws: true, pathRewrite: (p) => p.replace(new RegExp(`^/go/${slug}`), '') || '/' })(req, res, next);
    }).catch(next);
  }
  next();
});

app.use((req, res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/api') && !req.path.startsWith('/go')) {
    return res.sendFile(path.join(__dirname, 'public', 'index.html'));
  }
  next();
});

initDb().then(() => {
  db = getDb();
  app.listen(PORT, () => {
    console.log(`SILVER HUB running on :${PORT}`);
    console.log(`Landing: http://localhost:${PORT}`);
  });
}).catch(e => {
  console.error('Startup error:', e.message);
  process.exit(1);
});
