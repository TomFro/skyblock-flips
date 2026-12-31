#!/usr/bin/env python3
"""Ventes réelles à l'Hôtel des ventes (GitHub Actions, plusieurs fois par jour).
L'API ne garde que les ventes des 60 dernières secondes : on l'interroge chaque minute pendant MINUTES.
Sorties : data/ah_days.json = {jour: {m, s: {nom: [prix, ...]}, mc, c: {id: [prix, ...]}}}, 7 jours glissants ;
          data/ah.json = {t, m, s: {nom: [ventes, prix médian]}, mc, c: {id: [ventes, 1er quartile, médian]}}, lu par la page ;
          data/ah_low.json = {t, b: {id: [les 3 BIN les plus bas, nombre de BIN]}}.
s compte toutes les ventes par nom. c et b ne comptent que les exemplaires neufs (sans enchantement, étoile, gemme, etc.),
par identifiant : c'est ce que tu vends quand tu sors un item de la table de craft. m et mc : minutes observées.
Usage : python3 scripts/ah_sales.py [minutes]"""
import base64, gzip, json, re, statistics, struct, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor

API = 'https://api.hypixel.net/v2/skyblock/'
# attributs qui changent la valeur d'un item ; le reforge (modifier) coûte trop peu pour compter
UPGRADES = {'enchantments', 'hot_potato_count', 'rarity_upgrades', 'upgrade_level', 'dungeon_item_level', 'gems', 'ability_scroll', 'art_of_war_count',
            'artOfPeaceApplied', 'drill_part_engine', 'drill_part_fuel_tank', 'drill_part_upgrade_module', 'ethermerge', 'tuned_transmission',
            'talisman_enrichment', 'dye_item', 'skin', 'attributes', 'runes', 'stats_book', 'power_ability_scroll', 'wood_singularity_count',
            'farming_for_dummies_count', 'polarvoid', 'jalapeno_count', 'divan_powder_coating', 'mana_disintegrator_count', 'boosters',
            'winning_bid', 'edition', 'additional_coins', 'thunder_charge', 'expertise_kills', 'compact_blocks', 'champion_combat_xp'}
TIERS = ['COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY', 'MYTHIC']
FRESH_PET_EXP = 25000  # un pet neuf ou presque

def clean(s):
    """Même nettoyage que cleanName() dans app.js."""
    s = re.sub(r'§.', '', s or '')
    return re.sub(r'\s+', ' ', re.sub(r'[✪➊➋➌➍➎✦⚚◆]', '', s)).strip()

def nbt(raw):
    """Lecteur NBT minimal : renvoie le contenu du premier compound."""
    pos = 0
    def take(fmt):
        nonlocal pos
        v = struct.unpack_from('>' + fmt, raw, pos)[0]
        pos += struct.calcsize(fmt)
        return v
    def text():
        nonlocal pos
        n = take('H')
        pos += n
        return raw[pos - n:pos].decode('utf-8', 'replace')
    def value(t):
        nonlocal pos
        if t in (1, 2, 3, 4, 5, 6):
            return take('bhiqfd'[t - 1])
        if t in (7, 11, 12):
            n = take('i')
            pos += n * {7: 1, 11: 4, 12: 8}[t]
            return None
        if t == 8:
            return text()
        if t == 9:
            k, n = take('b'), take('i')
            return [value(k) for _ in range(n)]
        out = {}
        while True:
            k = take('b')
            if k == 0:
                return out
            name = text()
            out[name] = value(k)
    kind = take('b')
    text()
    return value(kind)

def item(item_bytes):
    """Nom affiché, identifiant (GIRAFFE-4 pour un pet légendaire) et exemplaire neuf ou non."""
    tag = nbt(gzip.decompress(base64.b64decode(item_bytes)))['i'][0]['tag']
    x = tag.get('ExtraAttributes', {})
    name, iid = clean(tag.get('display', {}).get('Name')), x.get('id', '')
    if iid == 'PET':
        pet = json.loads(x.get('petInfo') or '{}')
        if pet.get('tier') not in TIERS:
            return name, None, False
        fresh = pet.get('exp', 0) <= FRESH_PET_EXP and not pet.get('heldItem') and not pet.get('candyUsed') and not pet.get('skin')
        return name, '%s-%d' % (pet['type'], TIERS.index(pet['tier'])), fresh
    return name, iid.replace(':', '-'), not any(x.get(k) for k in UPGRADES)

