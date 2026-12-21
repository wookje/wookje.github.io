// 페이지 방문 기록
//   POST /api/hit      모든 페이지가 열릴 때. 글이면 (24시간 1회) 조회수도 올린다.
//   POST /api/hit/end  페이지를 떠날 때 머문 시간·스크롤 (navigator.sendBeacon)
//   GET  /api/admin/hits  관리자: 기록 목록 + 요약
import { type Env, json, error, hmac, adminAuth, adminError, encodePath } from './lib';

export const HIT_KEEP_DAYS = 90;
const BOT_UA = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|headless|lighthouse|monitor|python-requests|curl\/|wget/i;
const OWN_HOSTS = /(^|\.)wookje\.dance$|\.workers\.dev$|^localhost$|^127\.0\.0\.1$/i;
const PAGE_TYPES = new Set(['post', 'home', 'list', 'tag', 'author', 'page', 'admin', '404', 'other']);
const POST_PATH = /^\/\d{4}\/\d{2}\/\d{2}\/[^/]+\/$/;

// 클라우드·호스팅 회사 네트워크 (사람이 집·회사·휴대폰에서 쓰는 통신사가 아님)
const DATACENTER_ORG = /amazon|aws|google (llc|cloud)|microsoft|azure|digitalocean|ovh|hetzner|linode|akamai|vultr|choopa|oracle|alibaba|aliyun|tencent|huawei cloud|contabo|leaseweb|m247|datacamp|scaleway|cloudflare|fastly|zscaler|psychz|hostroyale|hostinger|ionos|hostwinds|colocrossing|quadranet|g-core|gcore|kamatera|servers\.com|packet host|equinix|upcloud|netcup|hivelocity|webnx|tzulo|sharktech|bytedance|byteplus|amazon\.com|selectel|timeweb|fly\.io|render|vercel|heroku/i;
const HEADLESS_UA = /HeadlessChrome|PhantomJS|Puppeteer|Playwright|Selenium|Electron|SlimerJS|Splash/i;

/**
 * 크롤러·자동화 브라우저로 보이면 true → 기록도, 조회수도 남기지 않는다.
 * 한국 시간대(Asia/Seoul) 브라우저는 데이터센터·VPN IP 라도 사람으로 본다.
 */
function isAutomated(ua: string, input: Record<string, unknown>, asOrg: unknown): boolean {
  if (!ua || BOT_UA.test(ua) || HEADLESS_UA.test(ua)) return true;
  if (input.wd === true) return true; // navigator.webdriver
  const tz = typeof input.tz === 'string' ? input.tz : '';
  if (tz === 'Asia/Seoul') return false;
  if (!tz || /^(UTC|Etc\/.*|GMT)$/i.test(tz)) return true; // 서버 기본 시간대
  if (typeof asOrg === 'string' && DATACENTER_ORG.test(asOrg)) return true;
  return false;
}

