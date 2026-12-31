{
'use strict';
/* ====================== Réglages ====================== */
const API = 'https://api.hypixel.net/v2';
const WORKER = 'https://skyblock-profil.fromentib-tom.workers.dev'; // adresse du Cloudflare Worker (profil par pseudo), réglable aussi dans la page
const DEF = {v:2, capital:1e9, share:100, minGain:2e6, flipper:0, buyMode:'order', forge:2, derpy:'auto', refresh:60, ah:true,
  name:'', key:'', worker:'', reqOn:{}, reqOff:{}, mode:'actif', tab:'all', sort:'score', hideCrowded:false, hideLocked:false, hideRisky:false};
let S = {...DEF};
try {
  const old = JSON.parse(localStorage.getItem('sbf.settings') || '{}');
  // réglages d'avant : le capital de départ (150 M, 25 % par flip) cachait tous les crafts chers
  if (!old.v) { old.v = 2; old.capital = Math.max(old.capital || 0, DEF.capital); old.share = DEF.share; }
  S = {...DEF, ...old};
} catch (e) {}
const save = () => { try { localStorage.setItem('sbf.settings', JSON.stringify(S)); } catch (e) {} };
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };

/* ====================== Utilitaires ====================== */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const nf1 = new Intl.NumberFormat('fr-FR', {maximumFractionDigits: 1});
const nf0 = new Intl.NumberFormat('fr-FR', {maximumFractionDigits: 0});
function fmt(n) {
  if (n == null || !isFinite(n)) return '–';
  const a = Math.abs(n);
  if (a >= 1e9) return nf1.format(n / 1e9) + ' B';
  if (a >= 1e6) return nf1.format(n / 1e6) + ' M';
  if (a >= 1e4) return nf1.format(n / 1e3) + ' k';
  if (a >= 100) return nf0.format(n);
  return nf1.format(n);
}
const price = n => nf1.format(n);
function fmtT(h) {
  if (!isFinite(h)) return 'très long';
  const m = Math.round(h * 3600) / 60;
  if (m < 1) return '< 1 min';
  if (m < 60) return Math.round(m) + ' min';
  if (h < 48) { const t = Math.round(m), H = Math.floor(t / 60), M = t % 60; return H + ' h' + (M ? ' ' + String(M).padStart(2, '0') : ''); }
  return nf1.format(h / 24) + ' j';
}
const pct = x => nf1.format(x * 100) + ' %';
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const median = a => { const b = a.filter(x => x > 0).sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 0; };
const roman = n => ['', 'I','II','III','IV','V','VI','VII','VIII','IX','X'][n] || String(n);
async function getJSON(url, opt) {
  const r = await fetch(url, opt);
  if (!r.ok) { let m = ''; try { m = (await r.json()).error || ''; } catch (e) {} throw new Error(m || (url + ' : HTTP ' + r.status)); }
  return r.json();
}

/* ====================== État ====================== */
const D = {bz:null, bzLive:false, bzTime:0, items:{}, rec:null, hist:null, mayor:null, derpy:false,
  ah:null, ahTime:0, ahLoading:false, coll:null, unlocked:null, profileName:''};
const track = {};           // suivi des undercuts pendant la session : id -> {b,a,ch,t0}
let FLIPS = [], DAY = [], OTHER = [], shown = 40;
const withMode = (m, fn) => { const o = S.mode; S.mode = m; try { return fn(); } finally { S.mode = o; } };
const dayCtx = () => ({D, S, flows, fillPlan, eventStop, T: tax(), neu2bz, bz2neu, npcOf, nameOf, tierOf, histOf, reqState, orderMax, stackOf, SLOTS, TRIP, GEM_TRIPS, esc, fmt, nf0, pct, price, fmtT, icon, riskCls, riskTxt});

/* ====================== Identifiants ====================== */
const bz2neu = id => { const m = id.match(/^ENCHANTMENT_(.+)_(\d+)$/); return m ? m[1] + '-' + m[2] : id.replace(':', '-'); };
let neu2bz = {};
const BOOK_NAME = {REITERATE: 'DUPLEX'}; // l'ID interne n'est pas toujours le nom affiché en jeu
const title = s => s.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
const PET_TIER = ['commun', 'peu commun', 'rare', 'épique', 'légendaire', 'mythique'], PET_RARITY = ['COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY', 'MYTHIC'];
const isPet = neu => !!D.rec && /^\[Lvl/.test(D.rec.names[neu] || '');
function nameOf(neu) {
  const m = neu.match(/^(.+)-(\d+)$/);
  const bzid = neu2bz[neu];
  if (bzid && bzid.startsWith('ENCHANTMENT_') && m) {
    const ult = m[1].startsWith('ULTIMATE_');
    const base = ult ? m[1].slice(9) : m[1];
    return 'Livre ' + title(BOOK_NAME[base] || base) + ' ' + roman(+m[2]) + (ult ? ' (ultime)' : '');
  }
  if (isPet(neu)) return D.rec.names[neu].replace(/^\[Lvl [^\]]*\] /, '') + ' ' + PET_TIER[m[2]] + ' (pet)';
  const it = D.items[bzid || neu] || D.items[neu.replace('-', ':')];
  return (it && it.name && it.name.replace(/§./g, '')) || (D.rec && D.rec.names[neu]) || title(neu);
}
const tierOf = neu => isPet(neu) ? PET_RARITY[neu.split('-').pop()] : (D.items[neu2bz[neu] || neu] || {}).tier || 'COMMON';
const npcOf = neu => (D.items[neu2bz[neu] || neu] || {}).npc_sell_price || 0;

/* ====================== Chargement ====================== */
async function loadStatic() {
  const [rec, hist] = await Promise.all([
    getJSON('data/recipes.json'),
    getJSON('data/history.json').catch(() => null)
  ]);
  D.rec = rec; D.hist = hist;
  D.med = await getJSON('data/med7.json').catch(() => null);
  D.ahSales = await getJSON('data/ah.json').catch(() => null);
  D.flow = await getJSON('data/flow.json').catch(() => null);
  D.ahLow = await getJSON('data/ah_low.json').catch(() => null);
  D.fusions = await getJSON('data/fusions.json').catch(() => []);
  try {
    const it = await getJSON(API + '/resources/skyblock/items');
    for (const x of it.items) D.items[x.id] = x;
  } catch (e) {
    try { const it = await getJSON('data/snap/items.json'); for (const x of it.items) D.items[x.id] = x; } catch (e2) {}
  }
  await loadMayor();
}

/* --- Maire : rechargé régulièrement, il change pendant que la page reste ouverte --- */
async function loadMayor() {
  try { D.mayor = await getJSON(API + '/resources/skyblock/election'); }
  catch (e) { if (!D.mayor) D.mayor = await getJSON('data/snap/election.json').catch(() => null); }
  const names = [], perks = [], m = D.mayor && D.mayor.mayor;
  if (m) { names.push(m.name); if (m.minister) names.push(m.minister.name); }
  D.mayorName = m ? m.name + (m.minister ? ' (ministre : ' + m.minister.name + ')' : '') : 'inconnu';
  if (m) { for (const p of m.perks || []) perks.push(p.name); if (m.minister && m.minister.perk) perks.push(m.minister.perk.name); }
  D.perks = perks;
  D.derpy = names.some(n => /derpy/i.test(n)) || hasPerk(/quad taxes/i);
  D.taxMult = hasPerk(/fundraising/i) ? 2 : 1;
  D.spree = hasPerk(/shopping spree/i);
  D.forgeMult = hasPerk(/molten forge/i) ? 0.75 : 1;
}
const hasPerk = re => (D.perks || []).some(n => re.test(n));

/* --- PNJ qui ne sont là que pour un maire, un événement ou une saison --- */
// Calendrier SkyBlock : 1 jour = 20 min, 31 jours par mois, 12 mois par an (mois 0 = début du printemps).
function sbDate(t = Date.now()) {
  const s = Math.floor(t / 1000) - 1560275700;
  return {year: Math.floor(s / 446400) + 1, month: Math.floor(s % 446400 / 37200), day: Math.floor(s % 37200 / 1200) + 1};
}
const realMonth = t => new Date(t).getUTCMonth() + 1;
// Chaque condition reçoit une date : un flip doit pouvoir se faire maintenant ET jusqu'à la fin de son rythme.
const inMonth = (t, m, a, b) => { const d = sbDate(t); return d.month === m && d.day >= a && d.day <= b; };
const cycleYear = n => t => sbDate(t).year % 12 === n;
// Le maire change le 27 Late Spring : après cette date, seuls comptent les atouts du candidat en tête du vote.
const mayorEnd = () => {
  const seen = (D.mayor && D.mayor.lastUpdated) || Date.now(); // les atouts connus valent jusqu'à l'élection qui suit leur lecture
  const end = (1560275700 + (sbDate(seen).year - 1) * 446400 + 2 * 37200 + 26 * 1200) * 1000;
  return end > seen ? end : end + 446400e3;
};
function perkAt(re, t) {
  if (t < mayorEnd()) return hasPerk(re);
  const c = (D.mayor && D.mayor.current && D.mayor.current.candidates) || [];
  const lead = c.slice().sort((x, y) => (y.votes || 0) - (x.votes || 0))[0];
  return !!lead && (lead.perks || []).some(p => re.test(p.name));
}
const perk = re => t => perkAt(re, t);
const EV = {
  FISH: {ok: t => perkAt(/fishing festival/i, t) && sbDate(t).day <= 3 || perkAt(/extra event/i, t) && inMonth(t, 5, 22, 24), when: 'pendant le Fishing Festival (Marina)'},
  DIANA: {ok: perk(/mythological ritual/i), when: 'pendant le Mythological Ritual (Diana)'},
  FIESTA: {ok: perk(/mining fiesta/i), when: 'pendant la Mining Fiesta (Cole)'},
  STONKS: {ok: perk(/stock exchange/i), when: 'quand Diaz est maire ou ministre avec l\'atout Stock Exchange'},
  SPOOKY: {ok: t => inMonth(t, 7, 29, 31), when: 'pendant le Spooky Festival (29 au 31 Autumn)'},
  GSPOOK: {ok: t => realMonth(t) === 10, when: 'pendant le Great Spook, en octobre'},
  WORKSHOP: {ok: t => realMonth(t) === 12 || sbDate(t).month === 11, when: 'quand Jerry\'s Workshop est ouvert (décembre, ou fin d\'hiver SkyBlock)'},
  JERRY: {ok: t => inMonth(t, 11, 24, 26), when: 'pendant la Season of Jerry (24 au 26 Late Winter)'},
  PARTY: {ok: t => perkAt(/a time for giving/i, t) && (realMonth(t) === 12 || sbDate(t).month === 11), when: 'avec l\'atout A Time for Giving (Foxy)'},
  FEAST: {ok: t => { const m = sbDate(t).month; return m >= 6 && m <= 8 || perkAt(/grand feast/i, t); }, when: 'pendant le Harvest Feast (automne SkyBlock)'},
  GRANDF: {ok: perk(/grand feast/i), when: 'pendant le Grand Feast (Finnegan)'},
  CARNIVAL: {ok: perk(/chivalrous carnival/i), when: 'pendant le carnaval de Foxy'},
  SEAL: {ok: cycleYear(6), when: 'pendant l\'année du Phoque'},
  WITCH: {ok: cycleYear(8), when: 'pendant l\'année de la Sorcière'},
  PIG: {ok: cycleYear(0), when: 'pendant l\'année du Cochon'},
  MJERRY: {ok: t => t < mayorEnd() && /^jerry/i.test(D.mayorName || ''), when: 'quand Jerry est maire'},
  LUCK: {ok: () => false, when: 'seulement s\'il apparaît au hasard dans un donjon'}
};
const NPC_GATE = {
  LIZ_NPC: EV.STONKS, DOUG_NPC: EV.CARNIVAL,
  FEAR_MONGERER_NPC: {ok: t => { const d = sbDate(t); return d.month === 7 && d.day >= 26 || d.month === 8 && d.day <= 3; }, when: 'autour du Spooky Festival (fin d\'automne SkyBlock)'},
  ORINGO_NPC: {ok: t => { const d = sbDate(t); return (d.month === 3 || d.month === 9) && d.day <= 3; }, when: 'pendant le Traveling Zoo'},
  BAKER_NPC: {ok: t => inMonth(t, 11, 29, 31), when: 'pendant le Nouvel An SkyBlock'},
  FEAST_BAKER_SCOTT_NPC: EV.GRANDF, LUKAS_THE_AQUARIST_NPC: EV.SEAL, AGNES_NPC: EV.WITCH, PIG_SHOP_NPC: EV.PIG,
  TYASHOI_ALCHEMIST_NPC: EV.GSPOOK, VARGUL_NPC: EV.GSPOOK,
  TOMIOKA_NPC: EV.LUCK, TRINITY_NPC: EV.LUCK, WINONA_NPC: EV.LUCK, DUNCAN_NPC: EV.LUCK
};
const NPC_REQ = {ULYN_NPC: 'faction Mage', MAGE_EMISSARY_NPC: 'faction Mage', AN_NPC: 'faction Barbare', BARBARIAN_EMISSARY_NPC: 'faction Barbare', FANN_NPC: 'Taming 10', BARTENDER_NPC: 'Slayer niveau 8 ou 9 du boss concerné'};
const ITEM_GATE = {FIESTA_FLASK: EV.FIESTA, 'ATTRIBUTE_SHARD_FIESTA_FORTUNE-1': EV.FIESTA};
const npcGate = r => r.t !== 'npc' ? null : ITEM_GATE[r.o] || NPC_GATE[r.npcid] || (r.isl === 'winter' ? EV.WORKSHOP : null);
// Produits du bazar qui ne rentrent en jeu que pendant un événement : hors événement, il ne reste que les stocks des joueurs.
const EVENT_ITEMS = {};
for (const [ev, ids] of Object.entries({
  FISH: 'SHARK_FIN ENCHANTED_SHARK_FIN GREAT_WHITE_SHARK_TOOTH GREAT_WHITE_TOOTH_MEAL NURSE_SHARK_TOOTH BLUE_SHARK_TOOTH TIGER_SHARK_TOOTH SHARK_BAIT SHARK_WATER_ORB',
  DIANA: 'GRIFFIN_FEATHER BRAIDED_GRIFFIN_FEATHER MYTHOS_FRAGMENT DAEDALUS_STICK BRAIN_FOOD SHARD_MINOS_HUNTER SHARD_CRETAN_BULL SHARD_HARPY SHARD_MINOTAUR SHARD_SPHINX SHARD_KING_MINOS ENCHANTMENT_ULTIMATE_CHIMERA_1 ANCIENT_CLAW ENCHANTED_ANCIENT_CLAW FATEFUL_STINGER',
  FIESTA: 'GLOSSY_GEMSTONE REFINED_MINERAL',
  STONKS: 'GOLDEN_FRAGMENT FRESHLY_MINTED_COINS GOLDEN_BOUNTY AVARICIOUS_CHALICE STOCK_OF_STONKS',
  SPOOKY: 'SPOOKY_SHARD ECTOPLASM BAT_FIREWORK HORSEMAN_CANDLE GREEN_CANDY PURPLE_CANDY PUMPKIN_GUTS WEREWOLF_SKIN',
  GSPOOK: 'DARK_CANDY EXPIRED_PUMPKIN BLACK_WOOLEN_YARN SLEEPY_HOLLOW',
  WORKSHOP: 'GLACIAL_FRAGMENT BLUE_ICE_HUNK ICE_HUNK WALNUT SHARD_SNOWFIN WHITE_GIFT GREEN_GIFT RED_GIFT SALT_CUBE RUSTY_ANCHOR TERRY_SNOWGLOBE FROZEN_BAUBLE WINTER_FRAGMENT WINTER_WATER_ORB ICE_BAIT',
  JERRY: 'VOLCANIC_ROCK', PARTY: 'PARTY_GIFT', FEAST: 'FEAST_FLASK FEAST_BURGER CELESTIAL_MASON_JAR', GRANDF: 'ENCHANTMENT_FEAST_1',
  SEAL: 'BOUNCY_BEACH_BALL GIANT_BOUNCY_BEACH_BALL ENCHANTMENT_TIDAL_1 GENERATOR_UPGRADE_STONE_FISHING_12 GENERATOR_UPGRADE_STONE_CLAY_12 SMALL_SEAL_PLUSHIE MEDIUM_SEAL_PLUSHIE LARGE_SEAL_PLUSHIE GIANT_SEAL_PLUSHIE',
  WITCH: 'SMALL_WITCH_CAULDRON MEDIUM_WITCH_CAULDRON LARGE_WITCH_CAULDRON GIANT_WITCH_CAULDRON',
  PIG: 'THE_ART_OF_WAR SMALL_PIG_EAR MEDIUM_PIG_EAR LARGE_PIG_EAR GIANT_PIG_EAR',
  MJERRY: 'JERRY_BOX_GREEN JERRY_BOX_BLUE JERRY_BOX_PURPLE JERRY_BOX_GOLDEN JERRY_STONE'
})) for (const id of ids.split(' ')) EVENT_ITEMS[id] = EV[ev];
const gateOpen = g => !g || g.ok(Date.now()) && g.ok(Date.now() + horizon() * 36e5);
const eventStop = ids => ids.some(id => !gateOpen(EVENT_ITEMS[id]));

