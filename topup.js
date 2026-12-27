module.exports = function (app, ctx) {
  const { auth, adminOnly, ok, err, getDb, getSettings, ADMIN_EMAIL } = ctx;
  const SUPPORT_WA = process.env.SUPPORT_WA || '255745555542';

  const PACKAGES = [
    { id: 'p50',   coins: 50,   tzs: 1000,  label: 'Starter' },
    { id: 'p150',  coins: 150,  tzs: 2500,  label: 'Basic' },
    { id: 'p500',  coins: 500,  tzs: 7000,  label: 'Pro' },
    { id: 'p1500', coins: 1500, tzs: 20000, label: 'Business' }
  ];

  app.get('/api/public/topup-packages', (req, res) => {
    ok(res, {
      packages: PACKAGES,
      paymentNumber: SUPPORT_WA,
      methods: ['M-Pesa', 'Mixx by Yas', 'Airtel Money'],
      instructions: 'Tuma kiasi kwa namba ya malipo, kisha weka Transaction ID / Reference hapa. Admin atathibitisha na coins zitaingia.'
    });
  });

  app.get('/api/user/topups', auth, async (req, res) => {
    const db = getDb();
    const list = await db.collection('topups').find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(100).toArray();
    ok(res, { topups: list });
  });

  app.post('/api/user/topup/request', auth, async (req, res) => {
    try {
      const db = getDb();
      const { packageId, amountTzs, method, phone, reference } = req.body || {};
      const pkg = PACKAGES.find(p => p.id === packageId) || null;
      const tzs = Number(amountTzs || (pkg ? pkg.tzs : 0));
      const coins = pkg ? pkg.coins : Math.floor(tzs / 20);
      if (!tzs || tzs < 500) return err(res, 400, 'Kiasi kidogo mno (min 500 TZS)');
      if (!method) return err(res, 400, 'Chagua njia ya malipo');
      if (!reference || String(reference).trim().length < 3) return err(res, 400, 'Weka Transaction ID / Reference');

      const doc = {
        userId: req.user._id,
        username: req.user.username,
        packageId: pkg ? pkg.id : 'custom',
        packageLabel: pkg ? pkg.label : 'Custom',
        coins,
        amountTzs: tzs,
        method: String(method),
        phone: String(phone || req.user.phone || ''),
        reference: String(reference).trim(),
        status: 'pending',
        createdAt: new Date()
      };
      const r = await db.collection('topups').insertOne(doc);
      ok(res, { topupId: r.insertedId, topup: doc, message: 'Ombi lako limepokelewa. Subiri Admin athibitishe.' });
    } catch (e) { err(res, 500, e.message); }
  });

  app.get('/api/admin/topups', auth, adminOnly, async (req, res) => {
    const db = getDb();
    const topups = await db.collection('topups').find({}).sort({ createdAt: -1 }).limit(200).toArray();
    ok(res, { topups });
  });

  app.post('/api/admin/topups/:id/approve', auth, adminOnly, async (req, res) => {
    try {
      const db = getDb();
      const { ObjectId } = require('mongodb');
      const id = new ObjectId(req.params.id);
      const t = await db.collection('topups').findOne({ _id: id });
      if (!t) return err(res, 404, 'TOPUP_NOT_FOUND');
      if (t.status !== 'pending') return err(res, 400, 'TOPUP_ALREADY_' + t.status.toUpperCase());

      await db.collection('topups').updateOne({ _id: id }, { $set: { status: 'approved', reviewedAt: new Date(), reviewedBy: req.user.email } });
      await db.collection('users').updateOne({ _id: t.userId }, { $inc: { coins: t.coins } });
      await db.collection('transactions').insertOne({
        userId: t.userId, username: t.username, amount: t.coins,
        type: 'topup', note: `Topup ${t.method} ref ${t.reference} (${t.amountTzs} TZS)`,
        by: req.user.email, createdAt: new Date()
      });
      ok(res, { topupId: String(id), status: 'approved', coinsAdded: t.coins, username: t.username });
    } catch (e) { err(res, 500, e.message); }
  });

  app.post('/api/admin/topups/:id/reject', auth, adminOnly, async (req, res) => {
    try {
      const db = getDb();
      const { ObjectId } = require('mongodb');
      const id = new ObjectId(req.params.id);
      const t = await db.collection('topups').findOne({ _id: id });
      if (!t) return err(res, 404, 'TOPUP_NOT_FOUND');
      await db.collection('topups').updateOne({ _id: id }, { $set: { status: 'rejected', reviewedAt: new Date(), reviewedBy: req.user.email, rejectReason: req.body?.reason || '' } });
      ok(res, { topupId: String(id), status: 'rejected' });
    } catch (e) { err(res, 500, e.message); }
  });
};
