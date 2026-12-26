#!/usr/bin/env python3
"""Photo du bazar + historique 7 jours (lancé par GitHub Actions toutes les 2 h).
Sert de secours si l'API est injoignable depuis le navigateur, et donne
la médiane 7 jours utilisée pour repérer les manipulations."""
import json, os, time, urllib.request

API = 'https://api.hypixel.net/v2'
def get(path):
    req = urllib.request.Request(API + path, headers={'User-Agent': 'skyblock-flips-snapshot'})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)

os.makedirs('data/snap', exist_ok=True)
bz = get('/skyblock/bazaar')
now = int(time.time())
slim = {'lastUpdated': bz.get('lastUpdated'), 'products': {}}
for pid, p in bz['products'].items():
    slim['products'][pid] = {
        'product_id': pid,
        'quick_status': p['quick_status'],
        'sell_summary': p['sell_summary'][:12],
        'buy_summary': p['buy_summary'][:12],
    }
json.dump(slim, open('data/snap/bazaar.json', 'w'), separators=(',', ':'))

try:
    items = get('/resources/skyblock/items')
    json.dump({'success': True, 'items': [
        {k: it[k] for k in ('id', 'name', 'tier', 'npc_sell_price', 'category', 'unstackable', 'material') if k in it}
        for it in items['items']]}, open('data/snap/items.json', 'w'), separators=(',', ':'))
except Exception as e:
    print('items: échec', e)
try:
    json.dump(get('/resources/skyblock/election'), open('data/snap/election.json', 'w'), separators=(',', ':'))
except Exception as e:
    print('election: échec', e)

# historique : [bid, ask, insta-buy semaine, insta-sell semaine] par produit, 7 jours
path = 'data/history.json'
try:
    h = json.load(open(path))
except Exception:
    h = {'t': [], 'p': {}}
h['t'].append(now)
for pid, p in bz['products'].items():
    bid = p['sell_summary'][0]['pricePerUnit'] if p['sell_summary'] else 0
    ask = p['buy_summary'][0]['pricePerUnit'] if p['buy_summary'] else 0
    q = p['quick_status']
    row = h['p'].setdefault(pid, [None] * (len(h['t']) - 1))
    row.append([round(bid, 1), round(ask, 1), q.get('buyMovingWeek', 0), q.get('sellMovingWeek', 0)])
for pid, row in h['p'].items():
    while len(row) < len(h['t']):
        row.append(None)
cut = now - 7 * 86400
keep = [i for i, t in enumerate(h['t']) if t >= cut]
h['t'] = [h['t'][i] for i in keep]
h['p'] = {pid: [row[i] for i in keep] for pid, row in h['p'].items() if any(row[i] for i in keep)}
json.dump(h, open(path, 'w'), separators=(',', ':'))
print('ok', len(bz['products']), 'produits,', len(h['t']), 'points d\'historique')
