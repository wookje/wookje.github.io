-- 한 번만 실행하는 데이터 정리 작업의 진행 상태 (worker/cleanup.ts)
CREATE TABLE IF NOT EXISTS maintenance (
  name        TEXT    PRIMARY KEY,
  state       TEXT    NOT NULL,           -- running | done
  cursor      INTEGER NOT NULL DEFAULT 0, -- 여기까지(id) 확인함
  hits        INTEGER NOT NULL DEFAULT 0, -- 지운 방문 기록 수
  views       INTEGER NOT NULL DEFAULT 0, -- 실제로 뺀 글 조회수
  lease_until TEXT,                       -- 한 번에 한 인스턴스만 처리하도록 잠깐 잡아 두는 시각
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  done_at     TEXT
);
