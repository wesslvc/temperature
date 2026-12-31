import crypto from 'node:crypto';
import page from './index.html';
import icon from './icon.svg';
import apple from './apple-icon.png';
import ui from './seorisae-ui.css'; // seorisae.com/seorisae-ui.css 를 그대로 복사한 것
// 우리 집 조명 스위치. 현대HT 홈서비스 웹앱과 같은 요청으로 조명만 읽고 켜고 끈다.
// 비밀값이 하나라도 없거나 LIGHT_PASS가 8자보다 짧으면 아무것도 열리지 않는다.
const PASS = 'hTsEcret', DAYS = 90, COOKIE = '__Host-light';
const sha = (s) => crypto.createHash('sha256').update(s).digest();
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const ready = (env) => !!(env.HT_ID && env.HT_PW && (env.HT_HOUSE || '').split('/').length === 3 && (env.LIGHT_PASS || '').length >= 8);
const json = (o, status = 200, h = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...h } });
class Err extends Error { constructor(code, status = 502) { super(code); this.code = code; this.status = status; } }

// 누구나 받는 파일 (화면 꾸밈뿐)
const MANIFEST = JSON.stringify({ name: '조명', short_name: '조명', start_url: '/', display: 'standalone', background_color: '#101113', theme_color: '#101113', icons: [{ src: '/icon.svg', type: 'image/svg+xml', sizes: 'any', purpose: 'any maskable' }, { src: '/apple-icon.png', type: 'image/png', sizes: '180x180' }] });
const FILES = { '/seorisae-ui.css': [ui, 'text/css; charset=utf-8'], '/icon.svg': [icon, 'image/svg+xml'], '/apple-icon.png': [apple, 'image/png'], '/manifest.webmanifest': [MANIFEST, 'application/manifest+json'] };

// 로그인 표: 만료시각.서명 (비밀번호를 바꾸면 모든 기기가 풀린다)
const sign = (env, exp) => crypto.createHmac('sha256', env.LIGHT_PASS + '\n' + env.HT_PW).update('light:' + exp).digest('base64url');
const setCookie = (v, age) => COOKIE + '=' + v + '; Path=/; Max-Age=' + age + '; HttpOnly; Secure; SameSite=Strict';
function authed(req, env) {
  const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)__Host-light=(\d+)\.([\w-]+)/);
  return !!m && +m[1] > Date.now() && same(m[2], sign(env, m[1]));
}

