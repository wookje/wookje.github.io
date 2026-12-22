// 한 번만 실행하는 정리: 새 필터(isAutomated)가 생기기 전에 쌓인 크롤러·자동화 방문 기록을 지우고,
// 그 기록 때문에 올라간 글 조회수를 뺀다. 판정은 새 방문을 거를 때와 같은 isAutomated 를 쓴다.
// - 예전 view_log 에서 옮긴 기록(legacy_id)과 옛 글 페이지가 보낸 기록(visitor_id 없음)은
//   시간대·통신사 정보가 없어서 판단하지 않고 그대로 둔다. 관리자 본인의 방문(is_admin)도 둔다.
// - 요청마다 조금씩(PAGE 개) 처리한다. 한 번에 다 하면 무료 플랜의 CPU·쓰기 한도에 걸릴 수 있어서.
// - 진행 위치(cursor)와 합계는 maintenance 테이블에 남긴다. lease 로 한 번에 한 인스턴스만 처리한다.
// - 한 묶음의 차감·삭제·진행 기록은 한 batch(트랜잭션)라서 일부만 반영되지 않는다.
//   차감량은 아직 남아 있는 행으로 SQL 안에서 계산하므로, 같은 묶음이 두 번 실행돼도 두 번 빼지 않는다.
import type { Env } from './lib';
import { isAutomated } from './hits';

// 판정 기준(isAutomated)을 넓히고 지난 기록에도 적용하려면 이름을 새로 바꾼다. 이름마다 한 번만 처음부터 훑는다.
//   2026-12-21: 크롤러·헤드리스 UA, UTC 시간대, 클라우드·호스팅 IP
//   2026-12-22: + 1년 넘은 데스크톱 Chrome·Edge, 2년 넘은 Firefox
export const CLEANUP_NAME = 'cleanup-automated-2026-12-22';
const NOW = `strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`;
const PAGE = 300;
const LEASE_SECONDS = 60;
const STEP_INTERVAL_MS = 5_000; // 한 인스턴스는 5초에 한 묶음까지만
const RETRY_AFTER_FAIL_MS = 10 * 60_000; // 실패하면 이 인스턴스에서는 10분 동안 다시 시도하지 않음

type Row = { id: number; user_agent: string | null; timezone: string | null; as_org: string | null };

let finished = false;
let nextAt = 0;

export async function runCleanupStep(env: Env): Promise<void> {
  if (finished || Date.now() < nextAt) return;
  nextAt = Date.now() + STEP_INTERVAL_MS;
  try {
    finished = await step(env);
  } catch (e) {
    nextAt = Date.now() + RETRY_AFTER_FAIL_MS;
    throw e;
  }
}

/** 한 묶음 처리. 다 끝났으면 true */
async function step(env: Env): Promise<boolean> {
  const db = env.DB;
  await db.prepare(`INSERT OR IGNORE INTO maintenance (name, state) VALUES (?1, 'running')`).bind(CLEANUP_NAME).run();

  // 잠깐 동안 처리 권한(lease)을 잡는다. 다른 인스턴스가 잡고 있으면 이번에는 넘어간다.
  // (lease 가 겹쳐도 차감은 남은 행 기준이라 두 번 빠지지 않는다. lease 는 일을 나누려는 용도)
  const claimed = await db.prepare(
    `UPDATE maintenance SET lease_until = strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?2)
      WHERE name = ?1 AND state = 'running' AND (lease_until IS NULL OR lease_until < ${NOW})
      RETURNING cursor`,
  ).bind(CLEANUP_NAME, `+${LEASE_SECONDS} seconds`).first<{ cursor: number }>();
  if (!claimed) {
    const st = await db.prepare(`SELECT state FROM maintenance WHERE name = ?1`).bind(CLEANUP_NAME).first<{ state: string }>();
    return st?.state === 'done';
  }

  const { results } = await db.prepare(
    `SELECT id, user_agent, timezone, as_org FROM hits
      WHERE id > ?1 AND legacy_id IS NULL AND visitor_id IS NOT NULL AND is_admin = 0
      ORDER BY id LIMIT ?2`,
  ).bind(claimed.cursor, PAGE).all<Row>();

  const ids = JSON.stringify(results
    .filter((r) => isAutomated(r.user_agent ?? '', { tz: r.timezone ?? undefined }, r.as_org))
    .map((r) => r.id));
  const last = results.length ? results[results.length - 1].id : claimed.cursor;
  const done = results.length < PAGE;

  // d: 이번 묶음에서 지울 행 중 조회수를 올렸던 것을 글별로 센 것 (아직 지워지지 않은 행만 잡힘)
  const D = `d AS (SELECT post_slug, COUNT(*) AS n FROM hits
                    WHERE id IN (SELECT value FROM json_each(?1)) AND counted = 1 AND post_slug IS NOT NULL
                    GROUP BY post_slug)`;
  await db.batch([
    // 실제로 빠지는 양(조회수가 0 밑으로 내려가지 않게 잘린 만큼은 빼고)을 먼저 합계에 더한다
    db.prepare(
      `UPDATE maintenance SET
         views = views + (WITH ${D} SELECT COALESCE(SUM(MIN(d.n, p.views)), 0) FROM d JOIN post_views p ON p.post_slug = d.post_slug),
         hits  = hits + (SELECT COUNT(*) FROM hits WHERE id IN (SELECT value FROM json_each(?1)))
        WHERE name = ?2`,
    ).bind(ids, CLEANUP_NAME),
    db.prepare(
      `WITH ${D}
       UPDATE post_views SET views = MAX(0, views - (SELECT n FROM d WHERE d.post_slug = post_views.post_slug)), updated_at = ${NOW}
        WHERE post_slug IN (SELECT post_slug FROM d)`,
    ).bind(ids),
    db.prepare(`DELETE FROM hits WHERE id IN (SELECT value FROM json_each(?1))`).bind(ids),
    db.prepare(
      `UPDATE maintenance SET cursor = MAX(cursor, ?2), lease_until = NULL,
         state = CASE WHEN ?3 THEN 'done' ELSE state END,
         done_at = CASE WHEN ?3 THEN ${NOW} ELSE done_at END
        WHERE name = ?1`,
    ).bind(CLEANUP_NAME, last, done ? 1 : 0),
  ]);
  return done;
}
