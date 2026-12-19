// GET  /api/comments?slug=/2026/12/13/one-two/   → 댓글 목록
// POST /api/comments                             → 댓글 작성
import {
  type Env, type CommentRow, LIMITS, json, error, hmac, randomSalt, isAdmin,
  normalizeSlug, encodePath, verifyTurnstile, publicComment, listCacheKey,
} from '../../_lib/common';

const LIST_TTL = 60; // 초

export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const slug = normalizeSlug(new URL(request.url).searchParams.get('slug'));
  if (!slug) return error('잘못된 글 주소예요.');

  const cache = caches.default;
  const key = listCacheKey(request, slug);
  const hit = await cache.match(key);
  if (hit) return hit;

  const { results } = await env.DB.prepare(
    `SELECT id, parent_id, author, body, is_admin, status, created_at
       FROM comments
      WHERE post_slug = ?1 AND status != 'hidden'
      ORDER BY id ASC
      LIMIT 500`,
  ).bind(slug).all<CommentRow>();

  // 지워진 댓글은 답글이 달려 있을 때만 "삭제된 댓글"로 자리를 남긴다
  const hasReply = new Set(results.filter((c) => c.parent_id && c.status === 'visible').map((c) => c.parent_id));
  const comments = results
    .filter((c) => c.status === 'visible' || hasReply.has(c.id))
    .map(publicComment);

  const res = json({ comments }, 200, { 'Cache-Control': `public, max-age=${LIST_TTL}` });
  waitUntil(cache.put(key, res.clone()));
  return res;
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  let input: Record<string, unknown>;
  try { input = await request.json(); } catch { return error('요청 형식이 올바르지 않아요.'); }

  const admin = isAdmin(request, env);
  const slug = normalizeSlug(input.slug);
  const author = typeof input.author === 'string' ? input.author.trim() : '';
  const body = typeof input.body === 'string' ? input.body.replace(/\r\n/g, '\n').trim() : '';
  const password = typeof input.password === 'string' ? input.password : '';
  const parentId = input.parentId == null ? null : Number(input.parentId);

  if (!slug) return error('잘못된 글 주소예요.');
  if (!admin && (!author || author.length > LIMITS.author)) return error(`이름은 1~${LIMITS.author}자로 적어주세요.`);
  if (!body || body.length > LIMITS.body) return error(`댓글은 1~${LIMITS.body}자로 적어주세요.`);
  if (!admin && (password.length < 4 || password.length > LIMITS.password)) return error('비밀번호는 4자 이상 적어주세요.');
  if (parentId !== null && !Number.isInteger(parentId)) return error('잘못된 답글 대상이에요.');

  const ip = request.headers.get('CF-Connecting-IP') ?? '0.0.0.0';
  if (!admin && !(await verifyTurnstile(env, input.turnstileToken, ip))) return error('스팸 방지 확인에 실패했어요. 다시 시도해주세요.', 403);

  // 실제로 존재하는 글인지 확인 (정적 파일 조회)
  const page = await env.ASSETS.fetch(new URL(encodePath(slug), request.url));
  if (page.status !== 200) return error('존재하지 않는 글이에요.', 404);

  const ipHash = await hmac(env.HASH_PEPPER ?? '', `ip:${ip}`);
  if (!admin) {
    const recent = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM comments WHERE ip_hash = ?1 AND created_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-10 minutes')`,
    ).bind(ipHash).first<{ n: number }>();
    if ((recent?.n ?? 0) >= LIMITS.perIpPer10Min) return error('잠시 후에 다시 작성해주세요.', 429);
  }

  if (parentId !== null) {
    const parent = await env.DB.prepare(`SELECT id, parent_id FROM comments WHERE id = ?1 AND post_slug = ?2`)
      .bind(parentId, slug).first<{ id: number; parent_id: number | null }>();
    if (!parent) return error('답글 대상 댓글이 없어요.');
    if (parent.parent_id !== null) return error('답글에는 다시 답글을 달 수 없어요.');
  }

  let salt: string | null = null, hash: string | null = null;
  if (!admin) {
    salt = randomSalt();
    hash = await hmac(env.HASH_PEPPER ?? '', `pw:${salt}:${password}`);
  }

  const row = await env.DB.prepare(
    `INSERT INTO comments (post_slug, parent_id, author, body, password_salt, password_hash, is_admin, ip_hash, user_agent)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
     RETURNING id, parent_id, author, body, is_admin, status, created_at`,
  ).bind(
    slug, parentId, admin ? (author || '욱제') : author, body, salt, hash, admin ? 1 : 0, ipHash,
    (request.headers.get('User-Agent') ?? '').slice(0, 200),
  ).first<CommentRow>();

  waitUntil(caches.default.delete(listCacheKey(request, slug)));
  return json({ comment: publicComment(row!) }, 201);
};
