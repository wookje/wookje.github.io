// 배포된 Worker 가 처음 요청을 받을 때 migrations/*.sql 을 그대로 실행해 테이블을 준비한다.
// 모든 문장이 CREATE ... IF NOT EXISTS 라서 여러 번 실행해도 안전하고,
// 나중에 `npm run db:migrate:remote` 를 따로 실행해도 충돌하지 않는다.
// 새 마이그레이션을 추가하면 아래 목록에도 import 를 한 줄 추가할 것.
import m0001 from '../migrations/0001_comments.sql';
import m0002 from '../migrations/0002_post_views.sql';
import m0003 from '../migrations/0003_auth_failures.sql';
import m0004 from '../migrations/0004_view_log.sql';
import m0005 from '../migrations/0005_hits.sql';
import m0006 from '../migrations/0006_maintenance.sql';
import type { Env } from './lib';

const MIGRATIONS = [m0001, m0002, m0003, m0004, m0005, m0006];

function statements(sql: string): string[] {
  return sql
    .split('\n')
    .map((line) => line.replace(/--.*$/, ''))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

let ready: Promise<void> | null = null;

/** Worker 인스턴스마다 한 번만 실행. 실패하면 다음 요청에서 다시 시도한다. */
export function ensureSchema(env: Env): Promise<void> {
  if (!ready) {
    const stmts = MIGRATIONS.flatMap(statements).map((s) => env.DB.prepare(s));
    ready = env.DB.batch(stmts).then(() => undefined).catch((e) => { ready = null; throw e; });
  }
  return ready;
}
