export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** 관리자 토큰 (wrangler secret put ADMIN_TOKEN) */
  ADMIN_TOKEN?: string;
  /** 비밀번호/IP 해시용 서버 비밀값 (wrangler secret put HASH_PEPPER) */
  HASH_PEPPER?: string;
  /** Cloudflare Turnstile secret. 설정하면 댓글 작성 시 검증한다. */
  TURNSTILE_SECRET?: string;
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

export const ADMIN_LOCK = { maxFailures: 10, windowMinutes: 15 };

/**
 * Authorization: Bearer <ADMIN_TOKEN> 확인.
 * 토큰을 보내지 않았으면 'none'. 틀리면 기록해 두고, 같은 IP가 15분에 10번 넘게 틀리면 'locked'.
 */
export async function adminAuth(request: Request, env: Env, ctx?: ExecutionContext): Promise<AdminState> {
  const h = request.headers.get('Authorization') ?? '';
  if (!h.startsWith('Bearer ')) return 'none';
  const given = h.slice(7);

  const ip = request.headers.get('CF-Connecting-IP') ?? '0.0.0.0';
  const pepper = env.HASH_PEPPER ?? '';
  const ipHash = await hmac(pepper, `ip:${ip}`);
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

/** 'ok' 가 아니면 돌려줄 오류 응답 (토큰을 안 보냈으면 null) */
export function adminError(state: AdminState): Response | null {
  if (state === 'locked') return error(`관리자 토큰을 너무 많이 틀렸어요. ${ADMIN_LOCK.windowMinutes}분 뒤에 다시 시도해주세요.`, 429);
  if (state === 'bad') return error('관리자 토큰이 맞지 않아요. /admin/ 에서 다시 입력해주세요.', 401);
  return null;
}

/** 방문자가 쓸 수 없는 이름 (앞뒤 공백을 뺀 값이 정확히 같을 때만 거부) */
const RESERVED_NAMES = new Set(['권욱제', '욱제', 'wookje']);
export function isReservedName(name: string): boolean {
  return RESERVED_NAMES.has(name.trim());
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
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  const data = (await r.json()) as { success?: boolean };
  return !!data.success;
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
