(() => {
  const VERSION = new URL(document.currentScript.src || location.href).search; // 與 index.html 的 ?v= 相同，避免讀到舊快取
  const API = 'https://universalis.app/api/v2/' + encodeURIComponent('陸行鳥') + '/';
  const FIELDS = ['lastUploadTime', 'listings.pricePerUnit', 'listings.quantity', 'listings.worldName', 'listings.hq'].map((f) => 'items.' + f).join(',');
  const FRESH_MS = 10 * 60 * 1000;
  const KEEP_MS = 3 * 24 * 60 * 60 * 1000;
  const NOTES = {
    all: '與試算表的「統整」算法相同，半成品和它的素材都會列出，同一份材料可能重複計算。',
    buy: '每項只算一次：直接買比較便宜就列成品，自製比較便宜才列素材。',
  };
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const gil = (v) => (v === null || v === undefined ? '-' : (v < 100 ? Math.round(v * 10) / 10 : Math.round(v)).toLocaleString('en-US'));
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 無痕模式或空間不足時不保存 */ } };

  let db, nameToId, options;
  let prices = load('prov-prices', {});
  const state = Object.assign({ slot: 0, slots: null, mode: 'all', group: 'world', desc: false, view: 'prov' }, load('prov-state', {}));
  const open = new Set();
  let busy = 0, failed = '', picking = 0, result = null;

  const current = () => state.slots[state.slot];
  const wanted = () => (state.view === 'sub' ? Submarine.ids() : state.view === 'rec' ? Recipes.ids() : targets().map((t) => t.id));
  const targets = () => current().map((id, i) => ({ job: i, id })).filter((t) => t.id);
  const persist = () => save('prov-state', state);

  async function start() {
    try {
      const get = (f) => fetch(f).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
      const [main, sub] = window.PROVISION_DATA ? [window.PROVISION_DATA, window.SUBMARINE_DATA] : await Promise.all([get('./data/provision.json' + VERSION), get('./data/submarine.json' + VERSION)]);
      db = main;
      Submarine.init({ db, data: sub, prices: () => prices, load, save, esc, gil, chip, toast, ask, cleanOwn, changed: () => { render(); updatePrices(false); } });
    } catch (e) {
      setStatus('資料檔載入失敗，請重新整理頁面。', true);
      return;
    }
    Recipes.init({ db, prices: () => prices, load, save, esc, gil, chip, toast, ask, cleanOwn, changed: () => { render(); updatePrices(false); } });
    nameToId = {};
    Object.keys(db.items).forEach((id) => { nameToId[db.items[id]] = Number(id); });
    options = db.jobs.map((_, j) => (j < 8 ? [] : db.gatherJobs[j - 8]));
    // 宇宙探索的任務用品不放進籌備物資的選單。
    Object.keys(db.recipes).forEach((id) => new Set(db.recipes[id].filter((r) => r[4] !== db.cosmic).map((r) => r[0])).forEach((j) => options[j].push(Number(id))));
    if (!state.slots) state.slots = db.slots.map((s) => s.map((n) => nameToId[n] || 0));
    $('refresh').disabled = false;
    readShared();
    if (Recipes.route()) state.view = 'rec';
    try {
      const before = JSON.parse(sessionStorage.getItem('restored'));
      sessionStorage.removeItem('restored');
      if (before) toast('已還原備份。', () => swap(before, true));
    } catch { /* 沒有還原紀錄 */ }
    // 請瀏覽器盡量不要自動清掉存檔。
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    render();
    updatePrices(false);
  }

  async function fetchBatch(ids) {
    // 只查一項時 API 的回傳格式不同，所以補一項讓格式固定。
    const query = ids.length === 1 ? ids.concat(ids[0] === 2 ? 3 : 2) : ids;
    for (let attempt = 0; ; attempt += 1) {
      try {
        const r = await fetch(`${API}${query.join(',')}?listings=30&entries=0&fields=${encodeURIComponent(FIELDS)}`, { signal: AbortSignal.timeout(15000) });
        if (r.status === 404) return {};
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return (await r.json()).items || {};
      } catch (e) {
        if (attempt === 2) throw e;
        await new Promise((done) => setTimeout(done, 600 * (attempt + 1)));
      }
    }
  }

  // 正在查的物品不重複查；它們的價格回來時，原本那次查詢會更新畫面。
  const asking = new Set();
  const COOLDOWN_MS = 5000;
  let coolUntil = 0;
  async function updatePrices(force) {
    const now = Date.now();
    const need = Engine.closure(db, wanted()).filter((id) => !asking.has(id) && (force || !prices[id] || now - prices[id].t > FRESH_MS));
    if (!need.length) { render(); return; }
    const batches = [];
    for (let i = 0; i < need.length; i += 100) batches.push(need.slice(i, i + 100));
    need.forEach((id) => asking.add(id));
    busy += 1; failed = ''; render();
    const done = await Promise.allSettled(batches.map(async (ids) => {
      let items;
      try { items = await fetchBatch(ids); } finally { ids.forEach((id) => asking.delete(id)); }
      ids.forEach((id) => {
        const it = items[id];
        prices[id] = Object.assign(Engine.summarize(it && it.listings, it && it.lastUploadTime), { t: Date.now() });
      });
    }));
    busy -= 1;
    if (done.some((d) => d.status === 'rejected')) failed = '部分價格查詢失敗，請稍後再按「更新價格」。';
    Object.keys(prices).forEach((id) => { if (Date.now() - prices[id].t > KEEP_MS) delete prices[id]; });
    save('prov-prices', prices);
    render();
  }

  function setStatus(text, err) { $('status').textContent = text; $('status').className = err ? 'err' : ''; }

  function renderStatus() {
    $('refresh').disabled = busy > 0 || Date.now() < coolUntil;
    if (busy) return setStatus('更新價格中…');
    if (failed) return setStatus(failed, true);
    const ids = Engine.closure(db, wanted()).filter((id) => prices[id]);
    if (!ids.length) return setStatus(state.view === 'rec' ? '選擇成品後查詢價格' : '請先選擇物品');
    const t = new Date(Math.min(...ids.map((id) => prices[id].t)));
    setStatus(`價格查詢於 ${t.toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}`);
  }

  function chip(s) { return CHIP(s); }
  const CHIP = (s) => (s ? `<span class="chip s${s}">${s}</span>` : '<span class="sub">無價格</span>');
  const rowHtml = (r) => `<button type="button" class="row" data-info="${r.id}">
      <span class="name">${esc(r.name)} <span>×${r.qty}</span><span class="sub">${chip(r.source)} ${esc(r.world)}</span></span>
      <span class="num">${gil(r.total)}<span class="sub">單價 ${gil(r.unit)}</span></span></button>`;

  function treeHtml(rows, job, target, path) {
    return rows.filter((r) => r.job === job && r.target === target && !(r.id === target && path)).map((r) => {
      const key = `${path}/${r.id}`;
      const kids = r.id !== target && rows.some((k) => k.job === job && k.target === r.id && k.id !== r.id);
      const isOpen = open.has(key);
      return `<div class="tree cat${r.cat}">${rowHtml(r)}${kids ? `<button type="button" class="exp" data-open="${key}" aria-expanded="${isOpen}" aria-label="${esc(r.name)} 的素材">${isOpen ? '▾' : '▸'}</button>` : ''}</div>
        ${kids && isOpen ? `<div class="kids">${treeHtml(rows, job, r.id, key)}</div>` : ''}`;
    }).join('');
  }

  function renderJobs() {
    $('jobs').innerHTML = db.jobs.map((job, j) => {
      const id = current()[j];
      const p = prices[id];
      const key = `j${state.slot}-${j}-${id}`;
      const isOpen = open.has(key);
      const q = (label, v) => `<span>${label} ${v ? `<strong>${gil(v[0])}</strong> ${esc(v[1])}` : '-'}</span>`;
      return `<article class="job">
        <button type="button" class="pick" data-pick="${j}"><b>${job}</b><span class="${id ? '' : 'none'}">${id ? esc(db.items[id]) : '選擇物品'}</span><span aria-hidden="true">›</span></button>
        ${id ? `<div class="prices">${q('NQ', p && p.nq)}${q('HQ', p && p.hq)}</div>` : ''}
        ${id && db.recipes[id] ? `<button type="button" class="toggle" data-open="${key}" aria-expanded="${isOpen}">${isOpen ? '▾ 收合素材' : '▸ 展開素材'}</button>` : ''}
        ${id && isOpen ? `<div class="legend"><span class="cat0"><i></i>成品素材</span><span class="cat1"><i></i>半成品素材</span><span class="cat2"><i></i>基礎素材</span></div>${treeHtml(result.detail, j, id, key)}` : ''}
      </article>`;
    }).join('');
  }

  function renderList() {
    const rows = result[state.mode];
    const groups = new Map();
    rows.forEach((r) => {
      const k = state.group === 'source' ? (r.source || '無價格') : (r.world || (r.source === 'NPC' ? 'NPC 商店' : r.source || '無價格'));
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    });
    const sum = (rs) => rs.reduce((s, r) => s + (r.total || 0), 0);
    const last = (k) => (k === '自製' || k === '無價格' ? 1 : 0);
    $('mode-note').textContent = NOTES[state.mode] + (state.mode === 'buy' && rows.length ? ` 合計約 ${gil(sum(rows))} Gil。` : '');
    $('list').innerHTML = rows.length ? [...groups].sort((a, b) => last(a[0]) - last(b[0]) || b[1].length - a[1].length).map(([k, rs]) =>
      `<div class="grp"><h3><span>${esc(k)}（${rs.length}）</span><span class="num">${gil(sum(rs))}</span></h3>${rs.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant')).map(rowHtml).join('')}</div>`).join('')
      : '<p class="note">選好物品後，這裡會列出需要的材料。</p>';
    document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === state.mode));
    $('group').value = state.group;
  }

  function render() {
    const sub = state.view === 'sub', rec = state.view === 'rec';
    $('view-prov').hidden = sub || rec; $('view-sub').hidden = !sub; $('view-rec').hidden = !rec;
    $('title').textContent = sub ? '潛艇製作' : rec ? '配方查詢' : '籌備物資';
    document.querySelectorAll('[data-view]').forEach((b) => { if (b.dataset.view === state.view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    if (sub) { renderStatus(); Submarine.render(); return; }
    if (rec) { renderStatus(); Recipes.render(); return; }
    result = Engine.compute(db, targets(), prices);
    $('slots').innerHTML = state.slots.map((s, i) => `<button type="button" data-slot="${i}" aria-pressed="${i === state.slot}" aria-label="工作區 ${i + 1}">${i + 1}</button>`).join('');
    renderStatus(); renderJobs(); renderList();
  }

  function renderOptions() {
    const word = $('search').value.trim().toLowerCase().replace(/\s+/g, '');
    const ids = options[picking].filter((id) => db.items[id].toLowerCase().replace(/\s+/g, '').includes(word)).sort((a, b) => (state.desc ? b - a : a - b));
    $('order').textContent = state.desc ? '新→舊' : '舊→新';
    $('options').innerHTML = ids.slice(0, 200).map((id) => `<button type="button" class="row" data-choose="${id}"><span>${esc(db.items[id])}</span><span class="sub">#${id}</span></button>`).join('')
      + (ids.length > 200 ? `<p class="note" style="padding:0 16px">還有 ${ids.length - 200} 項，請輸入名稱縮小範圍。</p>` : '')
      + (ids.length ? '' : '<p class="note" style="padding:0 16px">找不到符合的物品。</p>');
    $('options').scrollTop = 0;
  }

  function showInfo(id) {
    const p = prices[id];
    const c = (state.view === 'sub' ? Submarine.cost(id) : state.view === 'rec' ? Recipes.cost(id) : result.cost[id]) || {};
    const list = (title, rows) => (rows.length ? `<h3>${title}（${rows.length}）</h3><ul>${rows.slice(0, 12).map((r) => `<li>${r}</li>`).join('')}${rows.length > 12 ? `<li class="sub">還有 ${rows.length - 12} 個地點</li>` : ''}</ul>` : '');
    const xy = (x, y) => (x || y ? `（${esc(x || '-')}, ${esc(y || '-')}）` : '');
    const [vendorRows, shops] = db.vendor[id] ? [db.vendor[id], db.shops] : Submarine.vendor(id);
    const vendors = vendorRows.map(([s, price]) => {
      const [type, npc, title, place, x, y] = shops[s];
      return `<strong>${esc(npc || '未知商人')}</strong> ${esc(title)}<span class="sub">${esc(place)}${xy(x, y)} ${typeof price === 'number' ? gil(price) + ' Gil' : esc(price)}${type === 'GilShop' ? '' : '・兌換'}</span>`;
    });
    const gather = (db.gather[id] || []).map(([type, job, place, x, y]) => `<strong>${esc(job)}</strong> ${esc(type)}<span class="sub">${esc(place)}${xy(x, y)}</span>`);
    const line = (label, v) => `<li>${label}：${v ? `<strong>${gil(v[0])}</strong> ${esc(v[1])}` : '無'}</li>`;
    const usage = state.view === 'sub' ? Submarine.usage(id) : state.view === 'rec' ? Recipes.usage(id) : [];
    $('info-title').textContent = db.items[id];
    $('info-body').innerHTML = `<button type="button" data-copy="${esc(db.items[id])}">複製名稱</button>
      ${usage.length ? `<h3>這份清單的需求</h3><ul>${usage.map((u) => `<li>${u}</li>`).join('')}</ul>` : ''}
      <h3>價格</h3><ul><li>最便宜的取得方式：${chip(c.source)} <strong>${gil(c.cost)}</strong></li>${line('NQ 最低', p && p.nq)}${line('HQ 最低', p && p.hq)}
      ${p && p.up ? `<li>市場資料回報時間：${new Date(p.up).toLocaleString('zh-TW', { hour12: false })}</li>` : ''}</ul>
      ${list('商店', vendors)}${list('採集', gather)}`;
    $('info').showModal();
  }

  // 分享連結：#prov=工作區.物品id,… 或 #sub=方案…、#list=製作清單，只帶清單，不帶價格。
  let shared = null;
  async function share() {
    const hash = state.view === 'sub' ? Submarine.encode() : state.view === 'rec' ? Recipes.encode() : `#prov=${state.slot + 1}.${current().join(',')}`;
    const url = location.href.split('#')[0] + hash;
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: document.title, url });
      else { await navigator.clipboard.writeText(url); toast('已複製連結，在手機上打開就能看到同樣的內容。'); }
    } catch (e) {
      if (e.name !== 'AbortError') prompt('請複製這個連結', url);
    }
  }
  let toastTimer;
  let undo = null;
  // 可以復原的動作，提示會多停留一下並附上「復原」。
  function toast(text, onUndo) {
    undo = onUndo || null;
    $('toast-text').textContent = text; $('toast-undo').hidden = !undo; $('toast').hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; undo = null; }, undo ? 10000 : 3500);
  }
  let asked = null;
  function ask(title, text, okLabel, run) {
    asked = run;
    $('ask-title').textContent = title; $('ask-text').textContent = text; $('ask-ok').textContent = okLabel;
    $('ask').showModal();
  }
  function cleanOwn(own) {
    const out = {};
    Object.entries(own && typeof own === 'object' ? own : {}).forEach(([id, n]) => { const v = Math.floor(Number(n)); if (db.items[id] && v > 0) out[id] = Math.min(999999, v); });
    return out;
  }

  // 備份：把這台裝置存的清單匯出成檔案，還原時整份換回來。
  const KEYS = ['prov-state', 'recipe-cart', 'sub-state'];
  const snapshot = () => Object.fromEntries(KEYS.map((k) => [k, load(k, null)]).filter(([, v]) => v));
  function backup() {
    const a = document.createElement('a'), t = new Date();
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: 'ffxiv-tools', version: 1, data: snapshot() })], { type: 'application/json' }));
    a.download = `ffxiv-tools-backup-${t.getFullYear()}${String(t.getMonth() + 1).padStart(2, '0')}${String(t.getDate()).padStart(2, '0')}.json`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  async function readBackup(file) {
    let data = null;
    try {
      const j = JSON.parse(await file.text()), d = j.app === 'ffxiv-tools' && j.data;
      const okProv = !d['prov-state'] || (Array.isArray(d['prov-state'].slots) && d['prov-state'].slots.length === db.slots.length && d['prov-state'].slots.every((s) => Array.isArray(s) && s.length === db.jobs.length && s.every((id) => id === 0 || db.items[id])));
      if (d && okProv && KEYS.some((k) => d[k] && typeof d[k] === 'object')) data = d;
    } catch { /* 不是備份檔 */ }
    $('backup').close();
    if (!data) { toast('這不是這個網頁的備份檔，沒有做任何變更。'); return; }
    ask('還原備份', '這台裝置上的籌備物資、製作清單和潛艇方案，都會換成備份檔的內容。', '還原', () => swap(data));
  }
  // 換掉存檔後重新載入，並把換掉前的內容留著供復原。
  function swap(data, silent) {
    const before = snapshot();
    KEYS.forEach((k) => { if (data[k]) save(k, data[k]); else localStorage.removeItem(k); });
    try { if (!silent) sessionStorage.setItem('restored', JSON.stringify(before)); } catch { /* 無法復原時仍完成還原 */ }
    location.reload();
  }
  function readShared() {
    const [, kind, body] = location.hash.match(/^#(prov|sub|plan|list)=([\w.,:;%-]+)$/) || [];
    if (!kind) return;
    history.replaceState(null, '', location.pathname + location.search);
    if (kind === 'list') {
      shared = Recipes.decode(body);
    } else if (kind === 'sub' || kind === 'plan') {
      shared = Submarine.decode(body, kind === 'sub');
    } else {
      const [slot, list = ''] = body.split('.');
      const ids = list.split(',').map(Number);
      const s = Number(slot) - 1;
      if (state.slots[s] && ids.length === db.jobs.length && ids.every((id) => id === 0 || db.items[id])) {
        const apply = () => { state.slot = s; state.slots[s] = ids; };
        shared = { apply, same: String(state.slots[s]) === String(ids), empty: !state.slots[s].some(Boolean), label: `工作區 ${s + 1}` };
      }
    }
    if (!shared) { toast('這個分享連結不完整，沒有帶入清單。'); return; }
    shared.view = shared.view || kind;
    if (shared.direct || shared.same || shared.empty) { applyShared(); return; }
    $('import-text').textContent = shared.text || `要用分享的清單取代這台裝置的「${shared.label}」嗎？`;
    $('import-ok').textContent = shared.ok || '帶入';
    $('import-alt').hidden = !shared.alt;
    $('import-alt').textContent = shared.alt ? shared.alt.label : '';
    $('import').showModal();
  }
  function applyShared(alt) { (alt ? shared.alt : shared).apply(); state.view = shared.view; shared = null; persist(); }

  document.addEventListener('click', async (e) => {
    if (e.target.tagName === 'DIALOG') { e.target.close(); return; }
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if ('close' in d) b.closest('dialog').close();
    else if (d.view) { if (/^#(item=|cart$)/.test(location.hash)) { history.replaceState(null, '', location.pathname + location.search); Recipes.route(); } state.view = d.view; persist(); scrollTo(0, 0); render(); updatePrices(false); }
    else if ('share' in d) share();
    else if (b.id === 'toast-undo') { const run = undo; undo = null; $('toast').hidden = true; if (run) run(); }
    else if (b.id === 'ask-ok') { $('ask').close(); const run = asked; asked = null; if (run) run(); }
    else if ('backup' in d) $('backup').showModal();
    else if (b.id === 'backup-save') { backup(); $('backup').close(); toast('已下載備份檔。'); }
    else if (b.id === 'backup-load') $('backup-file').click();
    else if (b.id === 'import-ok' || b.id === 'import-alt') { applyShared(b.id === 'import-alt'); $('import').close(); render(); updatePrices(false); }
    else if (Recipes.click(d)) { /* 由配方頁處理 */ }
    else if (Submarine.click(d)) { /* 由潛艇頁處理 */ }
    else if (d.slot) { state.slot = Number(d.slot); persist(); render(); updatePrices(false); }
    else if (d.mode) { state.mode = d.mode; persist(); renderList(); }
    else if (d.open) { if (!open.delete(d.open)) open.add(d.open); renderJobs(); const el = document.querySelector(`[data-open="${d.open}"]`); if (el) el.focus({ preventScroll: true }); }
    else if (d.info) showInfo(Number(d.info));
    else if (d.pick) { picking = Number(d.pick); $('picker-title').textContent = db.jobs[picking]; $('search').value = ''; $('picker').showModal(); renderOptions(); }
    else if (d.choose || b.id === 'clear') { current()[picking] = Number(d.choose || 0); persist(); $('picker').close(); render(); updatePrices(false); }
    else if (b.id === 'order') { state.desc = !state.desc; persist(); renderOptions(); }
    else if (b.id === 'refresh') {
      if (busy || Date.now() < coolUntil) return;
      coolUntil = Date.now() + COOLDOWN_MS;
      setTimeout(renderStatus, COOLDOWN_MS + 50);
      updatePrices(true);
    }
    else if (d.copy) {
      try { await navigator.clipboard.writeText(d.copy); b.textContent = '已複製'; } catch { b.textContent = '無法複製，請長按名稱'; }
    }
  });
  $('backup-file').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) readBackup(f); });
  $('search').addEventListener('input', renderOptions);
  $('group').addEventListener('change', (e) => { state.group = e.target.value; persist(); renderList(); });
  window.addEventListener('hashchange', () => {
    if (!db) return;
    readShared();
    if (Recipes.route()) { state.view = 'rec'; persist(); }
    render();
    if (state.view === 'rec') Recipes.moved();
    updatePrices(false);
  });
  start();
})();
