// 潛艇製作頁。部件用料來自試算表「配方資料庫」，往下的配方與價格和籌備物資共用。
window.Submarine = (() => {
  const $ = (id) => document.getElementById(id);
  const NOTES = {
    product: '做部件時直接要交的材料。',
    semi: '把成品素材自己做，需要的下一層材料。',
    base: '再往下拆一層，從基礎素材開始做。',
    buy: '每項只算一次：直接買比較便宜就買，自製比較便宜才拆成材料。',
  };
  let app, db, data, state, result;

  function init(context) {
    app = context; db = app.db; data = app.data;
    Object.assign(db.items, data.extra);
    state = app.load('sub-state', null) || { plan: 0, stage: 'product', plans: data.plans.map((p) => ({ parts: p.parts, own: {} })) };
  }
  const plan = () => state.plans[state.plan];
  const persist = () => app.save('sub-state', state);

  function demand() {
    const need = {};
    plan().parts.forEach(([c, n], k) => {
      const use = data.parts[c][k];
      for (let i = 0; n && i < use.length; i += 2) need[use[i]] = (need[use[i]] || 0) + use[i + 1] * n;
    });
    return need;
  }
  const ids = () => Object.keys(demand()).map(Number).concat(plan().parts.map(([c], k) => data.partIds[c][k]));
  const partPrice = (c, k) => {
    const p = app.prices()[data.partIds[c][k]];
    return p ? [p.nq, p.hq].filter(Boolean).sort((a, b) => a[0] - b[0])[0] || null : null;
  };

  function render() {
    result = Engine.submarine(db, demand(), plan().own, app.prices());
    renderParts(); renderList();
  }

  function renderParts() {
    const { esc, gil } = app;
    $('plans').innerHTML = data.plans.map((p, i) => `<button type="button" data-plan="${i}" aria-pressed="${i === state.plan}">${esc(p.name)}</button>`).join('');
    let market = 0, missing = 0;
    $('parts').innerHTML = `<div class="card">${plan().parts.map(([c, n], k) => {
      const p = partPrice(c, k);
      if (n) { if (p) market += p[0] * n; else missing += 1; }
      return `<div class="part"><b>${data.kinds[k]}</b>
        <select data-class="${k}" aria-label="${data.kinds[k]}級別">${data.classes.map((name, i) => `<option value="${i}"${i === c ? ' selected' : ''}>${name}</option>`).join('')}</select>
        <span class="step"><button type="button" data-step="${k},-1" aria-label="${data.kinds[k]}減一"${n ? '' : ' disabled'}>−</button><output>${n}</output><button type="button" data-step="${k},1" aria-label="${data.kinds[k]}加一">＋</button></span>
        <span class="sub">部件市價 ${p ? `${gil(p[0])} ${esc(p[1])}` : '無人販售'}</span></div>`;
    }).join('')}</div>`;
    const total = (rows) => rows.reduce((s, r) => s + (r.total || 0), 0);
    const line = (label, v, extra = '') => `<div class="sum"><span>${label}</span><span class="num"><strong>${v}</strong>${extra}</span></div>`;
    const any = plan().parts.some(([, n]) => n);
    const none = result.buy.filter((r) => r.unit === null && r.qty > 0).length;
    $('sub-sum').innerHTML = any ? `<div class="card">
      ${line('直接買部件', missing === plan().parts.filter(([, n]) => n).length ? '無人販售' : gil(market), missing && market ? `<span class="sub">不含 ${missing} 種無人販售的部件</span>` : '')}
      ${line('成品素材總額', gil(total(result.product)), none ? `<span class="sub">不含 ${none} 項沒有市價的材料</span>` : '')}${line('半成品總額', gil(total(result.semi)))}${line('基礎素材總額', gil(total(result.base)))}</div>
      <p class="note">材料以買或自製較便宜的方式計價，並扣掉填入的已有數量。</p>` : '<p class="note">把部件數量調到 1 以上，就會列出材料。</p>';
  }

  function renderList() {
    const { esc, gil, chip } = app;
    const rows = result[state.stage].slice();
    const crystal = (n) => (n.endsWith('碎晶') ? 0 : n.endsWith('水晶') ? 1 : n.endsWith('晶簇') ? 2 : 3);
    rows.sort((a, b) => crystal(a.name) - crystal(b.name) || a.name.localeCompare(b.name, 'zh-Hant'));
    $('stage-note').textContent = NOTES[state.stage];
    document.querySelectorAll('[data-stage]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.stage === state.stage));
    $('sub-list').innerHTML = rows.length ? `<div class="card"><div class="mat head"><span>材料</span><span>已有</span><span>還缺金額</span></div>${rows.map((r) => `<div class="mat${r.qty > 0 ? '' : ' done'}">
      <button type="button" class="row" data-info="${r.id}"><span class="name">${esc(r.name)} <span>需 ${r.gross.toLocaleString('en-US')}</span></span><span class="sub">${chip(r.source)} ${esc(r.world)}</span></button>
      <input type="number" inputmode="numeric" min="0" placeholder="0" data-own="${r.id}" value="${plan().own[r.id] || ''}" aria-label="${esc(r.name)}已有數量">
      <span class="num">${r.qty > 0 ? gil(r.total) : '已備齊'}<span class="sub">${r.qty > 0 ? `缺 ${r.qty.toLocaleString('en-US')}` : ''}</span></span></div>`).join('')}</div>` : '';
  }

  document.addEventListener('change', (e) => {
    const d = e.target.dataset;
    if (d.class) { plan().parts[d.class] = [Number(e.target.value), plan().parts[d.class][1]]; persist(); app.changed(); }
    else if (d.own) {
      const n = Math.max(0, Math.floor(Number(e.target.value) || 0));
      if (n) plan().own[d.own] = n; else delete plan().own[d.own];
      persist();
      // 等焦點移到下一格再重畫，才不會打斷連續輸入。
      setTimeout(() => {
        const next = document.activeElement && document.activeElement.dataset.own;
        render();
        const el = next && document.querySelector(`[data-own="${next}"]`);
        if (el) { el.focus({ preventScroll: true }); el.select(); }
      });
    }
  });

  function click(d) {
    if (d.plan) { state.plan = Number(d.plan); persist(); app.changed(); return true; }
    if (d.stage) { state.stage = d.stage; persist(); renderList(); return true; }
    if (d.step) {
      const [k, by] = d.step.split(',').map(Number);
      plan().parts[k] = [plan().parts[k][0], Math.min(99, Math.max(0, plan().parts[k][1] + by))];
      persist(); app.changed();
      const el = document.querySelector(`[data-step="${d.step}"]`);
      if (el) el.focus({ preventScroll: true });
      return true;
    }
    return false;
  }

  const encode = () => `${state.plan + 1}.${plan().parts.map(([c, n]) => `${c}-${n}`).join(',')}.${Object.entries(plan().own).map(([id, n]) => `${id}:${n}`).join(',')}`;
  function decode(body) {
    const [p, parts = '', own = ''] = body.split('.');
    const i = Number(p) - 1;
    const next = { parts: parts.split(',').map((x) => x.split('-').map(Number)), own: {} };
    own.split(',').filter(Boolean).forEach((x) => { const [id, n] = x.split(':').map(Number); if (db.items[id] && n > 0) next.own[id] = n; });
    if (!state.plans[i] || next.parts.length !== 4 || !next.parts.every(([c, n]) => data.classes[c] && n >= 0 && n <= 99)) return null;
    return { apply: () => { state.plan = i; state.plans[i] = next; persist(); }, same: JSON.stringify(state.plans[i]) === JSON.stringify(next), empty: false, label: `潛艇方案 ${data.plans[i].name}` };
  }

  return { init, ids, render, click, encode, decode, cost: (id) => result.cost[id], vendor: (id) => [data.vendor[id] || [], data.shops] };
})();
