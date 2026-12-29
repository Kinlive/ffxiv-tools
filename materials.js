// 材料清單元件，製作清單與潛艇頁共用。所有分頁都看同一份 Engine.plan 的結果。
window.Materials = (() => {
  const STAGES = { buy: ['要買的', '目前建議直接購買或採集的材料；手上的材料夠自己做時，就不會再列出來要你買。'], product: ['成品素材', '製作成品時直接要用的材料。'], semi: ['半成品', '可以自己做的材料。'], base: ['基礎', '不能製作，只能購買、採集或兌換的材料。'] };
  const MODES = { cheap: ['最省錢', '直接買比較便宜的半成品不會拆開。'], all: ['全部自己做', '能做的半成品都自己做，一路拆到基礎素材。'] };
  const num = (n) => n.toLocaleString('en-US');
  const crystal = (n) => (n.endsWith('碎晶') ? 0 : n.endsWith('水晶') ? 1 : n.endsWith('晶簇') ? 2 : 3);

  // ctx: { app, tops(), own(), prefs(), save(), done(id, n), changed() }
  function create(root, ctx) {
    let result = null;
    const pref = () => { const p = ctx.prefs(); return { stage: STAGES[p.stage] ? p.stage : 'buy', mode: MODES[p.mode] ? p.mode : 'cheap' }; };

    function compute() {
      const { app } = ctx, own = ctx.own();
      result = Engine.plan(app.db, ctx.tops(), own, app.prices(), pref().mode === 'all');
      return result;
    }
    const inStage = {
      buy: (x) => x.buy > 0 || (x.prefer === 'buy' && x.gross > 0),
      product: (x) => x.direct,
      semi: (x) => !!x.recipe,
      base: (x) => !x.recipe,
    };
    function status(x) {
      const { gil } = ctx.app;
      if (!x.gross) return '目前用不到';
      if (!x.short) return '已備齊';
      return [x.buy ? `要買 ${num(x.buy)}・${gil(x.total)}` : '', x.make ? `自己做 ${num(x.make)}` : ''].filter(Boolean).join('・');
    }
    function rowHtml(x) {
      const { esc, chip, db } = ctx.app, own = ctx.own(), done = !x.short;
      const tags = (x.short && !x.buy ? chip('自製') : chip(x.source)) + (db.gather[x.id] ? '<span class="chip gather">可採集</span>' : '') + (x.ready ? `<span class="chip ready">可製作 ${num(x.ready)}</span>` : '');
      return `<div class="cmat${done ? ' done' : ''}"><button type="button" class="row" data-info="${x.id}"><span class="name">${esc(x.name)} <span>需 ${num(x.gross)}</span><span class="sub">${tags} ${status(x)}</span></span></button>
        <input class="qty" type="number" inputmode="numeric" min="0" placeholder="已有" data-mown="${x.id}" value="${own[x.id] || ''}" aria-label="${esc(x.name)}已有數量">
        <button type="button" class="add" data-mdone="${x.id}" aria-pressed="${done && x.gross > 0}"${x.gross ? '' : ' disabled'} aria-label="${esc(x.name)}${done ? '取消備齊' : '標成已備齊'}">✓</button></div>`;
    }
    function render() {
      const { esc, gil } = ctx.app, { stage, mode } = pref();
      const seg = (attr, map, now, label) => `<div class="seg" role="group" aria-label="${label}">${Object.keys(map).map((k) => `<button type="button" data-${attr}="${k}" aria-pressed="${k === now}">${map[k][0]}</button>`).join('')}</div>`;
      const rows = result.rows.filter(inStage[stage]), used = rows.filter((x) => x.gross > 0);
      const count = stage === 'buy' ? `還要買 ${rows.filter((x) => x.buy > 0).length} 種。` : `共 ${used.length} 種，還缺 ${used.filter((x) => x.short > 0).length} 種。`;
      const groups = new Map();
      rows.sort((a, b) => crystal(a.name) - crystal(b.name) || a.name.localeCompare(b.name, 'zh-Hant')).forEach((x) => {
        const k = !x.gross ? '已有，但目前用不到' : x.prefer === 'make' || (x.make && !x.buy) ? '自己做' : x.world || (x.source === 'NPC' ? 'NPC 商店' : '沒有價格');
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(x);
      });
      const last = (k) => ['自己做', '沒有價格', '已有，但目前用不到'].indexOf(k) + 1;
      const sum = (rs) => rs.reduce((s, x) => s + (x.total || 0), 0);
      const ready = result.ready.map((m) => `<div class="rmat"><span class="name">${esc(m.name)}<span class="sub">${m.top ? '成品・' : ''}可製作 ${num(m.ready)}${m.ready < m.make ? `，共要做 ${num(m.make)}` : ''}</span></span><button type="button" data-mmake="${m.top ? 't' : 'm'}${m.id}" aria-label="${esc(m.name)}做好了">做好了</button></div>`).join('');
      root.innerHTML = `<div class="mode-line"><span>半成品</span>${seg('mmode', MODES, mode, '半成品取得方式')}</div>
        ${ready ? `<div class="grp ready-box"><h3><span>材料已齊，可製作（${result.ready.length}）</span></h3>${ready}<p class="note pad">按「做好了」會扣掉用掉的材料，並記成已有。</p></div>` : ''}
        ${seg('mstage', STAGES, stage, '材料階段')}
        <p class="note">${STAGES[stage][1]}${MODES[mode][1]}${count}</p>
        ${[...groups].sort((a, b) => last(a[0]) - last(b[0]) || b[1].length - a[1].length).map(([k, rs]) => `<div class="grp"><h3><span>${esc(k)}（${rs.length}）</span><span class="num">${last(k) ? '' : gil(sum(rs))}</span></h3>${rs.map(rowHtml).join('')}</div>`).join('') || '<p class="note">這一頁目前沒有材料。</p>'}`;
    }
    // 重畫後把焦點放回原來的欄位，才不會打斷連續輸入。
    function redraw(selector) {
      ctx.save(); ctx.changed();
      const el = selector && root.querySelector(selector);
      if (el) { el.focus({ preventScroll: true }); if (el.tagName === 'INPUT') el.select(); }
    }
    function setOwn(id, v) {
      const own = ctx.own(), n = Math.min(999999, Math.max(0, Math.floor(Number(v)) || 0));
      if (n) own[id] = n; else delete own[id];
    }
    root.addEventListener('change', (e) => {
      const id = e.target.dataset.mown;
      if (!id) return;
      setOwn(id, e.target.value);
      setTimeout(() => { const next = document.activeElement && document.activeElement.dataset.mown; redraw(next && `[data-mown="${next}"]`); });
    });
    root.addEventListener('click', (e) => {
      const b = e.target.closest('button'), d = b && b.dataset;
      if (!d) return;
      if (d.mstage) { ctx.prefs().stage = d.mstage; redraw(`[data-mstage="${d.mstage}"]`); }
      else if (d.mmode) { ctx.prefs().mode = d.mmode; redraw(`[data-mmode="${d.mmode}"]`); }
      else if (d.mdone) {
        const x = result.byId[d.mdone];
        setOwn(x.id, x.short ? (ctx.own()[x.id] || 0) + x.short : 0);
        redraw(`[data-mdone="${x.id}"]`);
      } else if (d.mmake) {
        const m = result.ready.find((r) => (r.top ? 't' : 'm') + r.id === d.mmake);
        if (!m) return;
        const own = ctx.own();
        const add = (id, n) => { const v = Math.max(0, (own[id] || 0) + n); if (v) own[id] = v; else delete own[id]; };
        const each = (sign) => { for (let i = 0; i < m.ing.length; i += 2) add(m.ing[i], sign * m.ing[i + 1] * m.readyTimes); };
        const made = m.readyTimes * m.amount;
        each(-1);
        const back = m.top ? ctx.done(m.id, m.ready) : (add(m.id, made), () => add(m.id, -made));
        ctx.app.toast(m.top ? `${m.name} 已完成 ${num(m.ready)} 個，從清單扣除。` : `${m.name} 已有增加 ${num(made)} 個。`, () => { back(); each(1); redraw(); });
        redraw('[data-mmake]');
      }
    });
    // 詳細視窗用：這個材料的總需求、已有、還缺，以及用在哪裡。
    function usage(id) {
      const x = result && result.byId[id];
      if (!x || !x.gross) return [];
      return [`總需求 <strong>${num(x.gross)}</strong>，已有 ${num(ctx.own()[id] || 0)}，還缺 <strong>${num(x.short)}</strong>`,
        ...Object.entries(x.uses).map(([by, n]) => `做 ${ctx.app.esc(ctx.app.db.items[by] || by)} 用 ${num(n)}`)];
    }
    return { compute, render, usage };
  }
  return { create };
})();
