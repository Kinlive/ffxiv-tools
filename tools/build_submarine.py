"""把「FF14潛艇製作 - 詢價版」匯出的 xlsx 轉成網頁用的靜態資料。
用法：python3 tools/build_submarine.py <潛艇.xlsx> data/provision.json data/submarine.json
只取部件用料；半成品配方改用 provision.json 的遊戲配方。名稱對不到物品時會直接報錯。
"""
import json, sys
import openpyxl

# 「配方資料庫」用字與遊戲繁中名稱不同的地方
def alias(name):
    return name.strip().replace('精金', '堅鋼')

KINDS = ['船體', '船尾', '船首', '艦橋']
CLASSES = ['鯊魚級', '甲鱟級', '鬚鯨級', '腔棘魚級', '希爾德拉級', '鯊魚改級', '甲鱟改級', '鬚鯨改級', '腔棘魚改級', '希爾德拉改級']
# 部件 id 取自 FFXIV_API 腳本的 VESSEL_PART_NAME_TO_ID，順序為 船首、艦橋、船體、船尾
FIRST_ID = [21792, 21796, 22526, 23903, 24344, 24348, 24352, 24356, 24360, 24364]
OFFSET = {'船首': 0, '艦橋': 1, '船體': 2, '船尾': 3}

def main(src, prov, dst):
    wb = openpyxl.load_workbook(src, data_only=True)
    items = json.load(open(prov, encoding='utf-8'))['items']
    ids = {v: int(k) for k, v in items.items()}
    extra = {}
    for name, i in wb['material_master'].iter_rows(min_row=2, max_col=2, values_only=True):
        if name and i and name not in ids:
            ids[name] = int(i); extra[int(i)] = name
    shops, vendor = [], {}
    for r in wb['vendor_lookup'].iter_rows(min_row=2, max_col=10, values_only=True):
        if r[0] and int(r[0]) in extra:
            t = lambda v: '' if v is None else str(int(v) if isinstance(v, float) and v.is_integer() else v).strip()
            s = [t(r[2]), t(r[4]), t(r[5]), t(r[6]), t(r[7]), t(r[8])]
            if s not in shops:
                shops.append(s)
            vendor.setdefault(int(r[0]), []).append([shops.index(s), t(r[9])])
    parts = [[[] for _ in KINDS] for _ in CLASSES]
    for part, mat, qty, made in wb['配方資料庫'].iter_rows(min_row=2, max_col=4, values_only=True):
        if not (part and mat and mat.strip() and qty):
            continue
        c, k = CLASSES.index(part.strip()[:-2]), KINDS.index(part.strip()[-2:])
        assert (made or 1) == 1, part
        parts[c][k] += [ids[alias(mat)], int(qty)]
    assert all(p for c in parts for p in c)
    plans = []
    for name in ('1111', '3124', '1111改'):
        ws = wb[name]
        plans.append({'name': name, 'parts': [[CLASSES.index(ws.cell(2, 6 + k).value.strip()[:-2]), int(ws.cell(3, 6 + k).value or 0)] for k in range(4)]})
    json.dump({'kinds': KINDS, 'classes': CLASSES,
               'partIds': [[FIRST_ID[c] + OFFSET[k] for k in KINDS] for c in range(len(CLASSES))],
               'parts': parts, 'extra': extra, 'shops': shops, 'vendor': vendor, 'plans': plans},
              open(dst, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))

main(*sys.argv[1:])
