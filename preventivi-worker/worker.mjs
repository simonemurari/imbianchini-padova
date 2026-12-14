const SITES = {
  'imbianchinipadova.it': { key: 'padova', label: 'Padova', to: 'PADOVA_TO', pages: ['/','/contatti/'] },
  'imbianchinitrento.it': { key: 'trento', label: 'Trento', to: 'TRENTO_TO', pages: ['/'] },
};
const MAX_BODY_BYTES = 8192;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const EMAIL = /^[^\s@<>(),;:\\"\[\]]+@[^\s@<>(),;:\\"\[\]]+\.[^\s@<>(),;:\\"\[\]]{2,}$/;
const TELEPHONE = /^[+\d ().-]{6,30}$/;

function response(status, data, origin) {
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    vary: 'Origin',
  };
  if (origin) {
    headers['access-control-allow-origin'] = origin;
    headers['access-control-allow-methods'] = 'GET, POST, OPTIONS';
    headers['access-control-allow-headers'] = 'Content-Type';
  }
  return new Response(status === 204 ? null : JSON.stringify(data), { status, headers });
}
async function requestJson(request) {
  const size = Number(request.headers.get('content-length'));
  if (!request.body || size > MAX_BODY_BYTES) throw new RangeError();
  const reader = request.body.getReader();
  const decode = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0, text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new RangeError();
      }
      text += decode.decode(value, { stream: true });
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(text + decode.decode());
}
function validate(body, site) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || body.privacy !== true ||
      !UUID.test(body.requestId ?? '') || !site.pages.includes(body.page)) return null;
  const limits = { name: 90, email: 254, phone: 30, zone: 100, message: 2500, token: 2048 };
  const clean = {};
  for (const [k, max] of Object.entries(limits)) {
    const v = body[k];
    if (typeof v !== 'string' || v.length > max) return null;
    clean[k] = v.trim();
    if (k !== 'message' && /[\x00-\x1f\x7f]/.test(clean[k])) return null;
  }
  if (!clean.name || !clean.zone || !clean.message || !clean.token ||
      (!clean.email && !clean.phone) || (clean.email && !EMAIL.test(clean.email)) ||
      (clean.phone && (!TELEPHONE.test(clean.phone) || clean.phone.replace(/\D/g,'').length < 6))) return null;
  return clean;
}
function configured(env, site) {
  return !!(env.ENABLED === 'true' && env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY &&
      env.RESEND_API_KEY && env.FROM_EMAIL && env[site.to] && env.FORM_RATE_LIMITER);
}
export function createWorker(upstream = fetch) {
  return { async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const origin = request.headers.get('origin') ?? '';
    const match = /^https:\/\/(imbianchinipadova\.it|imbianchinitrento\.it)$/.exec(origin);
    const hostname = match?.[1], site = SITES[hostname];
    if (!site) return response(403, { ok: false, code: 'origin' });
    const res = (status, data) => response(status, data, origin);
    if (!['/config','/preventivo'].includes(pathname)) return res(404, { ok:false });
    if (request.method === 'OPTIONS') return res(204);
    if (pathname === '/config' && request.method === 'GET') {
      return configured(env, site)
        ? res(200, { ok:true, siteKey:env.TURNSTILE_SITE_KEY })
        : res(503, { ok:false, code:'unavailable' });
    }
    if (pathname !== '/preventivo' || request.method !== 'POST') return res(405, { ok:false });
    if (!configured(env, site)) return res(503, { ok:false, code:'unavailable' });
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
      return res(415, { ok:false, code:'format' });
    }
    const ip = request.headers.get('CF-Connecting-IP');
    if (!ip) return res(403, {ok:false, code:'origin'});
    try {
      const limited = await env.FORM_RATE_LIMITER.limit({key: site.key + ':' + ip});
      if (!limited.success) return res(429, {ok:false, code:'limit'});
    } catch { return res(503, {ok:false, code:'unavailable'}); }
    let body;
    try { body = await requestJson(request); }
    catch (e) { return res(e instanceof RangeError ? 413 : 400, {ok:false, code:'format'}); }
    const fields = validate(body, site);
    if (!fields) return res(400, {ok:false, code:'fields'});
    try {
      const checked = await upstream('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method:'POST', headers:{'content-type':'application/json'},
        body: JSON.stringify({secret:env.TURNSTILE_SECRET_KEY,response:fields.token,remoteip:ip}),
        signal: AbortSignal.timeout(6000),
      });
      if (!checked.ok) return res(503, {ok:false, code:'unavailable'});
      const verdict = await checked.json();
      if (!verdict.success || verdict.hostname !== hostname || verdict.action !== 'preventivo') {
        return res(400, {ok:false, code:'challenge'});
      }
      const email = {
        from: env.FROM_EMAIL,
        to: [env[site.to]],
        subject: `[${site.label}] Richiesta di preventivo – ${fields.zone}`,
        text: [
          `Richiesta dal sito Imbianchini ${site.label}`,
          `Nome: ${fields.name}`, `Comune o quartiere: ${fields.zone}`,
          `Telefono: ${fields.phone || 'non indicato'}`, `Email: ${fields.email || 'non indicata'}`,
          '', fields.message,
        ].join('\n'),
        tags: [
          { name:'site', value:'imbianchini-' + site.key },
          { name:'channel', value:'preventivo_v2' },
          { name:'page', value:body.page === '/contatti/' ? 'contatti' : 'home' },
        ],
      };
      if (fields.email) email.reply_to = fields.email;
      const sent = await upstream('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + env.RESEND_API_KEY,
          'content-type': 'application/json',
          'idempotency-key': `preventivo-${site.key}-${body.requestId}`,
        },
        body: JSON.stringify(email), signal: AbortSignal.timeout(8500),
      });
      if (!sent.ok) return res(502, {ok:false, code:'send'});
      const result = await sent.json();
      if (typeof result.id !== 'string' || !result.id) return res(502, {ok:false, code:'send'});
      return res(200, {ok:true});
    } catch { return res(502, {ok:false, code:'send'}); }
  }};
}
export default createWorker();
