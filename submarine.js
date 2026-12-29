// 潛艇製作頁。部件用料來自試算表「配方資料庫」，往下的配方與價格和籌備物資共用。
window.Submarine = (() => {
  const $ = (id) => document.getElementById(id);
  let app, db, data, state, result, mats;

  function init(context) {
    app = context; db = app.db; data = app.data;
    Object.assign(db.items, data.extra);
    state = app.load('sub-state', null) || { plan: 0, stage: 'product', plans: data.plans.map((p) => ({ parts: p.parts, own: {} })) };
    mats = Materials.create($('sub-list'), { app, tops, own: () => plan().own, prefs: () => state, save: persist, changed: () => render(),
      done: (id, n) => { const k = plan().parts.findIndex(([c], i) => data.partIds[c][i] === id); plan().parts[k] = [plan().parts[k][0], Math.max(0, plan().parts[k][1] - n)]; } });
  }
  const plan = () => state.plans[state.plan];
  const persist = () => app.save('sub-state', state);

  // 每個部件當成一個成品，用料來自 data.parts。
  const tops = () => plan().parts.map(([c, n], k) => ({ id: data.partIds[c][k], n, ing: data.parts[c][k], amount: 1 })).filter((t) => t.n > 0);
  function demand() {
    const need = {};
    tops().forEach((t) => { for (let i = 0; i < t.ing.length; i += 2) need[t.ing[i]] = (need[t.ing[i]] || 0) + t.ing[i + 1] * t.n; });
    return need;
  }
  const ids = () => Object.keys(demand()).map(Number).concat(plan().parts.map(([c], k) => data.partIds[c][k]));
  const partPrice = (c, k) => {
    const p = app.prices()[data.partIds[c][k]];
    return p ? [p.nq, p.hq].filter(Boolean).sort((a, b) => a[0] - b[0])[0] || null : null;
  };

  function render() {
    result = mats.compute();
    renderParts();
    if (tops().length) mats.render(); else $('sub-list').innerHTML = '';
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
    // 三種做法的總額和試算表算法相同，不扣已有，方便互相比較。
    const compare = Engine.submarine(db, demand(), {}, app.prices());
    $('sub-sum').innerHTML = any ? `<div class="card">
      ${line('直接買部件', missing === plan().parts.filter(([, n]) => n).length ? '無人販售' : gil(market), missing && market ? `<span class="sub">不含 ${missing} 種無人販售的部件</span>` : '')}
      ${line('自己做，還要花', gil(result.total), result.unpriced ? `<span class="sub">不含 ${result.unpriced} 種沒有價格的材料</span>` : '')}</div>
      <div class="card">${line('成品素材總額', gil(total(compare.product)))}${line('半成品總額', gil(total(compare.semi)))}${line('基礎素材總額', gil(total(compare.base)))}</div>
      <p class="note">「還要花」會扣掉已有的材料。下面三個總額不扣已有，用來比較不同做法。</p>` : '<p class="note">把部件數量調到 1 以上，就會列出材料。</p>';
  }

  document.addEventListener('change', (e) => {
    const d = e.target.dataset;
    if (d.class) { plan().parts[d.class] = [Number(e.target.value), plan().parts[d.class][1]]; persist(); app.changed(); }
  });

  function click(d) {
    if (d.plan) { state.plan = Number(d.plan); persist(); app.changed(); return true; }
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

  const encode = () => `${state.plan + 1}.${plan().parts.map(([c, n]) => `${c}-${n}`).join(',')}.${Object.entries(plan().own).map(([id, n]) => `${id}:${n}`).join(',')}${state.mode === 'all' ? '.all' : ''}`;
  function decode(body) {
    const [p, parts = '', own = '', mode] = body.split('.');
    const i = Number(p) - 1;
    const next = { parts: parts.split(',').map((x) => x.split('-').map(Number)), own: {} };
    own.split(',').filter(Boolean).forEach((x) => { const [id, n] = x.split(':').map(Number); if (db.items[id] && n > 0) next.own[id] = n; });
    if (!state.plans[i] || next.parts.length !== 4 || !next.parts.every(([c, n]) => data.classes[c] && n >= 0 && n <= 99)) return null;
    return { apply: () => { state.plan = i; state.plans[i] = next; state.mode = mode === 'all' ? 'all' : 'cheap'; persist(); }, same: JSON.stringify(state.plans[i]) === JSON.stringify(next), empty: false, label: `潛艇方案 ${data.plans[i].name}` };
  }

  return { init, ids, render, click, encode, decode, cost: (id) => result.cost[id], usage: (id) => mats.usage(id), vendor: (id) => [data.vendor[id] || [], data.shops] };
})();