async function loadBazaar() {
  let bz, live = true;
  try { bz = await getJSON(API + '/skyblock/bazaar'); }
  catch (e) { bz = await getJSON('data/snap/bazaar.json'); live = false; }
  D.bz = bz.products; D.bzLive = live; D.bzTime = bz.lastUpdated || Date.now();
  neu2bz = {};
  for (const id in D.bz) neu2bz[bz2neu(id)] = id;
  const now = Date.now();
  for (const id in D.bz) {
    const p = D.bz[id], b = p.sell_summary[0]?.pricePerUnit || 0, a = p.buy_summary[0]?.pricePerUnit || 0;
    const t = track[id];
    if (!t) track[id] = {b, a, ch: 0, t0: now};
    else { if (b !== t.b) t.ch++; if (a !== t.a) t.ch++; t.b = b; t.a = a; }
  }
}

/* --- Hôtel des ventes : plus bas BIN par nom --- */
const cleanName = s => String(s || '').replace(/§./g, '').replace(/[✪➊➋➌➍➎✦⚚◆]/g, '').replace(/\s+/g, ' ').trim();
const petKey = (name, tier) => name.replace(/^\[Lvl [^\]]*\] /, '') + '|' + tier;
// items des recettes absents du bazar ; D.vague : noms portés par plusieurs items différents (15 Inferno Minion Fuel), que le nom seul ne départage pas
function ahItems() {
  const ids = new Set(), names = {};
  for (const r of D.rec.recipes) for (const i of [r.o, ...Object.keys(r.i)]) if (!neu2bz[i] && !i.startsWith('SKYBLOCK_')) ids.add(i);
  for (const i of ids) (names[nameOf(i)] || (names[nameOf(i)] = new Set())).add(i.replace(/^STARRED_/, ''));
  D.vague = new Set(Object.keys(names).filter(n => names[n].size > 1));
  return ids;
}
// BIN d'un item : ceux lus en direct, sinon les exemplaires neufs relevés par le site (la version étoilée partage le nom de l'autre)
function ahOf(neu) {
  if (!S.ah) return null;
  const x = D.ahLow && D.ahLow.b[neu], live = D.ah && !neu.startsWith('STARRED_') && D.ah[neu];
  if (live) return live;
  if (x && (!D.ah || neu.startsWith('STARRED_') || D.vague && D.vague.has(nameOf(neu)))) return {p: x[0][0], p2: x[0][1] ?? Infinity, n: x[1], site: true};
  return null;
}
async function loadAH() {
  if (D.ahLoading) return;
  D.ahLoading = true;
  // nom affiché -> item ; pour un pet, nom et rareté
  const byName = {};
  for (const neu of ahItems()) if (!D.vague.has(nameOf(neu))) byName[isPet(neu) ? petKey(D.rec.names[neu], tierOf(neu)) : nameOf(neu)] = neu.replace(/^STARRED_/, '');
  const low = {};
  const add = (name, a) => {
    const e = low[name] || (low[name] = {p: Infinity, p2: Infinity, n: 0, tier: a.tier});
    e.n++;
    if (a.starting_bid < e.p) { e.p2 = e.p; e.p = a.starting_bid; e.tier = a.tier; }
    else if (a.starting_bid < e.p2) e.p2 = a.starting_bid;
  };
  const eat = page => {
    for (const a of page.auctions) {
      if (!a.bin || a.claimed) continue;
      const n = cleanName(a.item_name);
      const neu = n.startsWith('[Lvl') ? byName[petKey(n, a.tier)] : byName[n] || byName[n.slice(n.indexOf(' ') + 1)];
      if (neu) add(neu, a);
    }
  };
  $('ahProgress').hidden = false;
  try {
    const first = await getJSON(API + '/skyblock/auctions?page=0');
    eat(first);
    const total = first.totalPages || 1; let done = 1;
    const prog = () => { $('ahBar').style.width = (done / total * 100) + '%'; $('ahText').textContent = 'Hôtel des ventes : page ' + done + ' / ' + total; };
    prog();
    const queue = []; for (let i = 1; i < total; i++) queue.push(i);
    const worker = async () => { while (queue.length) { const i = queue.shift(); try { eat(await getJSON(API + '/skyblock/auctions?page=' + i)); } catch (e) {} done++; prog(); } };
    await Promise.all(Array.from({length: 6}, worker));
    D.ah = low; D.ahTime = Date.now();
    $('ahText').textContent = 'Hôtel des ventes chargé : ' + nf0.format(Object.keys(low).length) + ' items suivis';
  } catch (e) {
    $('ahText').textContent = 'Hôtel des ventes injoignable (' + e.message + '). Les crafts vendus à l\'AH sont masqués.';
  }
  D.ahLoading = false;
  setTimeout(() => { if (D.ah) $('ahProgress').hidden = true; }, 4000);
  compute(); render();
}

/* --- Ventes AH mesurées par le site (data/ah.json : {m: minutes observées, s: {nom: [ventes, prix médian]}}), complétées par celles vues ici --- */
/* --- Ventes AH observées (auctions_ended, 60 dernières secondes) --- */
let SALES = lsGet('sbf.ahsales', {o: 0, last: 0, s: {}});
async function pollEnded() {
  try {
    const r = await getJSON(API + '/skyblock/auctions_ended');
    const now = Date.now();
    SALES.o += SALES.last && now - SALES.last < 150000 ? (now - SALES.last) : 60000;
    SALES.last = now;
    for (const a of r.auctions) {
      if (!a.bin) continue;
      // le nom n'est pas fourni : on l'extrait du NBT compressé
      const n = await nbtName(a.item_bytes).catch(() => null);
      if (!n || n.startsWith('[Lvl')) continue;
      const arr = SALES.s[n] || (SALES.s[n] = []);
      if (!arr.some(x => x[0] === a.timestamp)) arr.push([a.timestamp, a.price]);
    }
    const cut = now - 7 * 864e5;
    for (const n in SALES.s) { SALES.s[n] = SALES.s[n].filter(x => x[0] > cut).slice(-40); if (!SALES.s[n].length) delete SALES.s[n]; }
    SALES.o = Math.min(SALES.o, 7 * 864e5);
    lsSet('sbf.ahsales', SALES);
  } catch (e) {}
}
async function nbtName(b64) {
  const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  const ds = new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip')));
  const buf = new Uint8Array(await ds.arrayBuffer());
  // cherche la chaîne "Name" dans le compound display et lit la valeur
  const key = [0x08, 0x00, 0x04, 0x4e, 0x61, 0x6d, 0x65];
  for (let i = 0; i < buf.length - 9; i++) {
    let ok = true;
    for (let j = 0; j < key.length; j++) if (buf[i + j] !== key[j]) { ok = false; break; }
    if (ok) { const L = (buf[i + 7] << 8) | buf[i + 8]; return cleanName(new TextDecoder().decode(buf.slice(i + 9, i + 9 + L))); }
  }
  return null;
}
/* Ventes d'un item. Un exemplaire enchanté ou étoilé se vend plus cher et plus vite que celui qui sort de la table de craft :
   parmi les ventes du même nom, seule compte la part d'exemplaires neufs (c, relevés par identifiant). */
function ahSalesOf(neu) {
  const site = D.ahSales || {m: 0, s: {}}, [cn, , cmed] = site.c && site.c[neu] || [0, 0, 0], hNew = (site.mc || 0) / 60;
  // peu d'observation : on part de 0,5 vente par heure pendant une demi-heure, puis les ventes vues prennent le dessus
  const rate = (n, h) => (n + 0.25) / (h + 0.5);
  if (neu.startsWith('STARRED_') || isPet(neu) || D.vague && D.vague.has(nameOf(neu))) return hNew ? {rate: rate(cn, hNew), n: cn, own: cn, obsH: hNew, med: cmed, fresh: true} : null;
  const name = nameOf(neu), [sn, smed] = site.s[name] || [0, 0], obsH = SALES.o / 36e5 + site.m / 60;
  if (obsH < 0.25) return null;
  const mine = SALES.s[name] || [], n = mine.filter(x => x[0] > Date.now() - SALES.o).length + sn, all = rate(n, obsH);
  // part de neufs parmi les ventes attendues pendant le relevé par identifiant ; 1 tant qu'il n'a rien pu montrer
  const part = Math.min(1, (cn + 0.7) / (all * hNew + 0.7));
  // prix médian des neufs, sinon de la source qui a vu le plus de ventes
  return {rate: all * part, n: Math.round(n * part), own: cn, obsH, med: cn >= 3 ? cmed : sn >= mine.length ? smed : median(mine.map(x => x[1])), fresh: hNew > 0};
}

/* --- Profil --- */
async function loadProfile() {
  const msg = $('profileMsg');
  const wk = (S.worker || WORKER).replace(/\/+$/, '');
  if (!S.name) { msg.textContent = 'Renseigne ton pseudo.'; return; }
  if (!wk && !S.key) { msg.textContent = 'Il faut soit l\'adresse du serveur profil, soit une clé API.'; return; }
  msg.textContent = 'Recherche…';
  try {
    if (wk) {
      let uuid = '';
      try { uuid = (await getJSON('https://playerdb.co/api/player/minecraft/' + encodeURIComponent(S.name))).data.player.raw_id; } catch (e) {}
      const w = await getJSON(wk + '/profile?name=' + encodeURIComponent(S.name) + (uuid ? '&uuid=' + uuid : ''));
      const prof = w.profiles.find(p => p.selected) || w.profiles[0];
      if (!prof) throw new Error('aucun profil Skyblock');
      D.hotmXp = prof.hotm_xp ?? null;
      return applyProfile(prof.cute_name, new Set(prof.unlocked), msg);
    }
    const pdb = await getJSON('https://playerdb.co/api/player/minecraft/' + encodeURIComponent(S.name));
    const uuid = pdb.data.player.raw_id;
    let pr;
    try { pr = await getJSON(API + '/skyblock/profiles?uuid=' + uuid, {headers: {'API-Key': S.key}}); }
    catch (e) { pr = await getJSON(API + '/skyblock/profiles?uuid=' + uuid + '&key=' + encodeURIComponent(S.key)); }
    if (!pr.success || !pr.profiles) throw new Error(pr.cause || 'aucun profil');
    const prof = pr.profiles.find(p => p.selected) || pr.profiles[0];
    const tiers = new Set();
    for (const m of Object.values(prof.members)) for (const t of (m.player_data?.unlocked_coll_tiers || [])) tiers.add(t);
    return applyProfile(prof.cute_name, tiers, msg);
  } catch (e) {
    msg.textContent = 'Échec : ' + e.message + (wk ? '.' : '. Vérifie la clé (les clés de développement expirent vite).');
  }
}
async function applyProfile(cute, tiers, msg) {
  try {
    // API des collections coupée en jeu : liste vide, tout passerait pour bloqué
    if (!tiers.size) throw new Error('collections masquées dans les réglages API du jeu');
    D.unlocked = tiers;
    if (!D.coll) D.coll = await getJSON(API + '/resources/skyblock/collections');
    D.profileName = cute;
    // pré-remplit les prérequis de collection
    let on = 0, off = 0;
    for (const req of allReqs()) {
      const st = collStatus(req);
      if (st === true) { S.reqOn[req] = 1; delete S.reqOff[req]; on++; }
      else if (st === false) { S.reqOff[req] = 1; delete S.reqOn[req]; off++; }
    }
    save();
    msg.textContent = 'Profil ' + cute + ' lié : ' + on + ' prérequis débloqués, ' + off + ' bloqués.';
    renderReqs(); compute(); render();
  } catch (e) { msg.textContent = 'Échec : ' + e.message; }
}
const HOTM_XP = [0, 3e3, 12e3, 37e3, 97e3, 197e3, 347e3, 557e3, 847e3, 1247e3]; // expérience cumulée par niveau
function collStatus(req) {
  if (!D.unlocked || !D.coll) return null;
  req = req.replace(/^Requires /, '');
  if (req.includes('&')) { const st = req.split('&').map(x => collStatus(x.trim())); return st.includes(false) ? false : st.every(x => x === true) ? true : null; }
  const hm = req.match(/^HotM (\d+)$/);
  if (hm) return D.hotmXp == null ? null : D.hotmXp >= HOTM_XP[+hm[1] - 1];
  const m = req.match(/^(.+) ([IVXL]+)$/);
  if (!m) return null;
  const r = {I:1,V:5,X:10,L:50};
  let n = 0; const s = m[2];
  for (let i = 0; i < s.length; i++) { const v = r[s[i]], w = r[s[i + 1]] || 0; n += v < w ? -v : v; }
  for (const cat of Object.values(D.coll.collections || {})) for (const [id, c] of Object.entries(cat.items || {}))
    if (c.name.toLowerCase() === m[1].toLowerCase()) return D.unlocked.has(id + '_' + n);
  return null;
}
const reqState = req => !req ? true : S.reqOn[req] ? true : S.reqOff[req] ? false : null;
// Foraging XII : accès à la machine de fusion, absent du fichier des recettes
function allReqs() { return [...new Set(D.rec.recipes.map(r => r.req).filter(Boolean).concat('Foraging XII'))].sort(); }

