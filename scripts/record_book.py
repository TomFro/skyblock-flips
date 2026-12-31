#!/usr/bin/env python3
"""Enregistre le carnet du bazar toutes les 20 s (seuls les produits qui changent).
Usage : record_book.py MINUTES SORTIE.jsonl.xz ; une ligne = {t, p: {ID: [achats/sem, ventes/sem, buy orders, sell offers]}}"""
import json, lzma, sys, time, urllib.request

mins, out = float(sys.argv[1]), sys.argv[2]
prev, seen, end = {}, 0, time.time() + mins * 60
lv = lambda a: [[o['pricePerUnit'], o['amount'], o['orders']] for o in a[:10]]
n = err = 0
with lzma.open(out, 'wt', preset=4) as f:
    while time.time() < end:
        t0 = time.time()
        try:
            req = urllib.request.Request('https://api.hypixel.net/v2/skyblock/bazaar', headers={'User-Agent': 'skyblock-flips-snapshot'})
            with urllib.request.urlopen(req, timeout=20) as r:
                d = json.load(r)
            if d['lastUpdated'] != seen:
                seen, ch = d['lastUpdated'], {}
                for k, p in d['products'].items():
                    q = p['quick_status']
                    if q["buyMovingWeek"] + q["sellMovingWeek"] < 1000: continue  # presque pas d'échanges
                    v = [q['buyMovingWeek'], q['sellMovingWeek'], lv(p['sell_summary']), lv(p['buy_summary'])]
                    if prev.get(k) != v:
                        prev[k] = ch[k] = v
                f.write(json.dumps({'t': seen, 'p': ch}, separators=(',', ':')) + '\n')
                n += 1
        except Exception as e:
            err += 1
            print('échec', e, flush=True)
        time.sleep(max(1, 10 - (time.time() - t0)))
print(n, 'photos,', err, 'échecs')
