// Cloudflare Worker — 정적 파일(dist/)은 Cloudflare가 Worker 없이 바로 내보내고,
// /api/* 요청만 이 코드가 처리한다 (wrangler.toml 의 run_worker_first).
//
//   GET    /api/comments?slug=/2026/12/13/one-two/   댓글 목록
//   POST   /api/comments                             댓글 작성
//   DELETE /api/comments/:id   { password }          댓글 삭제 (관리자는 토큰만)
//   PATCH  /api/comments/:id   { status }            숨김/복구 (관리자)
//   GET    /api/admin/comments?before=<id>           최근 댓글 (관리자)
//   GET    /api/views?slug=...                       조회수
//   POST   /api/views   { slug }                     조회수 +1 (봇은 세지 않음)
import {
  type Env, type CommentRow, LIMITS, json, error, hmac, randomSalt, adminAuth, adminError, isReservedName, timingSafeEqual,
  normalizeSlug, encodePath, verifyTurnstile, publicComment, listCacheKey,
} from './lib';

const LIST_TTL = 60; // 초

async function listComments(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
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
  ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

async function createComment(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  let input: Record<string, unknown>;
  try { input = await request.json(); } catch { return error('요청 형식이 올바르지 않아요.'); }

  const auth = await adminAuth(request, env, ctx);
  const authErr = adminError(auth);
  if (authErr) return authErr;
  const admin = auth === 'ok';
  const slug = normalizeSlug(input.slug);
  const author = typeof input.author === 'string' ? input.author.trim() : '';
  const body = typeof input.body === 'string' ? input.body.replace(/\r\n/g, '\n').trim() : '';
  const password = typeof input.password === 'string' ? input.password : '';
  const parentId = input.parentId == null ? null : Number(input.parentId);

  if (!slug) return error('잘못된 글 주소예요.');
  if (!admin && (!author || author.length > LIMITS.author)) return error(`이름은 1~${LIMITS.author}자로 적어주세요.`);
  if (!admin && isReservedName(author)) return error('이 이름은 사용할 수 없어요. 다른 이름을 적어주세요.');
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
    slug, parentId, admin ? (author || '권욱제') : author, body, salt, hash, admin ? 1 : 0, ipHash,
    (request.headers.get('User-Agent') ?? '').slice(0, 200),
  ).first<CommentRow>();

  ctx.waitUntil(caches.default.delete(listCacheKey(request, slug)));
  return json({ comment: publicComment(row!) }, 201);
}

type Row = { id: number; post_slug: string; password_salt: string | null; password_hash: string | null; status: string };

function loadRow(env: Env, id: number) {
  return env.DB.prepare(`SELECT id, post_slug, password_salt, password_hash, status FROM comments WHERE id = ?1`)
    .bind(id).first<Row>();
}

async function deleteComment(request: Request, env: Env, ctx: ExecutionContext, id: number): Promise<Response> {
  const row = await loadRow(env, id);
  if (!row || row.status === 'deleted') return error('이미 없는 댓글이에요.', 404);

  const auth = await adminAuth(request, env, ctx);
  const authErr = adminError(auth);
  if (authErr) return authErr;
  if (auth !== 'ok') {
    let input: { password?: unknown } = {};
    try { input = await request.json(); } catch { /* empty */ }
    const pw = typeof input.password === 'string' ? input.password : '';
    if (!row.password_salt || !row.password_hash) return error('비밀번호가 맞지 않아요.', 403);
    const h = await hmac(env.HASH_PEPPER ?? '', `pw:${row.password_salt}:${pw}`);
    if (!timingSafeEqual(h, row.password_hash)) return error('비밀번호가 맞지 않아요.', 403);
  }

  await env.DB.prepare(`UPDATE comments SET status = 'deleted' WHERE id = ?1`).bind(id).run();
  ctx.waitUntil(caches.default.delete(listCacheKey(request, row.post_slug)));
  return json({ ok: true });
}

async function setStatus(request: Request, env: Env, ctx: ExecutionContext, id: number): Promise<Response> {
  const auth = await adminAuth(request, env, ctx);
  if (auth !== 'ok') return adminError(auth) ?? error('권한이 없어요.', 401);
  let input: { status?: unknown } = {};
  try { input = await request.json(); } catch { /* empty */ }
  if (input.status !== 'visible' && input.status !== 'hidden') return error('status 는 visible 또는 hidden 이어야 해요.');
  const row = await loadRow(env, id);
  if (!row) return error('없는 댓글이에요.', 404);
  await env.DB.prepare(`UPDATE comments SET status = ?1 WHERE id = ?2`).bind(input.status, id).run();
  ctx.waitUntil(caches.default.delete(listCacheKey(request, row.post_slug)));
  return json({ ok: true });
}