/* ====================== Calculs ====================== */
const tax = () => (0.0125 - 0.00125 * S.flipper) * (D.taxMult || 1);
// Quantité max d'un seul buy order : 71 680, ou 256 pour un item qui ne s'empile pas (livres enchantés)
const ORDER_MAX = 71680, ORDER_MAX_UNSTACK = 256, NPC_SELL_DAY = 500e6;
const orderMax = id => id.startsWith('ENCHANTMENT_') || (D.items[id] || {}).unstackable ? ORDER_MAX_UNSTACK : ORDER_MAX;
const GEAR = /^(HELMET|CHESTPLATE|LEGGINGS|BOOTS|SWORD|BOW|AXE|PICKAXE|HOE|SPADE|WAND|FISHING_ROD|ACCESSORY|NECKLACE|CLOAK|BELT|GLOVES|BRACELET)$/;
// place dans l'inventaire : 35 cases, piles de 64, de 16 (perles, œufs, boules de neige) ou d'un seul item (livres, équipement, gemmes Flawless)
const SLOTS = 35, TRIP = 25; // secondes par inventaire plein : récupérer l'achat, crafter, déposer (estimation)
const stackOf = id => {
  const it = D.items[id] || {};
  if (id.startsWith('ENCHANTMENT_') || it.unstackable || GEAR.test(it.category || '') || /^(FLAWLESS|PERFECT)_.*_GEM$/.test(id)) return 1;
  return /^(ENDER_PEARL|EGG|SNOW_BALL)$/.test(it.material || '') || /(^|_)ENDER_PEARL$|^(SUPER_|ENCHANTED_)?EGG$|^SNOW_BALL$/.test(id) ? 16 : 64;
};
// un cycle doit rapporter assez pour valoir les clics, selon le capital réglé ; seuil plus haut pour une pépite
// petit gain et pépite, en coins par cycle ; une pépite rapporte toujours au moins le gain minimum réglé
const minCyc = () => 1e6, gemCyc = () => Math.max(S.minGain, {actif: 2e6, nuit: 10e6, long: 20e6}[S.mode]);
const LIM_COMP = {actif: 20, nuit: 8, long: 8};
// ordres concurrents au plus pour une pépite. Mesuré : sans effet sur un order replacé toutes les 10 min, deux fois plus lent s'il est laissé seul
const gemComp = () => LIM_COMP[S.mode];
const GEM_TRIPS = 15; // une pépite ne demande pas plus d'inventaires pleins que ça
const MAX_HAND = {actif: 0.5, nuit: 1, long: 1}; // heures de clics au plus par cycle
const MIN_CYC = 5e4, MIN_PH = 50e3, MAX_RISK = 70; // en dessous de ce profit/h ou au-dessus de ce risque, le flip n'est pas affiché
// durée max d'un cycle complet (achat, fabrication et vente) selon le rythme choisi, en heures
const HORIZON = {actif: 1, nuit: 10, long: 48}, HORIZON_TXT = {actif: 'actif (1 h)', nuit: 'nuit (10 h)', long: 'long (1 à 2 jours)'};
if (!HORIZON[S.mode]) S.mode = 'actif';
const horizon = () => HORIZON[S.mode];
/* Débit hebdomadaire sans les pics : un événement ou un seul gros joueur peut faire la moitié du volume de la semaine
   en quelques heures. Une hausse de plus de 10 % du volume entre deux photos, 5 fois la variation habituelle, n'est pas comptée. */
const BURST = {of: null, c: {}};
function burst(id) {
  if (BURST.of !== D.hist) { BURST.of = D.hist; BURST.c = {}; }
  if (id in BURST.c) return BURST.c[id];
  const rows = ((D.hist && D.hist.p[id]) || []).filter(Boolean);
  const one = k => {
    if (rows.length < 12) return 0;
    const d = rows.slice(1).map((x, i) => x[k] - rows[i][k]), typ = median(d.map(Math.abs)), last = rows[rows.length - 1][k];
    return d.filter(x => x > 0.1 * last && x > 5 * typ).reduce((t, x) => t + x, 0);
  };
  return BURST.c[id] = [one(2), one(3)];
}
function flows(id) {
  const q = D.bz[id].quick_status, [b, s] = burst(id);
  return {buyW: Math.max(q.buyMovingWeek - b, q.buyMovingWeek * 0.05), sellW: Math.max(q.sellMovingWeek - s, q.sellMovingWeek * 0.05)};
}
function book(id) {
  const p = D.bz[id]; if (!p) return null;
  const w = flows(id), ss = p.sell_summary, bs = p.buy_summary;
  const bid = ss[0]?.pricePerUnit || 0, ask = bs[0]?.pricePerUnit || 0;
  // ordres qui se battent pour la première place : à 0,5 % du meilleur prix (au moins un cran de 0,1)
  const near = (arr, top, key) => arr.filter(o => Math.abs(o.pricePerUnit - top) <= Math.max(top * 0.005, 0.11)).reduce((s, o) => s + o[key], 0);
  const h = histOf(id);
  const t = track[id], mins = t ? (Date.now() - t.t0) / 6e4 : 0;
  return {id, bid, ask, sellH: w.sellW / 168, buyH: w.buyW / 168, compB: near(ss, bid, 'orders'), compS: near(bs, ask, 'orders'), volB: near(ss, bid, 'amount'), volS: near(bs, ask, 'amount'), planB: fillPlan(id, false), planS: fillPlan(id, true),
    topAskAmt: bs[0]?.amount || 0, ask2: bs[1]?.pricePerUnit || 0, topBidAmt: ss[0]?.amount || 0, bid2: ss[1]?.pricePerUnit || 0,
    ss, bs, h, uc: mins >= 3 ? t.ch / mins : null, mins};
}
function histOf(id) {
  const md = D.med && D.med.p[id];
  if (md) return {mb: md[0], ma: md[1], lo: md[2], hi: md[3], cv: md[4], n: md[5], trend: md[6], src: 'Coflnet, 7 j'};
  const row = D.hist && D.hist.p[id];
  if (!row) return null;
  const pts = row.filter(Boolean);
  if (pts.length < 3) return null;
  const bids = pts.map(x => x[0]), asks = pts.map(x => x[1]);
  const mb = median(bids), ma = median(asks);
  const mean = bids.reduce((s, x) => s + x, 0) / bids.length;
  const cv = mean ? Math.sqrt(bids.reduce((s, x) => s + (x - mean) ** 2, 0) / bids.length) / mean : 0;
  return {mb, ma, cv, n: pts.length, src: 'photos du site', days: (D.hist.t[D.hist.t.length - 1] - D.hist.t[0]) / 86400};
}
/* --- Remplissage d'un order ---
   Vitesse mesurée item par item (data/flow.json, scripts/fills.py) : le carnet est enregistré toutes les 20 s et on y rejoue un order placé
   0,1 devant le meilleur. Les quantités mieux placées passent avant, les ordres des concurrents sont donc déjà comptés.
   Un délai est une liste de contraintes [attente avant le premier item en h, débit en items/h] ; remplir Q items prend le max de attente + Q / débit. */
const FILL = {
  prior: [[0.45, 0.35], [0.35, 0.28]], // part du flux obtenue par un item moyen : [achat, vente] order replacé toutes les 10 min, puis order laissé
  k: 0.5,     // heures de mesure que vaut cette moyenne
  safe: 0.75, // marge : rejoué sur des séances non vues, deux orders sur trois finissent alors dans le temps annoncé
  late: 0.7   // la part obtenue reste stable de 30 min à 2 h ; au-delà ce n'est pas mesuré, marge par prudence
};
function fillPlan(id, sell) {
  const away = S.mode === 'actif' ? 0 : 1, flow = (sell ? D.bz[id].quick_status.buyMovingWeek : D.bz[id].quick_status.sellMovingWeek) / 168;
  if (!(flow > 0)) return [[Infinity, 1]]; // sans aucune vente instantanée, un order ne se remplit jamais
  const m = D.flow && D.flow.p[id] || [0, 0, 0, 0, 0, 0, 0], o = sell ? 4 : 1;
  const rate = (m[o + away] + FILL.k * FILL.prior[away][sell ? 1 : 0] * flow) / (m[0] + FILL.k) * FILL.safe * (away ? FILL.late : 1);
  // jamais mesuré : peu d'échanges, on suppose un passage par item échangé, au plus un toutes les 2 min
  const wait = m[0] ? (m[0] + 0.25) / (m[o + 2] + 1) : Math.max(1 / flow, 1 / 30);
  return [[wait, rate]];
}
const fillT = (plan, q) => plan.reduce((t, [w, r]) => Math.max(t, w + q / r), 0);
const fillQ = (plan, h) => plan.reduce((q, [w, r]) => Math.min(q, (h - w) * r), Infinity);
// plus grande quantité, jusqu'à hi, dont le cycle complet tient en h heures (cycle : croissant avec la quantité)
function maxQ(cycle, hi, h) {
  let lo = 0; hi = Math.floor(hi);
  if (hi >= 1 && cycle(hi) <= h) return hi;
  while (hi - lo > 1) { const m = Math.floor((lo + hi) / 2); if (cycle(m) <= h) lo = m; else hi = m; }
  return lo;
}
// fourchette annoncée : la moitié du temps réel des orders rejoués tombe dedans (voir scripts/fills.py)
const SPAN = [0.35, 1.4];
const spanT = t => S.mode === 'actif' ? 'le plus souvent entre ' + fmtT(t * SPAN[0]) + ' et ' + fmtT(t * SPAN[1]) : 'mais environ un order laissé seul sur cinq se fait dépasser et ne bouge plus : replace-le à chaque passage';
const howMeasured = id => { const m = D.flow && D.flow.p[id]; return m ? 'vitesse mesurée sur le vrai carnet' : 'vitesse estimée, cet item s\'échange trop peu pour être mesuré'; };
const planWait = plan => plan.reduce((t, [w]) => Math.max(t, w), 0);

/* Creux : buy orders tombés plus de 25 % sous leur bas habituel alors que la vente tient. Les autres remontent leurs ordres
   (hausse médiane de 40 % à la photo suivante sur l'historique du site) : on compte ce coût-là, pas le prix du creux. */
const holeP = b => b.h && b.h.lo && b.bid < b.h.lo * 0.75 && b.ask > b.h.ma * 0.95 ? Math.min(b.h.lo, b.bid * 1.4) : 0;

/* --- Analyse de risque commune d'un carnet --- */
function bookRisks(b, side) {
  const R = []; let risk = 0;
  if (b.h) {
    const devB = b.h.mb ? b.bid / b.h.mb - 1 : 0, devA = b.h.ma ? b.ask / b.h.ma - 1 : 0;
    if (devB > 0.3) { risk += 30; R.push(['bad', 'Buy orders ' + pct(devB) + ' au-dessus de la médiane 7 j : possible manipulation (prix gonflé pour piéger les flippers).']); }
    else if (devB < -0.25 && !holeP(b)) R.push(['gain', 'Prix d\'achat ' + pct(-devB) + ' sous la médiane 7 j : bon point d\'entrée si ce n\'est pas un effondrement durable.']);
    if (side !== 'buy' && devA > 0.4) { risk += 25; R.push(['bad', 'Sell offers ' + pct(devA) + ' au-dessus de la médiane 7 j : le prix de revente risque de retomber avant que tu vendes.']); }
    if (side !== 'buy' && devA < -0.3) { risk += 15; R.push(['warn', 'Prix de vente ' + pct(-devA) + ' sous la médiane 7 j : marché en baisse ou vente massive en cours.']); }
    if (b.h.trend && b.h.trend < 0.6) { risk += 15; R.push(['warn', 'Le volume échangé a chuté de ' + pct(1 - b.h.trend) + ' sur la semaine : la demande se tarit.']); }
    if (b.h.trend && b.h.trend > 3) { risk += 10; R.push(['warn', 'Volume multiplié par ' + nf1.format(b.h.trend) + ' cette semaine (mise à jour, événement ou maire) : les prix peuvent encore bouger fort.']); }
    if (b.h.cv > 0.25) { risk += 15; R.push(['warn', 'Prix volatils (variation ' + pct(b.h.cv) + ' sur 7 j).']); }
  } else R.push(['warn', 'Pas encore assez d\'historique 7 jours pour cet item : risque de manipulation non vérifiable.']);
  if (side !== 'buy' && b.ask2 && b.ask2 > b.ask * 1.25 && b.topAskAmt < b.buyH * 0.5) {
    risk += 15; R.push(['warn', 'Faux spread : le meilleur sell offer n\'a que ' + nf0.format(b.topAskAmt) + ' items, le suivant est à ' + price(b.ask2) + '.']);
  }
  if (side !== 'buy' && b.bid && b.ask > b.bid * 2) { risk += 30; R.push(['bad', 'Écart achat/vente énorme (x' + nf1.format(b.ask / b.bid) + ') : très peu d\'acheteurs paient vraiment le prix affiché, la vente peut ne jamais se faire.']); }
  else if (side !== 'buy' && b.bid && b.ask > b.bid * 1.5) { risk += 15; R.push(['warn', 'Écart achat/vente large (x' + nf1.format(b.ask / b.bid) + ') : le prix de vente affiché est optimiste.']); }
  if (side !== 'buy' && b.topAskAmt > b.buyH * 168 && b.buyH > 0) { risk += 10; R.push(['warn', 'Un mur de ' + nf0.format(b.topAskAmt) + ' items est en vente au meilleur prix (plus d\'une semaine d\'achats) : son vendeur te recoupera.']); }
  if (b.uc != null && b.uc > 1) { risk += 10; R.push(['warn', 'Guerre d\'undercut : ' + nf1.format(b.uc) + ' changements de prix par minute observés.']); }
  return {risk, R};
}

const holeTxt = b => 'Buy orders tombés à ' + price(b.bid) + ', bien sous leur bas habituel (' + price(b.h.lo) + ') : ils devraient vite remonter, le profit est donc calculé avec un achat à ' + price(holeP(b)) + '.';
function queueRisk(R, w, side, name) {
  if (w > horizon() * 0.25) R.push(['warn', (name ? name + ' : p' : 'P') + 'eu d\'échanges ' + (side === 'achat' ? 'à l\'achat' : 'à la vente') + ' : environ ' + fmtT(w) + ' avant de voir arriver le premier item.']);
}

/* --- 1. Flips d'orders au bazar --- */
/* --- Pourquoi un item n'est pas dans la liste : la raison de l'essai allé le plus loin, écrite seulement si on cherche l'item --- */
let WHY = {};
const note = (neu, step, text) => { if (!WHY[neu] || WHY[neu].step < step) WHY[neu] = {step, text}; };

