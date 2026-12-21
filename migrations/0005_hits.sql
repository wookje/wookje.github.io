-- 모든 페이지 방문 기록 (90일 보관). 방문자·세션은 브라우저에 저장한 무작위 ID 로 구분한다.
CREATE TABLE IF NOT EXISTS hits (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  legacy_id       INTEGER UNIQUE,      -- view_log 에서 옮겨 온 행의 원래 id
  -- 페이지
  path            TEXT    NOT NULL,    -- 디코딩된 경로
  page_type       TEXT,                -- post | home | list | tag | author | page | admin | 404 | other
  post_slug       TEXT,                -- 글이면 글 경로
  title           TEXT,
  counted         INTEGER NOT NULL DEFAULT 0, -- 글 조회수를 올렸는지 (24시간 1회)
  -- 방문자 / 세션
  visitor_id      TEXT,
  session_id      TEXT,
  new_visitor     INTEGER NOT NULL DEFAULT 0,
  new_session     INTEGER NOT NULL DEFAULT 0,
  is_admin        INTEGER NOT NULL DEFAULT 0, -- 관리자 로그인된 브라우저
  ip_hash         TEXT,                -- IP 원본이 아니라 HMAC
  -- 유입
  referrer_host   TEXT,                -- 외부 사이트 도메인
  referrer_path   TEXT,                -- 외부 사이트 경로 (쿼리 제외)
  prev_path       TEXT,                -- 블로그 안에서 바로 전에 본 페이지
  utm_source      TEXT,
  utm_medium      TEXT,
  utm_campaign    TEXT,
  -- 위치 / 네트워크 (Cloudflare)
  country         TEXT,
  region          TEXT,
  city            TEXT,
  as_org          TEXT,                -- 통신사 / 네트워크
  colo            TEXT,                -- Cloudflare 데이터센터
  -- 기기 / 브라우저
  device          TEXT,                -- mobile | tablet | desktop
  browser         TEXT,
  browser_version TEXT,
  os              TEXT,
  os_version      TEXT,
  user_agent      TEXT,
  -- 브라우저 환경
  language        TEXT,
  timezone        TEXT,
  screen_w        INTEGER,
  screen_h        INTEGER,
  viewport_w      INTEGER,
  viewport_h      INTEGER,
  dpr             REAL,
  color_scheme    TEXT,                -- light | dark
  -- 페이지를 떠날 때 채움
  duration_ms     INTEGER,
  scroll_pct      INTEGER
);
CREATE INDEX IF NOT EXISTS idx_hits_created ON hits (created_at);
CREATE INDEX IF NOT EXISTS idx_hits_visitor ON hits (visitor_id, created_at);
CREATE INDEX IF NOT EXISTS idx_hits_session ON hits (session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_hits_post    ON hits (post_slug, created_at);

-- 이전 조회 로그(view_log)를 옮긴다. legacy_id 가 UNIQUE 라 여러 번 실행돼도 한 번만 들어간다.
-- 이미 옮겼으면 view_log 를 다시 읽지 않는다 (Worker 가 뜰 때마다 실행되므로 읽기 양을 아낀다).
INSERT OR IGNORE INTO hits (legacy_id, created_at, path, page_type, post_slug, counted, ip_hash, country, device, referrer_host)
  SELECT id, created_at, post_slug, 'post', post_slug, 1, ip_hash, country, device, referrer FROM view_log
   WHERE NOT EXISTS (SELECT 1 FROM hits WHERE legacy_id IS NOT NULL);
