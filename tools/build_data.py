"""把「FFXIV-籌備物資」試算表匯出的 xlsx 轉成網頁用的靜態資料。
用法：python3 tools/build_data.py <籌備物資.xlsx> data/provision.json
"""
import json, re, sys
from itertools import zip_longest
import openpyxl

SHORT = {'木工':'刻木匠','鍛造':'鍛鐵匠','甲冑':'鑄甲匠','鑄甲':'鑄甲匠','金工':'雕金匠','雕金':'雕金匠','皮革':'製革匠',
         '裁縫':'裁衣匠','鍊金':'鍊金術士','煉金':'鍊金術士','烹飪':'烹調師','烹調':'烹調師','採礦':'採掘師','採掘':'採掘師',
         '伐木':'園藝師','園藝':'園藝師','釣魚':'漁師'}
JOBS = ['刻木匠','鍛鐵匠','鑄甲匠','雕金匠','製革匠','裁衣匠','鍊金術士','烹調師','採掘師','園藝師','漁師']

def norm(v):
    return int(v) if isinstance(v, float) and v.is_integer() else v
def text(v):
    return '' if v is None else str(norm(v)).strip()
def rows(wb, name):
    it = wb[name].iter_rows(values_only=True)
    head = [text(h) for h in next(it)]
    for r in it:
        if any(v not in (None, '') for v in r):
            yield dict(zip_longest(head, r[:len(head)]))

def main(src, dst):
    wb = openpyxl.load_workbook(src, data_only=True, read_only=True)
    items = {int(r['物品id']): text(r['物品名稱']) for r in rows(wb, 'item') if r['物品id'] and r['物品名稱']}

    recipes, npc = {}, {}
    for r in rows(wb, 'map'):
        res, ing, qty, key = r['成品id'], r['素材id'], r['需求數量'], text(r['配方id'])
        if not (res and ing and qty and key):
            continue
        res, ing = int(res), int(ing)
        for i, side in ((res, '成品'), (ing, '素材')):
            if text(r[side + 'NPC直售']).upper() == 'Y' and r[side + 'NPC價格'] is not None:
                npc[i] = norm(r[side + 'NPC價格'])
        job = text(r['製作職業']).split('/')[0].strip()
        rec = recipes.setdefault(res, {}).setdefault(key, [JOBS.index(SHORT.get(job, job)), int(r['每次產出'] or 1), []])
        rec[2] += [ing, int(qty)]
    def order(k):
        m = re.match(r'\d+', k)
        return (int(m.group()) if m else 1 << 53, not k.isdigit())
    recipes = {k: [v[x] for x in sorted(v, key=order)] for k, v in recipes.items()}

    shops, shop_idx, vendor = [], {}, {}
    for r in rows(wb, 'vendor'):
        if not r['材料id']:
            continue
        s = tuple(text(r[c]) for c in ('來源類型','商人名稱','商人稱號','地點','X','Y'))
        if s not in shop_idx:
            shop_idx[s] = len(shops); shops.append(s)
        p = text(r['價格說明']); m = re.fullmatch(r'(\d+)\s*Gil', p, re.I)
        vendor.setdefault(int(r['材料id']), []).append([shop_idx[s], int(m.group(1)) if m else p])

    gather, seen = {}, set()
    for r in rows(wb, 'gathering_location'):
        if not r['物品id']:
            continue
        job = text(r['採集職業'])
        e = [text(r['來源類型']) or '採集', SHORT.get(job, job) or '採集',
             ' - '.join(x for x in (text(r[c]) for c in ('區域','地點','採集點')) if x), text(r['X']), text(r['Y'])]
        k = (int(r['物品id']), *e)
        if k not in seen:
            seen.add(k); gather.setdefault(k[0], []).append(e)

    gjobs = {'採掘師': set(), '園藝師': set(), '漁師': set()}
    for r in rows(wb, 'gathering_lookup'):
        job = text(r['採集職業']); job = SHORT.get(job, job)
        if job in gjobs and r['物品id']:
            gjobs[job].add(int(r['物品id']))

    slots = []
    for n in range(1, 6):
        ws = wb['籌備物資輸入' if n == 1 else f'籌備物資輸入_{n:02d}']
        slots.append([text(r[0]) for r in ws.iter_rows(min_row=2, max_row=12, min_col=2, max_col=2, values_only=True)])

    with open(dst, 'w', encoding='utf-8') as f:
        json.dump({'jobs': JOBS, 'items': items, 'recipes': recipes, 'npc': npc, 'shops': shops, 'vendor': vendor,
                   'gather': gather, 'gatherJobs': [sorted(gjobs[j]) for j in JOBS[8:]], 'slots': slots},
                  f, ensure_ascii=False, separators=(',', ':'))

main(*sys.argv[1:])
