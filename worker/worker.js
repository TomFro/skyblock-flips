// Mini-serveur Cloudflare Worker : lit ton profil Skyblock avec juste ton pseudo.
// La clé API Hypixel reste ici, dans le secret HYPIXEL_KEY, jamais dans la page.
// Il ne fait QUE ça (pas un proxy ouvert de l'API Hypixel) et ne répond qu'à ta page.
const ORIGINS = ['https://tomfro.github.io', 'http://localhost:8765'];

export default {
  async fetch(req, env, ctx) {
    const origin = req.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0],
      'Vary': 'Origin',
      'Content-Type': 'application/json; charset=utf-8',
    };
    const out = (obj, status = 200, extra = {}) => new Response(JSON.stringify(obj), {status, headers: {...cors, ...extra}});
    if (req.method === 'OPTIONS') return new Response(null, {headers: {...cors, 'Access-Control-Allow-Methods': 'GET'}});

    const url = new URL(req.url);
    const name = (url.searchParams.get('name') || '').trim();
    const given = (url.searchParams.get('uuid') || '').replace(/-/g, '').toLowerCase();
    if (url.pathname !== '/profile' || !/^\w{1,16}$/.test(name)) return out({error: 'usage : /profile?name=TonPseudo'}, 400);
    if (!env.HYPIXEL_KEY) return out({error: 'secret HYPIXEL_KEY manquant dans le Worker'}, 500);

    const cacheKey = new Request('https://cache.local/profile/' + name.toLowerCase());
    const cached = await caches.default.match(cacheKey);
    if (cached) return new Response(cached.body, {headers: cors});

    // Mojang bloque souvent les serveurs Cloudflare : on prend l'UUID donné par la page, sinon on essaie plusieurs services.
    let uuid = /^[0-9a-f]{32}$/.test(given) ? given : null, realName = name;
    const lookups = [
      ['https://api.minecraftservices.com/minecraft/profile/lookup/name/', j => j.id],
      ['https://api.mojang.com/users/profiles/minecraft/', j => j.id],
      ['https://playerdb.co/api/player/minecraft/', j => j.data && j.data.player && j.data.player.raw_id],
    ];
    for (const [base, pick] of lookups) {
      if (uuid) break;
      try {
        const r = await fetch(base + encodeURIComponent(name), {headers: {'User-Agent': 'skyblock-profil-worker'}});
        if (r.ok) uuid = pick(await r.json()) || null;
      } catch (e) {}
    }
    if (!uuid) return out({error: 'pseudo introuvable'}, 404);

    const r = await fetch('https://api.hypixel.net/v2/skyblock/profiles?uuid=' + uuid, {headers: {'API-Key': env.HYPIXEL_KEY}});
    const data = await r.json().catch(() => ({}));
    if (!r.ok || !data.success) return out({error: 'Hypixel : ' + (data.cause || r.status)}, 502);

    // On ne renvoie que ce dont la page a besoin.
    const profiles = (data.profiles || []).map(p => {
      const unlocked = new Set();
      for (const m of Object.values(p.members || {})) for (const t of (m.player_data?.unlocked_coll_tiers || [])) unlocked.add(t);
      const me = (p.members || {})[uuid] || {};
      return {
        cute_name: p.cute_name, selected: !!p.selected, game_mode: p.game_mode || 'normal',
        unlocked: [...unlocked],
        hotm_xp: me.mining_core?.experience ?? null,
      };
    });
    const body = JSON.stringify({name: realName, uuid, profiles});
    ctx.waitUntil(caches.default.put(cacheKey, new Response(body, {headers: {'Cache-Control': 'max-age=300'}})));
    return new Response(body, {headers: cors});
  },
};