async function adminList(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const auth = await adminAuth(request, env, ctx);
  if (auth !== 'ok') return adminError(auth) ?? error('권한이 없어요.', 401);
  const before = Number(new URL(request.url).searchParams.get('before') ?? '0');
  const cols = 'id, post_slug, parent_id, author, body, is_admin, status, created_at';
  const stmt = before > 0
    ? env.DB.prepare(`SELECT ${cols} FROM comments WHERE id < ?1 ORDER BY id DESC LIMIT 50`).bind(before)
    : env.DB.prepare(`SELECT ${cols} FROM comments ORDER BY id DESC LIMIT 50`);
  const { results } = await stmt.all();
  return json({ comments: results }, 200, { 'Cache-Control': 'no-store' });
}

const BOT_UA = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|headless|lighthouse|monitor/i;

async function getViews(request: Request, env: Env): Promise<Response> {
  const slug = normalizeSlug(new URL(request.url).searchParams.get('slug'));
  if (!slug) return error('잘못된 글 주소예요.');
  const row = await env.DB.prepare(`SELECT views FROM post_views WHERE post_slug = ?1`).bind(slug).first<{ views: number }>();
  return json({ views: row?.views ?? 0 }, 200, { 'Cache-Control': 'no-store' });
}

async function addView(request: Request, env: Env): Promise<Response> {
  let input: { slug?: unknown } = {};
  try { input = await request.json(); } catch { return error('요청 형식이 올바르지 않아요.'); }
  const slug = normalizeSlug(input.slug);
  if (!slug) return error('잘못된 글 주소예요.');

  if (BOT_UA.test(request.headers.get('User-Agent') ?? '')) {
    const row = await env.DB.prepare(`SELECT views FROM post_views WHERE post_slug = ?1`).bind(slug).first<{ views: number }>();
    return json({ views: row?.views ?? 0 });
  }

  // 실제로 존재하는 글만 센다
  const page = await env.ASSETS.fetch(new URL(encodePath(slug), request.url));
  if (page.status !== 200) return error('존재하지 않는 글이에요.', 404);

  const row = await env.DB.prepare(
    `INSERT INTO post_views (post_slug, views) VALUES (?1, 1)
     ON CONFLICT (post_slug) DO UPDATE SET views = views + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
     RETURNING views`,
  ).bind(slug).first<{ views: number }>();
  return json({ views: row?.views ?? 0 }, 200, { 'Cache-Control': 'no-store' });
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const { pathname } = new URL(request.url);
    const method = request.method;

    try {
      if (pathname === '/api/comments') {
        if (method === 'GET') return await listComments(request, env, ctx);
        if (method === 'POST') return await createComment(request, env, ctx);
        return error('허용되지 않는 요청이에요.', 405);
      }
      const m = pathname.match(/^\/api\/comments\/(\d+)$/);
      if (m) {
        const id = Number(m[1]);
        if (method === 'DELETE') return await deleteComment(request, env, ctx, id);
        if (method === 'PATCH') return await setStatus(request, env, ctx, id);
        return error('허용되지 않는 요청이에요.', 405);
      }
      if (pathname === '/api/admin/comments' && method === 'GET') return await adminList(request, env, ctx);
      if (pathname === '/api/views') {
        if (method === 'GET') return await getViews(request, env);
        if (method === 'POST') return await addView(request, env);
        return error('허용되지 않는 요청이에요.', 405);
      }
    } catch (e) {
      console.error(e);
      // D1 마이그레이션을 아직 적용하지 않은 경우 원인을 바로 알 수 있게
      if (/no such table/i.test(String(e))) {
        return error('DB 테이블이 아직 없어요. 프로젝트 폴더에서 npm run db:migrate:remote 를 실행해주세요.', 500);
      }
      return error('서버 오류가 났어요.', 500);
    }

    if (pathname.startsWith('/api/')) return error('없는 API예요.', 404);
    // 그 밖의 요청은 정적 파일로 (run_worker_first 패턴 밖이라 보통 여기까지 오지 않음)
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