const str = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.length > 0 ? v.slice(0, max) : null;
const int = (v: unknown, max: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(Math.round(v), max) : null;
const id = (v: unknown): string | null =>
  typeof v === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(v) ? v : null;

function decodePath(p: unknown): string | null {
  if (typeof p !== 'string' || !p.startsWith('/') || p.length > 500) return null;
  try { p = decodeURIComponent(p); } catch { /* 그대로 */ }
  return (p as string).slice(0, 300);
}

export function deviceOf(ua: string): string {
  if (/ipad|tablet|(android(?!.*mobile))/i.test(ua)) return 'tablet';
  if (/mobi|iphone|ipod|android/i.test(ua)) return 'mobile';
  return 'desktop';
}

/** 간단한 UA 해석 (한국에서 흔한 인앱 브라우저 포함) */
export function parseUA(ua: string): { browser: string | null; browserVersion: string | null; os: string | null; osVersion: string | null } {
  const m = (re: RegExp) => ua.match(re);
  let browser: string | null = null, bv: string | null = null;
  const tests: [string, RegExp][] = [
    ['KakaoTalk', /KAKAOTALK[ /]([\d.]+)/i],
    ['NAVER 앱', /NAVER\(inapp;[^)]*?([\d.]+)\)/i],
    ['Instagram', /Instagram ([\d.]+)/i],
    ['Facebook', /FBAV\/([\d.]+)/i],
    ['Line', /Line\/([\d.]+)/i],
    ['Whale', /Whale\/([\d.]+)/i],
    ['Samsung Internet', /SamsungBrowser\/([\d.]+)/i],
    ['Edge', /Edg(?:e|A|iOS)?\/([\d.]+)/i],
    ['Opera', /(?:OPR|Opera)\/([\d.]+)/i],
    ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/i],
    ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/i],
    ['Safari', /Version\/([\d.]+).*Safari/i],
  ];
  for (const [name, re] of tests) {
    const r = m(re);
    if (r) { browser = name; bv = r[1].split('.').slice(0, 2).join('.'); break; }
  }
  let os: string | null = null, ov: string | null = null, r: RegExpMatchArray | null;
  if ((r = m(/(?:iPhone|iPad|iPod).*?OS ([\d_]+)/i))) { os = 'iOS'; ov = r[1].replace(/_/g, '.'); }
  else if ((r = m(/Android ([\d.]+)/i))) { os = 'Android'; ov = r[1]; }
  else if ((r = m(/Windows NT ([\d.]+)/i))) { os = 'Windows'; ov = ({ '10.0': '10/11', '6.3': '8.1', '6.2': '8', '6.1': '7' } as Record<string, string>)[r[1]] ?? r[1]; }
  else if ((r = m(/Mac OS X ([\d_]+)/i))) { os = 'macOS'; ov = r[1].replace(/_/g, '.'); }
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Linux/i.test(ua)) os = 'Linux';
  return { browser, browserVersion: bv, os, osVersion: ov };
}

/** 외부 사이트에서 왔으면 도메인과 경로(쿼리 제외). 블로그 안이면 null */
function externalReferrer(ref: unknown): { host: string; path: string } | null {
  if (typeof ref !== 'string' || !ref || ref.length > 2000) return null;
  try {
    const u = new URL(ref);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const host = u.hostname.replace(/^www\./, '').slice(0, 100);
    if (OWN_HOSTS.test(host)) return null;
    let path = u.pathname;
    try { path = decodeURIComponent(path); } catch { /* 그대로 */ }
    return { host, path: path.slice(0, 200) };
  } catch { return null; }
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  try { return JSON.parse(await request.text()); } catch { return {}; }
}