function bazaarFlips(out) {
  const T = tax(), H = horizon(), cap = S.capital * S.share / 100;
  for (const id in D.bz) {
    const b = book(id);
    const neu = bz2neu(id), dur = fmtT(H);
    if (!b || !b.bid || !b.ask) { note(neu, 1, () => 'aucun prix au bazar en ce moment, il manque des acheteurs ou des vendeurs.'); continue; }
    if (b.ask - b.bid < 0.3) { note(neu, 2, () => 'écart trop petit au bazar : achat ' + price(b.bid) + ', vente ' + price(b.ask) + '.'); continue; }
    if (eventStop([id])) { note(neu, 6, () => 'item d\'événement, disponible seulement ' + EVENT_ITEMS[id].when + '.'); continue; }
    // buy orders effondrés : le prix remonte avant que l'order se remplisse
    if (b.h && b.h.mb && b.bid < 0.3 * b.h.mb) { note(neu, 3, () => 'buy orders effondrés à ' + price(b.bid) + ' contre ' + price(b.h.mb) + ' d\'habitude : ton order serait vite dépassé.'); continue; }
    // vente gonflée (manipulation) : comptée à la médiane 7 j
    const inflS = !!(b.h && b.h.hi && b.ask > b.h.hi * 1.05);
    const hole = holeP(b), buyP = hole || b.bid + 0.1;
    const sellP = inflS ? Math.max(b.h.ma, buyP + 0.2) : b.ask - 0.1;
    const unitNow = sellP * (1 - T) - buyP;
    // Les autres joueurs resserrent vite un écart plus large que d'habitude : on compte 3/4 de l'écart médian sur 7 j et 1/4 de
    // l'actuel. Rejoué sur les photos du site, le profit obtenu fait alors 0,98 (actif) et 1,03 (nuit) fois le profit affiché.
    const typ = b.h && b.h.mb && !hole && !inflS ? Math.max(0, b.h.ma * (1 - T) / b.h.mb - 1) * buyP : unitNow;
    const unit = 0.25 * unitNow + 0.75 * Math.min(unitNow, typ);
    if (unit <= 0) { note(neu, 2, () => 'l\'écart au bazar ne couvre pas la taxe : achat ' + price(buyP) + ', vente ' + price(sellP) + '.'); continue; }
    if (b.sellH <= 0 || b.buyH <= 0) { note(neu, 2, () => 'aucun échange au bazar cette semaine.'); continue; }
    const pB = b.planB;
    const pS = inflS ? b.planS.map(([w, v]) => [w, v * 0.5]) : b.planS;
    // quantité dont l'achat puis la vente tiennent ensemble dans l'horizon 
    const Q = maxQ(q => fillT(pB, q) + fillT(pS, q), Math.min(orderMax(id), cap / buyP, fillQ(pB, H), fillQ(pS, H)), H);
    if (Q < 1) { note(neu, 4, () => 'rentable au bazar (' + fmt(unit) + ' par item), mais même un seul ne s\'achète et ne se revend pas en ' + dur + '.'); continue; }
    const tB = fillT(pB, Q), tS = fillT(pS, Q);
    const cyc = Q * unit, ph = cyc / Math.max(tB + tS, 1 / 6);
    const mg = unit / buyP;
    const {risk: r0, R} = bookRisks(b, 'both');
    let risk = r0;
    if (b.buyH * 168 < 5000) { risk += 15; R.push(['warn', 'Faible volume : ' + nf0.format(b.buyH * 168) + ' achats instantanés par semaine.']); }
    if (mg > 1) { risk += 25; R.push(['bad', 'Marge de ' + pct(mg) + ' sur un flip d\'orders : quasi toujours un marché mort ou manipulé.']); }
    if (Q * buyP > 0.5 * S.capital) { risk += 10; R.push(['warn', 'Immobilise une grosse partie de ton capital.']); }
    const npc = npcOf(bz2neu(id));
    if (npc && npc >= buyP * 0.9) R.push(['gain', 'Plancher PNJ : le PNJ rachète ' + price(npc) + ' pièce, ta perte max est limitée.']);
    queueRisk(R, planWait(pB), 'achat'); queueRisk(R, planWait(pS), 'vente');
    let diff = 1;
    if (b.compB + b.compS >= 8 || (b.uc != null && b.uc > 1)) diff++;
    if (tB + tS > H * 1.5) diff++;
    if (mg < 0.03) diff++;
    if (risk >= 40) diff++;
    if (hole) { risk += 15; R.push(['warn', holeTxt(b)]); }
    if (unit < unitNow * 0.9) R.push(['warn', 'Écart plus large que d\'habitude (' + fmt(unitNow) + ' par item en ce moment) : il va se resserrer, le profit retenu est ' + fmt(unit) + '.']);
    if (inflS) R.push(['warn', 'Sell offers gonflés à ' + price(b.ask) + ' (au-dessus du haut habituel ' + price(b.h.hi) + ') : le profit est compté sur la médiane, ' + price(b.h.ma) + '.']);
    const trips = id.startsWith('ESSENCE_') ? 0 : Q / stackOf(id) / SLOTS; // les essences ne passent pas par l'inventaire
    out.push(mk({type: 'bz', trips, id, neu, tCycle: tB + tS, Q, buyP, sellP, hole, inflS, unit, unitNow, tB, tS, cyc, ph, mg, cap: Q * buyP, risk, R, diff, b, wait: Math.max(planWait(pB), planWait(pS))}));
  }
}

// achat instantané : sell offers affichés, du moins cher au plus cher ; prix total pour q items (Infinity si le carnet n'en a pas assez)
const depthOf = b => b.bs.reduce((t, o) => t + o.amount, 0);
function walk(b, q) {
  let left = q, tot = 0;
  for (const o of b.bs) { const n = Math.min(left, o.amount); tot += n * o.pricePerUnit; left -= n; if (left <= 1e-9) return tot; }
  return Infinity;
}
// prix du dernier item pris en achetant q items d'un coup
function lastPrice(b, q) { let left = q; for (const o of b.bs) { left -= o.amount; if (left <= 1e-9) return o.pricePerUnit; } return Infinity; }

// prix payé en buy order pour q items : celui du moment si l'order se remplit vite, la médiane 7 j s'il attend une heure ou plus
const paidAt = (a, q) => a.how === 'order' ? a.at + (a.u - a.at) * Math.min(1, fillT(a.plan, q)) : a.u;

/* --- Coût d'acquisition d'un ingrédient (récursif) --- */
// now : ingrédients pris en achat instantané ; les autres passent par un buy order
function acquire(neu, depth, seen, now) {
  if (seen.has(neu)) return null; // un item ne peut pas servir à se fabriquer lui-même (bloc puis lingot)
  if (neu === 'SKYBLOCK_COIN') return {u: 1, how: 'coins', rate: Infinity, plan: []};
  const bzid = neu2bz[neu];
  if (bzid) {
    const b = book(bzid);
    if (b && b.bid && b.ask) {
      if (S.buyMode === 'insta' || now && now.has(neu)) return {u: b.ask, how: 'insta', id: bzid, rate: Infinity, plan: [], b};
      // payé au moins la médiane 7 j : un prix plus bas que d'habitude remonte avant que toute la quantité soit remplie
      const at = b.bid + 0.1, u = Math.max(at, (b.h && b.h.mb) || 0);
      return {u, at, low: u > at * 1.02, how: 'order', id: bzid, rate: b.planB[0][1], plan: b.planB, b};
    }
  }
  // hors bazar : le moins cher entre l'acheter à l'AH et le fabriquer (table de craft, ou forge si elle tient dans le rythme)
  const ah = ahOf(neu);
  // compté au 2e BIN : le moins cher est souvent déjà parti
  let best = ah && isFinite(ah.p) ? {u: isFinite(ah.p2) ? ah.p2 : ah.p, how: 'ah', rate: 20, plan: [], ah, fw: 0, fl: 0} : null;
  if (depth > 0) for (const r of RBY[neu] || []) {
    if (r.t !== 'craft' && r.t !== 'forge' || seen.has(r.o) || reqState(r.req) === false) continue;
    const h = r.t === 'forge' ? forgeH(r) : 0;
    if (h > horizon()) continue;
    const sub = recipeCost(r, depth - 1, new Set([...seen, neu]), now);
    if (sub && sub.fl + h <= horizon() && (!best || sub.u < best.u)) best = {u: sub.u, how: 'craft', r, parts: sub.parts, rate: sub.rate, plan: sub.plan, fw: sub.fw + h / r.n, fl: sub.fl + h};
  }
  return best;
}
function recipeCost(r, depth, seen, now) {
  // fw : heures de forge par item pour les pièces intermédiaires ; fl : la plus longue suite de forges
  let tot = 0, rate = Infinity, fw = 0, fl = 0; const parts = [], plan = [];
  for (const [i, q] of Object.entries(r.i)) {
    const a = acquire(i, depth, seen, now);
    if (!a) return null;
    fw += (a.fw || 0) * q / r.n; fl = Math.max(fl, a.fl || 0);
    tot += a.u * q; rate = Math.min(rate, a.rate / q * r.n);
    for (const [w, v] of a.plan) plan.push([w, v / q * r.n]);
    parts.push({id: i, q, a});
  }
  return {u: tot / r.n, rate, plan, parts, fw, fl};
}
let RBY = {};

/* --- Nombre max de crafts sans dépasser un buy order (ou les BIN en vente) par ingrédient --- */
function maxCrafts(parts) {
  const need = {}, lim = {};
  const walk = (ps, k) => {
    for (const p of ps) {
      const a = p.a, q = p.q * k;
      if (a.how === 'craft') walk(a.parts, q / a.r.n);
      else if (a.how !== 'coins') { need[p.id] = (need[p.id] || 0) + q; lim[p.id] = a.how === 'ah' ? a.ah.n : a.how === 'insta' ? Math.min(orderMax(a.id), depthOf(a.b)) : orderMax(a.id); }
    }
  };
  walk(parts, 1);
  return Math.min(...Object.keys(need).map(i => Math.floor(lim[i] / need[i] + 1e-9)));
}

// cases d'inventaire occupées par craft, crafts intermédiaires compris
const handled = parts => parts.reduce((t, p) => t + (p.a.how === 'coins' ? 0 : p.q / stackOf(neu2bz[p.id] || p.id) + (p.a.how === 'craft' ? handled(p.a.parts) * p.q / p.a.r.n : 0)), 0);
// matières à acheter pour k crafts, crafts intermédiaires dépliés ; et ces crafts, du premier au dernier
function rawParts(parts, k, buy = [], crafts = []) {
  for (const p of parts) {
    const q = p.q * k;
    if (p.a.how === 'craft') { rawParts(p.a.parts, q / p.a.r.n, buy, crafts); crafts.push([p.id, q, p.a.r]); continue; }
    const same = buy.find(x => x.id === p.id);
    if (same) same.q += q; else buy.push({id: p.id, q, a: p.a});
  }
  return {buy, crafts};
}

const AH_SHARE = 0.3; // part des ventes AH que tu peux espérer face aux autres vendeurs (hypothèse)
/* --- Valeur de vente d'un produit --- */
function saleOptions(neu) {
  const T = tax(), opts = [];
  const bzid = neu2bz[neu];
  if (bzid) {
    const b = book(bzid);
    if (b && b.ask) {
      // jamais plus que la médiane 7 j : un prix plus haut que d'habitude retombe avant que tout soit vendu
      const top = b.ask - 0.1, g = b.h && b.h.ma ? Math.min(top, b.h.ma) : top, infl = g < top * 0.98;
      // plus de 5 fois le prix des buy orders : personne n'achète vraiment à ce prix
      if (!b.bid || g <= b.bid * 5) opts.push({how: 'offer', gross: g, net: g * (1 - T), plan: b.planS, b, infl});
    }
    if (b && b.bid) {
      // vente instantanée : seulement les buy orders à 3 % du meilleur, au prix moyen qu'ils paient vraiment
      const L = b.ss.filter(o => o.pricePerUnit >= b.bid * 0.97), max = L.reduce((t, o) => t + o.amount, 0);
      const avg = L.reduce((t, o) => t + o.amount * o.pricePerUnit, 0) / max, g = b.h && b.h.mb ? Math.min(avg, b.h.mb) : avg;
      opts.push({how: 'insta', gross: g, net: g * (1 - T), plan: [], b, max, avg});
    }
  }
  const ah = ahOf(neu);
  if (ah && isFinite(ah.p)) {
    const sales = ahSalesOf(neu);
    // au plus le prix médian des ventes réelles : un BIN affiché plus cher ne part pas forcément
    const sure = sales && sales.n >= 3 && sales.med;
    // au moins 2 ventes par heure : le BIN le moins cher part avant le tien, tu te places sous le suivant
    const under = (sure && sales.rate >= 2 && isFinite(ah.p2) ? ah.p2 : ah.p) - 1;
    const p = sure ? Math.min(under, sales.med) : under, list = p >= 1e8 ? 0.025 : p >= 1e7 ? 0.02 : 0.01;
    const derpy = S.derpy === 'on' || (S.derpy === 'auto' && D.derpy);
    const claimRate = p > 1e6 ? 0.01 * (derpy ? 4 : 1) : 0;
    const claim = Math.min(p * claimRate, Math.max(0, p - 1e6));
    opts.push({how: 'ah', gross: p, net: p - p * list - claim, list, claim, derpy, plan: [[0, (sales ? Math.max(sales.rate, 0.05) : 0.5) * AH_SHARE]], ah, sales});
  }
  const npc = npcOf(neu);
  if (npc) opts.push({how: 'npc', gross: npc, net: npc, plan: []});
  return opts;
}

const DEPTH = 4; // crafts en chaîne au plus (un drill : 4 niveaux de pièces)
/* --- Meilleure façon de faire une recette ---
   Pour chaque ingrédient (buy order ou achat instantané) et chaque sortie (sell offer, vente instantanée, AH, PNJ), la quantité
   qui rapporte le plus dans l'horizon. Chaque item de plus doit garder 4 % de marge ; à défaut, 2 %. */
function bestRoute(r, seen, opts, limits) {
  const H = horizon(), cap = S.capital * S.share / 100, base = recipeCost(r, DEPTH, seen);
  if (!base || !base.u) return null;
  const ids = S.buyMode === 'insta' ? [] : rawParts(base.parts, 1).buy.filter(x => x.a.how === 'order').map(x => x.id);
  const picks = [null];
  if (ids.length <= 4) for (let m = 1; m < 1 << ids.length; m++) picks.push(new Set(ids.filter((_, i) => m >> i & 1)));
  else picks.push(new Set(ids), ...ids.map(i => new Set([i])));
  const top = Math.max(...opts.map(o => Math.max(o.net, o.how === 'insta' ? o.avg : 0)));
  const V = [];
  for (const now of picks) {
    const c = now ? recipeCost(r, DEPTH, seen, now) : base;
    if (!c) continue;
    const need = rawParts(c.parts, 1 / r.n).buy, order = need.some(x => x.a.plan.length);
    const cost = q => need.reduce((t, x) => t + (x.a.how === 'insta' ? walk(x.a.b, x.q * q) : paidAt(x.a, x.q * q) * x.q * q), 0);
    const low = cost(1); // le moins cher possible : un seul item
    if (!(low * 1.02 < top)) continue;
    for (const o of opts) {
      // tout en instantané : la vente se fait au prix affiché, pas plus tard
      const p = o.how === 'insta' && !order ? {...o, gross: o.avg, net: o.avg * (1 - tax())} : o;
      if (p.net <= low * 1.02) continue;
      const {times, max} = limits(c, p);
      const hi = maxQ(q => { const t = times(q); return t.tHand > MAX_HAND[S.mode] || cost(q) > cap ? Infinity : t.tCycle; }, max, H);
      if (hi < 1) continue;
      // item lent ou très disputé : cette voie doit rapporter deux fois plus pour être préférée
      const hard = orderComp(c.parts) > gemComp() || p.how === 'offer' && p.b.compS > gemComp() || Math.max(planWait(c.plan), planWait(p.plan)) > H * 0.25;
      V.push({c, p, times, cost, hi, max, k: hard ? 0.5 : 1});
    }
  }
  for (const m of [0.04, 0.02]) {
    let best = null;
    for (const v of V) {
      const gain = q => q * v.p.net - v.cost(q) * (1 + m);
      // gain concave : le prix d'achat ne fait que monter avec la quantité
      let lo = 1, hi = v.hi;
      while (lo < hi) { const x = Math.floor((lo + hi) / 2); if (gain(x + 1) > gain(x)) lo = x + 1; else hi = x; }
      const g = gain(lo) * v.k;
      if (g > 0 && (!best || g > best.g)) best = {...v, Q: lo, g};
    }
    if (best) return best;
  }
  return null;
}

