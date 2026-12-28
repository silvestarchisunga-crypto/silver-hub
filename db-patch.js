const fs = require('fs');
let s = fs.readFileSync('db.js', 'utf8');

if (!s.includes('globalThis.__silverDbPromise')) {
  // Wrap initDb in a global cached promise
  s = s.replace(
    /async function initDb\(\) \{[\s\S]*?return db;\n\}/,
`async function initDb() {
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
}`);
  fs.writeFileSync('db.js', s);
  console.log('db.js patched for serverless cache');
} else {
  console.log('db.js already patched');
}