// ---- 단축어(아이폰 뒷면 탭) ----
// 방마다 주소 하나: /t/전등번호들/서명. 그 전등들을 켜고 끄는 것만 된다. LIGHT_PASS를 바꾸면 예전 주소는 못 쓴다
const tapSign = (env, ids) => crypto.createHmac('sha256', env.LIGHT_PASS + '\n' + env.HT_PW).update('tap:' + ids).digest('base64url').slice(0, 32);
const text = (s, status = 200) => new Response(s, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
const MINE = { 침실1: '내 방' }; let names = null;
async function tap(env, ids) {
  const get = (id) => ht(env, '/proxy/ctoc/lights/' + id).then(power, () => null);
  // 로그인을 먼저 끝내고 한꺼번에 묻는다 (현대HT가 한 번에 0.6초쯤 걸려서 차례로 하면 느리다)
  if (stale()) await login(env);
  // 방 이름은 상태와 같이 물어서 더 느려지지 않는다. 못 받으면 이름 없이 답한다
  const [name, ...now] = await Promise.all([names || devices(env).then((L) => (names = place(L)), () => null), ...ids.map(get)]);
  const room = name?.[ids[0]]?.room, who = room ? (MINE[room] || room) + ' ' : '';
  if (now.every((x) => x == null)) return text('현대HT가 응답하지 않습니다.', 502);
  const on = !now.includes(true); // 하나라도 켜져 있으면 끄고, 다 꺼져 있으면 켠다
  const put = (id) => ht(env, '/proxy/ctoc/lights/' + id, 'PUT', { commandList: [{ command: 'power', value: on ? 'on' : 'off' }] }).then(power, () => null);
  const todo = ids.filter((_, i) => now[i] !== on), did = await Promise.all(todo.map(put)); let bad = 0;
  for (const [i, id] of todo.entries()) if (did[i] !== on && (await put(id)) !== on) bad++; // 안 된 것만 하나씩 다시
  return bad ? text('전등 ' + bad + '개가 반응하지 않았습니다.', 502) : text(on ? '💡 ' + who + '조명 켜짐' : '🌙 ' + who + '조명 꺼짐');
}

// ---- 현대HT ----
// 웹앱의 CryptoJS.AES.encrypt(text, PASS)와 같은 형식
function enc(text) {
  const salt = crypto.randomBytes(8); let d = Buffer.alloc(0), prev = Buffer.alloc(0);
  while (d.length < 48) { prev = crypto.createHash('md5').update(Buffer.concat([prev, Buffer.from(PASS), salt])).digest(); d = Buffer.concat([d, prev]); }
  const c = crypto.createCipheriv('aes-256-cbc', d.subarray(0, 32), d.subarray(32, 48));
  return Buffer.concat([Buffer.from('Salted__'), salt, c.update(text, 'utf8'), c.final()]).toString('base64');
}
let jar = null, jarAt = 0, blockedUntil = 0; // 로그인 상태는 잠깐 재사용
async function raw(env, cookies, path, method = 'GET', body) {
  let r; try {
    r = await fetch((env.HT_BASE || 'https://www2.hthomeservice.com') + path, { method, body: body && JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(12000),
      headers: { 'content-type': 'application/json', cookie: [...cookies].map(([k, v]) => k + '=' + v).join('; ') } });
  } catch { throw new Err('ht_down'); }
  for (const c of r.headers.getSetCookie()) { const kv = c.split(';')[0], i = kv.indexOf('='); cookies.set(kv.slice(0, i), kv.slice(i + 1)); }
  let j = null; try { j = JSON.parse(await r.text()); } catch {}
  return { status: r.status, j };
}
async function login(env) {
  // 계정이 틀렸을 때 계속 두드려 잠기지 않도록 10분 쉰다
  if (Date.now() < blockedUntil) throw new Err('ht_login');
  const c = new Map(), [siteId, dong, ho] = env.HT_HOUSE.split('/');
  const a = await raw(env, c, '/login', 'POST', { id: enc(env.HT_ID), password: enc(env.HT_PW), rememberMe: true });
  if (a.status >= 500) throw new Err('ht_down');
  if (a.status !== 200) { blockedUntil = Date.now() + 6e5; throw new Err('ht_login'); }
  const b = await raw(env, c, '/getctoctoken', 'POST', { siteId, dong, ho, clientId: 'HT-WEB', uuid: '' });
  if (b.status !== 200) throw new Err('ht_house');
  jar = c; jarAt = Date.now();
}
const stale = () => !jar || Date.now() - jarAt > 20 * 6e4;
async function ht(env, path, method, body) {
  if (stale()) await login(env);
  let r = await raw(env, jar, path, method, body);
  if ([301, 302, 401, 403].includes(r.status)) { jar = null; await login(env); r = await raw(env, jar, path, method, body); }
  if (r.status !== 200 || !r.j?.data) throw new Err('ht_fail');
  return r.j.data;
}
const power = (d) => { const v = d?.statusList?.find((x) => x.command === 'power')?.value; return v === 'on' ? true : v === 'off' ? false : null; };
const devices = async (env) => (await ht(env, '/proxy/ctoc/devices?deviceType=light')).deviceList || [];
// '침실1-2' = 침실1의 2번, '안방1-2' = 안방의 2번 (묶음이 하나뿐인 방은 숫자를 뗀다)
function place(L) {
  const P = L.map((d) => { const m = String(d.deviceLocation || '').match(/^(.*?)(\d+)-(\d+)$/); return { id: String(d.id), base: m ? m[1] : d.deviceLocation || '기타', g: m ? m[2] : '', n: m ? +m[3] : 1 }; });
  const gs = {}; P.forEach((x) => (gs[x.base] ||= new Set()).add(x.g));
  return Object.fromEntries(P.map((x) => [x.id, { room: gs[x.base].size > 1 ? x.base + x.g : x.base, n: x.n }]));
}
async function states(env, ids) {
  const out = {}; if (stale()) await login(env);
  for (let i = 0; i < ids.length; i += 6) await Promise.all(ids.slice(i, i + 6).map(async (id) => { out[id] = await ht(env, '/proxy/ctoc/lights/' + id).then(power, () => null); }));
  return out;
}
async function lights(env) {
  const L = await devices(env), at = place(L), out = [];
  // 목록에 상태가 없으면 하나씩 읽는다 (HT는 동시에 많이 물으면 오류를 내서 여섯 개씩)
  for (let i = 0; i < L.length; i += 6) out.push(...await Promise.all(L.slice(i, i + 6).map(async (d) => {
    let on = power(d); for (let k = 0; on == null && k < 2; k++) on = await ht(env, '/proxy/ctoc/lights/' + encodeURIComponent(d.id)).then(power, () => null);
    return { id: String(d.id), ...at[d.id], on }; })));
  return out;
}

async function api(req, env, path) {
  // 켜짐·꺼짐만 다시 확인: /api/states?ids=1,2 (벽 스위치로 바꾼 것을 따라가려고 화면이 자주 부름)
  if (path === '/api/states' && req.method === 'GET') {
    const ids = (new URL(req.url).searchParams.get('ids') || '').split(',');
    if (ids.length > 40 || !ids.every((x) => /^\d{4,10}$/.test(x))) return json({ error: 'bad' }, 400);
    const s = await states(env, [...new Set(ids)]); if (Object.values(s).every((x) => x == null)) throw new Err('ht_down');
    return json({ states: s });
  }
  if (path === '/api/lights' && req.method === 'GET') {
    const L = await lights(env), taps = {}; L.forEach((x) => (taps[x.room] ||= []).push(x.id));
    for (const r in taps) { const ids = taps[r].sort().join('-'); taps[r] = '/t/' + ids + '/' + tapSign(env, ids); }
    return json({ lights: L, taps });
  }
  if (path === '/api/lights' && req.method === 'POST') {
    const b = await req.json().catch(() => null), ids = b?.ids;
    if (typeof b?.on !== 'boolean' || !Array.isArray(ids) || !ids.length || ids.length > 40 || !ids.every((x) => /^\d{4,10}$/.test(x))) return json({ error: 'bad' }, 400);
    const out = []; // 월패드가 하나씩 처리하므로 차례로
    for (const id of new Set(ids)) out.push({ id, on: await ht(env, '/proxy/ctoc/lights/' + id, 'PUT', { commandList: [{ command: 'power', value: b.on ? 'on' : 'off' }] }).then(power, () => null) });
    return json({ lights: out });
  }
  return json({ error: 'not_found' }, 404);
}

export default {
  async fetch(req, env) {
    const u = new URL(req.url), path = u.pathname;
    try {
      if (path === '/' && req.method === 'GET') {
        const nonce = crypto.randomBytes(16).toString('base64');
        const state = !ready(env) ? 'setup' : authed(req, env) ? 'in' : 'out';
        return new Response(page.replaceAll('__NONCE__', nonce).replace('__STATE__', state), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'strict-transport-security': 'max-age=31536000',
          'content-security-policy': "default-src 'none'; script-src 'nonce-" + nonce + "'; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; font-src https://cdn.jsdelivr.net; img-src 'self'; manifest-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" } });
      }
      if (Object.hasOwn(FILES, path)) return new Response(FILES[path][0], { headers: { 'content-type': FILES[path][1], 'cache-control': 'public, max-age=3600', 'x-content-type-options': 'nosniff' } });
      if (path === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n');
      const t = path.match(/^\/t\/(\d{4,10}(?:-\d{4,10}){0,9})\/([\w-]{32})$/);
      if (t && ready(env) && same(t[2], tapSign(env, t[1]))) {
        // 브라우저로 잘못 열거나 메신저 미리보기가 건드려도 불이 바뀌지 않게
        if (!['GET', 'POST'].includes(req.method) || req.headers.get('sec-fetch-dest') === 'document' || /bot|facebookexternalhit|kakaotalk-scrap|preview/i.test(req.headers.get('user-agent') || '')) return text('이 주소는 단축어에서만 씁니다.', 403);
        return await tap(env, t[1].split('-'));
      }
      if (!path.startsWith('/api/')) return new Response('Not found', { status: 404 });
      if (!ready(env)) return json({ error: 'setup' }, 503);
      // 다른 사이트에서 몰래 보내는 요청 막기
      if (req.method !== 'GET' && req.headers.get('origin') !== u.origin) return json({ error: 'origin' }, 403);
      if (path === '/api/login' && req.method === 'POST') {
        const ip = req.headers.get('cf-connecting-ip') || 'x';
        if (!(await env.RL_IP.limit({ key: ip })).success || !(await env.RL_ALL.limit({ key: 'all' })).success) return json({ error: 'slow' }, 429);
        const b = await req.json().catch(() => null);
        if (typeof b?.pass !== 'string' || !same(b.pass, env.LIGHT_PASS)) return json({ error: 'pass' }, 401);
        const exp = Date.now() + DAYS * 864e5; return json({ ok: true }, 200, { 'set-cookie': setCookie(exp + '.' + sign(env, exp), DAYS * 86400) });
      }
      if (path === '/api/logout' && req.method === 'POST') return json({ ok: true }, 200, { 'set-cookie': setCookie('', 0) });
      if (!authed(req, env)) return json({ error: 'auth' }, 401);
      return await api(req, env, path);
    } catch (e) {
      console.error(e.code || e.message);
      return json({ error: e.code || 'fail' }, e.status || 500);
    }
  },
};
