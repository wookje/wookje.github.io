-- 댓글 테이블
CREATE TABLE IF NOT EXISTS comments (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  post_slug     TEXT    NOT NULL,              -- 글 경로 (예: /2026/12/13/one-two/)
  parent_id     INTEGER REFERENCES comments(id),
  author        TEXT    NOT NULL,
  body          TEXT    NOT NULL,
  password_salt TEXT,                          -- 익명 댓글 삭제용 비밀번호
  password_hash TEXT,
  is_admin      INTEGER NOT NULL DEFAULT 0,    -- 블로그 주인이 단 댓글
  status        TEXT    NOT NULL DEFAULT 'visible', -- visible | hidden | deleted
  ip_hash       TEXT,
  user_agent    TEXT,
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_comments_post   ON comments (post_slug, created_at);
CREATE INDEX IF NOT EXISTS idx_comments_ip     ON comments (ip_hash, created_at);
CREATE INDEX IF NOT EXISTS idx_comments_recent ON comments (created_at);
