# wookje.dance

[욱제 블로그](https://wookje.dance) — Astro + Cloudflare Workers (정적 파일) + D1 (댓글)

## 글 쓰기

`src/content/posts/YYYY-MM-DD-제목.md` 에 예전과 똑같이 쓰면 됩니다.

```md
---
title: '하나 둘'
date: 2026-12-13 20:37
tags: [chat]
---
```

- 주소는 Jekyll 때와 같은 `/:year/:month/:day/:title/` 규칙으로 만들어집니다 (`date` 는 한국 시간 기준).
- 파일명이 날짜로 시작하지 않거나(`#...md`, `temp`) `draft: true` 면 발행되지 않습니다.
- `comments: false` 면 그 글에는 댓글 창이 나오지 않습니다.
- 정적 페이지(소개, 라이브러리 등)는 `src/pages/*.md`, 이미지·파일은 `public/` 아래에 둡니다.

```sh
npm install
npm run dev        # http://localhost:4321 (댓글 API 없이 화면만)
npm run db:migrate:local           # 처음 한 번 (로컬 D1)
npm run preview    # http://localhost:8787 (댓글 API 포함, .dev.vars 에 ADMIN_TOKEN/HASH_PEPPER)
```

## 구조

| 경로 | 역할 |
| --- | --- |
| `src/layouts`, `src/components` | 기존 Jekyll `_layouts`, `_includes` 를 옮긴 것 (마크업 동일) |
| `src/lib/jekyll-url.mjs` | Jekyll 퍼머링크/slug 규칙 재현 |
| `src/plugins/rehype-rouge-like.mjs` | 코드 블록을 rouge 와 같은 클래스로 출력 (기존 monokai.css 그대로 사용) |
| `worker/` | 댓글 API (Cloudflare Worker). `/api/*` 만 실행되고 나머지는 정적 파일 |
| `migrations/` | D1 스키마. 모두 `IF NOT EXISTS` 이고 Worker 가 시작할 때 자동 적용 (`worker/schema.ts`). 새 파일을 추가하면 `schema.ts` 에 import 한 줄 추가 |
| `src/pages/admin.astro` | 댓글 관리 페이지 `/admin/` |

## 처음 배포하기 (한 번만)

Node 22.23.4 이상이 필요합니다 (`.node-version`).

1. **D1 만들기**
   ```sh
   npm install
   npx wrangler login
   npx wrangler d1 create wookje-blog
   ```
   출력된 `database_id` 를 `wrangler.toml` 에 넣고 커밋·푸시합니다.
   테이블은 Worker 가 첫 API 요청 때 `migrations/*.sql` 로 스스로 만들기 때문에 마이그레이션 명령은 필요 없습니다
   (`npm run db:migrate:remote` 를 따로 실행해도 문제없습니다).

2. **Worker 만들고 GitHub 연결** — 대시보드 → Workers & Pages → Create application → Import a repository → 이 저장소
   - Project name: **`wookje-dance`** (`wrangler.toml` 의 `name` 과 같아야 함)
   - Build command: `npm run build`
   - Deploy command: `npx wrangler deploy` (기본값)
   - 만든 뒤 Settings → Build → Branch control 에서 배포할 브랜치를 고릅니다.

3. **비밀값 등록**
   ```sh
   npx wrangler secret put ADMIN_TOKEN    # 관리자 토큰: openssl rand -hex 32
   npx wrangler secret put HASH_PEPPER    # 댓글 비밀번호 해시용: openssl rand -hex 32
   ```
   `HASH_PEPPER` 는 한 번 정하면 바꾸지 마세요 (바꾸면 기존 댓글을 비밀번호로 지울 수 없게 됩니다).

4. **(선택) 스팸 방지 Turnstile** — 대시보드 → Turnstile 에서 위젯 생성 후
   - site key → `src/data/site.ts` 의 `turnstileSiteKey`
   - secret → `npx wrangler secret put TURNSTILE_SECRET`

5. **주소 확인** — `*.workers.dev` 주소에서 기존 사이트와 모든 주소를 비교:
   ```sh
   node scripts/compare-sitemap.mjs https://wookje.dance https://wookje-dance.<계정>.workers.dev
   ```

6. **도메인** — Cloudflare 에 `wookje.dance` 사이트를 추가하고 네임서버를 옮긴 뒤,
   Worker → Settings → Domains & Routes → Add → Custom domain → `wookje.dance`.

## 방문 기록

모든 페이지가 열릴 때 `/api/hit` 으로 한 줄씩 기록하고 (`hits` 테이블, 90일 보관), `/admin/` → 방문 기록에서 봅니다.

- 방문자: 브라우저 localStorage 의 무작위 ID / 세션: 30분 동안 활동이 없으면 새 ID
- 페이지·제목·바로 전 페이지, 외부 유입 도메인과 경로(쿼리 제외), utm_*
- Cloudflare 가 주는 국가·지역·도시·통신사, 기기·브라우저·OS, 언어·시간대·화면/창 크기·다크 모드
- 떠날 때 머문 시간·스크롤 비율
- IP 는 원본 대신 HMAC 값만 저장. 관리자 토큰이 있는 브라우저는 서버가 토큰을 확인해 "내 방문"으로 표시
- 크롤러·헤드리스·자동화 브라우저, UTC 시간대, 클라우드·호스팅 회사 IP, 1년 넘게 업데이트 안 된 데스크톱 Chrome·Edge(Firefox 는 2년), Sec-CH-UA 헤더가 User-Agent 와 안 맞는 Chrome(한국 시간대 제외)은 기록도 조회수도 남기지 않음 (`isAutomated`)
- 글 조회수(`post_views`)는 같은 방문자 24시간 1회, 같은 IP 는 글마다 24시간 3회까지. 90일 정리와 무관
- 필터 도입 전에 쌓인 자동화 기록은 `worker/cleanup.ts` 가 한 번만 조금씩 지우고 그만큼 조회수를 뺌 (결과는 관리 페이지에 표시)

## 무료 한도

- 블로그 페이지·이미지 등 정적 파일 요청은 무료·무제한 (Worker 코드가 실행되지 않음)
- `/api/*` (댓글) 요청만 Workers 무료 한도(하루 10만 요청)에 들어갑니다
- D1 무료: 하루 읽기 500만 행 / 쓰기 10만 행, 500MB (UTC 0시에 초기화)
- 쓰기 한도를 다 쓰면 댓글까지 멈추므로, 방문 기록은 하루(UTC) 6,000건이 넘으면 기록·조회수 집계를 멈춤 (`DAILY_HIT_CAP`)
- IP별 속도 제한(`[[ratelimits]]`, 무료): 방문 기록 1분 60번, 댓글 작성·삭제 시도 1분 10번. 댓글 비밀번호는 1시간 10번 틀리면 잠금

## 댓글 관리

`/admin/` 에서 `ADMIN_TOKEN` 을 입력하면 이 브라우저에 저장됩니다.

- 관리 페이지에서 최근 댓글 보기, 숨김/복구/삭제
- 같은 브라우저로 글에 들어가면 이름·비밀번호 없이 **글쓴이** 배지로 댓글을 달 수 있고, 아무 댓글이나 지울 수 있습니다

방문자는 이름 + 비밀번호로 댓글을 달고, 같은 비밀번호로 지울 수 있습니다. 같은 IP에서 10분에 5개까지 쓸 수 있고, 답글은 한 단계까지만 달립니다.

## 라이선스

테마는 [kakao/kakao.github.io](https://github.com/kakao/kakao.github.io) (Apache-2.0, `LICENSE.txt`)에서 시작했습니다.
