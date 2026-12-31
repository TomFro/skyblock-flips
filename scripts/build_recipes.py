#!/usr/bin/env python3
"""Construit data/recipes.json à partir du repo NotEnoughUpdates-REPO.
Usage: python3 scripts/build_recipes.py <chemin_vers_NEU-REPO> <sortie.json>"""
import json, glob, os, re, sys

src, out = sys.argv[1], sys.argv[2]
strip = lambda s: re.sub(r'§.', '', s or '').strip()

def parse(tok):
    # "ITEM_ID:32" ou "ITEM;3:1.5" -> (id, qty)
    if not tok:
        return None
    if ':' in tok:
        i, q = tok.rsplit(':', 1)
        try: q = float(q)
        except ValueError: q = 1.0
    else:
        i, q = tok, 1.0
    return i.replace(';', '-'), q

names, recipes = {}, []
for f in sorted(glob.glob(os.path.join(src, 'items', '*.json'))):
    try:
        d = json.load(open(f, encoding='utf-8'))
    except Exception:
        continue
    iid = d.get('internalname')
    if not iid:
        continue
    names[iid.replace(';', '-')] = strip(d.get('displayname'))
    req = strip(d.get('crafttext', '')).replace('Requires:', '').strip()
    rs = list(d.get('recipes') or [])
    if d.get('recipe'):
        r = dict(d['recipe']); r.setdefault('type', 'crafting'); r.setdefault('count', d['recipe'].get('count', 1)); rs.append(r)
    for r in rs:
        t = r.get('type', 'crafting')
        inputs = {}
        if t == 'crafting':
            for k in ['A1','A2','A3','B1','B2','B3','C1','C2','C3']:
                p = parse(r.get(k))
                if p: inputs[p[0]] = inputs.get(p[0], 0) + p[1]
            o = (r.get('overrideOutputId') or iid).replace(';', '-')
            n = r.get('count') or 1
            rec = {'t': 'craft', 'o': o, 'n': n}
        elif t == 'forge':
            for tok in r.get('inputs', []):
                p = parse(tok)
                if p: inputs[p[0]] = inputs.get(p[0], 0) + p[1]
            o = (r.get('overrideOutputId') or iid).replace(';', '-')
            rec = {'t': 'forge', 'o': o, 'n': r.get('count') or 1, 'dur': r.get('duration', 0)}
        elif t == 'npc_shop':
            for tok in r.get('cost', []):
                p = parse(tok)
                if p: inputs[p[0]] = inputs.get(p[0], 0) + p[1]
            res = parse(r.get('result'))
            if not res: continue
            rec = {'t': 'npc', 'o': res[0], 'n': res[1], 'npc': names.get(iid.replace(';','-')) or strip(d.get('displayname')), 'isl': d.get('island') or '', 'npcid': iid}
            req = ''
        elif t == 'katgrade':
            # Kat monte un pet d'une rareté : le pet, des items et des coins, puis une attente
            for tok in [r.get('input')] + list(r.get('items') or []):
                p = parse(tok)
                if p: inputs[p[0]] = inputs.get(p[0], 0) + p[1]
            if r.get('coins'): inputs['SKYBLOCK_COIN'] = r['coins']
            rec = {'t': 'kat', 'o': (r.get('output') or iid).replace(';', '-'), 'n': 1, 'dur': r.get('time', 0)}
            req = ''
        else:
            continue
        if not inputs or rec['o'] in inputs:
            continue
        rec['i'] = {k: round(v, 3) for k, v in inputs.items()}
        if req and rec['t'] != 'npc': rec['req'] = req
        recipes.append(rec)

# corrections relues sur le wiki (déc. 2026) : prix remisés par la réputation, prérequis qui ne valent que pour une des recettes
COINS = {('MAGE_EMISSARY_NPC', 'GRAND_EXP_BOTTLE'): 5000, ('MAGE_EMISSARY_NPC', 'TITANIC_EXP_BOTTLE'): 750000,
         ('MAGE_EMISSARY_NPC', 'KUUDRA_TIER_KEY'): 200000, ('ULYN_NPC', 'NETHER_STALK'): 25, ('AN_NPC', 'NETHER_STALK'): 25,
         ('FARM_MERCHANT_NPC', 'INK_SACK-3'): 5}
for r in recipes:
    c = COINS.get((r.get('npcid'), r['o']))
    if c and 'SKYBLOCK_COIN' in r['i']:
        r['i']['SKYBLOCK_COIN'] = c * (r['n'] if r['o'] == 'INK_SACK-3' else 1)
    if r['o'] == 'SULPHURIC_COAL' and r['n'] == 4:
        r.pop('req', None)
    if r['o'] == 'GOLDEN_PLATE' and r['t'] == 'forge':
        r['req'] = 'HotM 3'

# noms des PNJ calculés après coup (le PNJ peut apparaître avant ses items)
for r in recipes:
    if r['t'] == 'npc':
        r['npc'] = re.sub(r'\s*\(NPC\)\s*$', '', r['npc'] or '')
seen, uniq = set(), []
for r in recipes:
    k = json.dumps(r, sort_keys=True)
    if k not in seen:
        seen.add(k); uniq.append(r)
json.dump({'names': names, 'recipes': uniq}, open(out, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(len(names), 'noms,', len(uniq), 'recettes')

# niveaux max combinables à l'enclume (enchants classiques)
try:
    e = json.load(open(os.path.join(src, 'constants', 'enchants.json'), encoding='utf-8'))
    d = json.load(open(out, encoding='utf-8'))
    d['anvil'] = {k.upper(): v for k, v in e.get('max_xp_table_levels', {}).items()}
    json.dump(d, open(out, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
except Exception as ex:
    print('anvil: ignoré', ex)
