(function(){
  const style = document.createElement('style');
  style.textContent = `
    .x-btn{padding:9px 12px;border-radius:10px;font-size:12px;font-weight:800;cursor:pointer;border:0;margin:4px 4px 4px 0}
    .x-green{background:linear-gradient(135deg,#10b981,#059669);color:#04100b}
    .x-gold{background:linear-gradient(135deg,#f5d061,#b8860b);color:#120d02}
    .x-dark{background:rgba(255,255,255,.08);color:#e2e8f0;border:1px solid rgba(255,255,255,.18)}
    .x-red{background:rgba(239,68,68,.2);color:#fca5a5;border:1px solid rgba(248,113,113,.4)}
    .x-modal{position:fixed;inset:0;z-index:100050;background:rgba(0,0,0,.78);display:none;align-items:center;justify-content:center;padding:14px}
    .x-modal.open{display:flex}
    .x-box{width:100%;max-width:460px;max-height:92vh;overflow:auto;background:#0b1210;border:1px solid rgba(255,255,255,.16);border-radius:16px;padding:16px;color:#e2e8f0}
    .x-box h3{font-size:16px;color:#34d399;margin-bottom:8px}
    .x-in,.x-sel{width:100%;padding:9px 10px;margin:5px 0 9px;border-radius:8px;border:1px solid rgba(255,255,255,.2);background:#050807;color:#fff;font-size:12.5px}
    .x-code{font-family:monospace;background:#050807;border:1px solid rgba(255,255,255,.12);border-radius:8px;padding:10px;font-size:11px;white-space:pre-wrap;color:#a7f3d0;margin:8px 0}
    .x-pkg{border:1px solid rgba(255,255,255,.14);border-radius:10px;padding:8px;margin:6px 0;display:flex;justify-content:space-between;align-items:center;cursor:pointer}
    .x-pkg.sel{border-color:#10b981;background:rgba(16,185,129,.12)}
    .x-pkg b{color:#f5d061}
  `;
  document.head.appendChild(style);

  const token = () => localStorage.getItem('sh_token') || '';
  async function api(url, opts={}){
    const headers = Object.assign({'Content-Type':'application/json'}, opts.headers||{});
    if (token()) headers['Authorization'] = 'Bearer ' + token();
    const r = await fetch(url, Object.assign({}, opts, {headers}));
    const d = await r.json().catch(()=>({error:'Invalid JSON'}));
    if (!r.ok) throw new Error(d.error || ('HTTP '+r.status));
    return d;
  }

  // Inject modals once
  const wrap = document.createElement('div');
  wrap.innerHTML = `
  <div class="x-modal" id="xTopupModal">
    <div class="x-box">
      <h3>💰 Top Up Coins</h3>
      <div id="xPkgList"></div>
      <label style="font-size:11px;color:#9fb0c5">Njia ya Malipo</label>
      <select class="x-sel" id="xMethod"><option>M-Pesa</option><option>Mixx by Yas</option><option>Airtel Money</option></select>
      <label style="font-size:11px;color:#9fb0c5">Namba uliyotumia kutuma</label>
      <input class="x-in" id="xPhone" placeholder="2557XXXXXXXX"/>
      <label style="font-size:11px;color:#9fb0c5">Transaction ID / Reference</label>
      <input class="x-in" id="xRef" placeholder="mfano MP260..."/>
      <div id="xPayInfo" style="font-size:11.5px;color:#94a3b8;margin-bottom:8px"></div>
      <button class="x-btn x-gold" id="xSubmitTopup">Tuma Ombi la Top Up</button>
      <button class="x-btn x-dark" id="xCloseTopup">Close</button>
      <div id="xTopupMsg" style="font-size:11.5px;color:#94a3b8;margin-top:8px"></div>
    </div>
  </div>

  <div class="x-modal" id="xDeployModal">
    <div class="x-box">
      <h3>🚀 Deploy / Export Session</h3>
      <div id="xDeployBody"></div>
      <button class="x-btn x-dark" id="xCloseDeploy">Close</button>
    </div>
  </div>`;
  document.body.appendChild(wrap);

  let selectedPkg = null;
  async function openTopup(){
    const modal = document.getElementById('xTopupModal');
    modal.classList.add('open');
    const list = document.getElementById('xPkgList');
    const info = document.getElementById('xPayInfo');
    list.innerHTML = 'Loading packages...';
    try {
      const d = await api('/api/public/topup-packages');
      selectedPkg = d.packages[0];
      list.innerHTML = d.packages.map(p => `
        <div class="x-pkg ${p.id===selectedPkg.id?'sel':''}" data-pid="${p.id}" data-coins="${p.coins}" data-tzs="${p.tzs}">
          <span>${p.label} — <b>${p.coins} coins</b></span><span>${p.tzs.toLocaleString()} TZS</span>
        </div>`).join('');
      info.innerHTML = `Tuma malipo kwa: <b style="color:#f5d061">${d.paymentNumber}</b> (${d.methods.join(', ')})<br/>${d.instructions}`;
      list.querySelectorAll('.x-pkg').forEach(el => el.onclick = () => {
        list.querySelectorAll('.x-pkg').forEach(x => x.classList.remove('sel'));
        el.classList.add('sel');
        selectedPkg = d.packages.find(p => p.id === el.dataset.pid);
      });
    } catch(e) { list.innerHTML = '<span style="color:#f87171">'+e.message+'</span>'; }
  }
  document.getElementById('xCloseTopup').onclick = () => document.getElementById('xTopupModal').classList.remove('open');
  document.getElementById('xSubmitTopup').onclick = async () => {
    const msg = document.getElementById('xTopupMsg');
    if (!selectedPkg) { msg.textContent = 'Chagua package'; return; }
    msg.textContent = 'Inatuma...';
    try {
      const d = await api('/api/user/topup/request', { method:'POST', body: JSON.stringify({
        packageId: selectedPkg.id, amountTzs: selectedPkg.tzs,
        method: document.getElementById('xMethod').value,
        phone: document.getElementById('xPhone').value.trim(),
        reference: document.getElementById('xRef').value.trim()
      })});
      msg.textContent = '✅ ' + d.message;
    } catch(e) { msg.textContent = '❌ ' + e.message; }
  };

  async function openDeploy(sessionId){
    const modal = document.getElementById('xDeployModal');
    const body = document.getElementById('xDeployBody');
    modal.classList.add('open');
    body.innerHTML = 'Loading session...';
    try {
      const ex = await api('/api/user/sessions/' + encodeURIComponent(sessionId) + '/export');
      body.innerHTML = `
        <div style="font-size:12px">Session ID: <b style="color:#f5d061">${ex.sessionId}</b></div>
        <div style="font-size:11.5px;color:#94a3b8">Expires: ${new Date(ex.expiresAt).toLocaleString()}</div>
        <div class="x-code" id="xEnv">${ex.envBlock}</div>
        <button class="x-btn x-dark" id="xCopyEnv">📋 Copy Env / Session ID</button>
        <button class="x-btn x-green" id="xDoDeploy">🚀 Deploy / Redeploy Server</button>
        <div id="xDeployMsg" style="font-size:11.5px;color:#94a3b8;margin-top:8px"></div>
      `;
      document.getElementById('xCopyEnv').onclick = async () => {
        try { await navigator.clipboard.writeText(ex.envBlock); document.getElementById('xCopyEnv').textContent='✅ Copied'; } catch { prompt('Copy:', ex.envBlock); }
      };
      document.getElementById('xDoDeploy').onclick = async () => {
        const m = document.getElementById('xDeployMsg');
        m.textContent = 'Inadeploy...';
        try {
          const d = await api('/api/user/sessions/' + encodeURIComponent(sessionId) + '/deploy', { method:'POST' });
          m.textContent = '✅ ' + d.message + ' (' + d.workerMsg + ')';
        } catch(e) { m.textContent = '❌ ' + e.message; }
      };
    } catch(e) { body.innerHTML = '<span style="color:#f87171">'+e.message+'</span>'; }
  }
  document.getElementById('xCloseDeploy').onclick = () => document.getElementById('xDeployModal').classList.remove('open');

  // Inject Top Up button in dashboard + Deploy buttons on each session card
  function enhanceDashboard(){
    const dash = document.getElementById('view-dashboard');
    if (!dash || !dash.classList.contains('active')) return;
    if (!document.getElementById('xTopupBtn')) {
      const btnRow = dash.querySelector('.btn-row');
      if (btnRow) {
        const b = document.createElement('button');
        b.id = 'xTopupBtn';
        b.className = 'x-btn x-gold';
        b.textContent = '💰 Top Up Coins';
        b.onclick = openTopup;
        btnRow.appendChild(b);
      }
    }
    document.querySelectorAll('#sessionsList .sess-card').forEach(card => {
      if (card.querySelector('.x-deploy-btn')) return;
      const sidEl = card.querySelector('.sess-id');
      const btnRow = card.querySelector('.btn-row');
      if (!sidEl || !btnRow) return;
      const b = document.createElement('button');
      b.className = 'x-btn x-gold x-deploy-btn';
      b.textContent = '🚀 Deploy / Export';
      b.onclick = () => openDeploy(sidEl.textContent.trim());
      btnRow.appendChild(b);
    });
  }
  setInterval(enhanceDashboard, 1500);

  // Admin Topups tab
  function enhanceAdmin(){
    const admin = document.getElementById('view-admin');
    if (!admin || !admin.classList.contains('active')) return;
    const tabs = admin.querySelector('.tabs');
    if (!tabs || document.getElementById('xTopupTabBtn')) return;
    const btn = document.createElement('button');
    btn.id = 'xTopupTabBtn';
    btn.dataset.atab = 'topups';
    btn.textContent = 'Top Ups';
    tabs.appendChild(btn);
    const panel = document.createElement('div');
    panel.id = 'atab-topups';
    panel.style.display = 'none';
    admin.querySelector('.card').appendChild(panel);
    btn.onclick = async () => {
      admin.querySelectorAll('[data-atab]').forEach(x => x.classList.remove('active'));
      btn.classList.add('active');
      ['coins','users','bots','sessions','settings','topups'].forEach(t => {
        const el = document.getElementById('atab-' + t);
        if (el) el.style.display = (t === 'topups') ? 'block' : 'none';
      });
      panel.innerHTML = 'Loading topups...';
      try {
        const d = await api('/api/admin/topups');
        if (!d.topups.length) { panel.innerHTML = '<div style="font-size:12px;color:#94a3b8">Hakuna topup requests.</div>'; return; }
        panel.innerHTML = d.topups.map(t => `
          <div class="sess-card">
            <b>@${t.username}</b> — ${t.coins} coins (${t.amountTzs} TZS) • ${t.method} • Ref: <code>${t.reference}</code>
            <div style="font-size:11px;color:#94a3b8">Status: <b>${t.status}</b> • ${new Date(t.createdAt).toLocaleString()}</div>
            ${t.status==='pending' ? `<button class="x-btn x-green" data-ap="${t._id}">Approve</button><button class="x-btn x-red" data-rj="${t._id}">Reject</button>` : ''}
          </div>`).join('');
        panel.querySelectorAll('[data-ap]').forEach(b => b.onclick = async () => {
          try { await api('/api/admin/topups/' + b.dataset.ap + '/approve', {method:'POST'}); btn.click(); } catch(e){ alert(e.message); }
        });
        panel.querySelectorAll('[data-rj]').forEach(b => b.onclick = async () => {
          try { await api('/api/admin/topups/' + b.dataset.rj + '/reject', {method:'POST', body: JSON.stringify({reason:'Invalid ref'})}); btn.click(); } catch(e){ alert(e.message); }
        });
      } catch(e) { panel.innerHTML = '<span style="color:#f87171">'+e.message+'</span>'; }
    };
  }
  setInterval(enhanceAdmin, 1500);
})();