def wanted_items():
    """Noms et identifiants des items fabriqués ou utilisés dans une recette et absents du bazar."""
    rec = json.load(open('data/recipes.json', encoding='utf-8'))
    items = {x['id']: x['name'] for x in json.load(open('data/snap/items.json', encoding='utf-8'))['items']}
    bazaar = set()
    for i in json.load(open('data/snap/bazaar.json', encoding='utf-8'))['products']:
        m = re.match(r'ENCHANTMENT_(.+)_(\d+)$', i)
        bazaar.add('%s-%s' % m.groups() if m else i.replace(':', '-'))
    ids = ({r['o'] for r in rec['recipes']} | {i for r in rec['recipes'] for i in r['i']}) - bazaar
    return {items.get(i) or items.get(i.replace('-', ':', 1)) or rec['names'].get(i) for i in ids} - {None, ''}, ids

def match(name, wanted):
    """Nom exact, ou sans le mot de reforge placé devant."""
    if name.startswith('[Lvl'):
        return None
    if name in wanted:
        return name
    rest = name.partition(' ')[2]
    return rest if rest in wanted else None

def load(path, default):
    try:
        return json.load(open(path, encoding='utf-8'))
    except (OSError, ValueError):
        return default

def get(path):
    req = urllib.request.Request(API + path, headers={'User-Agent': 'skyblock-flips-snapshot'})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)

def lowest(ids):
    """Les BIN neufs les moins chers de tout l'Hôtel des ventes, par identifiant."""
    first, found = get('auctions?page=0'), {}
    def page(k):
        for _ in range(3):
            try:
                return first if k == 0 else get('auctions?page=%d' % k)
            except Exception:
                time.sleep(2)
        return {}
    with ThreadPoolExecutor(4) as pool:
        for p in pool.map(page, range(first.get('totalPages', 1))):
            for a in p.get('auctions', []):
                if not a.get('bin') or a.get('claimed'):
                    continue
                try:
                    _, iid, fresh = item(a['item_bytes'])
                except Exception:
                    continue
                if fresh and iid in ids:
                    found.setdefault(iid, []).append(round(a['starting_bid']))
    return {i: [sorted(p)[:3], len(p)] for i, p in sorted(found.items())}

def summary(days, now):
    sales, new = {}, {}
    for d in days.values():
        for src, dst in ((d['s'], sales), (d.get('c', {}), new)):
            for n, prices in src.items():
                dst.setdefault(n, []).extend(prices)
    quarter = lambda p: round(sorted(p)[(len(p) - 1) // 4])
    return {'t': now, 'm': sum(d['m'] for d in days.values()), 's': {n: [len(p), round(statistics.median(p))] for n, p in sorted(sales.items())},
            'mc': sum(d.get('mc', 0) for d in days.values()), 'c': {n: [len(p), quarter(p), round(statistics.median(p))] for n, p in sorted(new.items())}}

def main(minutes):
    (wanted, ids), days, seen, last = wanted_items(), load('data/ah_days.json', {}), set(), None
    for k in range(minutes):
        start = time.time()
        try:
            page = get('auctions_ended')
        except Exception as e:
            print('échec', e)
        else:
            if page.get('lastUpdated') != last:  # la même minute n'est comptée qu'une fois
                last = page.get('lastUpdated')
                day = days.setdefault(time.strftime('%Y-%m-%d', time.gmtime()), {'m': 0, 's': {}})
                day['m'] += 1
                day['mc'] = day.get('mc', 0) + 1
                for a in page.get('auctions', []):
                    if not a.get('bin') or a['auction_id'] in seen:
                        continue
                    seen.add(a['auction_id'])
                    try:
                        name, iid, fresh = item(a['item_bytes'])
                    except Exception:
                        continue
                    n = match(name, wanted)
                    if n:
                        day['s'].setdefault(n, []).append(round(a['price']))
                    if fresh and iid in ids:
                        day.setdefault('c', {}).setdefault(iid, []).append(round(a['price']))
        if k < minutes - 1:
            time.sleep(max(0, 60 - (time.time() - start)))
    days = dict(sorted(days.items())[-7:])
    if not any(d['m'] for d in days.values()):
        sys.exit('aucune vente lue')
    dump = lambda o, p: json.dump(o, open(p, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    dump(days, 'data/ah_days.json')
    out = summary(days, int(time.time()))
    dump(out, 'data/ah.json')
    print(out['m'], 'minutes observées,', len(out['s']), 'items vendus,', len(out['c']), 'neufs')
    try:
        low = lowest(ids)
    except Exception as e:
        print('BIN non lus :', e)
    else:
        dump({'t': int(time.time()), 'b': low}, 'data/ah_low.json')
        print(len(low), 'items neufs en BIN')

if __name__ == '__main__':
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 20)
