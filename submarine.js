// 潛艇製作頁。部件用料來自試算表「配方資料庫」，往下的配方與價格和籌備物資共用。
window.Submarine = (() => {
  const $ = (id) => document.getElementById(id);
  const MAX_PLANS = 20, MAX_NAME = 20;
  let app, db, data, state, result, mats;

  function init(context) {
    app = context; db = app.db; data = app.data;
    Object.assign(db.items, data.extra);
    state = restore(app.load('sub-state', null));
    persist();
    mats = Materials.create($('sub-list'), { app, tops, own: () => plan().own, prefs: () => state, save: persist, changed: () => render(),
      done: (id, n) => {
        const p = plan(), k = p.parts.findIndex(([c], i) => data.partIds[c][i] === id);
        p.parts[k] = [p.parts[k][0], Math.max(0, p.parts[k][1] - n)];
        return () => { p.parts[k] = [p.parts[k][0], Math.min(99, p.parts[k][1] + n)]; };
      } });
    $('plan-name').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('plan-save').click(); } });
  }
  // 讀回存檔並補齊舊版沒有的方案名稱；壞掉的方案略過，全部都壞才用預設。
  const okParts = (parts) => Array.isArray(parts) && parts.length === 4 && parts.every((x) => Array.isArray(x) && data.classes[x[0]] && Number.isInteger(x[1]) && x[1] >= 0 && x[1] <= 99);
  function restore(s) {
    const fresh = () => data.plans.map((p) => ({ name: p.name, parts: p.parts.map((x) => x.slice()), own: {} }));
    const plans = ((s && Array.isArray(s.plans) && s.plans) || []).map((p, i) => p && okParts(p.parts) && { name: String(p.name || (data.plans[i] && data.plans[i].name) || `方案 ${i + 1}`).slice(0, MAX_NAME + 4), parts: p.parts, own: app.cleanOwn(p.own) }).filter(Boolean);
    const out = Object.assign({ stage: 'product' }, s, { plans: plans.length ? plans : fresh() });
    out.plan = out.plans[out.plan] ? out.plan : 0;
    return out;
  }
  const cleanName = (v) => String(v).replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
  // 名稱重複時在後面加數字，避免分不清楚。
  function uniqueName(name, except) {
    const used = new Set(state.plans.filter((p) => p !== except).map((p) => p.name));
    let out = name;
    const base = name.replace(/ \d+$/, '');
    for (let i = 2; used.has(out); i += 1) out = `${base} ${i}`;
    return out;
  }
  const full = () => { if (state.plans.length < MAX_PLANS) return false; app.toast(`方案最多 ${MAX_PLANS} 個，請先刪除不用的方案。`); return true; };
  function addPlan(p, at = state.plans.length) { state.plans.splice(at, 0, p); state.plan = state.plans.indexOf(p); persist(); }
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
    $('plans').innerHTML = state.plans.map((p, i) => `<button type="button" data-plan="${i}" aria-pressed="${i === state.plan}">${esc(p.name)}</button>`).join('') + '<button type="button" class="plus" data-planact="new" aria-label="新增方案">＋</button>';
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

  // 方案管理。清理與刪除都在這個視窗裡，平常收集材料時不會按到。
  let naming = '';
  function dialog(mode) {
    const p = plan();
    naming = mode;
    $('plan-title').textContent = mode === 'new' ? '新增方案' : `管理方案「${p.name}」`;
    $('plan-name').value = mode === 'new' ? '' : p.name;
    $('plan-name').placeholder = mode === 'new' ? uniqueName('新方案') : p.name;
    $('plan-save').textContent = mode === 'new' ? '新增空白方案' : '儲存名稱';
    $('plan-copy').textContent = mode === 'new' ? `複製「${p.name}」的部件` : '複製成新方案';
    $('plan-clean').hidden = mode === 'new';
    $('plan-reset').disabled = !Object.keys(p.own).length;
    $('plan-del').disabled = state.plans.length < 2;
    $('plan-dlg').showModal();
    if (mode === 'new') $('plan-name').focus();
  }
  function act(what) {
    const p = plan(), typed = cleanName($('plan-name').value), close = () => $('plan-dlg').close();
    if (what === 'new') { if (!full()) dialog('new'); }
    else if (what === 'manage') dialog('manage');
    else if (what === 'save' && naming === 'manage') {
      close();
      if (typed && typed !== p.name) { p.name = uniqueName(typed, p); persist(); renderParts(); app.toast(`已改名為「${p.name}」。`); }
    } else if (what === 'save' || what === 'copy') {
      close();
      if (full()) return;
      const copy = what === 'copy';
      const name = naming === 'new' && typed ? typed : copy ? cleanName(p.name) : '新方案';
      addPlan({ name: uniqueName(name), parts: copy ? p.parts.map((x) => x.slice()) : data.kinds.map(() => [0, 0]), own: {} });
      app.toast(`已新增方案「${plan().name}」。`);
      app.changed();
    } else if (what === 'reset') {
      close();
      app.ask('已有歸零', `方案「${p.name}」裡 ${Object.keys(p.own).length} 種材料的已有數量會變回 0。部件和其他方案不受影響。`, '歸零', () => {
        const before = p.own;
        p.own = {}; persist(); app.changed();
        app.toast(`「${p.name}」的已有數量已歸零。`, () => { p.own = Object.assign({}, before, p.own); persist(); app.changed(); });
      });
    } else if (what === 'delete') {
      close();
      app.ask('刪除方案', `方案「${p.name}」的部件和已有數量都會刪除。其他方案不受影響。`, '刪除', () => {
        const at = state.plans.indexOf(p);
        state.plans.splice(at, 1); state.plan = Math.min(at, state.plans.length - 1); persist(); app.changed();
        app.toast(`已刪除方案「${p.name}」。`, () => { p.name = uniqueName(p.name); addPlan(p, Math.min(at, state.plans.length)); app.changed(); });
      });
    }
  }

  function click(d) {
    if (d.planact) { act(d.planact); return true; }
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

  // 分享：#plan=名稱.部件.已有[.all]。舊連結 #sub=編號.… 沒有名稱，用原本的預設名稱代替。
  const safe = (t) => encodeURIComponent(t).replace(/[.!'()*~]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  const encode = () => `#plan=${safe(plan().name)}.${plan().parts.map(([c, n]) => `${c}-${n}`).join(',')}.${Object.entries(plan().own).map(([id, n]) => `${id}:${n}`).join(',')}${state.mode === 'all' ? '.all' : ''}`;
  function decode(body, old) {
    const [head, parts = '', own = '', mode] = body.split('.');
    let name = '';
    try { name = old ? (data.plans[Number(head) - 1] || {}).name : cleanName(decodeURIComponent(head)); } catch { /* 名稱編碼不完整 */ }
    const next = { name: name || '分享的方案', parts: parts.split(',').map((x) => x.split('-').map(Number)), own: app.cleanOwn(Object.fromEntries(own.split(',').filter(Boolean).map((x) => x.split(':')))) };
    if (!okParts(next.parts)) return null;
    const same = (p) => p.name === next.name && JSON.stringify([p.parts, Object.entries(p.own).sort()]) === JSON.stringify([next.parts, Object.entries(next.own).sort()]);
    const twin = state.plans.find((p) => p.name === next.name), exact = state.plans.find(same);
    const show = () => { state.mode = mode === 'all' ? 'all' : 'cheap'; persist(); };
    const add = () => {
      if (full()) return;
      next.name = uniqueName(next.name); addPlan(next); show();
      app.toast(`已帶入方案「${next.name}」。`);
    };
    if (exact) return { view: 'sub', direct: true, apply: () => { state.plan = state.plans.indexOf(exact); show(); } };
    if (!twin) return { view: 'sub', direct: true, apply: add };
    return { view: 'sub', text: `這台裝置已經有方案「${twin.name}」，內容和分享的不同。要另外新增，還是更新原本的？`, ok: '新增成另一個', apply: add,
      alt: { label: '更新原本的', apply: () => {
        const before = { parts: twin.parts, own: twin.own };
        twin.parts = next.parts; twin.own = next.own; state.plan = state.plans.indexOf(twin); show();
        app.toast(`已更新方案「${twin.name}」。`, () => { Object.assign(twin, before); persist(); app.changed(); });
      } } };
  }

  return { init, ids, render, click, encode, decode, cost: (id) => result.cost[id], usage: (id) => mats.usage(id), vendor: (id) => [data.vendor[id] || [], data.shops] };
})();
