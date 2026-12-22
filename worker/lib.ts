export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** 관리자 토큰 (wrangler secret put ADMIN_TOKEN) */
  ADMIN_TOKEN?: string;
  /** 비밀번호/IP 해시용 서버 비밀값 (wrangler secret put HASH_PEPPER) */
  HASH_PEPPER?: string;
  /** Cloudflare Turnstile secret. 설정하면 댓글 작성 시 검증한다. */
  TURNSTILE_SECRET?: string;
  /** IP별 요청 속도 제한 (wrangler.toml [[ratelimits]]). 없으면 제한하지 않는다. */
  HIT_LIMIT?: RateLimit;
  WRITE_LIMIT?: RateLimit;
}

export const LIMITS = {
  author: 30,
  body: 3000,
  password: 64,
  perIpPer10Min: 5,
};

export function json(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

export function error(message: string, status = 400): Response {
  return json({ error: message }, status);
}

const enc = new TextEncoder();

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function hmac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret || 'dev-pepper'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}

/** 본문이 JSON 객체일 때만 돌려준다 (16KB 넘거나 객체가 아니면 null) */
export async function readObject(request: Request): Promise<Record<string, unknown> | null> {
  if (Number(request.headers.get('Content-Length') ?? '0') > 16_384) return null;
  let text: string;
  try { text = await request.text(); } catch { return null; }
  if (text.length > 16_384) return null;
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch { return null; }
}

/** 잠금·속도 제한에 쓰는 IP 키. IPv6 는 주소를 쉽게 바꿀 수 있어서 /64 단위로 묶는다. */
export function ipKey(ip: string): string {
  if (!ip.includes(':')) return ip;
  const [head, tail = ''] = ip.toLowerCase().split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const full = ip.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  return full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

export function clientIp(request: Request): string {
  return request.headers.get('CF-Connecting-IP') ?? '0.0.0.0';
}

/** 속도 제한에 걸리면 true (바인딩이 없으면 항상 false) */
export async function rateLimited(limiter: RateLimit | undefined, key: string): Promise<boolean> {
  if (!limiter) return false;
  try { return !(await limiter.limit({ key })).success; } catch { return false; }
}

export function randomSalt(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return toHex(b.buffer);
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export type AdminState = 'none' | 'ok' | 'bad' | 'locked';

export const ADMIN_LOCK = { maxFailures: 5, windowMinutes: 60 };

/**
 * Authorization: Bearer <ADMIN_TOKEN> 확인.
 * 토큰을 보내지 않았으면 'none'. 틀리면 기록해 두고, 같은 IP가 1시간에 5번 틀리면 'locked'.
 */
export async function adminAuth(request: Request, env: Env, ctx?: ExecutionContext): Promise<AdminState> {
  const h = request.headers.get('Authorization') ?? '';
  if (!h.startsWith('Bearer ')) return 'none';
  const given = h.slice(7);

  const pepper = env.HASH_PEPPER ?? '';
  const ipHash = await hmac(pepper, `ip:${ipKey(clientIp(request))}`);
  const recent = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM auth_failures
      WHERE ip_hash = ?1 AND created_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?2)`,
  ).bind(ipHash, `-${ADMIN_LOCK.windowMinutes} minutes`).first<{ n: number }>();
  if ((recent?.n ?? 0) >= ADMIN_LOCK.maxFailures) return 'locked';

  // 길이가 달라도 시간 차이가 나지 않도록 HMAC 값끼리 비교
  if (env.ADMIN_TOKEN && given) {
    const [a, b] = await Promise.all([hmac(pepper, `admin:${given}`), hmac(pepper, `admin:${env.ADMIN_TOKEN}`)]);
    if (timingSafeEqual(a, b)) return 'ok';
  }

  const record = env.DB.batch([
    env.DB.prepare(`INSERT INTO auth_failures (ip_hash) VALUES (?1)`).bind(ipHash),
    env.DB.prepare(`DELETE FROM auth_failures WHERE created_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 day')`),
  ]);
  if (ctx) ctx.waitUntil(record); else await record;
  return 'bad';
}

/** 실패 기록 없이 관리자 토큰만 확인 (방문 기록의 '내 방문' 표시용) */
export async function isAdminRequest(request: Request, env: Env): Promise<boolean> {
  const h = request.headers.get('Authorization') ?? '';
  if (!h.startsWith('Bearer ') || !env.ADMIN_TOKEN) return false;
  const pepper = env.HASH_PEPPER ?? '';
  const [a, b] = await Promise.all([hmac(pepper, `admin:${h.slice(7)}`), hmac(pepper, `admin:${env.ADMIN_TOKEN}`)]);
  return timingSafeEqual(a, b);
}

/** 'ok' 가 아니면 돌려줄 오류 응답 (토큰을 안 보냈으면 null) */
export function adminError(state: AdminState): Response | null {
  if (state === 'locked') return error('관리자 비밀번호를 너무 많이 틀렸어요. 1시간 뒤에 다시 시도해주세요.', 429);
  if (state === 'bad') return error('관리자 비밀번호가 맞지 않아요. /admin/ 에서 다시 입력해주세요.', 401);
  return null;
}

/**
 * 방문자가 쓸 수 없는 이름. 정확히 같은 이름만 막되, 대소문자·유니코드 조합 방식·
 * 보이지 않는 문자·공백만 다른 것("Wookje", "욱\u200b제", "욱 제")은 같은 이름으로 본다.
 */
const RESERVED_NAMES = new Set(['권욱제', '욱제', 'wookje']);
export function isReservedName(name: string): boolean {
  const n = name.normalize('NFKC').replace(/[\s\u200b-\u200f\u2060-\u2064\ufeff\u3164\u115f\u1160\uffa0]/g, '').toLowerCase();
  return RESERVED_NAMES.has(n);
}

/** 글 경로 정규화: '/2026/12/13/one-two/' 형태 (디코딩된 문자열) */
export function normalizeSlug(slug: unknown): string | null {
  if (typeof slug !== 'string') return null;
  let s = slug.trim();
  try { s = decodeURIComponent(s); } catch { return null; }
  if (!/^\/\d{4}\/\d{2}\/\d{2}\/[^/]+\/$/.test(s) || s.length > 300) return null;
  return s;
}

export function encodePath(s: string): string {
  return s.split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

export async function verifyTurnstile(env: Env, token: unknown, ip: string): Promise<boolean> {
  if (!env.TURNSTILE_SECRET) return true;
  if (typeof token !== 'string' || !token) return false;
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET);
  form.append('response', token);
  form.append('remoteip', ip);
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
    const data = (await r.json()) as { success?: boolean };
    return !!data.success;
  } catch { return false; }
}

export type CommentRow = {
  id: number;
  parent_id: number | null;
  author: string;
  body: string;
  is_admin: number;
  status: string;
  created_at: string;
};

export function publicComment(c: CommentRow) {
  const deleted = c.status !== 'visible';
  return {
    id: c.id,
    parentId: c.parent_id,
    author: deleted ? '' : c.author,
    body: deleted ? '' : c.body,
    isAdmin: !!c.is_admin,
    deleted,
    createdAt: c.created_at,
  };
}

/** 같은 데이터센터 캐시 키 (목록 응답 캐싱용) */
export function listCacheKey(request: Request, slug: string): Request {
  const u = new URL(request.url);
  return new Request(`${u.origin}/api/comments?slug=${encodeURIComponent(slug)}`, { method: 'GET' });
}
