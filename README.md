# wookje.dance

[욱제 블로그](https://wookje.dance) — Astro + Cloudflare Pages + D1 (댓글)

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
npm run build && npm run preview   # http://localhost:8788 (댓글 API 포함)
```

## 구조

| 경로 | 역할 |
| --- | --- |
| `src/layouts`, `src/components` | 기존 Jekyll `_layouts`, `_includes` 를 옮긴 것 (마크업 동일) |
| `src/lib/jekyll-url.mjs` | Jekyll 퍼머링크/slug 규칙 재현 |
| `src/plugins/rehype-rouge-like.mjs` | 코드 블록을 rouge 와 같은 클래스로 출력 (기존 monokai.css 그대로 사용) |
| `functions/api/` | 댓글 API (Cloudflare Pages Functions) |
| `migrations/` | D1 스키마 |
| `src/pages/admin.astro` | 댓글 관리 페이지 `/admin/` |

## 처음 배포하기 (한 번만)

1. **D1 만들기**
   ```sh
   npx wrangler login
   npx wrangler d1 create wookje-blog
   ```
   출력된 `database_id` 를 `wrangler.toml` 에 넣고:
   ```sh
   npm run db:migrate:remote
   ```

2. **Pages 프로젝트 연결** — Cloudflare 대시보드 → Workers & Pages → Create → Pages → GitHub 저장소 연결
   - Build command: `npm run build`
   - Build output: `dist`
   - 브랜치에 푸시할 때마다 자동 배포됩니다. `wrangler.toml` 의 D1 바인딩이 그대로 적용됩니다.

3. **비밀값 등록** (대시보드 → 프로젝트 → Settings → Variables and Secrets, 또는 CLI)
   ```sh
   npx wrangler pages secret put ADMIN_TOKEN    # 관리자 토큰: 길고 무작위인 문자열
   npx wrangler pages secret put HASH_PEPPER    # 댓글 비밀번호 해시용: 길고 무작위인 문자열
   ```
   `HASH_PEPPER` 는 한 번 정하면 바꾸지 마세요 (바꾸면 기존 댓글을 비밀번호로 지울 수 없게 됩니다).

4. **(선택) 스팸 방지 Turnstile** — 대시보드 → Turnstile 에서 위젯 생성 후
   - site key → `src/data/site.ts` 의 `turnstileSiteKey`
   - secret → `npx wrangler pages secret put TURNSTILE_SECRET`

5. **도메인** — 프로젝트 → Custom domains → `wookje.dance` 추가.
   루트 도메인이라 네임서버를 Cloudflare 로 옮겨야 합니다. 옮기기 전에 `*.pages.dev` 주소로 먼저 확인하세요.

6. **주소 확인** — 기존 사이트와 새 사이트의 모든 주소를 비교:
   ```sh
   node scripts/compare-sitemap.mjs https://wookje.dance https://<프로젝트>.pages.dev
   ```

## 댓글 관리

`/admin/` 에서 `ADMIN_TOKEN` 을 입력하면 이 브라우저에 저장됩니다.

- 관리 페이지에서 최근 댓글 보기, 숨김/복구/삭제
- 같은 브라우저로 글에 들어가면 이름·비밀번호 없이 **글쓴이** 배지로 댓글을 달 수 있고, 아무 댓글이나 지울 수 있습니다

방문자는 이름 + 비밀번호로 댓글을 달고, 같은 비밀번호로 지울 수 있습니다. 같은 IP에서 10분에 5개까지 쓸 수 있고, 답글은 한 단계까지만 달립니다.

## 라이선스

테마는 [kakao/kakao.github.io](https://github.com/kakao/kakao.github.io) (Apache-2.0, `LICENSE.txt`)에서 시작했습니다.
