// 籌備物資計算引擎。規則移植自 google_sheet_provisioning.gs，瀏覽器與 Node 共用。
(function (root) {
  const TOP = 5, MIN_QTY = 5;
  const CATEGORY = ['成品', '半成品', '基礎'];

  // 把 Universalis 的掛單濃縮成計價需要的欄位（掛單已依單價由低到高排序）。
  function summarize(listings, uploadedAt) {
    const raw = (listings || []).filter((l) => l.pricePerUnit && l.quantity && l.worldName);
    const large = raw.filter((l) => l.quantity >= MIN_QTY);
    const small = raw.filter((l) => l.quantity < MIN_QTY);
    const top = large.length >= TOP ? large.slice(0, TOP) : large.concat(small.slice(0, TOP - large.length));
    const qty = top.reduce((s, l) => s + l.quantity, 0);
    const cheapest = (hq) => {
      let best = null;
      raw.forEach((l) => { if (!!l.hq === hq && (!best || l.pricePerUnit < best.pricePerUnit)) best = l; });
      return best ? [best.pricePerUnit, best.worldName] : null;
    };
    return {
      avg: qty ? top.reduce((s, l) => s + l.pricePerUnit * l.quantity, 0) / qty : null,
      world: raw.length ? raw[0].worldName : '',
      nq: cheapest(false),
      hq: cheapest(true),
      up: uploadedAt || 0,
    };
  }

  // 算出這些物品會用到的所有素材 id（含每一層的所有配方）。
  function closure(db, ids) {
    const seen = new Set();
    const queue = ids.slice();
    while (queue.length) {
      const id = queue.pop();
      if (seen.has(id)) continue;
      seen.add(id);
      (db.recipes[id] || []).forEach(([, , ing]) => { for (let i = 0; i < ing.length; i += 2) queue.push(ing[i]); });
    }
    return [...seen];
  }

  function costs(db, ids, market) {
    const memo = {};
    function resolve(id, stack) {
      if (memo[id]) return memo[id];
      if (stack.has(id)) return { cost: null, source: '' };
      const options = [];
      const m = market[id];
      if (m && m.avg !== null) options.push({ cost: m.avg, source: '市場' });
      if (db.npc[id] !== undefined) options.push({ cost: db.npc[id], source: 'NPC' });
      const next = new Set(stack).add(id);
      let craft = null;
      (db.recipes[id] || []).forEach(([, amount, ing]) => {
        let total = 0;
        for (let i = 0; i < ing.length; i += 2) {
          const c = resolve(ing[i], next).cost;
          if (c === null) return;
          total += c * ing[i + 1];
        }
        const unit = total / Math.max(amount, 1);
        if (craft === null || unit < craft) craft = unit;
      });
      if (craft !== null) options.push({ cost: craft, source: '自製' });
      options.sort((a, b) => a.cost - b.cost);
      memo[id] = options[0] || { cost: null, source: '' };
      return memo[id];
    }
    ids.forEach((id) => resolve(id, new Set()));
    return memo;
  }

  function bestRecipe(db, id, cost) {
    const variants = db.recipes[id];
    if (!variants) return null;
    let best = null, bestCost = null;
    variants.forEach((v) => {
      let total = 0;
      for (let i = 0; i < v[2].length; i += 2) {
        const c = cost[v[2][i]];
        if (!c || c.cost === null) return;
        total += c.cost * v[2][i + 1];
      }
      const unit = total / Math.max(v[1], 1);
      if (bestCost === null || unit < bestCost) { bestCost = unit; best = v; }
    });
    return best || variants[0];
  }

  // targets: [{ job, id }]。回傳明細、全部材料統整，以及不重複計算的採購清單。
  function compute(db, targets, market) {
    const ids = closure(db, targets.map((t) => t.id));
    const cost = costs(db, ids, market);
    const rows = new Map();
    const buy = new Map();

    const priced = (id, qty) => {
      const c = cost[id] || { cost: null, source: '' };
      return { id, name: db.items[id] || String(id), qty, unit: c.cost, source: c.source,
        total: c.cost === null ? null : c.cost * qty,
        world: c.source === '市場' && market[id] ? market[id].world : '' };
    };
    const add = (map, key, id, qty, extra) => {
      const row = map.get(key);
      if (!row) { map.set(key, Object.assign(priced(id, qty), extra)); return; }
      row.qty += qty;
      if (row.unit !== null) row.total = row.unit * row.qty;
    };
    const addRow = (cat, job, target, id, qty) => add(rows, [job, cat, target, id].join('|'), id, qty, { job, target, cat });

    const each = (recipe, need, fn) => {
      const times = Math.ceil(need / Math.max(recipe[1], 1));
      for (let i = 0; i < recipe[2].length; i += 2) fn(recipe[2][i], times * recipe[2][i + 1]);
    };
    const expand = (id, need, job) => {
      const recipe = bestRecipe(db, id, cost);
      if (!recipe) { addRow(2, job, id, id, need); return; }
      each(recipe, need, (child, qty) => {
        if (db.recipes[child]) { addRow(1, job, id, child, qty); expand(child, qty, job); }
        else addRow(2, job, id, child, qty);
      });
    };
    // 採購清單：最便宜的取得方式是「自製」才往下拆，否則直接買這一項。
    const shop = (id, need, isTarget) => {
      const recipe = bestRecipe(db, id, cost);
      if (recipe && (isTarget || !cost[id] || cost[id].source === '自製' || cost[id].cost === null)) {
        each(recipe, need, (child, qty) => shop(child, qty, false));
      } else add(buy, id, id, need);
    };

    targets.forEach(({ job, id }) => {
      shop(id, 1, true);
      const recipe = bestRecipe(db, id, cost);
      if (!recipe) { addRow(2, job, id, id, 1); return; }
      each(recipe, 1, (child, qty) => { addRow(0, job, id, child, qty); expand(child, qty, job); });
    });

    const all = new Map();
    rows.forEach((r) => add(all, r.id, r.id, r.qty));
    return { detail: [...rows.values()], all: [...all.values()], buy: [...buy.values()], cost };
  }

  // 潛艇：從部件用料往下拆三層（成品素材 → 半成品 → 基礎），已有數量由上層先扣。
  // demand: { id: 數量 }，owned: { id: 已有 }。每列回傳需求 gross、還缺 qty 與價格。
  function submarine(db, demand, owned, market) {
    const ids = closure(db, Object.keys(demand).map(Number));
    const cost = costs(db, ids, market);
    const run = (levels, stopAtBuy) => {
      const pool = Object.assign({}, owned);
      const stages = [], buy = new Map();
      let level = new Map(Object.entries(demand).map(([id, n]) => [Number(id), { gross: n, qty: n }]));
      for (let depth = 0; level.size && depth < levels; depth += 1) {
        const next = new Map(), rows = [];
        const pass = (id, gross, qty) => {
          const n = next.get(id) || { gross: 0, qty: 0 };
          n.gross += gross; n.qty += qty; next.set(id, n);
        };
        level.forEach(({ gross, qty }, id) => {
          const take = Math.min(pool[id] || 0, qty);
          pool[id] = (pool[id] || 0) - take;
          const short = qty - take;
          const c = cost[id];
          const row = { id, name: db.items[id] || String(id), gross, qty: short, unit: c.cost, source: c.source,
            total: c.cost === null ? null : Math.round(c.cost * short), world: c.source === '市場' && market[id] ? market[id].world : '' };
          rows.push(row);
          const recipe = bestRecipe(db, id, cost);
          if (stopAtBuy && (!recipe || (c.source !== '自製' && c.cost !== null))) {
            const b = buy.get(id);
            if (!b) buy.set(id, row);
            else { b.gross += gross; b.qty += short; if (b.unit !== null) b.total = Math.round(b.unit * b.qty); }
          } else if (!recipe) pass(id, gross, short);
          else {
            const times = Math.ceil(short / Math.max(recipe[1], 1));
            for (let i = 0; i < recipe[2].length; i += 2) pass(recipe[2][i], times * recipe[2][i + 1], times * recipe[2][i + 1]);
          }
        });
        stages.push(rows);
        level = next;
      }
      return stopAtBuy ? [...buy.values()] : stages;
    };
    const stages = run(3, false);
    return { product: stages[0] || [], semi: stages[1] || [], base: stages[2] || [], buy: run(20, true), cost };
  }

  root.Engine = { summarize, closure, costs, bestRecipe, compute, submarine, CATEGORY };
  if (typeof module !== 'undefined') module.exports = root.Engine;
})(typeof window !== 'undefined' ? window : globalThis);
