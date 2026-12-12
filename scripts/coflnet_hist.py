#!/usr/bin/env python3
"""Médianes 7 jours par produit du bazar, via l'API publique de Coflnet
(https://sky.coflnet.com/data). Une requête par seconde, comme demandé par Coflnet.
Sortie : data/med7.json = {t, p: {ID: [medBid, medAsk, p10Bid, p90Ask, cvBid, n, tendanceDemande]}}"""
import json, time, urllib.request, urllib.error, statistics, sys

bz = json.load(open('data/snap/bazaar.json'))['products']
ids = [pid for pid, p in bz.items()
       if p['quick_status'].get('buyMovingWeek', 0) + p['quick_status'].get('sellMovingWeek', 0) >= 300]
print(len(ids), 'produits à interroger', flush=True)

def get(pid):
    url = 'https://sky.coflnet.com/api/bazaar/%s/history/week' % pid
    for _ in range(3):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'skyblock-flips (usage perso)'})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 429:
                time.sleep(int(e.headers.get('Retry-After') or 10)); continue
            return None
        except Exception:
            time.sleep(3)
    return None

def q(a, f):
    a = sorted(a); return a[min(len(a) - 1, int(len(a) * f))] if a else 0

out, sample = {}, None
for i, pid in enumerate(ids):
    h = get(pid)
    time.sleep(1.05)
    if not h:
        continue
    if sample is None:
        sample = h[:2]
    # Coflnet : "buy" = prix d'achat instantané (meilleur sell offer), "sell" = prix de vente instantanée (meilleur buy order)
    asks = [x.get('buy') or 0 for x in h if x.get('buy')]
    bids = [x.get('sell') or 0 for x in h if x.get('sell')]
    if len(bids) < 6 or len(asks) < 6:
        continue
    mb, ma = statistics.median(bids), statistics.median(asks)
    cv = statistics.pstdev(bids) / statistics.mean(bids) if statistics.mean(bids) else 0
    hs = sorted(h, key=lambda x: x.get('timestamp', ''))
    mw0 = (hs[0].get('buyMovingWeek') or 0) + (hs[0].get('sellMovingWeek') or 0)
    mw1 = (hs[-1].get('buyMovingWeek') or 0) + (hs[-1].get('sellMovingWeek') or 0)
    trend = round(mw1 / mw0, 2) if mw0 else 1
    out[pid] = [round(mb, 1), round(ma, 1), round(q(bids, .1), 1), round(q(asks, .9), 1), round(cv, 3), len(h), trend]
    if i % 100 == 0:
        print(i, pid, out[pid], flush=True)

print('exemple brut :', json.dumps(sample)[:600])
json.dump({'t': int(time.time()), 'src': 'https://sky.coflnet.com/data', 'p': out}, open('data/med7.json', 'w'), separators=(',', ':'))
print('ok', len(out), 'produits')
