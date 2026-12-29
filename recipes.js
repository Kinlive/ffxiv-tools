// 配方查詢頁。分類來自遊戲的製作筆記，價格與計算和籌備物資共用。
window.Recipes = (() => {
  const $ = (id) => document.getElementById(id);
  const PAGE = 100, MAX = 9999;
  const TOP = ['0', '1025'];                 // 直接列在最上層的分類：一般配方、重建伊修加爾德
  let app, db, state, list = [], shown = PAGE, picked = 0, qty = 1, cost = {}, open = new Set(), lastY = 0;

  const patch = (v) => (v ? `${Math.floor(v / 100)}.${String(v % 100).padStart(2, '0').replace(/0$/, '')}` : '4.0 以前');
  const catName = (c) => { const [name, group] = db.cats[c]; return /^\d+-\d+$/.test(name) ? `${group} ${name} 級` : name === '其他' ? `${group}：其他` : name; };

  function init(context) {
    app = context; db = app.db;
    state = Object.assign({ cat: '', job: '', patch: '', word: '' }, app.load('recipe-state', {}));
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
    $('r-detail').addEventListener('change', (e) => { if (e.target.id === 'r-qty') setQty(e.target.value); });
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
    $('r-list').innerHTML = hits.slice(0, shown).map((x) => `<button type="button" class="row" data-recipe="${x.id}"${x.id === picked ? ' aria-current="true"' : ''}><span class="name">${app.esc(db.items[x.id])}<span class="sub">${app.esc(meta(db.recipes[x.id].filter(ok)))}</span></span><span aria-hidden="true">›</span></button>`).join('')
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
    $('r-detail').innerHTML = `<div class="r-tools"><button type="button" class="back" data-rback>‹ 回到清單</button><button type="button" data-info="${picked}">詳細</button><button type="button" data-share>分享</button></div>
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
  function render() { renderList(); renderDetail(); }
  function setQty(v) { qty = Math.min(MAX, Math.max(1, Math.floor(Number(v)) || 1)); renderDetail(); }

  // 選中的成品寫在網址，手機的返回鍵可以回到清單，連結也能直接分享。
  function route() {
    const m = location.hash.match(/^#item=(\d+)$/), id = m && db.recipes[m[1]] ? Number(m[1]) : 0;
    if (id !== picked) { if (id && !picked) lastY = scrollY; picked = id; qty = 1; open.clear(); }
    return !!id;
  }
  function moved() {
    if (!matchMedia('(max-width: 959px)').matches) return;
    scrollTo(0, picked ? 0 : lastY);
  }
  function click(d) {
    if (d.recipe) { if (Number(d.recipe) !== picked) location.hash = 'item=' + d.recipe; }
    else if ('rback' in d) location.hash = '';
    else if ('more' in d) { shown += PAGE; renderList(); }
    else if (d.rqty) { setQty(qty + Number(d.rqty)); document.querySelector(`[data-rqty="${d.rqty}"]`).focus({ preventScroll: true }); }
    else if (d.ropen) { if (!open.delete(d.ropen)) open.add(d.ropen); renderDetail(); document.querySelector(`[data-ropen="${d.ropen}"]`).focus({ preventScroll: true }); }
    else return false;
    return true;
  }
  return { init, render, click, route, moved, ids: () => (picked ? [picked] : []), cost: (id) => cost[id], encode: () => (picked ? '#item=' + picked : '') };
})();
