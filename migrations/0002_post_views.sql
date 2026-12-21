-- 글별 조회수
CREATE TABLE IF NOT EXISTS post_views (
  post_slug  TEXT    PRIMARY KEY,         -- 글 경로 (예: /2026/12/13/one-two/)
  views      INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