const forgeH = r => (r.dur || 0) / 3600 * (D.forgeMult || 1);

/* --- 2. Crafts, forge, PNJ et enclume --- */
function noteRoute(r, opts, H) {
  const c = recipeCost(r, DEPTH, new Set([r.o]));
  if (!c) return note(r.o, 1, () => 'un ingrédient n\'a pas de prix en ce moment (ni bazar, ni Hôtel des ventes).');
  const need = rawParts(c.parts, 1 / r.n).buy, cost = need.reduce((t, x) => t + (x.a.at || x.a.u) * x.q, 0), net = Math.max(...opts.map(o => o.net)), dur = fmtT(H);
  const nums = () => 'coûte ' + fmt(cost) + ' et se revend ' + fmt(net) + ' après taxes';
  if (net <= cost * 1.02) note(r.o, 3, () => nums() + (net > cost ? ' : moins de 2 % de marge.' : ' : perte de ' + fmt(cost - net) + ' par item.'));
  else note(r.o, 5, () => nums() + ', mais même un seul demande plus de ' + dur + ' ou plus que ta part de capital par flip.');
}

function craftFlips(out) {
  const H = horizon(), cap = S.capital * S.share / 100;
  const recs = D.rec.recipes.slice();
  // fusion de livres à l'enclume : 2 x niveau N -> niveau N+1
  for (const neu in neu2bz) {
    const m = neu.match(/^(.+)-(\d+)$/); if (!m || !neu2bz[neu].startsWith('ENCHANTMENT_')) continue;
    const lvl = +m[2], name = m[1], max = name.startsWith('ULTIMATE_') ? 5 : D.rec.anvil[name];
    if (max && lvl < max && neu2bz[name + '-' + (lvl + 1)]) recs.push({t: 'anvil', o: name + '-' + (lvl + 1), n: 1, i: {[neu]: 2}});
  }
  // plusieurs niveaux d'un coup (16 livres I pour un livre V) et fusions de shards : mêmes listes que le rythme long
  for (const b of PEPITES.BOOKS) for (let a = 1; a < 4; a++) recs.push({t: 'anvil', o: b + '-5', n: 1, i: {[b + '-' + a]: 2 ** (5 - a)}});
  for (const r of D.fusions || []) recs.push({...r, req: 'Foraging XII'});
  // item du bazar racheté plus cher par un PNJ : aucun craft
  for (const neu in neu2bz) if (npcOf(neu)) recs.push({t: 'direct', o: neu, n: 1, i: {[neu]: 1}});
  for (const r of recs) {
    if (r.t === 'npc' && !Object.keys(r.i).includes('SKYBLOCK_COIN') && !Object.keys(r.i).every(i => neu2bz[i] || ahOf(i))) continue;
    if (r.t === 'npc' && (r.isl === 'rift' || /BINGO/.test(r.npcid || ''))) continue;
    const gate = npcGate(r);
    if (!gateOpen(gate)) { note(r.o, 6, () => (r.npc || 'le PNJ') + ' ne le vend que ' + gate.when + '.'); continue; } // PNJ absent maintenant ou avant la fin du flip
    const ev = [r.o, ...Object.keys(r.i)].map(i => neu2bz[i] || i).find(i => eventStop([i]));
    if (ev) { note(r.o, 6, () => 'dépend d\'un événement : ' + nameOf(bz2neu(ev)) + ' ne s\'obtient que ' + EVENT_ITEMS[ev].when + '.'); continue; }
    let opts = saleOptions(r.o);
    if (r.t === 'direct') opts = opts.filter(o => o.how === 'npc');
    if (!opts.length) { if (r.t !== 'direct') note(r.o, 1, () => D.vague && D.vague.has(nameOf(r.o)) ? 'plusieurs items différents portent ce nom à l\'Hôtel des ventes, le prix n\'est pas fiable.' : D.ah ? 'aucun exemplaire en vente au bazar ni à l\'Hôtel des ventes en ce moment, donc pas de prix fiable.' : S.ah ? D.ahLoading ? 'prix de l\'Hôtel des ventes en cours de chargement, attends quelques secondes.' : 'Hôtel des ventes injoignable : réessaie avec le bouton Actualiser.' : 'l\'Hôtel des ventes est désactivé dans tes réglages.'); continue; }
    const coinOnly = r.t === 'npc' && Object.keys(r.i).length === 1 && r.i.SKYBLOCK_COIN != null;
    const npcCap = coinOnly && neu2bz[r.o] ? 640 * (D.spree ? 10 : 1) : Infinity;
    // une forge plus longue que l'horizon n'a pas sa place dans ce rythme
    // Kat ne s'occupe que d'un pet à la fois
    const wait = r.t === 'forge' || r.t === 'kat', slots = r.t === 'kat' ? 1 : S.forge, durH = r.t === 'kat' ? r.dur / 3600 : forgeH(r), batches = wait ? Math.floor(H / Math.max(durH, 1e-3)) : 0, stackOut = stackOf(neu2bz[r.o] || r.o);
    const limits = (c, patient) => {
      const flow = Math.min(fillQ(c.plan, H), fillQ(patient.plan, H), wait ? slots * r.n * batches : Infinity);
      const free = Math.min(cap / Math.min(c.u, c.parts.reduce((t, x) => t + (x.a.at || x.a.u) * x.q, 0) / r.n), flow, patient.how === 'ah' ? 14 : patient.how === 'npc' ? NPC_SELL_DAY / patient.gross : patient.how === 'insta' ? patient.max : Infinity, npcCap);
      const slotsIn = handled(c.parts);
      // une revente au PNJ ne vaut pas plus d'inventaires pleins qu'une pépite
      const buyCap = Math.min(maxCrafts(c.parts) * r.n, r.t === 'direct' ? Math.floor(GEM_TRIPS * SLOTS / slotsIn) : Infinity);
      // temps de manipulation : crafts, combinaisons à l'enclume, achats PNJ, mises en vente AH
      const times = q => {
        const nCr = Math.ceil(q / r.n);
        const tIn = c.plan.length ? fillT(c.plan, q) : 0.05, tOut = patient.plan.length ? fillT(patient.plan, q) : 0.02;
        // pièces intermédiaires d'abord, réparties sur les emplacements, puis l'item
        const tF = Math.max(c.fl, q * c.fw / S.forge) + (wait ? Math.ceil(q / r.n / slots) * durH : 0);
        // l'inventaire limite chaque voyage : achats à récupérer, puis produit à vendre s'il ne s'empile pas
        const trips = (nCr * slotsIn + (stackOut === 1 && r.t !== 'direct' ? q : 0)) / SLOTS;
        const tHand = (trips * TRIP + (r.t === 'craft' ? nCr * 2 : r.t === 'anvil' ? q * 5 * (Object.values(r.i)[0] - 1) : r.t === 'fusion' ? nCr * 20 : r.t === 'npc' ? Math.ceil(q / 64) * 3 : 0)) / 3600 + (patient.how === 'ah' ? q * 15 / 3600 : 0);
        return {tIn, tF, tHand, tOut, trips, tCycle: tIn + tF + tHand + tOut};
      };
      return {times, free, buyCap, max: Math.min(free, buyCap)};
    };
    const best = bestRoute(r, r.t === 'direct' ? new Set() : new Set([r.o]), opts, limits);
    if (!best) { if (r.t !== 'direct') noteRoute(r, opts, H); continue; }
    const {c, p: patient, Q} = best, {free, buyCap} = limits(c, patient), cost = best.cost(Q) / Q;
    // détour inutile : fabriquer des blocs quand le même item se fabrique directement avec la matière de base
    if (c.parts.some(p => p.a.how === 'craft' && p.a.parts.length === 1 && (RBY[r.o] || []).some(x => x.t === r.t && x.i[p.a.parts[0].id]))) continue;
    const unit = patient.net - cost, mg = unit / cost;
    // le PNJ paie plus de 6 fois le prix du bazar : prix affiché mort, personne ne vend à ce niveau
    if (r.t === 'direct' && mg > 5) continue;
    // plus de 4 fois le coût à l'AH sans 3 ventes de neufs : annonce fantaisiste, personne ne paie ce prix
    if (patient.how === 'ah' && mg > 3 && !(patient.sales && patient.sales.fresh && patient.sales.own >= 3)) { note(r.o, 5, () => 'affiché à ' + fmt(patient.gross) + ' à l\'Hôtel des ventes pour ' + fmt(cost) + ' de matières, mais aucune vente ne confirme ce prix.'); continue; }
    const insta = opts.find(o => o.how === 'insta');
    const now = rawParts(c.parts, 1).buy.filter(x => x.a.how === 'insta');
    const {tIn, tF, tHand, tOut, trips, tCycle} = best.times(Q);
    const cyc = Q * unit;
    // achat, fabrication et vente s'enchaînent
    // un carnet vidé en instantané ne se recharge pas tout de suite : un seul passage compté par heure
    const ph = cyc / Math.max(tCycle, now.length || patient.how === 'insta' ? 1 : 1 / 6);
    // la forge (ou Kat) tourne sans toi : pour le score, l'attente ne compte qu'à 25 %
    const phScore = tF ? cyc / Math.max(tIn + tOut + tHand + tF * 0.25, 1 / 6) : ph;
    const perSlotDay = wait ? unit * r.n / Math.max(durH, 1e-3) * 24 : 0;
    // risques
    let risk = 0; const R = [];
    if (patient.b) { const br = bookRisks(patient.b, patient.how === 'insta' ? 'buy' : 'sell'); risk += br.risk; R.push(...br.R); }
    queueRisk(R, planWait(patient.plan), 'vente');
    for (const p of c.parts) if (p.a.b) {
      queueRisk(R, planWait(p.a.plan), 'achat', nameOf(p.id));
      const h = p.a.b.h;
      if (p.a.low && fillT(p.a.plan, p.q * Q / r.n) > 0.25) R.push(['warn', nameOf(p.id) + ' est moins cher que d\'habitude (' + price(p.a.b.bid) + ', médiane 7 j ' + price(h.mb) + ') : le coût compté se rapproche de la médiane, car le prix remonte souvent avant que l\'order soit rempli.']);
      if (h && h.mb && p.a.b.bid > h.mb * 1.3) { risk += 15; R.push(['warn', nameOf(p.id) + ' coûte ' + pct(p.a.b.bid / h.mb - 1) + ' de plus que sa médiane 7 j.']); }
      if (h && h.trend && h.trend < 0.6) { risk += 10; R.push(['warn', nameOf(p.id) + ' : volume en baisse de ' + pct(1 - h.trend) + ' sur la semaine, l\'order se remplira plus lentement.']); }
      if (p.a.how === 'order' && p.a.rate < (p.q / r.n) * 2) { risk += 10; R.push(['warn', nameOf(p.id) + ' se remplit lentement (' + fmt(p.a.b.sellH) + ' ventes instantanées / h).']); }
    }
    if (now.length && !c.plan.length && (patient.how === 'insta' || patient.how === 'npc')) R.push(['warn', 'Occasion immédiate : elle peut disparaître en quelques minutes. Actualise les prix juste avant d\'acheter.']);
    if (patient.infl) R.push(['warn', 'Prix de vente plus haut que d\'habitude (' + price(patient.b.ask) + ') : le calcul retient la médiane 7 j, ' + price(patient.gross) + '.']);
    if (patient.how === 'ah') {
      const a = patient.ah;
      if (a.n <= 2) { risk += 20; R.push(['warn', 'Seulement ' + a.n + ' BIN en vente : marché étroit, prix peu fiable.']); }
      if (isFinite(a.p2) && a.p2 > a.p * 1.15) R.push(['gain', 'Le 2e BIN est ' + pct(a.p2 / a.p - 1) + ' plus cher : tu peux lister un peu au-dessus du plus bas.']);
      if (a.n > 40) { risk += 10; R.push(['warn', nf0.format(a.n) + ' BIN en concurrence : undercut fréquent.']); }
      if (!patient.sales) { risk += 15; R.push(['warn', 'Ventes AH pas encore mesurées (laisse la page ouverte : elle compte les ventes terminées chaque minute).']); }
      else if (patient.sales.rate < 0.2) { risk += 20; R.push(['bad', 'Peu de ventes observées : ' + patient.sales.n + ' en ' + fmtT(patient.sales.obsH) + '.']); }
      if (patient.sales && patient.sales.med && patient.sales.med < a.p * 0.8) { risk += 15; R.push(['warn', 'Les ventes réelles se font vers ' + fmt(patient.sales.med) + ', sous le plus bas BIN actuel.']); }
      if (patient.derpy) R.push(['warn', 'Derpy est maire : taxe de retrait AH multipliée par 4.']);
    }
    if (r.t === 'direct' && mg > 1) { risk += 25; R.push(['warn', 'Marge de ' + pct(mg) + ' : si c\'était facile, tout le monde le ferait. Teste avec un petit order avant d\'engager plus.']); }
    else if (mg > 2) { risk += 25; R.push(['bad', 'Marge de ' + pct(mg) + ' : trop beau pour être vrai. Vérifie l\'historique (prix gonflé, PNJ saisonnier ou recette retirée).']); }
    const ahIn = c.parts.some(p => p.a.how === 'ah');
    if (ahIn) { risk += 15; R.push(['warn', 'Un ingrédient vient de l\'AH : prix et disponibilité incertains.']); }
    const rs = reqState(r.req);
    let diff = 1;
    const nIn = c.parts.length;
    if (nIn >= 3) diff++;
    if (c.parts.some(p => p.a.how === 'craft')) diff++;
    if (patient.how === 'ah') diff++;
    if (ahIn) diff++;
    if (tIn > H * 1.5) diff++;
    if (trips > GEM_TRIPS) diff++;
    if (r.t === 'npc') {
      if (npcCap < Infinity) R.push(['warn', 'Limite PNJ : ' + nf0.format(npcCap) + ' achats par jour pour cet item' + (D.spree ? ', x10 grâce à Shopping Spree' : '') + ' (remise à zéro à 1 h du matin, heure de Paris).']);
      if (NPC_REQ[r.npcid]) R.push(['warn', 'Accès au PNJ : ' + NPC_REQ[r.npcid] + '.']);
      if (gate) R.push(['warn', 'PNJ temporaire : ' + (r.npc || 'il') + ' vend cet item seulement ' + gate.when + '. C\'est le cas en ce moment.']);
      if (!coinOnly) R.push(['', 'Payé en items, pas en coins : pas de limite de stock journalière connue.']);
    }
    if (insta && patient.how !== 'npc' && patient.how !== 'insta') {
      const instaUnit = insta.net - cost;
      R.push([instaUnit > 0 ? 'gain' : 'warn', instaUnit > 0 ? 'Même en vente instantanée tu gagnes ' + fmt(instaUnit) + ' / item : sortie de secours sûre.' : 'En vente instantanée tu perdrais ' + fmt(-instaUnit) + ' / item : passe par ' + HOW[patient.how] + '.']);
      if (instaUnit <= 0) risk += 5;
    }
    out.push(mk({type: r.t, r, neu: r.o, Q, unit, cost, c, patient, now, insta, tIn, tOut, tF, cyc, ph, mg, cap: Q * cost, risk, R, diff: Math.min(diff, 5), req: r.req, rs, tHand, trips, tCycle, phScore, perSlotDay, compIn: orderComp(c.parts), wait: Math.max(planWait(c.plan), planWait(patient.plan)), capped: free >= buyCap + r.n}));
  }
}

