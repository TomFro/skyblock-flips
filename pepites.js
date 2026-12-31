/* Flips à la journée : des flips lents mais faisables, que le calcul à l'heure de app.js écarte ou sous-évalue.
   Chaque piste est rejouée sur toutes les photos du bazar des 7 derniers jours (data/history.json). On ne compte
   qu'une petite part du volume quotidien réel, et le plus prudent du profit médian et du profit actuel. */
window.PEPITES = (() => {
'use strict';
const FAM = {fusion: 'Fusion de shards', livres: 'Livres combinés', forge: 'Forge', craft: 'Craft', order: 'Order calme', npc: 'Vente au PNJ', troc: 'Échange avec un PNJ'};
// Part du profit théorique qui reste avec 3 passages par jour face aux autres joueurs qui repassent devant (estimée sur les
// photos du bazar du 12 au 26 décembre 2026, valeur prudente). La forge et la vente au PNJ n'ont pas cette course au prix.
const REAL = {fusion: 0.75, livres: 0.85, forge: 1, craft: 0.8, order: 0.8, npc: 1, troc: 0.8};
// Fusions déjà listées sur la page publique de Coflnet : montrées, mais jamais « pépite ».
const PUBLIC = new Set(['JORMUNG', 'TROGLOBYTE', 'BAMBLOOM', 'MAGGOT', 'BRAMBLE', 'TIDE', 'CASCADE', 'GOLDFIN', 'TOAD'].map(x => 'SHARD_' + x));
// Livres combinables à l'enclume jusqu'au niveau V (vérifié sur le wiki). Les niveaux VI et VII ne se combinent pas.
const BOOKS = ['PROSPERITY', 'SMARTY_PANTS', 'LAPIDARY', 'FEAST', 'CHARM', 'PESTERMINATOR', 'OVERLOAD', 'ICE_COLD', 'BIG_BRAIN', 'QUANTUM', 'VICIOUS',
  'ULTIMATE_WISDOM', 'ULTIMATE_LAST_STAND', 'ULTIMATE_SOUL_EATER', 'ULTIMATE_REITERATE', 'ULTIMATE_SWARM', 'ULTIMATE_LEGION', 'ULTIMATE_CHIMERA'];
// Recettes dont les sources se contredisent ou que rien ne confirme hors du dépôt NEU : jamais « pépite ».
const UNSURE = new Set(['MARSHROOM', 'ROCK_GEMSTONE', 'DRILL_ENGINE', 'PETRIFIED_STARFALL', 'LOTUS_GOLD', 'LOTUS_DIAMOND', 'ENCHANTED_FERMENTED_SPIDER_EYE']);
// Fusions relues une par une ; les autres viennent des mêmes règles du wiki mais ne sont jamais « pépite ».
const FUSED = new Set(['DAEMON', 'ETHERDRAKE', 'HIDEONCAVE', 'CHOCOBUN', 'QUAKE', 'FOLF', 'SYLVAN', 'BAMBLOOM', 'KIWI', 'GOLDFIN', 'MORAY_EEL', 'GROVE'].map(x => 'SHARD_' + x));
const NPC_DAY = 5e8, MIN_DAY = 2e6, MAX_HAND_H = 0.75, MAX_ORDERS = 3, GEMS_PER_FAM = 4;
// Un buy order très loin sous le prix de vente est vite surenchéri : on compte au moins 40 % du prix de vente.
const LOW = 0.4, buyAt = (bid, ask) => Math.max(bid, ask * LOW);
const med = a => { const b = a.slice().sort((x, y) => x - y), n = b.length; return n ? (b[(n - 1) >> 1] + b[n >> 1]) / 2 : 0; };
const part = (a, f) => a.length ? a.filter(f).length / a.length : 0;

function compute(C) {
  const {D, S, T, neu2bz, bz2neu, npcOf, reqState} = C;
  if (!D.hist || !D.hist.p || !D.bz) return [];
  // au plus un order plein par jour, ou 3 pour les items limités à 256 par order
  const orderCap = id => { const m = C.orderMax(id); return m < 1000 ? m * MAX_ORDERS : m; };
  const capMax = S.capital * S.share / 100, out = [], cache = {};

  // carnet + historique d'un produit
  const mk = id => {
    if (id in cache) return cache[id];
    const p = D.bz[id], h = D.hist.p[id];
    if (!p || !h || !p.sell_summary[0] || !p.buy_summary[0]) return cache[id] = null;
    const near = (L, tol) => L.filter(o => Math.abs(o.pricePerUnit / L[0].pricePerUnit - 1) <= tol);
    const sum = (L, k) => L.reduce((s, o) => s + o[k], 0);
    const w = C.flows(id), inDay = w.sellW / 7, outDay = w.buyW / 7;
    const nb = sum(near(p.sell_summary, 0.005), 'orders'), ns = sum(near(p.buy_summary, 0.005), 'orders');
    // vitesse mesurée d'un order laissé en place ; deux ou trois passages par jour, donc devant la moitié du temps environ
    const [[wB, vB]] = C.fillPlan(id, false), [[wS, vS]] = C.fillPlan(id, true);
    return cache[id] = {id, h, bid: p.sell_summary[0].pricePerUnit, ask: p.buy_summary[0].pricePerUnit, inDay, outDay, nb, ns,
      getIn: Math.min(inDay * 0.15, vB * 12), getOut: Math.min(outDay * 0.15, vS * 12), // ce que tu peux espérer capter en un jour
      aheadB: wB / 24, aheadS: wS / 24}; // attente avant le premier item, en jours
  };
  // rejoue une transformation sur l'historique ; profits par lancement
  const replay = (o, n, parts, coins) => {
    const off = [], ins = [], late = [];
    for (let k = 0; k < D.hist.t.length; k++) {
      if (!o.h[k] || !o.h[k][1] || parts.some(p => !p.m.h[k] || !p.m.h[k][0])) continue;
      const c = coins + parts.reduce((s, p) => s + buyAt(p.m.h[k][0], p.m.h[k][1]) * p.q, 0);
      off.push(o.h[k][1] * n * (1 - T) - c); ins.push(o.h[k][0] * n * (1 - T) - c);
      const l = o.h[k + 3]; if (l && l[1]) late.push(l[1] * n * (1 - T) - c); // revendu 3 photos (environ un jour) plus tard
    }
    return {off, ins, late};
  };

  function recipe(fam, r, x) {
    const o = mk(neu2bz[r.o] || r.o); if (!o) return;
    const parts = []; let coins = 0;
    for (const [i, q] of Object.entries(r.i)) {
      if (i === 'SKYBLOCK_COIN') { coins += q; continue; }
      const m = mk(neu2bz[i] || i); if (!m) return;
      parts.push({m, q, neu: neu2bz[i] ? i : bz2neu(i)});
    }
    if (!parts.length || C.eventStop([o.id, ...parts.map(p => p.m.id)])) return;
    const {off, ins, late} = replay(o, r.n, parts, coins);
    if (off.length < 18) return;
    const cost = coins + parts.reduce((s, p) => s + buyAt(p.m.bid + 0.1, p.m.ask) * p.q, 0);
    const now = (o.ask - 0.1) * r.n * (1 - T) - cost, mid = med(off), unit = Math.min(now, mid, late.length ? med(late) : mid);
    const ok = part(off, v => v > 0), okI = part(ins, v => v > 0), mg = unit / cost;
    if (unit <= 0 || mg < 0.04 || ok < 0.9 || now < 0.4 * mid) return;
    const flow = Math.min(o.getOut / r.n, ...parts.map(p => Math.min(p.m.getIn, orderCap(p.m.id)) / p.q));
    const Q = Math.floor(Math.min(flow, capMax / cost, x.max || Infinity, MAX_HAND_H * 3600 / x.sec));
    if (Q < 1) return;
    const instaCost = coins + parts.reduce((s, p) => s + p.m.ask * p.q, 0);
    push({fam, r, neu: neu2bz[r.o] ? r.o : bz2neu(r.o), Q, n: r.n, cost, unit, mg, ok, okI, okN: off.length, exit: med(ins), exitNow: o.bid * r.n * (1 - T) - cost,
      instaBuy: (o.ask - 0.1) * r.n * (1 - T) - instaCost, parts, coins, o, sell: o.ask - 0.1, hand: Q * x.sec / 3600,
      late: part(late, v => v > 0), tIn: 24 * Math.max(...parts.map(p => Q * p.q / p.m.getIn)), tOut: 24 * Q * r.n / o.getOut, req: r.req || x.req, rs: reqState(r.req), ...x.add});
  }

  function push(f) {
    f.type = 'day'; f.real = REAL[f.fam]; f.listed = f.fam === 'fusion' && PUBLIC.has(f.o.id); f.day = f.Q * f.unit * f.real; f.cap = f.Q * f.cost;
    if (f.day < MIN_DAY) return;
    f.wait = Math.max(0, ...f.parts.map(p => p.m.aheadB)); f.waitS = f.fam === 'npc' ? 0 : f.o.aheadS;
    f.comp = Math.max(0, ...f.parts.map(p => p.m.nb)); f.compS = f.fam === 'npc' ? 0 : f.o.ns;
    if (f.wait > 0.75 || f.waitS > 1) return;
    // délai avant le premier item compris : achat, fabrication et vente doivent tenir en 48 h
    f.tIn = Math.max(f.tIn, ...f.parts.map(p => 24 * (p.m.aheadB + f.Q * p.q / p.m.inDay)));
    if (f.fam !== 'npc') f.tOut = Math.max(f.tOut, 24 * (f.o.aheadS + f.Q * f.n / f.o.outDay));
    if (cycleH(f) > 48) return;
    if (f.perCraft) f.trips = f.Q * f.perCraft;
    f.unsure = UNSURE.has(f.r && f.r.o);
    let risk = 10 + (1 - f.ok) * 100 + (f.okI >= 0.9 ? 0 : f.okI >= 0.5 ? 10 : 20) + (f.exitNow > 0 ? 0 : 5) + (f.wait > 0.4 ? 8 : 0) + (f.waitS > 0.6 ? 8 : 0) + (f.comp > 8 ? 6 : 0) + (f.unsure ? 20 : 0) + (f.mg < 0.07 && f.fam !== 'npc' ? 8 : 0);
    const h = C.histOf(f.o.id);
    if (h && h.trend && h.trend < 0.6) { risk += 12; f.fall = h.trend; }
    f.risk = Math.round(Math.min(100, risk));
    f.diff = {npc: 1, order: 1, craft: 2, forge: 2, livres: 2, troc: 2, fusion: 3}[f.fam] + (f.parts.length > 2 ? 1 : 0) + (f.hand > 0.4 ? 1 : 0);
    // pépite : tient sur 7 jours, remplissage rapide, et une sortie de secours ou un carnet calme
    f.gem = !f.unsure && !f.listed && f.rs !== false && f.ok >= 0.95 && f.risk <= 25 && f.comp <= 12 && f.wait <= 0.5 && f.waitS <= 1 && !f.fall && f.day >= 3e6 && !(f.trips > C.GEM_TRIPS) &&
      (f.fam === 'order' ? f.flat >= 0.6 && f.fwd >= 0.95 && f.comp <= 5 : f.fam === 'npc' ? f.comp <= 8 : (f.fam !== 'fusion' || FUSED.has(f.o.id)) && f.okI >= 0.8 && f.late >= 0.9 && f.exitNow > 0 && f.mg >= 0.1);
    f.score = f.day * Math.pow(1 - f.risk / 100, 1.4) * (1 - (f.diff - 1) * 0.08) * (f.gem ? 1.15 : 1) * (f.rs === false ? 0.3 : 1);
    f.key = f.fam + (f.r ? JSON.stringify(f.r.i) : '') + f.o.id;
    f.name = f.fam === 'fusion' ? 'Shard ' + shard(f.o.id) : C.nameOf(f.neu).replace(/%%\w+%%/g, '');
    f.tier = C.tierOf(f.neu);
    out.push(f);
  }

  // inventaires pleins par craft : ingrédients, puis produit s'il ne s'empile pas
  const tripsOf = r => (Object.entries(r.i).reduce((s, [i, q]) => s + (i === 'SKYBLOCK_COIN' ? 0 : q / C.stackOf(neu2bz[i] || i)), 0) + (C.stackOf(neu2bz[r.o] || r.o) === 1 ? r.n : 0)) / C.SLOTS;
  // 1. Fusions de shards : 2 shards par fusion spéciale. Une seule paire gardée par résultat.
  for (const r of D.fusions || []) recipe('fusion', r, {sec: 20, max: 100, req: 'Foraging XII (Galatea)'});
  // 2. Livres : 2^(5-a) livres de niveau a pour un niveau V
  for (const b of BOOKS) for (let a = 1; a < 5; a++)
    recipe('livres', {o: b + '-5', n: 1, i: {[b + '-' + a]: 2 ** (5 - a)}}, {sec: (2 ** (5 - a) - 1) * 4 + 15, add: {from: a}});
  // 3. Forge et crafts entièrement achetés et vendus au bazar
  for (const r of D.rec.recipes) {
    if (r.t === 'forge') {
      const h = r.dur / 3600 * (D.forgeMult || 1); if (h < 0.5) continue;
      if (h > 40) continue;
      const runs = h <= 2 ? 4 : h <= 6 ? 3 : h <= 24 ? Math.floor(24 / h) : 24 / h;
      recipe('forge', r, {sec: 30, max: Math.max(1, S.forge * runs), add: {durH: h, runs}});
    } else if (r.t === 'craft') recipe('craft', r, {sec: 2 + C.TRIP * tripsOf(r), add: {perCraft: tripsOf(r)}});
    else if (r.o === 'WOOD_SINGULARITY') recipe('troc', r, {sec: 150, add: {npc: r.npc}});
  }
  // 4. Orders calmes et ventes au PNJ
  for (const id in D.bz) {
    const m = mk(id); if (!m || C.eventStop([id])) continue;
    const rows = m.h.filter(x => x && x[0] && x[1]); if (rows.length < 18) continue;
    const bids = rows.map(x => x[0]), mb = med(bids), neu = bz2neu(id), npc = npcOf(neu);
    if (npc && m.inDay * 7 >= 1500) {
      const buy = Math.max(m.bid, mb) + 0.1, unit = npc - buy, bulk = 36 * C.stackOf(id);
      const Q = Math.floor(Math.min(m.getIn, capMax / buy, NPC_DAY / npc, orderCap(id), MAX_HAND_H * 60 * bulk));
      if (unit >= buy * 0.03 && unit * bulk >= 2e5 && Q >= 1) {
        const ok = part(bids, x => npc > x * 1.02);
        if (ok >= 0.9) push({fam: 'npc', neu, Q, n: 1, cost: buy, unit, mg: unit / buy, ok, okI: 1, okN: bids.length, exit: unit, exitNow: unit, parts: [{m, q: 1, neu}], coins: 0, o: m, sell: npc, npcShare: Q * npc / NPC_DAY, trips: Q / bulk, hand: Math.ceil(Q / bulk) / 60, tIn: 24 * Q / m.getIn, tOut: 0, rs: true});
      }
    }
    if (mb < 1e5) continue;
    const last = rows.slice(-8), hh = C.histOf(id), lastB = med(last.map(x => x[0]));
    const u = [[mb, med(rows.map(x => x[1]))], [lastB, med(last.map(x => x[1]))]].concat(hh ? [[hh.mb, hh.ma]] : []).map(([b, a]) => a * (1 - T) - b);
    const now = (m.ask - 0.1) * (1 - T) - m.bid - 0.1, base = Math.min(...u), unit = Math.min(base, now), cost = m.bid + 0.1;
    let flat = 0, fw = 0, fn = 0;
    for (let i = 0; i < rows.length; i++) {
      if (i && Math.abs(rows[i][0] / rows[i - 1][0] - 1) < 0.005) flat++;
      for (let j = i + 2; j <= i + 4 && j < rows.length; j++) { fn++; if (rows[j][1] * (1 - T) > rows[i][0]) fw++; }
    }
    flat /= rows.length - 1; const fwd = fw / fn, ok = part(rows, x => x[1] * (1 - T) > x[0]);
    if (unit <= 0 || now < 0.4 * base || flat < 0.5 || fwd < 0.85 || ok < 0.9 || lastB < 0.9 * mb || m.bid > mb * 1.1 || unit < 0.04 * cost || unit > 0.6 * cost) continue;
    const Q = Math.floor(Math.min(m.getIn, m.getOut, orderCap(id), capMax / cost));
    if (Q < 1) continue;
    push({fam: 'order', neu, Q, n: 1, cost, unit, mg: unit / cost, ok, okI: 0.8, okN: rows.length, exit: null, exitNow: 1, flat, fwd, maxBuy: mb * 1.03, parts: [{m, q: 1, neu}], coins: 0, o: m, sell: m.ask - 0.1, hand: 0.1, tIn: 24 * Q / m.getIn, tOut: 24 * Q / m.getOut, rs: true});
  }
  // une variante par produit et par famille, puis signalement des ingrédients partagés
  out.sort((a, b) => b.score - a.score);
  const seen = new Set(), used = {}, gems = {}, res = [];
  for (const f of out) {
    const k = f.fam + f.o.id; if (seen.has(k)) continue; seen.add(k);
    // seules les meilleures de chaque famille gardent la note
    if (f.gem && (gems[f.fam] = (gems[f.fam] || 0) + 1) > GEMS_PER_FAM) f.gem = false;
    f.clash = [...new Set(f.parts.map(p => used[p.m.id]).filter(Boolean))];
    for (const p of f.parts) used[p.m.id] = used[p.m.id] || f.name;
    res.push(f);
  }
  return res;
}

const shard = id => id.replace(/^SHARD_/, '').toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

// premier cycle complet : achat, forge puis vente
const cycleH = f => f.tIn + (f.durH ? f.durH * Math.max(1, f.runs) : 0) + f.tOut + f.hand;

const per = f => f.fam === 'fusion' ? ' par fusion' : f.n > 1 ? ' par craft de ' + f.n : ' chacun';

function card(f, i, C) {
  const {esc, fmt, nf0, pct} = C, tags = ['<span class="tag blue">' + FAM[f.fam] + '</span>', '<span class="tag">1 à 2 jours</span>'];
  if (f.gem) tags.push('<span class="tag gold">Pépite</span>');
  if (f.listed) tags.push('<span class="tag">Sur les sites</span>');
  if (f.unsure) tags.push('<span class="tag warn">Recette à vérifier</span>');
  if (f.rs === false) tags.push('<span class="tag bad">Recette bloquée</span>');
  else if (f.req && f.rs !== true || f.fam === 'fusion') tags.push('<span class="tag warn">' + esc(f.req) + ' ?</span>');
  return '<details class="flip" data-i="' + i + '"><summary>' +
    '<div class="nm"><b>' + C.icon({type: 'bz', id: f.o.id, tier: f.tier}) + esc(f.name) + '</b><div class="tags">' + tags.join('') + '</div></div>' +
    '<div class="m"><span>Profit / jour</span><strong class="pos">' + fmt(f.day) + '</strong><span>marge ' + pct(f.mg) + '</span></div>' +
    '<div class="m"><span>' + (f.fam === 'fusion' ? 'Fusions' : 'Quantité') + ' / jour</span><strong>' + nf0.format(f.Q) + '</strong><span>' + fmt(f.unit) + per(f) + '</span></div>' +
    '<div class="m"><span>Capital · durée du cycle</span><strong>' + fmt(f.cap) + '</strong><span>' + C.fmtT(cycleH(f)) + ', dont ' + C.fmtT(Math.max(f.hand, 1 / 30)) + ' de clics</span></div>' +
    '<div class="m"><span>Risque · rentable sur 7 j</span><strong class="' + C.riskCls(f.risk) + '">' + C.riskTxt(f.risk) + '</strong><span>' + Math.round(f.ok * f.okN) + ' photos sur ' + f.okN + '</span></div>' +
    '</summary><div class="body"></div></details>';
}

function explain(f, C) {
  const {esc, fmt, nf0, pct, price, fmtT} = C, st = [], dos = [], no = [];
  const nm = p => esc(/^SHARD_/.test(p.m.id) ? 'Shard ' + shard(p.m.id)  : C.nameOf(p.neu).replace(/%%\w+%%/g, '')), N = nf0.format(f.Q);
  const split = p => { const q = Math.ceil(p.q * f.Q), m = C.orderMax(p.m.id); return q > m ? ' (en ' + Math.ceil(q / m) + ' orders, ' + nf0.format(m) + ' max chacun)' : ''; };
  const buy = f.parts.map(p => '<b>' + nf0.format(Math.ceil(p.q * f.Q)) + ' × ' + nm(p) + '</b> à ' + price(p.m.bid + 0.1) + split(p)).join(' ; ');
  if (f.req) st.push('Prérequis : <b>' + esc(f.req) + '</b>' + (f.rs === true && f.fam !== 'fusion' ? ' (débloqué)' : ' (à vérifier)') + '.');
  st.push('Place en <b>buy order</b> : ' + buy + (f.coins ? ', et garde ' + fmt(f.coins * f.Q) + ' coins pour le PNJ' : '') + '. Remplissage estimé : ' + fmtT(f.tIn) + '.');
  if (f.parts.some(p => p.m.ask * LOW > p.m.bid)) dos.push('Le buy order actuel est très bas face au prix de vente : le profit est calculé avec un achat plus cher, car tu te feras sûrement surenchérir.');
  if (f.fam === 'fusion') {
    st.push('À la <b>Fusion Machine</b> (Tangleburg, Galatea), mets ' + f.parts.map(p => p.q + ' ' + nm(p)).join(' + ') + ' et choisis <b>' + esc(f.name) + '</b>. Chaque fusion donne 2 shards.');
    dos.push('Fais d\'abord <b>une seule fusion</b> et vérifie que l\'aperçu montre bien 2 shards avant d\'acheter en gros.');
  }
  if (f.fam === 'livres') { st.push('À l\'enclume, combine les livres deux par deux jusqu\'au niveau V : ' + (2 ** (5 - f.from) - 1) + ' combinaisons par livre final, sans coût en coins ni en niveaux.'); no.push('N\'essaie pas d\'aller au niveau VI : ces livres ne se combinent pas au-delà de V.'); }
  if (f.fam === 'forge') { st.push('Lance ' + C.S.forge + ' forge(s) de <b>' + fmtT(f.durH) + '</b>, ' + (f.runs < 1 ? 'soit moins d\'une fournée par jour' : f.runs > 1 ? f.runs + ' fois dans la journée' : 'une fois par jour, idéalement la nuit') + '.'); dos.push('Les flips de forge se partagent tes emplacements : prends les meilleurs, ne les additionne pas. Règle ton nombre d\'emplacements dans Réglages.'); }
  if (f.fam === 'craft' || f.fam === 'troc') st.push(f.npc ? 'Va voir <b>' + esc(f.npc) + '</b> et échange tout contre ' + N + ' × ' + esc(f.name) + '.' : 'Crafte ' + N + ' fois (' + f.n + ' item(s) par craft).');
  if (f.trips > 1) st.push('Tout ne tient pas dans ton inventaire : compte environ <b>' + nf0.format(Math.ceil(f.trips)) + ' inventaires pleins</b>, soit ' + fmtT(f.hand) + ' de manipulations.');
  if (f.fam === 'npc') {
    st.push('Vends à n\'importe quel PNJ marchand : <b>' + price(f.sell) + '</b> pièce, tout de suite et sans taxe.');
    dos.push('Limite de 500 M de ventes PNJ par jour, tous items confondus : ce flip en prend ' + pct(f.npcShare) + '.');
    no.push('Ne monte pas ton buy order au-dessus de ' + price(f.sell * 0.98) + '. Vérifie le prix PNJ en jeu : Hypixel en baisse parfois.');
  } else {
    st.push('Vends <b>' + nf0.format(f.Q * f.n) + '</b> en <b>sell offer à ' + price(f.sell) + '</b>, en petits lots. Vente estimée : ' + fmtT(f.tOut) + '.');
    if (f.fam === 'order') { dos.push('Repasse 2 ou 3 fois par jour : le meilleur prix d\'achat est resté stable ' + pct(f.flat) + ' du temps entre deux photos du bazar.'); no.push('Ne monte pas ton buy order au-dessus de <b>' + price(f.maxBuy) + '</b>. N\'achète pas en instantané.'); }
    else {
      if (f.exitNow > 0) dos.push('Pressé ? En vente instantanée tu gagnes encore ' + fmt(f.exitNow) + ' par ' + (f.fam === 'fusion' ? 'fusion' : f.n > 1 ? 'craft' : 'unité') + '.'); else no.push('Ne vends pas en instantané : perte de ' + fmt(-f.exitNow) + ' par ' + (f.fam === 'fusion' ? 'fusion' : f.n > 1 ? 'craft' : 'unité') + ' en ce moment.');
      if (f.instaBuy > 0) dos.push('Si un buy order ne part pas, l\'achat instantané des ingrédients laisse encore ' + fmt(f.instaBuy) + ' de profit.'); else no.push('N\'achète pas les ingrédients en instantané : il n\'y a plus de profit.');
    }
  }
  if (f.clash.length) no.push('Ne cumule pas à fond avec : ' + f.clash.map(esc).join(', ') + ' (même achat, donc même volume disponible).');
  if (f.unsure) no.push('Recette non confirmée par une deuxième source : regarde-la en jeu avant d\'acheter.');
  const rows = [['Coût ' + (f.fam === 'fusion' ? 'd\'une fusion' : f.n > 1 ? 'd\'un craft (' + f.n + ' items)' : 'par unité'), fmt(f.cost)], ['Profit net retenu', fmt(f.unit)], ['Profit / jour retenu', fmt(f.day)], ['Profit / jour sans concurrence', fmt(f.day / f.real)],
    ['Attente avant le premier item (achat)', fmtT(f.wait * 24)], ['Ordres au meilleur prix (achat / vente)', f.comp + ' / ' + f.compS],
    ['Volume / jour (achat le plus rare)', fmt(Math.min(...f.parts.map(p => p.m.inDay)))]];
  if (f.late != null) rows.push(['Rentable en revendant un jour plus tard', pct(f.late)]);
  if (f.fam !== 'npc') rows.push(['Attente avant la première vente', fmtT(f.waitS * 24)], ['Volume / jour (vente)', fmt(f.o.outDay)]);
  if (f.exit != null && f.fam !== 'npc') rows.push(['Vente instantanée rentable', Math.round(f.okI * f.okN) + ' photos sur ' + f.okN]);
  const why = ['Le profit par jour est un rythme de croisière : le premier cycle, achat puis vente, prend plutôt un à deux jours et peut immobiliser jusqu\'à deux fois le capital affiché.', f.real < 1 ? 'Profit réduit de ' + pct(1 - f.real) + ' pour tenir compte des autres joueurs qui repassent devant tes orders, avec 3 passages par jour. Avec un seul passage, compte plutôt la moitié.' : 'Pas de réduction pour la concurrence : ' + (f.fam === 'forge' ? 'c\'est le nombre d\'emplacements de forge qui limite.' : 'le PNJ achète toujours au même prix.'), 'Quantité limitée à 5 à 10 % du volume quotidien réel, selon le nombre d\'ordres en face.', 'Profit retenu : le plus bas entre la médiane des 7 derniers jours, maintenant et une revente un jour plus tard.', 'Risque ' + f.risk + ' / 100, difficulté ' + f.diff + ' / 5.'];
  if (f.gem) why.push('Pépite : rentable presque tout le temps sur 7 jours, remplissage rapide' + (f.fam === 'order' ? ' et carnet calme.' : f.fam === 'npc' ? ' et vente garantie.' : ' et sortie de secours en vente instantanée.'));
  if (f.fall) why.push('Le volume a chuté cette semaine : reste sur de petites quantités.');
  const ul = (t, c, L) => L.length ? '<h4>' + t + '</h4><ul class="' + c + '">' + L.map(s => '<li>' + s + '</li>').join('') + '</ul>' : '';
  return '<div><h4>Comment faire</h4><ol>' + st.map(s => '<li>' + s + '</li>').join('') + '</ol>' + ul('À faire', 'do', dos) + ul('À éviter', 'dont', no) +
    '</div><div><h4>Chiffres</h4><table>' + rows.map(r => '<tr><td>' + r[0] + '</td><td class="n">' + r[1] + '</td></tr>').join('') + '</table>' + ul('Pourquoi ce score', 'why', why) +
    '<p class="links note">Historique des prix : <a href="https://sky.coflnet.com/item/' + encodeURIComponent(f.o.id) + '" target="_blank" rel="noopener">voir sur Coflnet</a></p></div>';
}
return {compute, card, explain, BOOKS, FUSED};
})();
