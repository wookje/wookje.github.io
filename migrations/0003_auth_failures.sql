-- 비밀번호를 틀린 기록. 관리자 토큰은 IP 해시당 1시간에 5번, 댓글 비밀번호는 1시간에 10번까지만 허용 (키를 따로 해시함)
CREATE TABLE IF NOT EXISTS auth_failures (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ip_hash    TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_auth_failures_ip ON auth_failures (ip_hash, created_at);