export async function handleHit(request: Request, env: Env, ctx: ExecutionContext, legacy?: { slug: string; ref: unknown }): Promise<Response> {
  const input = legacy ? { path: legacy.slug, ref: legacy.ref, count: true, type: 'post' } : await readJson(request);
  const path = decodePath(input.path);
  if (!path) return error('잘못된 주소예요.');
  const ua = request.headers.get('User-Agent') ?? '';
  const cf = ((request as unknown as { cf?: Record<string, unknown> }).cf ?? {}) as Record<string, unknown>;
  // 예전 글 페이지가 보내는 요청(legacy)은 시간대 정보가 없어서 UA 로만 판단
  const isBot = legacy ? (!ua || BOT_UA.test(ua) || HEADLESS_UA.test(ua)) : isAutomated(ua, input, cf.asOrganization);

  let type = typeof input.type === 'string' && PAGE_TYPES.has(input.type) ? input.type : 'other';
  const postSlug = POST_PATH.test(path) ? path : null;
  if (postSlug && type !== '404') type = 'post';
  if (!postSlug && type === 'post') type = 'other';

  // 글 조회수
  let views: number | null = null;
  let counted = 0;
  if (postSlug) {
    if (input.count === true && !isBot) {
      const page = await env.ASSETS.fetch(new URL(encodePath(postSlug), request.url));
      if (page.status === 200) {
        const row = await env.DB.prepare(
          `INSERT INTO post_views (post_slug, views) VALUES (?1, 1)
           ON CONFLICT (post_slug) DO UPDATE SET views = views + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
           RETURNING views`,
        ).bind(postSlug).first<{ views: number }>();
        views = row?.views ?? null;
        counted = 1;
      }
    }
    if (views === null) {
      const row = await env.DB.prepare(`SELECT views FROM post_views WHERE post_slug = ?1`).bind(postSlug).first<{ views: number }>();
      views = row?.views ?? 0;
    }
  }
  if (isBot) return json({ id: null, views }, 200, { 'Cache-Control': 'no-store' });

  const ip = request.headers.get('CF-Connecting-IP') ?? '0.0.0.0';
  const ipHash = await hmac(env.HASH_PEPPER ?? '', `ip:${ip}`);
  const u = parseUA(ua);
  const ref = externalReferrer(input.ref);
  const prev = typeof input.ref === 'string' && !ref ? (() => {
    try { const x = new URL(input.ref as string); return OWN_HOSTS.test(x.hostname) ? decodePath(x.pathname) : null; } catch { return null; }
  })() : null;
  const utm = (input.utm && typeof input.utm === 'object' ? input.utm : {}) as Record<string, unknown>;

  const row = await env.DB.prepare(
    `INSERT INTO hits (
       path, page_type, post_slug, title, counted,
       visitor_id, session_id, new_visitor, new_session, is_admin, ip_hash,
       referrer_host, referrer_path, prev_path, utm_source, utm_medium, utm_campaign,
       country, region, city, as_org, colo,
       device, browser, browser_version, os, os_version, user_agent,
       language, timezone, screen_w, screen_h, viewport_w, viewport_h, dpr, color_scheme
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22,
               ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30, ?31, ?32, ?33, ?34, ?35, ?36)
     RETURNING id`,
  ).bind(
    path, type, postSlug, str(input.title, 200), counted,
    id(input.vid), id(input.sid), input.newVisitor === true ? 1 : 0, input.newSession === true ? 1 : 0, input.admin === true ? 1 : 0, ipHash,
    ref?.host ?? null, ref?.path ?? null, prev, str(utm.source, 100), str(utm.medium, 100), str(utm.campaign, 100),
    str(cf.country, 8), str(cf.region, 80), str(cf.city, 80), str(cf.asOrganization, 120), str(cf.colo, 8),
    deviceOf(ua), u.browser, u.browserVersion, u.os, u.osVersion, ua.slice(0, 400),
    str(input.lang, 35), str(input.tz, 64), int(input.sw, 20000), int(input.sh, 20000), int(input.vw, 20000), int(input.vh, 20000),
    typeof input.dpr === 'number' && Number.isFinite(input.dpr) ? Math.min(Math.max(input.dpr, 0), 10) : null,
    input.scheme === 'dark' || input.scheme === 'light' ? input.scheme : null,
  ).first<{ id: number }>();

  if (Math.random() < 0.02) {
    ctx.waitUntil(env.DB.batch([
      env.DB.prepare(`DELETE FROM hits WHERE created_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?1)`).bind(`-${HIT_KEEP_DAYS} days`),
      env.DB.prepare(`DELETE FROM view_log WHERE created_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?1)`).bind(`-${HIT_KEEP_DAYS} days`),
    ]));
  }
  return json({ id: row?.id ?? null, views }, 200, { 'Cache-Control': 'no-store' });
}

/** 떠날 때: 같은 방문자 ID 로 보낸 경우에만 갱신 */
export async function handleHitEnd(request: Request, env: Env): Promise<Response> {
  const input = await readJson(request);
  const hitId = typeof input.id === 'number' ? input.id : NaN;
  const vid = id(input.vid);
  if (!Number.isInteger(hitId) || !vid) return new Response(null, { status: 204 });
  await env.DB.prepare(
    `UPDATE hits SET duration_ms = MAX(COALESCE(duration_ms, 0), ?1), scroll_pct = MAX(COALESCE(scroll_pct, 0), ?2)
      WHERE id = ?3 AND visitor_id = ?4 AND created_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 day')`,
  ).bind(int(input.duration, 86_400_000) ?? 0, int(input.scroll, 100) ?? 0, hitId, vid).run();
  return new Response(null, { status: 204 });
}

