-- 조회 로그 (조회수가 늘어날 때마다 한 줄). 90일이 지나면 Worker 가 지운다.
CREATE TABLE IF NOT EXISTS view_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  post_slug  TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  ip_hash    TEXT,          -- IP 원본이 아니라 HMAC 값
  country    TEXT,          -- Cloudflare 국가 코드 (KR, US ...)
  device     TEXT,          -- mobile | tablet | desktop
  referrer   TEXT           -- 외부에서 들어온 경우 그 사이트 도메인만
);
CREATE INDEX IF NOT EXISTS idx_view_log_created ON view_log (created_at);
CREATE INDEX IF NOT EXISTS idx_view_log_post    ON view_log (post_slug, created_at);
