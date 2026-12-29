// 配方查詢頁。分類來自遊戲的製作筆記，價格與計算和籌備物資共用。
window.Recipes = (() => {
  const $ = (id) => document.getElementById(id);
  const PAGE = 100, MAX = 9999;
  const TOP = ['0', '1025'];                 // 直接列在最上層的分類：一般配方、重建伊修加爾德
  let app, db, state, list = [], shown = PAGE, picked = 0, qty = 1, cost = {}, open = new Set(), lastY = 0;
  let cart, inCart = false, sums = null, jump = false;   // cart = { items: [[成品 id, 數量]], own: { 材料 id: 已有 }, stage }
  const LIMIT = 200;
  const STAGES = { buy: ['要買的', '每項材料只算一次：直接買比較便宜就買，自製比較便宜才拆成材料。'], product: ['成品素材', '製作這些成品時直接要用的材料，已合併加總。'], semi: ['半成品', '把成品素材自己做，需要的下一層材料。'], base: ['基礎', '再往下拆一層，從基礎素材開始做。'] };
  const num = (n) => n.toLocaleString('en-US');
  const entry = (id) => cart.items.find((x) => x[0] === id);
  const saveCart = () => app.save('recipe-cart', cart);

  const patch = (v) => (v ? `${Math.floor(v / 100)}.${String(v % 100).padStart(2, '0').replace(/0$/, '')}` : '4.0 以前');
  const catName = (c) => { const [name, group] = db.cats[c]; return /^\d+-\d+$/.test(name) ? `${group} ${name} 級` : name === '其他' ? `${group}：其他` : name; };

  function init(context) {
    app = context; db = app.db;
    state = Object.assign({ cat: '', job: '', patch: '', word: '' }, app.load('recipe-state', {}));
    cart = Object.assign({ items: [], own: {}, stage: 'buy' }, app.load('recipe-cart', {}));
    cart.items = cart.items.filter(([id]) => db.recipes[id]);
    if (!STAGES[cart.stage]) cart.stage = 'buy';
    const inCat = {}, patches = new Set();
    list = Object.keys(db.recipes).map((id) => {
      const rs = db.recipes[id];
      new Set(rs.map((r) => r[4])).forEach((c) => { (inCat[c] = inCat[c] || []).push(id); });
      rs.forEach((r) => patches.add(r[5]));
      return { id: Number(id), key: db.items[id].toLowerCase().replace(/\s+/g, ''), last: rs.every((r) => r[4] === db.cosmic) ? 1 : 0, patch: Math.max(...rs.map((r) => r[5])) };
    }).sort((a, b) => a.last - b.last || b.patch - a.patch || b.id - a.id);
    // 同一組裡同名的分類（例如各職業的中庸工藝館交易）合併成一個選項。
    const groups = new Map();
    const top = [...TOP, String(db.cosmic)];
    Object.keys(db.cats).filter((c) => !top.includes(c)).forEach((c) => {
      const g = db.cats[c][1];
      if (!groups.has(g)) groups.set(g, new Map());
      const m = groups.get(g), n = catName(c);
      m.set(n, (m.get(n) || []).concat(c));
    });
    const opt = (cs, label) => `<option value="${cs.join(',')}">${app.esc(label)}（${new Set(cs.flatMap((c) => inCat[c] || [])).size.toLocaleString('en-US')}）</option>`;
    $('r-cat').innerHTML = '<option value="">全部分類</option>' + top.map((c) => opt([c], catName(c))).join('')
      + [...groups].map(([g, m]) => `<optgroup label="${app.esc(g)}">${m.size > 1 ? opt([...m.values()].flat(), `全部${g}`) : ''}${[...m].map(([n, cs]) => opt(cs, n)).join('')}</optgroup>`).join('');
    $('r-job').innerHTML = '<option value="">全部職業</option>' + db.jobs.slice(0, 8).map((j, i) => `<option value="${i}">${j}</option>`).join('');
    $('r-patch').innerHTML = '<option value="">全部版本</option>' + [...patches].sort((a, b) => b - a).map((p) => `<option value="${p}">${patch(p)}</option>`).join('');
    [['r-cat', 'cat'], ['r-job', 'job'], ['r-patch', 'patch']].forEach(([el, k]) => {
      $(el).value = state[k];
      if ($(el).selectedIndex < 0) { $(el).value = ''; state[k] = ''; }
      $(el).addEventListener('change', () => { state[k] = $(el).value; filterChanged(); });
    });
    $('r-word').value = state.word;
    $('r-word').addEventListener('input', () => { state.word = $('r-word').value; filterChanged(); });
    $('view-rec').addEventListener('change', (e) => {
      const d = e.target.dataset;
      if (e.target.id === 'r-qty') setQty(e.target.value);
      else if (d.cqty) { setCart(Number(d.cqty), Number(e.target.value) || 1); later(); }
      else if (d.rown) { setOwn(d.rown, e.target.value); later(); }
    });
  }
  function filterChanged() { app.save('recipe-state', state); shown = PAGE; renderList(); }

  function matcher() {
    const cats = state.cat ? new Set(state.cat.split(',').map(Number)) : null;
    return (r) => (!cats || cats.has(r[4])) && (state.job === '' || r[0] === Number(state.job)) && (state.patch === '' || r[5] === Number(state.patch));
  }
  function meta(rs) {
    const uniq = (f) => [...new Set(rs.map(f))];
    const jobs = uniq((r) => r[0]);
    const lv = rs.map((r) => r[3]), lo = Math.min(...lv), hi = Math.max(...lv);
    return `${jobs.length > 3 ? `${jobs.length} 個職業` : jobs.map((j) => db.jobs[j]).join('、')} ${lo === hi ? lo : `${lo}-${hi}`} 級・${uniq((r) => catName(r[4])).join('、')}・${uniq((r) => patch(r[5])).join('、')}`;
  }
  function renderList() {
    const word = state.word.trim().toLowerCase().replace(/\s+/g, ''), ok = matcher();
    const hits = list.filter((x) => x.key.includes(word) && db.recipes[x.id].some(ok));
    $('r-count').textContent = `找到 ${hits.length.toLocaleString('en-US')} 種成品`;
    $('r-list').innerHTML = hits.slice(0, shown).map((x) => `<div class="tree pickable"><button type="button" class="row" data-recipe="${x.id}"${x.id === picked ? ' aria-current="true"' : ''}><span class="name">${app.esc(db.items[x.id])}<span class="sub">${app.esc(meta(db.recipes[x.id].filter(ok)))}</span></span></button>${addButton(x.id)}</div>`).join('')
      + (hits.length > shown ? `<button type="button" class="toggle" data-more>再顯示 ${Math.min(PAGE, hits.length - shown)} 種</button>` : '')
      + (hits.length ? '' : '<p class="note pad">沒有符合的配方，請放寬篩選條件。</p>');
  }

  function materials(recipe, need, path, trail) {
    const market = app.prices(), times = Math.ceil(need / recipe[1]);
    let html = '';
    for (let i = 0; i < recipe[2].length; i += 2) {
      const id = recipe[2][i], n = times * recipe[2][i + 1], key = `${path}/${id}`;
      const c = cost[id] || { cost: null, source: '' };
      const sub = trail.includes(id) ? null : Engine.bestRecipe(db, id, cost);
      const isOpen = sub && open.has(key);
      html += `<div class="tree cat${sub ? 1 : 2}"><button type="button" class="row" data-info="${id}">
        <span class="name">${app.esc(db.items[id])} <span>×${n.toLocaleString('en-US')}</span><span class="sub">${app.chip(c.source)} ${c.source === '市場' && market[id] ? app.esc(market[id].world) : ''}</span></span>
        <span class="num">${app.gil(c.cost === null ? null : c.cost * n)}<span class="sub">單價 ${app.gil(c.cost)}</span></span></button>
        ${sub ? `<button type="button" class="exp" data-ropen="${key}" aria-expanded="${!!isOpen}" aria-label="${app.esc(db.items[id])} 的素材">${isOpen ? '▾' : '▸'}</button>` : ''}</div>
        ${isOpen ? `<div class="kids">${materials(sub, n, key, trail.concat(id))}</div>` : ''}`;
    }
    return html;
  }
  function renderDetail() {
    $('view-rec').classList.toggle('has-detail', !!picked);
    if (!picked) { $('r-detail').innerHTML = '<p class="note">從清單選一個成品，這裡會顯示配方、材料與價格。</p>'; return; }
    const p = app.prices()[picked];
    cost = Engine.costs(db, Engine.closure(db, [picked]), app.prices());
    const q = (label, v) => `<span>${label} ${v ? `<strong>${app.gil(v[0])}</strong> ${app.esc(v[1])}` : '-'}</span>`;
    $('r-detail').innerHTML = `<div class="r-tools"><button type="button" class="back" data-rback>‹ 返回</button><button type="button" data-info="${picked}">詳細</button><button type="button" class="${entry(picked) ? '' : 'primary'}" data-radd="${picked}" aria-pressed="${!!entry(picked)}">${entry(picked) ? '✓ 已加入' : '加入清單'}</button><button type="button" data-share>分享</button></div>
      <h2 id="r-name">${app.esc(db.items[picked])}</h2>
      <div class="card"><div class="prices top-pad">${q('NQ', p && p.nq)}${q('HQ', p && p.hq)}</div>
      <div class="sum"><label for="r-qty">要做幾個</label><span class="step"><button type="button" data-rqty="-1" aria-label="減少">−</button><input id="r-qty" type="number" inputmode="numeric" min="1" max="${MAX}" value="${qty}"><button type="button" data-rqty="1" aria-label="增加">＋</button></span></div></div>
      ${db.recipes[picked].map((r, i) => {
        const times = Math.ceil(qty / r[1]);
        let sum = 0;
        for (let k = 0; k < r[2].length; k += 2) { const c = cost[r[2][k]]; sum = sum === null || !c || c.cost === null ? null : sum + c.cost * r[2][k + 1] * times; }
        return `<div class="card"><div class="sum"><span><strong>${db.jobs[r[0]]}</strong> ${r[3]} 級<span class="sub">${app.esc(catName(r[4]))}・${patch(r[5])}・每次產出 ${r[1]} 個</span></span><span class="num">${app.gil(sum)}<span class="sub">材料合計</span></span></div>${materials(r, qty, `${picked}.${i}`, [picked])}</div>`;
      }).join('')}
      <p class="note">材料價格取市場、NPC 與自製中最便宜的。${db.recipes[picked].some((r) => r[4] === db.cosmic) ? '宇宙探索的材料由任務提供，沒有市場價格。' : ''}</p>`;
  }

  // 製作清單：多個成品一起算，同一種材料合併成一列。
  const addButton = (id) => `<button type="button" class="add" data-radd="${id}" aria-pressed="${!!entry(id)}" aria-label="${app.esc(db.items[id])}：${entry(id) ? '從製作清單移除' : '加入製作清單'}">${entry(id) ? '✓' : '＋'}</button>`;
  const clamp = (v) => Math.min(MAX, Math.max(1, Math.floor(Number(v)) || 1));
  function setCart(id, n) { const e = entry(id); if (e) e[1] = clamp(n); saveCart(); }
  function setOwn(id, v) {
    const n = Math.min(999999, Math.max(0, Math.floor(Number(v)) || 0));
    if (n) cart.own[id] = n; else delete cart.own[id];
    saveCart();
  }
  // 等焦點移到下一格再重畫，才不會打斷連續輸入。
  function later() {
    setTimeout(() => {
      const a = document.activeElement, d = (a && a.dataset) || {};
      const key = d.rown ? `[data-rown="${d.rown}"]` : d.cqty ? `[data-cqty="${d.cqty}"]` : '';
      renderCart();
      const el = key && document.querySelector(key);
      if (el) { el.focus({ preventScroll: true }); el.select(); }
    });
  }
  function renderCart() {
    const { esc, gil, chip } = app, market = app.prices();
    cost = Engine.costs(db, Engine.closure(db, cart.items.map((x) => x[0])), market);
    const need = {};
    cart.items.forEach(([id, n]) => {
      const r = Engine.bestRecipe(db, id, cost), times = Math.ceil(n / r[1]);
      for (let i = 0; i < r[2].length; i += 2) need[r[2][i]] = (need[r[2][i]] || 0) + r[2][i + 1] * times;
    });
    sums = Engine.submarine(db, need, cart.own, market);
    const direct = (id) => { const p = market[id]; return p ? [p.nq, p.hq].filter(Boolean).sort((a, b) => a[0] - b[0])[0] || null : null; };
    let buyAll = 0, none = 0;
    $('c-items').innerHTML = cart.items.length ? `<div class="card">${cart.items.map(([id, n]) => {
      const p = direct(id);
      if (p) buyAll += p[0] * n; else none += 1;
      return `<div class="citem"><button type="button" class="row" data-recipe="${id}"><span class="name">${esc(db.items[id])}<span class="sub">${p ? `市價 ${gil(p[0])} ${esc(p[1])}` : '無人販售'}</span></span></button>
        <span class="step"><button type="button" data-cstep="${id},-1" aria-label="${esc(db.items[id])}減一"${n > 1 ? '' : ' disabled'}>−</button><input class="qty" type="number" inputmode="numeric" min="1" max="${MAX}" data-cqty="${id}" value="${n}" aria-label="${esc(db.items[id])}數量"><button type="button" data-cstep="${id},1" aria-label="${esc(db.items[id])}加一">＋</button></span>
        <button type="button" class="del" data-radd="${id}" aria-label="移除 ${esc(db.items[id])}">✕</button></div>`;
    }).join('')}</div>` : '<p class="note">清單是空的。到「查配方」按成品旁邊的 ＋，就會加進來一起算材料。</p>';
    const total = (rows) => rows.reduce((s, r) => s + (r.total || 0), 0);
    const lack = (rows) => { const k = rows.filter((r) => r.unit === null && r.qty > 0).length; return k ? `<span class="sub">不含 ${k} 種沒有價格的材料</span>` : ''; };
    const line = (label, v, extra = '') => `<div class="sum"><span>${label}</span><span class="num"><strong>${v}</strong>${extra}</span></div>`;
    $('c-sum').innerHTML = cart.items.length ? `<div class="card">${line('直接買成品', none === cart.items.length ? '無人販售' : gil(buyAll), none && none < cart.items.length ? `<span class="sub">不含 ${none} 種無人販售的成品</span>` : '')}${line('自己做，還要花', gil(total(sums.buy)), lack(sums.buy))}</div>` : '';
    $('c-mats').hidden = !cart.items.length;
    $('c-share').disabled = $('c-clear').disabled = !cart.items.length;
    $('c-stage').innerHTML = Object.keys(STAGES).map((k) => `<button type="button" data-rstage="${k}" aria-pressed="${k === cart.stage}">${STAGES[k][0]}</button>`).join('');

    const rows = sums[cart.stage], left = rows.filter((r) => r.qty > 0).length;
    $('c-note').textContent = `${STAGES[cart.stage][1]} 共 ${rows.length} 種，還缺 ${left} 種。`;
    $('c-reset').hidden = !Object.keys(cart.own).length;
    const crystal = (n) => (n.endsWith('碎晶') ? 0 : n.endsWith('水晶') ? 1 : n.endsWith('晶簇') ? 2 : 3);
    const groups = new Map();
    rows.slice().sort((a, b) => crystal(a.name) - crystal(b.name) || a.name.localeCompare(b.name, 'zh-Hant')).forEach((r) => {
      const k = r.world || (r.source === 'NPC' ? 'NPC 商店' : r.source === '自製' ? '自己做' : '沒有價格');
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    });
    const last = (k) => (k === '自己做' ? 1 : k === '沒有價格' ? 2 : 0);
    $('c-list').innerHTML = [...groups].sort((a, b) => last(a[0]) - last(b[0]) || b[1].length - a[1].length).map(([k, rs]) => `<div class="grp"><h3><span>${esc(k)}（${rs.length}）</span><span class="num">${gil(total(rs))}</span></h3>${rs.map((r) => {
      const done = r.qty <= 0;
      return `<div class="cmat${done ? ' done' : ''}"><button type="button" class="row" data-info="${r.id}"><span class="name">${esc(r.name)} <span>需 ${num(r.gross)}</span><span class="sub">${chip(r.source)}${db.gather[r.id] ? '<span class="chip gather">可採集</span>' : ''} ${done ? '已備齊' : `缺 ${num(r.qty)}・${gil(r.total)}`}</span></span></button>
        <input class="qty" type="number" inputmode="numeric" min="0" placeholder="已有" data-rown="${r.id}" value="${cart.own[r.id] || ''}" aria-label="${esc(r.name)}已有數量">
        <button type="button" class="add" data-rdone="${r.id},${r.qty}" aria-pressed="${done}" aria-label="${esc(r.name)}${done ? '取消備齊' : '標成已備齊'}">✓</button></div>`;
    }).join('')}</div>`).join('');
  }
  function renderTabs() {
    const n = cart.items.length;
    $('r-tabs').innerHTML = `<button type="button" data-rtab="" aria-pressed="${!inCart}">查配方</button><button type="button" data-rtab="cart" aria-pressed="${inCart}">製作清單（${n}）</button>`;
    $('r-dock').hidden = inCart || !n;
    $('r-dock').textContent = `看 ${n} 種成品的合計材料 ›`;
    $('view-rec').classList.toggle('in-cart', inCart);
    $('view-rec').classList.toggle('has-dock', !inCart && n > 0);
  }
  function render() { renderTabs(); if (inCart) renderCart(); else { renderList(); renderDetail(); } }
  function setQty(v) { qty = clamp(v); if (entry(picked)) setCart(picked, qty); renderDetail(); }
  function toggle(id) {
    if (entry(id)) cart.items = cart.items.filter((x) => x[0] !== id);
    else if (cart.items.length >= LIMIT) { app.toast(`製作清單最多 ${LIMIT} 種成品。`); return; }
    else cart.items.push([id, id === picked ? qty : 1]);
    saveCart();
    renderTabs();
    if (inCart) { app.changed(); return; }
    // 只換按鈕，清單不重畫，捲動位置和焦點都不會跑掉。
    const old = document.querySelector(`#r-list [data-radd="${id}"]`), had = old && old === document.activeElement;
    if (old) { old.outerHTML = addButton(id); if (had) document.querySelector(`#r-list [data-radd="${id}"]`).focus({ preventScroll: true }); }
    if (id === picked) renderDetail();
  }

  // 選中的成品寫在網址，手機的返回鍵可以回到清單，連結也能直接分享。
  function route() {
    const m = location.hash.match(/^#item=(\d+)$/), id = m && db.recipes[m[1]] ? Number(m[1]) : 0, toCart = location.hash === '#cart';
    if ((id || toCart) && !picked && !inCart) lastY = scrollY;
    jump = toCart !== inCart; inCart = toCart;
    if (id !== picked) { picked = id; qty = entry(id) ? entry(id)[1] : 1; open.clear(); }
    return !!id || toCart;
  }
  function moved() {
    if (!jump && !matchMedia('(max-width: 959px)').matches) return;
    scrollTo(0, picked || inCart ? 0 : lastY);
  }
  function click(d) {
    if (d.recipe) { if (Number(d.recipe) !== picked) location.hash = 'item=' + d.recipe; }
    else if (d.radd) toggle(Number(d.radd));
    else if ('rtab' in d) location.hash = d.rtab;
    else if (d.rstage) { cart.stage = d.rstage; saveCart(); renderCart(); document.querySelector(`[data-rstage="${d.rstage}"]`).focus({ preventScroll: true }); }
    else if (d.cstep) { const [id, by] = d.cstep.split(',').map(Number); setCart(id, entry(id)[1] + by); renderCart(); document.querySelector(`[data-cstep="${d.cstep}"]`).focus({ preventScroll: true }); }
    else if (d.rdone) {
      const [id, short] = d.rdone.split(',').map(Number);
      setOwn(id, short > 0 ? (cart.own[id] || 0) + short : 0);
      renderCart();
      const el = document.querySelector(`[data-rdone^="${id},"]`); if (el) el.focus({ preventScroll: true });
    }
    else if ('rreset' in d) { if (confirm('要把所有材料的「已有」數量歸零嗎？')) { cart.own = {}; saveCart(); renderCart(); } }
    else if ('rclear' in d) { if (confirm('要清空製作清單和已有數量嗎？')) { cart.items = []; cart.own = {}; saveCart(); render(); } }
    else if ('rback' in d) location.hash = '';
    else if ('more' in d) { shown += PAGE; renderList(); }
    else if (d.rqty) { setQty(qty + Number(d.rqty)); document.querySelector(`[data-rqty="${d.rqty}"]`).focus({ preventScroll: true }); }
    else if (d.ropen) { if (!open.delete(d.ropen)) open.add(d.ropen); renderDetail(); document.querySelector(`[data-ropen="${d.ropen}"]`).focus({ preventScroll: true }); }
    else return false;
    return true;
  }
  // 分享製作清單：#list=成品-數量,….材料:已有,…
  function encode() {
    if (!inCart) return picked ? '#item=' + picked : '';
    return `#list=${cart.items.map((x) => x.join('-')).join(',')}.${Object.entries(cart.own).map((x) => x.join(':')).join(',')}`;
  }
  function decode(body) {
    const [list, own = ''] = body.split('.');
    const next = { items: list.split(',').map((x) => x.split('-').map(Number)), own: {}, stage: cart.stage };
    own.split(',').filter(Boolean).forEach((x) => { const [id, n] = x.split(':').map(Number); if (db.items[id] && n > 0) next.own[id] = Math.floor(n); });
    if (next.items.length > LIMIT || new Set(next.items.map((x) => x[0])).size !== next.items.length || !next.items.every(([id, n]) => db.recipes[id] && Number.isInteger(n) && n > 0 && n <= MAX)) return null;
    return { view: 'rec', label: '製作清單', same: JSON.stringify([next.items, next.own]) === JSON.stringify([cart.items, cart.own]), empty: !cart.items.length,
      apply: () => { cart = next; saveCart(); history.replaceState(null, '', '#cart'); route(); } };
  }
  return { init, render, click, route, moved, ids: () => (inCart ? cart.items.map((x) => x[0]) : picked ? [picked] : []), cost: (id) => cost[id], encode, decode };
})();
