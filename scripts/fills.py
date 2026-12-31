#!/usr/bin/env python3
"""Vitesse réelle de remplissage des orders du bazar (data/flow.json).
Enregistre le carnet toutes les 20 s, puis rejoue pour chaque item un buy order et un sell offer placés 0,1 devant le meilleur :
les items vendus ou achetés pendant ce temps servent d'abord les ordres mieux placés, le reste arrive sur le nôtre.
Usage : fills.py MINUTES            enregistre puis met à jour data/flow.json
        fills.py --lire FICHIER...  met à jour depuis des enregistrements .jsonl.xz déjà faits
data/flow.json = {t, h, p: {ID: [heures, achat replacé, achat laissé, arrivées, vente replacée, vente laissée, arrivées]}}, sommes pondérées
(les mesures anciennes s'effacent) ; diviser par les heures donne des items par heure."""
import json, lzma, sys, time, urllib.request

OUT = 'data/flow.json'
MIN_WEEK = 1000          # moins d'échanges par semaine : trop rare pour être mesuré
RELIST = 600             # order replacé toutes les 10 min (rythme actif) ; l'autre variante n'y touche jamais
STEP = 30                # un order virtuel posé toutes les 30 photos, soit 10 min
KEEP = 0.93              # poids d'une ancienne séance à chaque nouvelle (8 séances par jour : moitié en un peu plus d'un jour)


def fetch(minutes):
    """photos {t, p} : seulement les produits qui ont changé"""
    prev, seen, end, rec = {}, 0, time.time() + minutes * 60, []
    lv = lambda a: [[o['pricePerUnit'], o['amount'], o['orders']] for o in a[:10]]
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
                    if q['buyMovingWeek'] + q['sellMovingWeek'] < MIN_WEEK:
                        continue
                    v = [q['buyMovingWeek'], q['sellMovingWeek'], lv(p['sell_summary']), lv(p['buy_summary'])]
                    if prev.get(k) != v:
                        prev[k] = ch[k] = v
                rec.append({'t': seen, 'p': ch})
        except Exception as e:
            print('échec', e, flush=True)
        time.sleep(max(1, 10 - (time.time() - t0)))
    return rec


def read(path):
    with lzma.open(path, 'rt') as f:
        return [json.loads(l) for l in f]


def used(old, new):
    """items partis du carnet par de vraies ventes entre deux photos ([prix, quantité, ordres], du meilleur au pire)"""
    N, O, tot = {l[0]: l for l in new}, {l[0] for l in old}, 0
    fresh = [l[1] for l in new if l[0] not in O]
    for p, a, o in old:
        n = N.get(p)
        if n is None:
            # palier disparu : rempli, sauf si la même quantité réapparaît à un autre prix (order simplement replacé)
            if not any(a * 0.9 <= f <= a * 1.001 for f in fresh):
                tot += a
            continue
        d = a - n[1]
        return tot + max(0, d if n[2] == o else d * 0.5)
    return tot


def replay(T, L, V, k0, sg, relist):
    """[temps, items reçus] d'un order illimité posé à la photo k0 ; sg = 1 à l'achat, -1 à la vente"""
    P, last, tot, c = L[k0][0][0] + sg * 0.1, T[k0], 0, [(0, 0)]
    for k in range(k0, len(L) - 1):
        if relist and L[k] and T[k] - last >= relist:
            if (L[k][0][0] - P) * sg > 0:
                P = L[k][0][0] + sg * 0.1
            last = T[k]
        ahead = sum(a for p, a, o in L[k] if (p - P) * sg >= 0)
        tot += max(0, V[k] - ahead)
        c.append((T[k + 1] - T[k0], tot))
    return c


def sides(rec):
    """pour chaque produit et chaque côté : temps, carnets, volumes"""
    T, n = [r['t'] / 1000 for r in rec], len(rec)
    ids = {k for r in rec for k in r['p']}
    for pid in ids:
        cur, S = None, []
        for r in rec:
            cur = r['p'].get(pid, cur)
            S.append(cur)
        i0 = next(i for i in range(n) if S[i])
        S = S[i0:]
        for side, sg in ((2, 1), (3, -1)):
            L = [s[side] for s in S]
            yield pid, sg, T[i0:], L, [used(a, b) for a, b in zip(L, L[1:])], S[-1][1 if sg == 1 else 0]


def measure(rec):
    """{ID: [heures, achat replacé, achat laissé, arrivées, vente replacée, vente laissée, arrivées]}"""
    out = {}
    for pid, sg, T, L, V, week in sides(rec):
        hours = (T[-1] - T[0]) / 3600
        if hours < 0.2:
            continue
        rate = {RELIST: [0, 0], 0: [0, 0]}
        for k in range(0, len(L), STEP):
            if T[-1] - T[k] < 600 or not L[k]:
                continue
            for R in rate:
                t, q = replay(T, L, V, k, sg, R)[-1]
                rate[R][0] += q; rate[R][1] += t / 3600
        ph = [q / h if h else 0 for q, h in (rate[RELIST], rate[0])]
        row = out.setdefault(pid, [hours, 0, 0, 0, 0, 0, 0])
        i = 1 if sg == 1 else 4
        row[i:i + 3] = [ph[0] * hours, ph[1] * hours, sum(v > 0 for v in V)]
    return out


def merge(old, new):
    """ajoute une séance aux sommes pondérées"""
    p = {k: [x * KEEP for x in v] for k, v in old.get('p', {}).items()}
    for k, v in new.items():
        p[k] = [a + b for a, b in zip(p.get(k, [0] * 7), v)]
    return {k: [float('%.4g' % x) for x in v] for k, v in p.items() if v[0] > 0.05}


def main():
    recs = [read(f) for f in sys.argv[2:]] if sys.argv[1] == '--lire' else [fetch(float(sys.argv[1]))]
    try:
        cur = json.load(open(OUT))
    except Exception:
        cur = {}
    for rec in recs:
        if len(rec) < 40:
            print('trop peu de photos, séance ignorée'); continue
        p = merge(cur, measure(rec))
        cur = {'t': int(rec[-1]['t'] / 1000), 'n': cur.get('n', 0) + 1, 'p': p}
    if cur:
        json.dump(cur, open(OUT, 'w'), separators=(',', ':'))
        print('ok', len(cur['p']), 'produits,', cur['n'], 'séances')


if __name__ == '__main__':
    main()
