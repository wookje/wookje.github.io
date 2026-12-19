// DELETE /api/comments/:id   body: { password }  (관리자는 Authorization: Bearer <ADMIN_TOKEN>)
// PATCH  /api/comments/:id   body: { status: 'visible' | 'hidden' }  (관리자 전용: 숨김/복구)
import { type Env, json, error, hmac, isAdmin, timingSafeEqual, listCacheKey } from '../../_lib/common';

type Row = { id: number; post_slug: string; password_salt: string | null; password_hash: string | null; status: string };

async function load(env: Env, id: number) {
  return env.DB.prepare(`SELECT id, post_slug, password_salt, password_hash, status FROM comments WHERE id = ?1`)
    .bind(id).first<Row>();
}

export const onRequestDelete: PagesFunction<Env> = async ({ request, env, params, waitUntil }) => {
  const id = Number(params.id);
  if (!Number.isInteger(id)) return error('잘못된 댓글이에요.');
  const row = await load(env, id);
  if (!row || row.status === 'deleted') return error('이미 없는 댓글이에요.', 404);

  if (!isAdmin(request, env)) {
    let input: { password?: unknown } = {};
    try { input = await request.json(); } catch { /* empty */ }
    const pw = typeof input.password === 'string' ? input.password : '';
    if (!row.password_salt || !row.password_hash) return error('비밀번호가 맞지 않아요.', 403);
    const h = await hmac(env.HASH_PEPPER ?? '', `pw:${row.password_salt}:${pw}`);
    if (!timingSafeEqual(h, row.password_hash)) return error('비밀번호가 맞지 않아요.', 403);
  }

  await env.DB.prepare(`UPDATE comments SET status = 'deleted' WHERE id = ?1`).bind(id).run();
  waitUntil(caches.default.delete(listCacheKey(request, row.post_slug)));
  return json({ ok: true });
};

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params, waitUntil }) => {
  if (!isAdmin(request, env)) return error('권한이 없어요.', 401);
  const id = Number(params.id);
  let input: { status?: unknown } = {};
  try { input = await request.json(); } catch { /* empty */ }
  if (input.status !== 'visible' && input.status !== 'hidden') return error('status 는 visible 또는 hidden 이어야 해요.');
  const row = await load(env, id);
  if (!row) return error('없는 댓글이에요.', 404);
  await env.DB.prepare(`UPDATE comments SET status = ?1 WHERE id = ?2`).bind(input.status, id).run();
  waitUntil(caches.default.delete(listCacheKey(request, row.post_slug)));
  return json({ ok: true });
};
