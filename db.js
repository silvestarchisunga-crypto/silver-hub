require('dotenv').config();
const { MongoClient } = require('mongodb');
const crypto = require('crypto');

const MONGO_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.DB_NAME || 'silverbot';
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'silvestarchisunga@gmail.com').toLowerCase();
const DEFAULT_CHANNEL_URL = process.env.CHANNEL_URL || 'https://whatsapp.com/channel/0029VbC40uK8qIzrQNipVI1g';
const DEFAULT_CHANNEL_JID = process.env.CHANNEL_JID || '0029VbC40uK8qIzrQNipVI1g@newsletter';
const SUPPORT_WA = process.env.SUPPORT_WA || '255745555542';

let client, db;

function hashPassword(password, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(String(password), s, 32).toString('hex');
  return `${s}:${h}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const check = crypto.scryptSync(String(password), salt, 32).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(check, 'hex'));
}

function makeToken() {
  return crypto.randomBytes(24).toString('hex');
}

function makeSessionId() {
  const a = crypto.randomBytes(2).toString('hex').toUpperCase();
  const b = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `SLV-${a}-${b}`;
}

async function initDb() {
  if (globalThis.__silverDbPromise) {
    const d = await globalThis.__silverDbPromise;
    db = d; client = globalThis.__silverClient;
    return db;
  }
  globalThis.__silverDbPromise = (async () => {
    client = new MongoClient(MONGO_URI);
    await client.connect();
    const d = client.db(DB_NAME);
    db = d;

    const settingsCol = d.collection('settings');
    let st = await settingsCol.findOne({ _id: 'global' });
    if (!st) {
      st = {
        _id: 'global',
        adminEmail: ADMIN_EMAIL,
        sessionTtlHours: Number(process.env.SESSION_TTL_HOURS || 24),
        sessionPriceCoins: Number(process.env.SESSION_PRICE_COINS || 0),
        redeployPriceCoins: Number(process.env.REDEPLOY_PRICE_COINS || 0),
        renewPriceCoins: Number(process.env.RENEW_PRICE_COINS || 0),
        supportWa: SUPPORT_WA,
        channelUrl: DEFAULT_CHANNEL_URL,
        channelJid: DEFAULT_CHANNEL_JID,
        createdAt: new Date()
      };
      await settingsCol.insertOne(st);
    }

    const botsCol = d.collection('bots');
    if (!(await botsCol.findOne({ slug: 'silver-md' }))) {
      await botsCol.insertOne({
        slug: 'silver-md',
        name: 'SILVER MD',
        description: 'Fast, secure & reliable WhatsApp bot.',
        logo: '', theme: 'emerald', port: Number(process.env.BOT_PORT || 8000),
        publicUrl: process.env.BOT_BASE_URL || '',
        channelUrl: DEFAULT_CHANNEL_URL, channelJid: DEFAULT_CHANNEL_JID,
        supportWa: SUPPORT_WA, priceCoins: 0, redeployPriceCoins: 0,
        sessionTtlHours: st.sessionTtlHours, active: true, createdAt: new Date()
      });
    }

    const usersCol = d.collection('users');
    await usersCol.updateOne(
      { email: ADMIN_EMAIL },
      { $setOnInsert: {
          username: 'silvestarchisunga', email: ADMIN_EMAIL, phone: '',
          passwordHash: hashPassword('Admin@279500'), coins: 1000000,
          role: 'admin', createdAt: new Date()
        }
      },
      { upsert: true }
    );

    await usersCol.createIndex({ email: 1 }, { unique: true });
    await usersCol.createIndex({ username: 1 }, { unique: true });
    await botsCol.createIndex({ slug: 1 }, { unique: true });
    await d.collection('sessions').createIndex({ sessionId: 1 }, { unique: true });
    await d.collection('sessions').createIndex({ expiresAt: 1 });

    globalThis.__silverClient = client;
    return d;
  })();

  db = await globalThis.__silverDbPromise;
  return db;
}

function getDb() { return db; }
function getClient() { return client; }

module.exports = {
  initDb, getDb, getClient,
  hashPassword, verifyPassword, makeToken, makeSessionId,
  ADMIN_EMAIL, DEFAULT_CHANNEL_URL, DEFAULT_CHANNEL_JID, SUPPORT_WA
};
