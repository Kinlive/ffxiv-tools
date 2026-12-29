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

  // 一份清單只算一次：每種材料只有一組總需求 gross、已有 have、自己做 make、要買 buy，各分頁都看同一份結果。
  // tops: [{ id, n, ing, amount }] 是一定要做的成品；owned: { id: 已有 }；all 為 true 時能做的都自己做，否則比較便宜才做。
  function plan(db, tops, owned, market, all) {
    const ids = closure(db, tops.flatMap((t) => t.ing.filter((_, i) => i % 2 === 0)));
    const cost = costs(db, ids, market);
    const recipes = {}, order = [], state = {};
    // 由上往下的順序：用到某材料的東西都排在它前面，這樣輪到它時總需求已經加總完。
    const visit = (id) => {
      state[id] = 1;
      const r = bestRecipe(db, id, cost);
      const loops = r && r[2].some((c, i) => i % 2 === 0 && state[c] === 1);
      if (r && !loops) {
        recipes[id] = r;
        for (let i = 0; i < r[2].length; i += 2) if (!state[r[2][i]]) visit(r[2][i]);
      }
      state[id] = 2; order.push(id);
    };
    tops.forEach((t) => { for (let i = 0; i < t.ing.length; i += 2) if (!state[t.ing[i]]) visit(t.ing[i]); });
    order.reverse();
    const direct = new Set(tops.flatMap((t) => (t.n > 0 ? t.ing.filter((_, i) => i % 2 === 0) : [])));
    const nodes = {};
    order.forEach((id) => {
      const c = cost[id];
      nodes[id] = { id, name: db.items[id] || String(id), gross: 0, have: 0, make: 0, buy: 0, times: 0, ready: 0, readyTimes: 0, uses: {},
        unit: c.cost, source: c.source, world: c.source === '市場' && market[id] ? market[id].world : '', recipe: recipes[id] || null,
        direct: direct.has(id), prefer: recipes[id] && (all || c.source === '自製' || c.cost === null) ? 'make' : 'buy' };
    });
    const use = (child, qty, by) => { nodes[child].gross += qty; nodes[child].uses[by] = (nodes[child].uses[by] || 0) + qty; };
    const each = (ing, times, fn) => { for (let i = 0; i < ing.length; i += 2) fn(ing[i], ing[i + 1] * times); };

    const makers = tops.map((t) => ({ top: true, id: t.id, name: db.items[t.id] || String(t.id), n: t.n, make: t.n, times: Math.ceil(t.n / t.amount), ing: t.ing, amount: t.amount, ready: 0, readyTimes: 0 }));
    makers.forEach((m) => each(m.ing, m.times, (c, q) => use(c, q, m.id)));
    const left = Object.assign({}, owned);
    order.forEach((id) => {
      const x = nodes[id];
      x.have = Math.min(left[id] || 0, x.gross);
      left[id] = (left[id] || 0) - x.have;
      const short = x.gross - x.have;
      if (!short) return;
      if (x.prefer === 'buy') { x.buy = short; return; }
      x.make = short; x.times = Math.ceil(short / x.recipe[1]);
      each(x.recipe[2], x.times, (c, q) => use(c, q, id));
    });

    // 建議直接買的東西，如果手上剩下的材料讓自己做變得更省，就改成自己做，不夠做滿的部分仍然用買的。
    // 水晶類每個配方都要用：其他材料都在手上、只差水晶被別項用掉時，讓給這一項，別項不足的再補買；其餘情況照價計算。
    const spend = (c) => (c.items === 0 && c.lack === 0 ? 0 : c.items + c.shards);
    const plus = (a, b) => ({ items: a.items + b.items, shards: a.shards + b.shards, lack: a.lack + b.lack });
    const NONE = { items: 0, shards: 0, lack: 0 };
    const isCrystal = (id) => id >= 2 && id <= 19;
    const shards = Object.assign({}, owned);
    const attempt = (id, times) => {
      let pool = Object.assign({}, left), hand = Object.assign({}, shards), log = [];
      const take = (child, qty, by) => {
        const have = Math.min(pool[child] || 0, qty), rest = qty - have, r = recipes[child], x = nodes[child];
        pool[child] = (pool[child] || 0) - have;
        const entry = { child, qty, have, make: 0, buy: 0, t: 0, by };
        log.push(entry);
        if (isCrystal(child)) {
          const free = Math.min(hand[child] || 0, qty);
          hand[child] = (hand[child] || 0) - free;
          entry.buy = rest;
          return { items: 0, shards: rest * (x.unit || 0), lack: qty - free };
        }
        if (!rest) return NONE;
        const buyCost = x.unit === null ? Infinity : x.unit * rest;
        if (r) {
          const saved = [pool, hand, log];
          pool = Object.assign({}, pool); hand = Object.assign({}, hand); log = log.slice();
          const t = Math.ceil(rest / r[1]);
          let sum = NONE;
          for (let i = 0; i < r[2].length; i += 2) sum = plus(sum, take(r[2][i], r[2][i + 1] * t, child));
          if (x.prefer === 'make' || spend(sum) < buyCost) { entry.make = rest; entry.t = t; return sum; }
          [pool, hand, log] = saved;
        }
        entry.buy = rest;
        return { items: buyCost, shards: 0, lack: 0 };
      };
      const ing = recipes[id][2], made = Math.min(nodes[id].buy, times * recipes[id][1]);
      let sum = NONE;
      for (let i = 0; i < ing.length; i += 2) sum = plus(sum, take(ing[i], ing[i + 1] * times, id));
      return { pool, hand, log, made, gain: nodes[id].unit * made - spend(sum) };
    };
    order.forEach((id) => {
      const x = nodes[id];
      if (!x.buy || !x.recipe) return;
      let lo = 0, hi = Math.ceil(x.buy / x.recipe[1]);
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (attempt(id, mid).gain - (mid > 1 ? attempt(id, mid - 1).gain : 0) > 1e-6) lo = mid; else hi = mid - 1;
      }
      const best = lo && attempt(id, lo);
      if (!best || !(best.gain > 0)) return;
      x.buy -= best.made; x.make += best.made; x.times += lo;
      Object.assign(left, best.pool); Object.assign(shards, best.hand);
      best.log.forEach((e) => {
        const n = nodes[e.child];
        use(e.child, e.qty, e.by);
        n.have += e.have; n.make += e.make; n.buy += e.buy; n.times += e.t;
      });
    });

    // 現在就能動手做的數量。手上的材料分給一項後就扣掉，不會同時算給另一項。
    const hand = Object.assign({}, owned);
    order.forEach((id) => { const x = nodes[id]; if (x.times) makers.push(Object.assign(x, { ing: x.recipe[2], amount: x.recipe[1] })); });
    makers.forEach((m) => {
      let t = m.times;
      each(m.ing, 1, (c, q) => { t = Math.min(t, Math.floor((hand[c] || 0) / q)); });
      if (t <= 0) return;
      each(m.ing, t, (c, q) => { hand[c] -= q; });
      m.readyTimes = t; m.ready = Math.min(m.make, t * m.amount);
    });
    const rows = order.map((id) => nodes[id]).filter((x) => x.gross > 0 || owned[x.id] > 0);
    rows.forEach((x) => { x.short = x.gross - x.have; x.total = x.unit === null ? null : x.unit * x.buy; });
    return { rows, tops: makers.slice(0, tops.length), ready: makers.filter((m) => m.ready > 0), byId: nodes, cost,
      total: rows.reduce((s, x) => s + (x.total || 0), 0), unpriced: rows.filter((x) => x.buy > 0 && x.unit === null).length };
  }

  root.Engine = { summarize, closure, costs, bestRecipe, plan, compute, submarine, CATEGORY };
  if (typeof module !== 'undefined') module.exports = root.Engine;
})(typeof window !== 'undefined' ? window : globalThis);
