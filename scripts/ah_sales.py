#!/usr/bin/env python3
"""Ventes réelles à l'Hôtel des ventes (GitHub Actions, plusieurs fois par jour).
L'API ne garde que les ventes des 60 dernières secondes : on l'interroge chaque minute pendant MINUTES.
Sorties : data/ah_days.json = {jour: {m: minutes observées, s: {nom: [prix, ...]}}}, 7 jours glissants ;
          data/ah.json = {t, m, s: {nom: [ventes, prix médian]}}, lu par la page.
Usage : python3 scripts/ah_sales.py [minutes]"""
import base64, gzip, json, re, statistics, sys, time, urllib.request

URL = 'https://api.hypixel.net/v2/skyblock/auctions_ended'
KEY = b'\x08\x00\x04Name'  # étiquette NBT « Name » (chaîne)

def clean(s):
    """Même nettoyage que cleanName() dans app.js."""
    s = re.sub(r'§.', '', s or '')
    return re.sub(r'\s+', ' ', re.sub(r'[✪➊➋➌➍➎✦⚚◆]', '', s)).strip()

def item_name(item_bytes):
    raw = gzip.decompress(base64.b64decode(item_bytes))
    i = raw.find(KEY)
    if i < 0:
        return ''
    n = i + len(KEY)
    size = int.from_bytes(raw[n:n + 2], 'big')
    return clean(raw[n + 2:n + 2 + size].decode('utf-8', 'replace'))

def wanted_names():
    """Items fabriqués ou utilisés dans une recette et absents du bazar."""
    rec = json.load(open('data/recipes.json', encoding='utf-8'))
    items = {x['id']: x['name'] for x in json.load(open('data/snap/items.json', encoding='utf-8'))['items']}
    bazaar = set()
    for i in json.load(open('data/snap/bazaar.json', encoding='utf-8'))['products']:
        m = re.match(r'ENCHANTMENT_(.+)_(\d+)$', i)
        bazaar.add('%s-%s' % m.groups() if m else i.replace(':', '-'))
    ids = {r['o'] for r in rec['recipes']} | {i for r in rec['recipes'] for i in r['i']}
    return {items.get(i) or items.get(i.replace('-', ':', 1)) or rec['names'].get(i) for i in ids - bazaar} - {None, ''}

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

def summary(days, now):
    sales = {}
    for d in days.values():
        for n, prices in d['s'].items():
            sales.setdefault(n, []).extend(prices)
    return {'t': now, 'm': sum(d['m'] for d in days.values()), 's': {n: [len(p), round(statistics.median(p))] for n, p in sorted(sales.items())}}

def main(minutes):
    wanted, days, seen, last = wanted_names(), load('data/ah_days.json', {}), set(), None
    for k in range(minutes):
        start = time.time()
        try:
            req = urllib.request.Request(URL, headers={'User-Agent': 'skyblock-flips-snapshot'})
            with urllib.request.urlopen(req, timeout=30) as r:
                page = json.load(r)
        except Exception as e:
            print('échec', e)
        else:
            if page.get('lastUpdated') != last:  # la même minute n'est comptée qu'une fois
                last = page.get('lastUpdated')
                day = days.setdefault(time.strftime('%Y-%m-%d', time.gmtime()), {'m': 0, 's': {}})
                day['m'] += 1
                for a in page.get('auctions', []):
                    if not a.get('bin') or a['auction_id'] in seen:
                        continue
                    seen.add(a['auction_id'])
                    try:
                        n = match(item_name(a['item_bytes']), wanted)
                    except Exception:
                        continue
                    if n:
                        day['s'].setdefault(n, []).append(round(a['price']))
        if k < minutes - 1:
            time.sleep(max(0, 60 - (time.time() - start)))
    days = dict(sorted(days.items())[-7:])
    if not any(d['m'] for d in days.values()):
        sys.exit('aucune vente lue')
    dump = lambda o, p: json.dump(o, open(p, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    dump(days, 'data/ah_days.json')
    out = summary(days, int(time.time()))
    dump(out, 'data/ah.json')
    print(out['m'], 'minutes observées,', len(out['s']), 'items vendus')

if __name__ == '__main__':
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 20)
