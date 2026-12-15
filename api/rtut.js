// Players and champions for /rtut (Saveliy's Racing Game).
// Storage: Upstash Redis connected to this Vercel project (env KV_REST_API_URL / KV_REST_API_TOKEN).
const KV = 'rtut:v', KC = 'rtut:vc', KCH = 'rtut:champ';

function store() {
  const e = process.env;
  let url = e.KV_REST_API_URL || e.UPSTASH_REDIS_REST_URL;
  let tok = e.KV_REST_API_TOKEN || e.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !tok) {
    for (const k of Object.keys(e)) {
      if (!url && /(REST_API_URL|REDIS_REST_URL)$/.test(k)) url = e[k];
      if (!tok && /(REST_API_TOKEN|REDIS_REST_TOKEN)$/.test(k) && !/READ_ONLY/.test(k)) tok = e[k];
    }
  }
  return url && tok ? { url: url.replace(/\/$/, ''), tok } : null;
}

async function pipe(c, cmds) {
  const r = await fetch(c.url + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + c.tok, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) throw new Error('store ' + r.status);
  const out = await r.json();
  return out.map((x) => { if (x.error) throw new Error(x.error); return x.result; });
}

const clean = (n) => String(n || '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16);

async function snapshot(c) {
  const [v, cnt, ch, total] = await pipe(c, [
    ['ZREVRANGE', KV, 0, 299, 'WITHSCORES'],
    ['HGETALL', KC],
    ['LRANGE', KCH, 0, 2],
    ['ZCARD', KV],
  ]);
  const counts = {};
  for (let i = 0; i < (cnt || []).length; i += 2) counts[cnt[i]] = +cnt[i + 1];
  const visitors = [];
  for (let i = 0; i < (v || []).length; i += 2) visitors.push({ n: v[i], t: +v[i + 1], c: counts[v[i]] || 1 });
  const champions = (ch || []).map((x) => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean);
  return { ok: true, visitors, champions, total: +total || 0 };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const c = store();
  if (!c) return res.status(200).json({ ok: false, error: 'no-store' });
  try {
    if (req.method === 'POST') {
      let b = req.body;
      if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }
      b = b || {};
      const n = clean(b.name);
      if (!n) return res.status(400).json({ ok: false, error: 'name' });
      if (b.type === 'visit') {
        await pipe(c, [['ZADD', KV, Date.now(), n], ['HINCRBY', KC, n, 1]]);
      } else if (b.type === 'score') {
        const s = Math.floor(+b.score);
        if (!(s > 0 && s < 5e7)) return res.status(400).json({ ok: false, error: 'score' });
        const [top] = await pipe(c, [['LINDEX', KCH, 0]]);
        let rec = 0;
        try { rec = top ? JSON.parse(top).s : 0; } catch (e) { rec = 0; }
        if (s > rec) await pipe(c, [['LPUSH', KCH, JSON.stringify({ n, s, t: Date.now() })], ['LTRIM', KCH, 0, 49]]);
      } else {
        return res.status(400).json({ ok: false, error: 'type' });
      }
    } else if (req.method !== 'GET') {
      return res.status(405).json({ ok: false });
    }
    return res.status(200).json(await snapshot(c));
  } catch (e) {
    return res.status(500).json({ ok: false, error: String((e && e.message) || e) });
  }
};
