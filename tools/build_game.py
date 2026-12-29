"""用繁中版遊戲資料（ffxiv-datamining-tc 的 CSV）更新 data/provision.json 與 data/submarine.json。
用法：python3 -I tools/build_game.py <CSV 資料夾>
配方、名稱、分類、NPC 售價、商店與採集地點都以遊戲資料為準；遊戲資料推不出來的商店與採集地點保留原本內容。
"""
import csv, json, sys
from collections import defaultdict
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / 'data'
COSMIC = 1062          # 宇宙探索：製作筆記中不對外顯示的分類
CRYSTALS = '碎晶'

class Table:
    def __init__(self, src, name):
        with open(Path(src) / f'{name}.csv', encoding='utf-8-sig', newline='') as f:
            r = list(csv.reader(f))
        self.head = r[1]
        self.ix = {n: i for i, n in enumerate(r[1]) if n}
        self.rows = r[3:]
        self.by = {x[0]: x for x in self.rows}
    def get(self, row, col):
        return row[self.ix[col]]
    def cols(self, prefix):
        return [i for i, n in enumerate(self.head) if n.startswith(prefix)]

def main(src):
    T = lambda n: Table(src, n)
    old = json.loads((DATA / 'provision.json').read_text(encoding='utf-8'))
    item = T('Item')
    name = lambda i: item.get(item.by[str(i)], 'Name') if str(i) in item.by else ''

    # 配方
    recipe, levels = T('Recipe'), T('RecipeLevelTable')
    recipes, cats_used = defaultdict(list), set()
    for r in sorted(recipe.rows, key=lambda r: int(r[0])):
        g = lambda c: int(recipe.get(r, c))
        res = g('Item{Result}')
        if res <= 0 or not name(res):
            continue
        ing = []
        for k in range(8):
            i, n = g(f'Item{{Ingredient}}[{k}]'), g(f'Amount{{Ingredient}}[{k}]')
            if i > 0 and n > 0:
                ing += [i, n]
        if not ing:
            continue
        nb = g('RecipeNotebookList')
        cat = 1000 + (nb - 1000) // 8 if nb >= 1000 else 0
        cats_used.add(cat)
        level = int(levels.get(levels.by[recipe.get(r, 'RecipeLevelTable')], 'ClassJobLevel'))
        # 最後一欄是版本（720 = 7.2）；0 代表 4.1 以前。
        recipes[res].append([g('CraftType'), max(g('Amount{Result}'), 1), ing, level, cat, int(r[-1])])
    div, divcat = T('NotebookDivision'), T('NotebookDivisionCategory')
    cats = {0: ['一般配方', '']}
    for c in sorted(cats_used - {0}):
        d = div.by[str(c)]
        cats[c] = ['宇宙探索', ''] if c == COSMIC else [div.get(d, 'Name'), divcat.get(divcat.by[div.get(d, 'NotebookDivisionCategory')], 'Name')]

    # 地圖座標
    terr, maps, places = T('TerritoryType'), T('Map'), T('PlaceName')
    place = lambda i: places.get(places.by[i], 'Name').replace('\n', '') if i in places.by else ''
    def coord(v, scale, off=0, pixel=False):
        s = scale / 100
        px = v if pixel else (v + off) * s + 1024
        return str(round(41 / s * px / 2048 + 1, 1))
    def where(map_id, x, y, sub='', pixel=False):
        m = maps.by.get(map_id)
        if not m:
            return None
        names = [place(maps.get(m, 'PlaceName{Region}')), place(maps.get(m, 'PlaceName')), sub]
        text = ' - '.join(n for k, n in enumerate(names) if n and n not in names[:k])
        if not text:
            return None
        sc = int(maps.get(m, 'SizeFactor')) or 100
        return text, coord(float(x), sc, int(maps.get(m, 'Offset{X}')), pixel), coord(float(y), sc, int(maps.get(m, 'Offset{Y}')), pixel)

    # 採集
    gather = defaultdict(list)
    def add(i, e):
        if name(i) and e not in gather[i]:
            gather[i].append(e)
    gi, spear, base = T('GatheringItem'), T('SpearfishingItem'), T('GatheringPointBase')
    def real(i):
        if i in gi.by: return int(gi.get(gi.by[i], 'Item'))
        if i in spear.by: return int(spear.get(spear.by[i], 'Item'))
        return 0
    spots = T('ExportedGatheringPoint')
    points = defaultdict(list)
    point = T('GatheringPoint')
    BASE, TERR, PLACE = 4, 8, 9   # 這張表的欄名比實際資料少一欄，直接用欄位位置
    for p in point.rows:
        points[p[BASE]].append(p)
    hidden = defaultdict(set)
    for r in T('GatheringItemPoint').rows:
        if r[1] in point.by:
            hidden[point.by[r[1]][BASE]].add(real(r[0].split('.')[0]))
    for b in base.rows:
        kind = int(base.get(b, 'GatheringType'))
        if kind > 3 or b[0] not in spots.by:
            continue
        s = spots.by[b[0]]
        ids = {real(b[i]) for i in base.cols('Item[')} | hidden[b[0]]
        for p in points[b[0]]:
            t = terr.by.get(p[TERR])
            if not t or p[TERR] in ('0', '1'):
                continue
            w = where(terr.get(t, 'Map'), s[1], s[2], place(p[PLACE]))
            if w:
                for i in ids - {0}:
                    add(i, ['採集', '採掘師' if kind < 2 else '園藝師', *w])
    fish = T('FishingSpot')
    for f in fish.rows:
        t = terr.by.get(fish.get(f, 'TerritoryType'))
        if not t or fish.get(f, 'TerritoryType') in ('0', '1'):
            continue
        w = where(terr.get(t, 'Map'), fish.get(f, 'X'), fish.get(f, 'Z'), place(fish.get(f, 'PlaceName')), True)
        if w:
            for c in fish.cols('Item['):
                if int(f[c]) > 0:
                    add(int(f[c]), ['釣魚', '漁師', *w])
    sn = T('SpearfishingNotebook')
    for f in sn.rows:
        t, b = terr.by.get(sn.get(f, 'TerritoryType')), base.by.get(sn.get(f, 'GatheringPointBase'))
        if not t or not b or sn.get(f, 'TerritoryType') in ('0', '1'):
            continue
        w = where(terr.get(t, 'Map'), sn.get(f, 'X'), sn.get(f, 'Y'), place(sn.get(f, 'PlaceName')), True)
        if w:
            for i in {real(b[c]) for c in base.cols('Item[')} - {0}:
                add(i, ['刺魚', '漁師', *w])

    # 商店：NPC → 商店 → 商品
    npc_base, npc_res, level = T('ENpcBase'), T('ENpcResident'), T('Level')
    topic, pre, talk, incl, icat, iser, fate = (T(n) for n in ('TopicSelect', 'PreHandler', 'CustomTalk', 'InclusionShop', 'InclusionShopCategory', 'InclusionShopSeries', 'FateShop'))
    gil, gilitem, special = T('GilShop'), T('GilShopItem'), T('SpecialShop')
    series = defaultdict(set)
    for r in iser.rows:
        series[r[0].split('.')[0]] |= {v for v in r[1:] if v in special.by}
    def shops_of(h, depth=0):
        if h == '0' or depth > 4: return set()
        if h in gil.by or h in special.by: return {h}
        if h in topic.by: nxt = [topic.by[h][c] for c in topic.cols('Shop[')]
        elif h in pre.by: nxt = [pre.get(pre.by[h], 'Target')]
        elif h in talk.by: nxt = [talk.by[h][c] for c in talk.cols('Script{Arg}')]
        elif h in incl.by:
            out = set()
            for c in incl.cols('Category['):
                k = icat.by.get(incl.by[h][c])
                for v in (k[1:] if k else []):
                    out |= series.get(v, set()) if v != '0' else set()
            return out
        else: return set()
        return set().union(*(shops_of(n, depth + 1) for n in nxt)) if nxt else set()
    pos = defaultdict(list)
    for r in level.rows:
        if level.get(r, 'Type') == '8':
            w = where(level.get(r, 'Map'), level.get(r, 'X'), level.get(r, 'Z'))
            if w and w not in pos[level.get(r, 'Object')]:
                pos[level.get(r, 'Object')].append(w)
    sellers = defaultdict(list)
    data_cols = npc_base.cols('ENpcData')
    for n in npc_base.rows:
        r = npc_res.by.get(n[0])
        who = r and npc_res.get(r, 'Singular')
        if not who:
            continue
        ids = set().union(*(shops_of(n[c]) for c in data_cols))
        if n[0] in fate.by:
            ids |= {v for v in fate.by[n[0]][1:] if v in special.by}
        for s in ids:
            sellers[s] += [(who, npc_res.get(r, 'Title'), *w) for w in pos.get(n[0]) or [('', '', '')]]
    tome = {x[3]: x[1] for x in T('TomestonesItem').rows if x[3] != '0'}
    scrip = {'1': '28', '2': '33913', '4': '33914', '6': '41784', '7': '41785'}
    offers = defaultdict(list)
    sold = set()
    for r in gilitem.rows:
        i = int(gilitem.get(r, 'Item'))
        if i > 0:
            sold.add(i)
            offers[i].append(('GilShop', r[0].split('.')[0], int(item.get(item.by[str(i)], 'Price{Mid}'))))
    for s in special.rows:
        use = special.get(s, 'UseCurrencyType')
        for a in range(60):
            pay = []
            for k in range(3):
                c, n = special.get(s, f'Item{{Cost}}[{a}][{k}]'), special.get(s, f'Count{{Cost}}[{a}][{k}]')
                if c == '0' or n == '0':
                    continue
                if int(c) < 8:
                    c = {'16': scrip, '4': tome, '8': {'1': '1'}}.get(use, {}).get(c, '1' if c == '1' else c if use == '0' else '')
                pay.append(f'{name(c)}x{n}' if c and name(c) else None)
            if not pay or None in pay:
                continue
            for k in range(2):
                i, n = int(special.get(s, f'Item{{Receive}}[{a}][{k}]')), special.get(s, f'Count{{Receive}}[{a}][{k}]')
                if i > 0:
                    offers[i].append(('SpecialShop', s[0], ' + '.join(pay) + (f'（換 {n} 個）' if int(n) > 1 else '')))

    # 需要名稱的物品
    keep = {int(i) for i in old['items']} | set(recipes) | {i for v in recipes.values() for r in v for i in r[2][::2]}
    cosmic_only = {i for i, v in recipes.items() if all(r[4] == COSMIC for r in v)}
    cosmic_mats = {i for v in recipes.values() for r in v if r[4] == COSMIC for i in r[2][::2]} - {i for v in recipes.values() for r in v if r[4] != COSMIC for i in r[2][::2]}
    can_sell = lambda i: item.get(item.by[str(i)], 'ItemSearchCategory') != '0'
    fresh = {i for i in gather if i not in cosmic_mats and i not in keep and can_sell(i)}
    keep |= fresh
    items = {i: name(i) or old['items'].get(str(i), '') for i in sorted(keep)}

    shops, index, vendor = [], {}, {}
    def shop(s):
        s = tuple(s)
        if s not in index:
            index[s] = len(shops); shops.append(s)
        return index[s]
    for i in items:
        rows = []
        for kind, sid, price in offers.get(i, []):
            for who in sellers.get(sid, []):
                e = [shop((kind, *who)), price]
                if e not in rows: rows.append(e)
        if any(shops[e[0]][3] for e in rows):
            rows = [e for e in rows if shops[e[0]][3]]
        if not rows:
            for s, price in old['vendor'].get(str(i), []):
                o = old['shops'][s]
                e = [shop(o), price]
                if (o[1] or isinstance(price, int)) and not (isinstance(price, str) and (CRYSTALS in price or price.startswith(('治療劑', 'x')))) and e not in rows:
                    rows.append(e)
        gil_price = next((p for k, _, p in offers.get(i, []) if k == 'GilShop'), None)
        if not rows and gil_price is not None:
            rows = [[shop(('GilShop', '', '', '', '', '')), gil_price]]
        if rows: vendor[i] = rows
    used = recipes.keys() | {i for v in recipes.values() for r in v for i in r[2][::2]}
    npc = {i: int(item.get(item.by[str(i)], 'Price{Mid}')) for i in sorted(sold & used)}
    old_gather = {int(i): v for i, v in old['gather'].items()}
    kept_gather = [i for i in old_gather if i in items and i not in gather]
    gather_out = {i: gather[i] if i in gather else [[a, b, c, '', ''] for a, b, c, *_ in old_gather[i]] for i in items if i in gather or i in old_gather}
    jobs = ['採掘師', '園藝師', '漁師']
    gjobs = [sorted(set(old['gatherJobs'][k]) | {i for i in gather if i in items and i not in cosmic_mats and i not in {x for s in old['gatherJobs'] for x in s} and any(e[1] == j for e in gather[i])}) for k, j in enumerate(jobs)]
    back = {n: int(i) for i, n in old['items'].items()}
    slots = [[items[back[n]] if n in back else n for n in s] for s in old['slots']]
    out = {'jobs': old['jobs'], 'version': max(r[5] for v in recipes.values() for r in v if r[5] < 1000), 'cats': cats, 'cosmic': COSMIC, 'items': items,
           'recipes': dict(recipes), 'npc': npc, 'shops': shops, 'vendor': vendor, 'gather': gather_out, 'gatherJobs': gjobs, 'slots': slots}
    dump = lambda p, d: (DATA / p).write_text(json.dumps(d, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')

    # 潛艇部件用料
    sub = json.loads((DATA / 'submarine.json').read_text(encoding='utf-8'))
    seq, part, proc, sup = T('CompanyCraftSequence'), T('CompanyCraftPart'), T('CompanyCraftProcess'), T('CompanyCraftSupplyItem')
    need = {}
    for q in seq.rows:
        total = defaultdict(int)
        for p in seq.cols('CompanyCraftPart['):
            for z in part.cols('CompanyCraftProcess[') if q[p] != '0' else []:
                w = proc.by.get(part.by[q[p]][z])
                for e in range(12) if w and w[0] != '0' else []:
                    s = proc.get(w, f'SupplyItem[{e}]')
                    if s != '0':
                        total[int(sup.by[s][1])] += int(proc.get(w, f'SetQuantity[{e}]')) * int(proc.get(w, f'SetsRequired[{e}]'))
        need[int(seq.get(q, 'ResultItem'))] = total
    for a, row in enumerate(sub['partIds']):
        for b, i in enumerate(row):
            was = sub['parts'][a][b]
            order = [x for x in was[::2] if x in need[i]] + [x for x in need[i] if x not in was[::2]]
            sub['parts'][a][b] = [v for x in order for v in (x, need[i][x])]
    dump('submarine.json', sub)
    dump('provision.json', out)
    print('版本', out['version'], '成品', len(recipes), '配方', sum(map(len, recipes.values())), '物品', len(items), '商店資料', len(vendor), '採集', len(gather_out), '沿用舊採集', len(kept_gather), '新可採集', len(fresh), '商人', len(shops))
    mats = {i for v in recipes.values() for r in v for i in r[2][::2]}
    none = [i for i in mats if i not in vendor and i not in gather_out and i not in recipes]
    print('沒有來源的素材', len(none), '其中新的', [items[i] for i in none if str(i) not in old['items'] and i not in cosmic_mats])

if __name__ == '__main__':
    main(sys.argv[1])
