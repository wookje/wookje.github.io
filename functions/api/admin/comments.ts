// GET /api/admin/comments?before=<id>  — 최근 댓글 전체 (관리자 전용)
import { type Env, json, error, isAdmin } from '../../_lib/common';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  if (!isAdmin(request, env)) return error('권한이 없어요.', 401);
  const before = Number(new URL(request.url).searchParams.get('before') ?? '0');
  const stmt = before > 0
    ? env.DB.prepare(`SELECT id, post_slug, parent_id, author, body, is_admin, status, created_at FROM comments WHERE id < ?1 ORDER BY id DESC LIMIT 50`).bind(before)
    : env.DB.prepare(`SELECT id, post_slug, parent_id, author, body, is_admin, status, created_at FROM comments ORDER BY id DESC LIMIT 50`);
  const { results } = await stmt.all();
  return json({ comments: results }, 200, { 'Cache-Control': 'no-store' });
};
