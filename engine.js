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

  root.Engine = { summarize, closure, compute, CATEGORY };
  if (typeof module !== 'undefined') module.exports = root.Engine;
})(typeof window !== 'undefined' ? window : globalThis);