// concurrence sur l'ingrédient le plus disputé, y compris ceux des crafts intermédiaires
const orderComp = parts => parts.reduce((m, p) => Math.max(m, p.a.how === 'order' ? p.a.b.compB : p.a.parts ? orderComp(p.a.parts) : 0), 0);

const GEM_SEEN = {}; // rythme + type + item -> dernière fois que les règles strictes étaient remplies
function mk(f) {
  f.diff = clamp(f.diff, 1, 5);
  f.risk = clamp(Math.round(f.risk), 0, 100);
  const compB = f.b ? f.b.compB : f.patient && f.patient.how === 'offer' ? f.patient.b.compS : 0;
  const compS = f.b ? f.b.compS : 0;
  f.crowded = (compB + compS) > gemComp() && (f.b ? f.b.buyH * 168 > 2e5 : true) || f.compIn >= gemComp() * 1.5;
  /* Pépite : gain qui vaut le coup, file courte et concurrence supportable. Rejoué sur 29 photos du bazar (22 au 26/12/2026), un flip avec
     4 à 9 ordres en face gagne autant que prévu, comme ceux « sur les sites » : seuls les carnets plus chargés sont écartés. */
  f.known = !(f.patient && f.patient.how === 'ah') || !!(f.patient.sales && f.patient.sales.n >= 3) && f.mg <= 1; // ventes AH vraiment observées ; au-delà de 100 % de marge, ce sont souvent des exemplaires améliorés
  f.unsure = f.type === 'fusion' && !PEPITES.FUSED.has(f.r.o);
  // tout en instantané ou revente au PNJ hors norme : à saisir, mais l'écart peut disparaître avant toi
  f.flash = !!(f.now && f.now.length && !f.c.plan.length && (f.patient.how === 'insta' || f.patient.how === 'npc')) || f.type === 'direct' && f.mg > 1;
  // slack : règles un peu plus larges pour une pépite déjà vue, sinon elle clignote à chaque actualisation
  const gem = slack => !f.crowded && !f.flash && f.known && !f.unsure && !(f.trips > GEM_TRIPS) &&
    compB + compS <= gemComp() + (slack ? 4 : 0) && !(f.compIn > gemComp() + (slack ? 4 : 0)) && f.wait <= horizon() * (slack ? 0.4 : 0.25) &&
    f.mg >= (slack ? 0.03 : 0.04) && f.risk < (slack ? 45 : 35) && f.ph >= (slack ? 1.5e5 : 2e5) && f.cyc >= gemCyc() * (slack ? 0.7 : 1);
  const gk = S.mode + f.type + f.neu;
  f.gem = gem(false);
  if (f.gem) GEM_SEEN[gk] = Date.now();
  else if (Date.now() - (GEM_SEEN[gk] || 0) < 15 * 6e4) f.gem = gem(true);
  f.name = nameOf(f.neu);
  f.tier = tierOf(f.neu);
  return f;
}

// clé stable d'un flip, pour rouvrir la même carte après une actualisation
const keyOf = f => (f.key || f.type + f.neu + (f.r ? JSON.stringify(f.r.i) : ''));
function compute() {
  if (!D.bz || !D.rec) return;
  if (!D.vague) ahItems();
  // flips des autres rythmes : pour compter leurs pépites et répondre à une recherche, ils ne se mélangent jamais aux flips du rythme choisi
  OTHER = ['actif', 'nuit', 'long'].filter(m => m !== S.mode).map(m => withMode(m, () => { computeMode(); return [m, FLIPS.concat(DAY)]; }));
  computeMode();
}
const LONG_FAM = {bz: 'order', craft: 'craft', forge: 'forge', npc: 'troc', kat: 'kat', anvil: 'livres', fusion: 'fusion', direct: 'npc'};
function computeMode() {
  WHY = {};
  RBY = {};
  for (const r of D.rec.recipes) (RBY[r.o] || (RBY[r.o] = [])).push(r);
  let out = [];
  bazaarFlips(out);
  craftFlips(out);
  // Ce que montrent les sites de flips : classement naïf par profit par item / par craft et par profit x volume.
  const liquid = out.filter(f => f.type === 'bz' ? f.b.buyH * 168 >= 500 : true);
  const mark = (arr, key, n) => arr.slice().sort((a, b) => key(b) - key(a)).slice(0, n).forEach(f => { f.listed = true; });
  const bz = liquid.filter(f => f.type === 'bz'), cr = liquid.filter(f => f.type !== 'bz');
  mark(bz, f => f.unit, 25); mark(bz, f => f.unit * Math.min(f.b.buyH, f.b.sellH), 25);
  mark(cr, f => f.unit, 25); mark(cr, f => f.unit * (f.c.rate === Infinity ? 1e3 : Math.min(f.c.rate, 1e3)), 25);
  // le classement porte sur tous les flips calculés, pas seulement ceux qui restent affichés
  // un gain modeste reste affiché avec son étiquette, sauf s'il demande trop de manipulation
  for (const f of out) {
    f.small = f.cyc < minCyc();
    if (f.risk >= MAX_RISK) note(f.neu, 7, () => 'gain de ' + fmt(f.cyc) + ' par cycle, mais risque trop élevé. ' + ((f.R.find(x => x[0] === 'bad') || f.R[0] || [])[1] || ''));
    else if (f.ph < MIN_PH || f.cyc < MIN_CYC) note(f.neu, 7, () => 'rentable mais trop peu : ' + fmt(f.cyc) + ' par cycle, ' + fmt(f.ph) + ' par heure.');
    else if (f.small && f.trips > GEM_TRIPS) note(f.neu, 7, () => 'seulement ' + fmt(f.cyc) + ' par cycle pour ' + nf0.format(Math.ceil(f.trips)) + ' inventaires pleins à manipuler.');
  }
  out = out.filter(f => f.ph >= MIN_PH && f.cyc >= MIN_CYC && f.risk < MAX_RISK && !(f.small && f.trips > GEM_TRIPS));
  for (const f of out) {
    let sc = (f.phScore || f.ph) * Math.pow(1 - f.risk / 100, 1.4) * (1 - (f.diff - 1) * 0.13);
    if (f.crowded) sc *= 0.8;
    if (f.listed) sc *= 0.9;
    if (f.flash) sc *= 0.5;
    if (f.gem) sc *= 1.15;
    if (f.rs === false) sc *= 0.3;
    f.score = sc;
  }
  // une seule ligne par item et par type : la meilleure recette, une recette bloquée ne cache jamais une recette disponible
  const done = new Set();
  FLIPS = out.filter(f => isFinite(f.score) && f.score > 0).sort((a, b) => (a.rs === false) - (b.rs === false) || b.score - a.score).filter(f => { const k = f.type + f.neu; return !done.has(k) && done.add(k); });
  // rythme long : flips à la journée, plus tout ce qui demande plus d'une nuit et qu'ils ne couvrent pas (orders lents, crafts vendus à l'AH)
  DAY = S.mode === 'long' ? PEPITES.compute(dayCtx()) : [];
  if (S.mode === 'long') {
    const have = new Set(DAY.map(f => f.neu));
    FLIPS = FLIPS.filter(f => f.tCycle > HORIZON.nuit && !have.has(f.neu) && f.ph * 24 >= 2e6);
    // même échelle que les flips à la journée : profit par jour, réduit de 20 % comme eux
    for (const f of FLIPS) { f.fam = LONG_FAM[f.type]; f.score *= 24 * 0.8; }
  }
}

