-- 관리자 토큰을 틀린 기록 (IP 해시당 15분에 10번까지만 허용)
CREATE TABLE auth_failures (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ip_hash    TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX idx_auth_failures_ip ON auth_failures (ip_hash, created_at);
