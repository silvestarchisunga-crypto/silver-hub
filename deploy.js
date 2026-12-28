const axios = require('axios');

module.exports = function (app, ctx) {
  const { auth, ok, err, getDb, getSettings } = ctx;

  async function checkSession(db, sessionId, userId) {
    const s = await db.collection('sessions').findOne({ sessionId, userId });
    if (!s) return { error: 'SESSION_NOT_FOUND', code: 404 };
    if (s.status === 'revoked') return { error: 'SESSION_REVOKED', code: 403, session: s };
    if (s.status === 'expired' || (s.expiresAt && new Date(s.expiresAt) <= new Date())) {
      await db.collection('sessions').updateOne({ _id: s._id }, { $set: { status: 'expired', expiredAt: new Date() } });
      return { error: 'SESSION_EXPIRED', code: 403, session: s };
    }
    return { session: s };
  }

  function envBlock(s, channelUrl) {
    return [
      `BOT_SLUG=${s.botSlug}`,
      `SESSION_ID=${s.sessionId}`,
      `OWNER_NUMBER=${s.phoneNumber}`,
      `CHANNEL_URL=${channelUrl || 'https://whatsapp.com/channel/0029VbC40uK8qIzrQNipVI1g'}`
    ].join('\n');
  }

  app.get('/api/user/deployments', auth, async (req, res) => {
    const db = getDb();
    const list = await db.collection('deployments').find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(100).toArray();
    ok(res, { deployments: list });
  });

  app.post('/api/user/sessions/:sessionId/deploy', auth, async (req, res) => {
    try {
      const db = getDb();
      const st = await getSettings();
      const chk = await checkSession(db, req.params.sessionId, req.user._id);
      if (chk.error) return err(res, chk.code, chk.error);
      const s = chk.session;

      const cost = Number(st.redeployPriceCoins || 0);
      const freshUser = await db.collection('users').findOne({ _id: req.user._id });
      if (cost > 0 && freshUser.coins < cost) return err(res, 402, 'INSUFFICIENT_COINS');

      // Trigger worker restart/redeploy
      let workerMsg = 'worker not reachable (ignored)';
      try {
        const r = await axios.post(`(process.env.BOT_BASE_URL || `http://127.0.0.1:${s.botPort || 8000}`)/admin/restart`, { sessionId: s.sessionId, number: s.phoneNumber }, { timeout: 5000 });
        workerMsg = 'worker restarted';
      } catch (e) {}

      if (cost > 0) {
        await db.collection('users').updateOne({ _id: req.user._id }, { $inc: { coins: -cost } });
        await db.collection('transactions').insertOne({
          userId: req.user._id, username: req.user.username, amount: -cost,
          type: 'deploy_fee', note: `Deploy ${s.sessionId}`, createdAt: new Date()
        });
      }

      await db.collection('sessions').updateOne(
        { _id: s._id },
        { $set: { status: 'active', lastRedeployAt: new Date() }, $inc: { redeployCount: 1 } }
      );
      await db.collection('deployments').insertOne({
        sessionId: s.sessionId, userId: req.user._id, username: req.user.username,
        botSlug: s.botSlug, action: 'deploy', costCoins: cost, status: 'deployed',
        workerMsg, createdAt: new Date()
      });

      ok(res, {
        message: 'Deploy/Redeploy imefanikiwa',
        workerMsg,
        sessionId: s.sessionId,
        expiresAt: s.expiresAt,
        deployConfig: {
          BOT_SLUG: s.botSlug,
          SESSION_ID: s.sessionId,
          OWNER_NUMBER: s.phoneNumber,
          CHANNEL_URL: st.channelUrl
        },
        envBlock: envBlock(s, st.channelUrl)
      });
    } catch (e) { err(res, 500, e.message); }
  });

  app.get('/api/user/sessions/:sessionId/export', auth, async (req, res) => {
    try {
      const db = getDb();
      const st = await getSettings();
      const chk = await checkSession(db, req.params.sessionId, req.user._id);
      if (chk.error) return err(res, chk.code, chk.error);
      const s = chk.session;

      await db.collection('deployments').insertOne({
        sessionId: s.sessionId, userId: req.user._id, username: req.user.username,
        botSlug: s.botSlug, action: 'export', costCoins: 0, status: 'exported', createdAt: new Date()
      });

      ok(res, {
        sessionId: s.sessionId,
        botSlug: s.botSlug,
        phoneNumber: s.phoneNumber,
        expiresAt: s.expiresAt,
        envBlock: envBlock(s, st.channelUrl),
        note: 'Usisambaze Session ID hii. Inaisha ' + new Date(s.expiresAt).toLocaleString()
      });
    } catch (e) { err(res, 500, e.message); }
  });
};