/* ====================== Explications détaillées ====================== */
const TYPE = {bz: 'Flip d\'orders bazar', craft: 'Craft', forge: 'Forge', npc: 'Achat au PNJ', kat: 'Pet amélioré chez Kat', anvil: 'Livres (enclume)', fusion: 'Fusion de shards', direct: 'Revente au PNJ'};
const HOW = {offer: 'sell offer au bazar', insta: 'vente instantanée au bazar', ah: 'BIN à l\'Hôtel des ventes', npc: 'vente au PNJ'};
function explain(f) {
  const T = tax(), steps = [], dos = [], donts = [], rows = [];
  if (f.type === 'bz') {
    const b = f.b, beB = f.sellP * (1 - T) - 0.1, beS = (f.buyP + 0.1) / (1 - T);
    steps.push('Ouvre le bazar sur <b>' + esc(f.name) + '</b> et place un <b>buy order de ' + nf0.format(f.Q) + '</b> à <b>' + price(f.hole ? b.bid + 0.1 : f.buyP) + '</b>' + ' (0,1 au-dessus du meilleur ordre actuel à ' + price(b.bid) + ').');
    steps.push('Remplissage estimé : <b>' + fmtT(f.tB) + '</b>, ' + spanT(f.tB) + ' (' + howMeasured(b.id) + '). Si rien n\'est arrivé au bout du délai le plus long, annule l\'order et passe à un autre flip.');
    steps.push('Dès que des items arrivent, mets-les en <b>sell offer à ' + price(f.inflS ? b.ask - 0.1 : f.sellP) + '</b> (0,1 sous le meilleur à ' + price(b.ask) + '), sans attendre que tout l\'order soit rempli. Vente estimée : <b>' + fmtT(f.tS) + '</b>, ' + spanT(f.tS) + '.' + (f.inflS ? ' Le profit affiché suppose que le prix retombe à sa médiane (' + price(f.sellP) + ').' : ''));
    steps.push('Quand tu es undercut, replace-toi tant que tu restes dans la zone rentable : buy order jusqu\'à <b>' + price(beB) + '</b> max, sell offer jusqu\'à <b>' + price(beS) + '</b> min.');
    dos.push('Vérifie l\'order toutes les ' + (b.uc != null && b.uc > 1 ? '2 à 3 minutes, la concurrence est active' : (S.mode !== 'actif' ? 'heures : ce flip tient bien sur la durée' : '10 minutes et replace-toi si tu es dépassé : le temps annoncé en tient compte')) + '.');
    if (S.mode === 'nuit') dos.push('Place l\'achat le soir et la vente au réveil : une seule des deux attentes peut tourner pendant que tu dors.');
    if (f.Q >= 20000) dos.push('Coupe en 2 ou 3 orders : si le prix bouge tu n\'as pas tout bloqué au même prix.');
    if (b.h) dos.push('Repère (' + b.h.src + ') : médiane 7 j ' + price(b.h.mb) + ' en buy order, ' + price(b.h.ma) + ' en sell offer. Si le prix s\'en éloigne fortement pendant ton flip, coupe.');
    donts.push('N\'achète pas en instantané (' + price(b.ask) + ') et ne vends pas en instantané (' + price(b.bid) + ') : tout l\'écart part.');
    if (f.risk >= 40) donts.push('Ne mets pas plus de ' + fmt(S.capital * 0.1) + ' sur ce flip tant que le prix n\'est pas revenu près de sa médiane.');
    if (b.uc != null && b.uc > 2) donts.push('Ne le laisse pas tourner la nuit : tu seras undercut dans la minute.');
    if (f.mg < 0.02) donts.push('Marge fine : une seule baisse de prix efface le profit.');
    if (f.buyP < 10) donts.push('Item très bon marché : plus de 3 buy orders d\'affilée peut déclencher le cooldown anti-spam du bazar.');
    rows.push(['Prix d\'achat (buy order)', price(f.buyP)], ['Prix de vente (sell offer)', price(f.sellP)], ['Taxe bazar', new Intl.NumberFormat('fr-FR', {maximumFractionDigits: 3}).format(T * 100) + ' %'], ['Profit net aux prix actuels', fmt(f.unitNow)], ['Profit net retenu par item', fmt(f.unit)],
      ['Quantité conseillée', nf0.format(f.Q)], ['Capital engagé', fmt(f.cap)], ['Ventes instantanées / sem.', fmt(b.sellH * 168)], ['Achats instantanés / sem.', fmt(b.buyH * 168)],
      ['Ordres au meilleur prix (achat / vente)', b.compB + ' / ' + b.compS], ['Vitesse retenue (achat / vente)', fmt(b.planB[0][1]) + ' / ' + fmt(b.planS[0][1]) + ' par heure'], ['Quantité en concurrence (achat / vente)', fmt(b.volB) + ' / ' + fmt(b.volS)], ['Undercuts mesurés', b.uc == null ? 'mesure en cours (' + Math.round(b.mins) + ' min)' : nf1.format(b.uc) + ' / min']);
  } else {
    const r = f.r, c = f.c, nOut = Math.ceil(f.Q / r.n);
    if (f.req) steps.push('Prérequis : <b>' + esc(f.req) + '</b>' + (f.rs === true ? ' (débloqué)' : f.rs === false ? ' (<span class="neg">non débloqué</span>)' : ' (à vérifier)') + '.');
    const raw = rawParts(c.parts, nOut);
    const buyLines = raw.buy.map(p => {
      const q = Math.ceil(p.q - 1e-6), n = esc(nameOf(p.id)), a = p.a;
      if (a.how === 'coins') return fmt(q) + ' coins';
      if (a.how === 'order') return '<b>' + nf0.format(q) + ' × ' + n + '</b> en buy order à ' + price(a.at) + (paidAt(a, q) > a.at * 1.02 ? ' (compté à ' + price(paidAt(a, q)) + ', car le prix peut remonter pendant l\'attente)' : '') + ' (≈ ' + fmtT(fillT(a.plan, q)) + ')';
      if (a.how === 'insta') return '<b>' + nf0.format(q) + ' × ' + n + '</b> en <b>achat instantané</b>, vers ' + price(walk(a.b, q) / q) + ' l\'unité en moyenne (' + fmt(walk(a.b, q)) + ' au total, dernier prix pris ' + price(lastPrice(a.b, q)) + ')';
      return '<b>' + nf0.format(q) + ' × ' + n + '</b> à l\'AH, BIN vers ' + fmt(a.u) + (a.ah.p < a.u ? ' (le moins cher est à ' + fmt(a.ah.p) + ')' : '');
    });
    const pre = raw.crafts.length ? 'Fabrique d\'abord : ' + raw.crafts.map(([id, q, r]) => '<b>' + nf0.format(Math.ceil(q - 1e-6)) + ' × ' + esc(nameOf(id)) + '</b>' + (r.t === 'forge' ? ' (forge, ' + fmtT(forgeH(r)) + ')' : '')).join(', puis ') + '.' : '';
    if (f.type === 'npc') steps.push('Va voir <b>' + esc(r.npc || 'le PNJ') + '</b> et achète ' + nf0.format(f.Q) + ' × ' + esc(f.name) + ' contre : ' + buyLines.join(' ; ') + '.');
    else steps.push('Achète : ' + buyLines.join(' ; ') + '.');
    const mixed = raw.buy.some(p => p.a.how === 'order') && f.now.length;
    if (mixed) steps.push('Place d\'abord le ou les buy orders. N\'achète le reste en instantané que <b>quand ils sont remplis</b> : tu ne restes pas avec des ingrédients inutiles si un order traîne.');
    if (f.now.length) dos.push('Regarde le total affiché avant de valider l\'achat instantané : s\'il dépasse le prix indiqué de plus de ' + pct(Math.min(f.mg / 2, 0.05)) + ', prends-en moins ou laisse tomber.');
    if (pre) steps.push(pre);
    if (f.trips > 1) steps.push('Tout ne tient pas dans ton inventaire : compte environ <b>' + nf0.format(Math.ceil(f.trips)) + ' inventaires pleins</b>. ' + (f.type === 'direct' ? 'Récupère et vends' : 'Récupère, fabrique et vends') + ' par lots.');
    if (f.type === 'craft') steps.push('Crafte ' + nf0.format(nOut) + ' fois (le <b>Supercraft</b>, bien plus rapide, demande le rang VIP). Chaque craft donne ' + r.n + ' item(s).');
    if (f.type === 'forge') steps.push('Lance la <b>Forge</b> (Dwarven Mines) : ' + nOut + ' forge(s) de <b>' + fmtT(forgeH(r)) + '</b> chacune sur ' + S.forge + ' emplacement(s), soit <b>' + fmtT(f.tF) + '</b> d\'attente au total (moins avec Quick Forge du HotM). Le profit/h compte cette attente.');
    if (f.type === 'kat') {
      steps.push('Donne le pet à <b>Kat</b> (Hub) avec les items et les coins demandés, attends <b>' + fmtT(r.dur / 3600) + '</b>, puis récupère-le. Kat ne garde qu\'un pet à la fois.');
      dos.push('Les deux prix sont ceux des pets les moins chers de leur rareté, donc de bas niveau : n\'achète pas un pet déjà monté. Une Kat Flower raccourcit l\'attente d\'un jour.');
    }
    if (f.type === 'anvil') steps.push('À l\'enclume, combine les livres deux par deux jusqu\'au niveau voulu : ' + nf0.format(f.Q * (Object.values(r.i)[0] - 1)) + ' combinaison(s), sans coût en coins ni en niveaux.');
    if (f.type === 'fusion') {
      steps.push('À la <b>Fusion Machine</b> (Tangleburg, Galatea), fais ' + nf0.format(nOut) + ' fusion(s) de ' + c.parts.map(p => p.q + ' ' + esc(nameOf(p.id))).join(' + ') + ' et choisis <b>' + esc(f.name) + '</b>. Chacune donne ' + r.n + ' shards.');
      dos.push('Fais d\'abord <b>une seule fusion</b> et vérifie que l\'aperçu montre bien ' + r.n + ' shards avant d\'acheter en gros.');
    }
    const p = f.patient;
    if (p.how === 'offer') steps.push('Vends en <b>sell offer à ' + price(p.infl ? p.b.ask - 0.1 : p.gross) + '</b> (≈ ' + fmtT(f.tOut) + ')' + (p.infl ? '. Le profit est calculé sur la médiane (' + price(p.gross) + '), car le prix retombe souvent' : '') + '.');
    if (p.how === 'ah') steps.push('Liste en <b>BIN à ' + price(p.gross) + '</b> (' + (p.gross > p.ah.p ? 'le BIN à ' + price(p.ah.p) + ' devrait partir avant le tien, le suivant est à ' + price(p.ah.p2) : p.gross < p.ah.p - 1 ? 'prix médian des ventes réelles, le plus bas BIN est à ' + price(p.ah.p) : '1 coin sous le plus bas à ' + price(p.ah.p)) + '). Frais de mise en vente ' + pct(p.list) + (p.claim ? ', taxe de retrait ' + fmt(p.claim) : '') + '. 14 emplacements d\'enchères max.');
    if (p.how === 'npc') steps.push('Vends à n\'importe quel PNJ marchand (' + price(p.gross) + ' l\'unité), aucune attente. Limite : ' + fmt(NPC_SELL_DAY) + ' de ventes aux PNJ par jour.');
    if (p.how === 'insta') steps.push('Vends en <b>vente instantanée</b>, vers ' + price(p.gross) + ' l\'unité en moyenne (' + nf0.format(p.max) + ' demandés à ce prix).');
    if (S.mode === 'nuit' && c.plan.length) dos.push('Place les achats le soir, puis fabrique et mets en vente au réveil : une seule des deux attentes peut tourner pendant que tu dors.');
    if (f.capped && f.type !== 'direct') dos.push('Quantité limitée par le maximum achetable d\'un ingrédient en une fois (' + nf0.format(ORDER_MAX) + ' par buy order, ' + ORDER_MAX_UNSTACK + ' pour les livres et items non empilables, l\'offre visible en achat instantané ou le stock à l\'AH). Refais un cycle une fois celui-ci vendu.');
    if (raw.buy.filter(p => p.a.how === 'order').length > 1) dos.push('Place d\'abord l\'ordre de l\'ingrédient le plus lent, puis les autres.');
    if (p.how === 'ah' && p.ah.n > 5) dos.push('Vérifie le plus bas BIN juste avant de lister : ' + p.ah.n + ' autres vendeurs sont présents.');
    if (f.type === 'forge') dos.push('La forge tourne sans toi : ' + fmt(f.perSlotDay) + ' de profit par emplacement et par jour si tu la relances dès qu\'elle finit. Pour le score, l\'attente ne compte qu\'à 25 %.');
    if (f.insta && p.how !== 'insta') { const iu = f.insta.net - f.cost; if (iu > 0) dos.push('Sortie rapide possible en vente instantanée (' + fmt(iu) + ' / item).'); else donts.push('Ne vends pas en instantané au bazar : perte de ' + fmt(-iu) + ' / item.'); }
    const instaCost = raw.buy.reduce((s, x) => s + (x.a.b ? walk(x.a.b, x.q) : x.a.u * x.q), 0) / f.Q;
    if (!f.now.length && isFinite(instaCost) && p.net - instaCost <= 0) donts.push('N\'achète pas les ingrédients en instantané : le coût passerait à ' + fmt(instaCost) + ' / item, plus de profit.');
    if (f.risk >= 40) donts.push('Pas plus de quelques unités tant que les ventes ne sont pas confirmées.');
    if (f.rs === false) donts.push('Recette non débloquée sur ton profil : impossible pour l\'instant.');
    rows.push(['Temps d\'un cycle', fmtT(f.tCycle)], ['dont achats', fmtT(f.tIn)]);
    if (f.tF && f.type === 'kat') rows.push(['dont attente chez Kat', fmtT(f.tF)]);
    else if (f.tF) rows.push(['dont forge', fmtT(f.tF) + ' (' + S.forge + ' emplacement' + (S.forge > 1 ? 's' : '') + ')']);
    if (f.tHand >= 1 / 60) rows.push(['dont manipulations', fmtT(f.tHand)]);
    if (f.trips > 1) rows.push(['Inventaires pleins à manipuler', nf0.format(Math.ceil(f.trips))]);
    rows.push(['dont vente', fmtT(f.tOut)]);
    rows.push(['Coût par item', fmt(f.cost)], ['Revente nette par item', fmt(p.net)], ['Profit net par item', fmt(f.unit)], ['Quantité conseillée', nf0.format(f.Q)], ['Capital engagé', fmt(f.cap)]);
    if (p.how === 'ah') rows.push(['BIN en vente', nf0.format(p.ah.n)], ['2e plus bas BIN', isFinite(p.ah.p2) ? price(p.ah.p2) : '–'], [p.sales && p.sales.fresh ? 'Ventes AH d\'exemplaires neufs (estimation)' : 'Ventes AH observées', p.sales ? p.sales.n + ' en ' + fmtT(p.sales.obsH) : 'mesure en cours']);
    if (p.b) rows.push(['Achats instantanés / sem. (produit)', fmt(p.b.buyH * 168)]);
  }
  const why = [['', 'Profit estimé : ' + fmt(f.ph) + ' / h sur l\'horizon ' + HORIZON_TXT[S.mode] + '.']].concat(f.R);
  if (f.listed) why.push(['warn', 'Listé en haut des sites de flips (classement par profit unitaire ou profit x volume) : beaucoup de joueurs le voient (score -10 %).']);
  if (f.crowded) why.push(['warn', 'Très surveillé : beaucoup d\'ordres au même prix, c\'est le genre de flip listé partout (score -20 %).']);
  if (f.gem) why.push(['gain', 'Pépite : ' + gemComp() + ' ordres concurrents au plus à l\'achat et à la vente, remplissage rapide, marge correcte, gain d\'au moins ' + fmt(gemCyc()) + ' par cycle (score +15 %).']);
  why.push(['', 'Difficulté ' + f.diff + ' / 5 : score -' + Math.round((f.diff - 1) * 13) + ' %. Risque ' + f.risk + ' / 100.']);
  const ext = 'https://sky.coflnet.com/item/' + encodeURIComponent(f.type === 'bz' ? f.id : f.neu);
  return '<div><h4>Comment faire</h4><ol>' + steps.map(s => '<li>' + s + '</li>').join('') + '</ol>' +
    (dos.length ? '<h4>À faire</h4><ul class="do">' + dos.map(s => '<li>' + s + '</li>').join('') + '</ul>' : '') +
    (donts.length ? '<h4>À éviter</h4><ul class="dont">' + donts.map(s => '<li>' + s + '</li>').join('') + '</ul>' : '') +
    '</div><div><h4>Chiffres</h4><table>' + rows.map(r => '<tr><td>' + r[0] + '</td><td class="n">' + r[1] + '</td></tr>').join('') + '</table>' +
    '<h4>Pourquoi ce score</h4><ul class="why">' + why.map(w => '<li class="' + (w[0] === 'bad' ? 'neg' : w[0] === 'gain' ? 'pos' : '') + '">' + esc(w[1]) + '</li>').join('') + '</ul>' +
    '<p class="links note">Historique des prix : <a href="' + ext + '" target="_blank" rel="noopener">voir sur Coflnet</a></p></div>';
}