export async function adminHits(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const auth = await adminAuth(request, env, ctx);
  if (auth !== 'ok') return adminError(auth) ?? error('권한이 없어요.', 401);
  const q = new URL(request.url).searchParams;
  const before = Number(q.get('before') ?? '0');
  const scope = q.get('scope') === 'posts' ? 'posts' : 'all';
  const mine = q.get('mine') === '1'; // 내 방문 포함
  const visitor = id(q.get('visitor'));
  const session = id(q.get('session'));

  const where: string[] = [];
  const binds: unknown[] = [];
  if (!mine) where.push('is_admin = 0');
  if (scope === 'posts') where.push(`page_type = 'post'`);
  if (visitor) { binds.push(visitor); where.push(`visitor_id = ?${binds.length}`); }
  if (session) { binds.push(session); where.push(`session_id = ?${binds.length}`); }
  const base = where.length ? where.join(' AND ') : '1';
  const listWhere = before > 0 ? `${base} AND id < ?${binds.length + 1}` : base;
  const listBinds = before > 0 ? [...binds, before] : binds;

  const list = env.DB.prepare(
    `SELECT id, created_at, path, page_type, post_slug, title, counted, visitor_id, session_id, new_visitor, new_session, is_admin,
            referrer_host, referrer_path, prev_path, utm_source, utm_medium, utm_campaign,
            country, region, city, as_org, device, browser, browser_version, os, os_version,
            language, timezone, screen_w, screen_h, viewport_w, viewport_h, color_scheme, duration_ms, scroll_pct
       FROM hits WHERE ${listWhere} ORDER BY id DESC LIMIT 100`,
  ).bind(...listBinds);

  if (before > 0) {
    const { results } = await list.all();
    return json({ hits: results }, 200, { 'Cache-Control': 'no-store' });
  }

  const since14 = `created_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-14 days')`;
  const since7 = `created_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-7 days')`;
  const [hits, daily, topPages, topRefs, totals] = await env.DB.batch([
    list,
    env.DB.prepare(
      `SELECT date(created_at, '+9 hours') AS day, COUNT(*) AS views,
              COUNT(DISTINCT COALESCE(visitor_id, ip_hash)) AS visitors, COUNT(DISTINCT session_id) AS sessions
         FROM hits WHERE ${base} AND ${since14} GROUP BY day ORDER BY day`,
    ).bind(...binds),
    env.DB.prepare(
      `SELECT path, MAX(title) AS title, page_type, COUNT(*) AS views, COUNT(DISTINCT COALESCE(visitor_id, ip_hash)) AS visitors
         FROM hits WHERE ${base} AND ${since7} GROUP BY path ORDER BY views DESC LIMIT 10`,
    ).bind(...binds),
    env.DB.prepare(
      `SELECT COALESCE(referrer_host, '') AS host, COUNT(*) AS views
         FROM hits WHERE ${base} AND ${since7} AND (new_session = 1 OR referrer_host IS NOT NULL)
         GROUP BY host ORDER BY views DESC LIMIT 8`,
    ).bind(...binds),
    env.DB.prepare(`SELECT COALESCE(SUM(views), 0) AS total FROM post_views`),
  ]);
  return json({
    hits: hits.results,
    daily: daily.results,
    topPages: topPages.results,
    topRefs: topRefs.results,
    totalPostViews: (totals.results?.[0] as { total?: number } | undefined)?.total ?? 0,
    keepDays: HIT_KEEP_DAYS,
  }, 200, { 'Cache-Control': 'no-store' });
}