/* ====================== Affichage ====================== */
const TABS = [['all', 'Tous'], ['bz', 'Orders bazar'], ['craft', 'Crafts'], ['forge', 'Forge'], ['npc', 'Achats PNJ'], ['kat', 'Pets (Kat)'], ['anvil', 'Livres'], ['fusion', 'Fusions'], ['direct', 'Reventes PNJ'], ['gem', 'Pépites']];
const TABS_LONG = [['all', 'Tous'], ['fusion', 'Fusions'], ['livres', 'Livres'], ['forge', 'Forge'], ['craft', 'Crafts'], ['kat', 'Pets (Kat)'], ['order', 'Orders calmes'], ['npc', 'Ventes PNJ'], ['troc', 'Échanges PNJ'], ['gem', 'Pépites']];
const tabs = () => S.mode === 'long' ? TABS_LONG : TABS;
// flips à la journée : comptés en profit par jour, donc triés à part de ceux à l'heure
// recherche souple : « infini pots » trouve InfiniPot™
const plain = t => t.normalize('NFD').toLowerCase().replace(/[^a-z0-9 ]/g, '');
const matches = (name, q) => { const n = plain(name).replace(/ /g, ''); return plain(q).split(' ').every(w => n.includes(w.replace(/s$/, ''))); };
const gainOf = f => f.type === 'day' ? f.day : f.cyc;
const passes = (f, q) => (q ? matches(f.name, q) : gainOf(f) >= S.minGain) && !(S.hideCrowded && (f.crowded || f.listed)) && !(S.hideLocked && f.rs === false) && !(S.hideRisky && f.risk >= 50);
function visibleDay(q) {
  const k = {pc: f => -f.day, ph: f => -f.day, mg: f => -f.mg, risk: f => f.risk - f.score / 1e12, diff: f => f.diff - f.score / 1e12}[S.sort] || (f => -f.score);
  return DAY.filter(f => (S.tab === 'all' || (S.tab === 'gem' ? f.gem : f.fam === S.tab)) && passes(f, q)).sort((a, b) => k(a) - k(b));
}
function visible() {
  const q = $('q').value.trim().toLowerCase();
  if (!tabs().some(t => t[0] === S.tab)) S.tab = 'all';
  const L = FLIPS.filter(f => (S.tab === 'all' || (S.tab === 'gem' ? f.gem : (f.fam || f.type) === S.tab)) && passes(f, q));
  const k = {score: f => -f.score, ph: f => -f.ph, pc: f => -f.cyc, mg: f => -f.mg, risk: f => f.risk - f.score / 1e12, diff: f => f.diff - f.score / 1e12}[S.sort];
  L.sort((a, b) => k(a) - k(b));
  const all = visibleDay(q).concat(L);
  return S.mode === 'long' && S.sort === 'score' ? all.sort((a, b) => b.score - a.score) : all;
}
function riskCls(r) { return r < 25 ? 'risk-l' : r < 50 ? 'risk-m' : 'risk-h'; }
function riskTxt(r) { return r < 25 ? 'Faible' : r < 50 ? 'Moyen' : 'Élevé'; }
// Icône de l'item (images servies par Coflnet), avec la couleur de rareté en secours
function icon(f) {
  const tag = (f.type === 'bz' ? f.id : neu2bz[f.neu] || f.neu.replace(/-(\d+)$/, ':$1'));
  return '<span class="ico r-' + esc(f.tier) + '"><img loading="lazy" alt="" src="https://sky.coflnet.com/static/icon/' + encodeURIComponent(tag) + '" onerror="this.remove()"></span>';
}
function card(f, i) {
  if (f.type === 'day') return PEPITES.card(f, i, dayCtx());
  const tags = ['<span class="tag blue">' + TYPE[f.type] + '</span>'];
  if (f.gem) tags.push('<span class="tag gold">Pépite</span>');
  if (f.flash) tags.push('<span class="tag warn">' + (f.type === 'direct' && f.mg > 1 ? 'À tester en petit' : 'À saisir vite') + '</span>');
  if (f.small) tags.push('<span class="tag">Petit gain</span>');
  if (f.crowded) tags.push('<span class="tag">Très surveillé</span>');
  if (f.listed) tags.push('<span class="tag">Sur les sites</span>');
  if (f.type !== 'bz') tags.push('<span class="tag">Vente : ' + HOW[f.patient.how] + '</span>');
  if (f.rs === false) tags.push('<span class="tag bad">Recette bloquée</span>');
  else if (f.rs === null && f.req) tags.push('<span class="tag warn">' + esc(f.req) + ' ?</span>');
  if (f.R.some(r => r[0] === 'bad')) tags.push('<span class="tag bad">Signal d\'alerte</span>');
  const t = f.type === 'bz' ? f.tB + f.tS : f.tCycle;
  return '<details class="flip" data-i="' + i + '"><summary>' +
    '<div class="nm"><b>' + icon(f) + esc(f.name) + '</b><div class="tags">' + tags.join('') + '</div></div>' +
    '<div class="m"><span>Profit / h</span><strong class="pos">' + fmt(f.ph) + '</strong></div>' +
    '<div class="m"><span>Par cycle (' + nf0.format(f.Q) + ')</span><strong>' + fmt(f.cyc) + '</strong><span>marge ' + pct(f.mg) + '</span></div>' +
    '<div class="m"><span>Capital · durée du cycle</span><strong>' + fmt(f.cap) + '</strong><span>' + fmtT(t) + '</span></div>' +
    '<div class="m"><span>Risque · difficulté</span><strong class="' + riskCls(f.risk) + '">' + riskTxt(f.risk) + '</strong><div class="meter" aria-label="Difficulté ' + f.diff + ' sur 5">' + [1,2,3,4,5].map(k => '<i class="' + (k <= f.diff ? 'on' : '') + '"></i>').join('') + '</div></div>' +
    '</summary><div class="body"></div></details>';
}
let VIS = [];
// Items cherchés qui ne sont pas dans la liste : la carte si un onglet ou un filtre la cache, sinon le bon rythme ou la raison
function missing(q) {
  const shownNow = new Set(VIS.map(f => f.neu)), cards = [], lines = [], done = new Set();
  const add = f => { cards.push(card(f, VIS.length)); VIS.push(f); };
  for (const f of FLIPS.concat(DAY)) if (!shownNow.has(f.neu) && !done.has(f.neu) && matches(f.name, q)) { done.add(f.neu); if (cards.length < 10) add(f); }
  // le rythme où l'item rapporte le plus par cycle
  for (const [m, f] of OTHER.flatMap(([m, L]) => L.map(f => [m, f])).sort((a, b) => (b[1].day || b[1].cyc) - (a[1].day || a[1].cyc))) {
    if (shownNow.has(f.neu) || done.has(f.neu) || !matches(f.name, q)) continue;
    done.add(f.neu);
    lines.push('<b>' + esc(f.name) + '</b> : ' + (f.type === 'day' ? fmt(f.day) + ' par jour' : fmt(f.cyc) + ' par cycle en ' + fmtT(f.tCycle)) + '. <button type="button" class="ghost" data-go="' + m + '" data-all="1">Voir en ' + HORIZON_TXT[m] + '</button>');
  }
  for (const neu in WHY) if (!shownNow.has(neu) && !done.has(neu) && matches(nameOf(neu), q)) lines.push('<b>' + esc(nameOf(neu)) + '</b> : ' + esc(WHY[neu].text()));
  const rows = [...new Set(lines)]; // plusieurs items peuvent porter le même nom
  return (cards.length ? '<h2 class="sec">Caché par ton onglet ou tes filtres</h2>' + cards.join('') : '') +
    (rows.length ? '<h2 class="sec">Pas dans cette liste, et pourquoi</h2><ul class="why">' + rows.slice(0, 12).map(l => '<li>' + l + '</li>').join('') + '</ul>' + (rows.length > 12 ? '<p class="note">Et ' + (rows.length - 12) + ' autres : précise ta recherche.</p>' : '') : '');
}
function render() {
  const openKeys = new Set([...document.querySelectorAll('.flip[open]')].map(el => el.dataset.key));
  VIS = visible();
  const total = VIS.length;
  const counts = {};
  const ql = $('q').value.trim().toLowerCase();
  const okF = FLIPS.filter(f => passes(f, ql)), okD = DAY.filter(f => passes(f, ql));
  const okLocked = FLIPS.concat(DAY).filter(f => f.rs === false && f.req);
  for (const f of okF) { const t = f.fam || f.type; counts[t] = (counts[t] || 0) + 1; if (f.gem) counts.gem = (counts.gem || 0) + 1; }
  for (const f of okD) { counts[f.fam] = (counts[f.fam] || 0) + 1; if (f.gem) counts.gem = (counts.gem || 0) + 1; }
  counts.all = okF.length + okD.length;
  $('tabs').innerHTML = tabs().map(([k, l]) => '<button type="button" role="tab" data-tab="' + k + '" aria-selected="' + (S.tab === k) + '">' + l + '<em>' + (counts[k] || 0) + '</em></button>').join('');
  $('list').innerHTML = VIS.length ? VIS.slice(0, shown).map(card).join('') : '<p class="empty">' + (D.bz ? (S.tab === 'gem' && !$('q').value.trim() ? 'Aucune pépite en ce moment dans ce rythme : aucun flip peu surveillé ne rapporte assez par cycle (' + (S.mode === 'long' ? '3 M par jour ou ' : '') + fmt(gemCyc()) + ' au moins).' : 'Aucun flip ne correspond à ces filtres.') : 'Chargement des données…') + '</p>';
  if (D.bz && S.tab === 'gem') {
    const near = total < 5 ? okF.filter(f => !f.gem && !f.crowded && !f.flash && !f.unsure && f.known && f.risk < 35 && f.rs !== false).sort((a, b) => b.score - a.score).slice(0, 8 - total) : [];
    const sec = (t, sub, L) => { if (!L.length) return ''; const o = VIS.length; VIS = VIS.concat(L); return '<h2 class="sec">' + t + '</h2><p class="note">' + sub + '</p>' + L.map((f, i) => card(f, o + i)).join(''); };
    $('list').innerHTML += sec('Meilleurs flips du moment en ' + HORIZON_TXT[S.mode], 'Pas des pépites : gain plus petit ou remplissage un peu plus lent, mais risque faible, peu de concurrents et cycle complet dans le temps choisi.', near);
    const go = OTHER.map(([m, L]) => [m, L.filter(f => f.gem && passes(f, ql)).length]).filter(x => x[1]);
    if (go.length) $('list').innerHTML += '<p class="note">Dans les autres rythmes : ' + go.map(([m, n]) => '<button type="button" class="ghost" data-go="' + m + '">' + n + ' pépite(s) en ' + HORIZON_TXT[m] + '</button>').join(' ') + '</p>';
  }
  if (D.bz && plain(ql).length >= 3) $('list').innerHTML += missing(ql);
  const tiny = ql ? [] : FLIPS.concat(DAY).filter(f => gainOf(f) < S.minGain);
  if (tiny.length) $('list').innerHTML += '<p class="note">' + tiny.length + ' flip(s) masqué(s) : ils rapportent moins de ' + fmt(S.minGain) + '. Tu peux changer ce minimum dans les réglages, ou chercher un item par son nom.</p>';
  if (D.bz && S.hideLocked && !ql) {
    const by = {};
    for (const f of okLocked) { const e = by[f.req] || (by[f.req] = {n: 0, g: 0}); e.n++; e.g = Math.max(e.g, f.cyc || f.day || 0); }
    const top = Object.entries(by).sort((a, b) => b[1].g * b[1].n - a[1].g * a[1].n).slice(0, 3);
    if (top.length) $('list').innerHTML += '<p class="note">' + okLocked.length + ' flip(s) masqué(s) : recette non débloquée. Le plus utile à débloquer : ' + top.map(([r, e]) => '<b>' + esc(r) + '</b> (' + e.n + ' flip(s), jusqu\'à ' + fmt(e.g) + ' par cycle)').join(', ') + '.</p>';
  }
  $('list').querySelectorAll('.flip').forEach(el => { const f = VIS[+el.dataset.i]; el.dataset.key = keyOf(f); if (openKeys.has(el.dataset.key)) { el.open = true; fill(el); } });
  $('more').hidden = total <= shown;
  for (const b of document.querySelectorAll('#modeSeg button')) b.classList.toggle('on', b.dataset.mode === S.mode);
  // en-tête
  const best = VIS[0];
  $('lead').innerHTML = best ? 'Meilleur flip maintenant : <b>' + esc(best.name) + '</b>, ' + (best.type === 'day' ? fmt(best.day) + ' / jour' : fmt(best.ph) + ' / h') + ', risque ' + riskTxt(best.risk).toLowerCase() + '.' : 'Analyse en cours…';
  const gems = counts.gem || 0;
  const top10 = okF.slice().sort((a, b) => b.score - a.score).slice(0, 10).reduce((s, f) => s + f.ph, 0);
  $('kpis').innerHTML = [
    ['Flips rentables', nf0.format(counts.all)],
    ['Pépites', nf0.format(gems)],
    S.mode === 'long' ? ['Meilleur profit / jour', fmt(okD.reduce((m, f) => Math.max(m, f.day), 0))] : ['Profit / h cumulé top 10', fmt(top10)],
    ['Maire', esc(D.mayorName || '…') + (D.derpy ? ' : taxe AH x4' : '') + (D.taxMult > 1 ? ' : taxe bazar x2' : '') + (D.spree ? ' : limite PNJ x10' : '')]
  ].map(k => '<div class="kpi"><span>' + k[0] + '</span><strong>' + k[1] + '</strong></div>').join('');
  const age = D.bzTime ? Math.round((Date.now() - D.bzTime) / 1000) : 0;
  $('status').textContent = (D.bzLive ? 'Bazar live, mis à jour il y a ' + age + ' s' : 'API injoignable : photo du bazar du ' + new Date(D.bzTime).toLocaleString('fr-FR')) +
    ' · AH : ' + (D.ah ? 'chargé à ' + new Date(D.ahTime).toLocaleTimeString('fr-FR', {hour: '2-digit', minute: '2-digit'}) : D.ahLoading ? 'chargement' : 'non chargé') +
    ' · Historique 7 j : ' + (D.med ? nf0.format(Object.keys(D.med.p).length) + ' items (Coflnet)' : D.hist ? nf1.format((D.hist.t[D.hist.t.length - 1] - D.hist.t[0]) / 86400) + ' j de photos' : 'aucun') +
    (D.profileName ? ' · Profil ' + D.profileName : '');
}
function fill(el) { const b = el.querySelector('.body'); if (!b.dataset.f) { const f = VIS[+el.dataset.i]; b.innerHTML = f.type === 'day' ? PEPITES.explain(f, dayCtx()) : explain(f); b.dataset.f = 1; } }

function renderReqs() {
  const q = ($('reqFilter').value || '').toLowerCase();
  const used = {};
  for (const r of D.rec.recipes) if (r.req) used[r.req] = (used[r.req] || 0) + 1;
  $('reqList').innerHTML = allReqs().filter(r => r.toLowerCase().includes(q)).slice(0, 400).map(r => {
    const st = reqState(r);
    return '<label><input type="checkbox" data-req="' + esc(r) + '"' + (st === true ? ' checked' : '') + (st === null ? ' data-unk="1"' : '') + '> ' + esc(r) + '<small>' + (st === null ? 'inconnu · ' : st ? '' : 'bloqué · ') + (used[r] || 0) + ' recette(s)</small></label>';
  }).join('');
  $('reqList').querySelectorAll('input[data-unk]').forEach(i => { i.indeterminate = true; });
}

/* ====================== Événements ====================== */
$('tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; S.tab = b.dataset.tab; shown = 40; save(); render(); });
$('modeSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; S.mode = b.dataset.mode; save(); compute(); render(); });
$('list').addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (!b) return; if (b.dataset.all) S.tab = 'all'; document.querySelector('#modeSeg [data-mode=' + b.dataset.go + ']').click(); });
$('q').addEventListener('input', () => { shown = 40; render(); });
$('sort').value = S.sort; $('sort').addEventListener('change', e => { S.sort = e.target.value; save(); render(); });
for (const k of ['hideCrowded', 'hideLocked', 'hideRisky']) { $(k).checked = S[k]; $(k).addEventListener('change', e => { S[k] = e.target.checked; save(); render(); }); }
$('more').addEventListener('click', () => { shown += 40; render(); });
$('list').addEventListener('toggle', e => { if (e.target.open) fill(e.target); }, true);
$('refresh').addEventListener('click', async () => { await refreshBazaar(); if (!D.ahLoading) loadAH(); });

const sheet = $('settings');
const parseNum = s => { const m = String(s).replace(/\s/g, '').replace(',', '.').match(/^([\d.]+)\s*([kmb])?$/i); if (!m) return NaN; return +m[1] * ({k: 1e3, m: 1e6, b: 1e9}[(m[2] || '').toLowerCase()] || 1); };
function openSettings() {
  $('sCapital').value = fmt(S.capital).replace(/\s/g, ''); $('sShare').value = S.share; $('sMinGain').value = fmt(S.minGain).replace(/\s/g, ''); $('sFlipper').value = S.flipper; $('sBuyMode').value = S.buyMode;
  $('sForge').value = S.forge; $('sDerpy').value = S.derpy; $('sRefresh').value = S.refresh; $('sAh').checked = S.ah; $('sName').value = S.name; $('sKey').value = S.key; $('sWorker').value = S.worker || WORKER;
  renderReqs(); sheet.hidden = false; $('closeSettings').focus();
}
function closeSettings() {
  const cap = parseNum($('sCapital').value); if (cap > 0) S.capital = cap;
  const min = parseNum($('sMinGain').value); if (min >= 0) S.minGain = min;
  S.share = clamp(+$('sShare').value || 100, 1, 100); S.flipper = +$('sFlipper').value; S.buyMode = $('sBuyMode').value;
  S.forge = clamp(+$('sForge').value || 2, 1, 7); S.derpy = $('sDerpy').value; S.refresh = clamp(+$('sRefresh').value || 60, 20, 600);
  S.ah = $('sAh').checked; S.name = $('sName').value.trim(); S.key = $('sKey').value.trim(); S.worker = $('sWorker').value.trim();
  save(); sheet.hidden = true; schedule(); compute(); render(); $('openSettings').focus();
}
$('openSettings').addEventListener('click', openSettings);
$('closeSettings').addEventListener('click', closeSettings);
sheet.addEventListener('click', e => { if (e.target === sheet) closeSettings(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !sheet.hidden) closeSettings(); });
$('loadProfile').addEventListener('click', () => { S.name = $('sName').value.trim(); S.key = $('sKey').value.trim(); S.worker = $('sWorker').value.trim(); save(); loadProfile(); });
$('reqFilter').addEventListener('input', renderReqs);
$('reqList').addEventListener('change', e => {
  const r = e.target.dataset.req; if (!r) return;
  if (e.target.checked) { S.reqOn[r] = 1; delete S.reqOff[r]; } else { S.reqOff[r] = 1; delete S.reqOn[r]; }
  save();
  const sm = e.target.parentElement.querySelector('small'); if (sm) sm.textContent = (e.target.checked ? '' : 'bloqué · ') + sm.textContent.replace(/^(inconnu|bloqué) · /, '');
});

/* ====================== Boucle ====================== */
async function refreshBazaar() {
  try { await loadBazaar(); compute(); render(); }
  catch (e) { $('status').textContent = 'Erreur de chargement du bazar : ' + e.message; }
}
let timer = null, ahTimer = null, endTimer = null, mayorTimer = null;
function schedule() {
  clearInterval(timer); timer = setInterval(refreshBazaar, S.refresh * 1000);
  clearInterval(ahTimer); if (S.ah) ahTimer = setInterval(() => { if (!document.hidden) loadAH(); }, 5 * 60 * 1000);
  clearInterval(mayorTimer); mayorTimer = setInterval(async () => { await loadMayor(); compute(); render(); }, 10 * 60 * 1000);
  clearInterval(endTimer); endTimer = setInterval(() => { if (!document.hidden) pollEnded(); }, 60 * 1000);
}
// Une page restée ouverte ou gardée par le navigateur tourne sur l'ancien code : on compare les fichiers utilisés à ceux du site.
const CODE = ['./', 'app.js', 'pepites.js', 'style.css'];
const readCode = cache => Promise.all(CODE.map(u => fetch(u, {cache}).then(r => { if (!r.ok) throw new Error(u); return r.text(); }))).then(t => t.join('\n'));
let codeNow = null;
async function checkCode() {
  try {
    if (codeNow === null) codeNow = await readCode('force-cache');
    if (await readCode('no-store') !== codeNow) $('stale').hidden = false;
  } catch (e) {}
}
$('reload').addEventListener('click', async () => { try { await readCode('reload'); } catch (e) {} location.reload(); });
checkCode(); document.addEventListener('visibilitychange', () => { if (!document.hidden) checkCode(); });
setInterval(() => { if (!document.hidden) checkCode(); }, 15 * 60 * 1000);

(async () => {
  render();
  try { await loadStatic(); } catch (e) { $('status').textContent = 'Données de recettes introuvables : ' + e.message; return; }
  await refreshBazaar();
  schedule();
  pollEnded();
  if (S.ah) loadAH();
  if (S.name && (S.key || S.worker || WORKER)) loadProfile();
})();
}
