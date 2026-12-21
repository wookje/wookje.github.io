#!/usr/bin/env bash
# 관리자 비밀번호(ADMIN_TOKEN)를 새로 만들어 Cloudflare Worker 에 넣고,
# 틀린 로그인 기록(auth_failures)을 지운다. 새 비밀번호는 화면에 한 번만 보여준다.
#
#   bash scripts/rotate-admin-token.sh
set -euo pipefail
cd "$(dirname "$0")/.."

# 24자, 영문 대소문자+숫자 (헤더·URL 에 안전한 문자만)
TOKEN="$(openssl rand -base64 48 | LC_ALL=C tr -dc 'A-Za-z0-9' | cut -c1-24)"

# 줄바꿈 없이 그대로 넣는다
printf '%s' "$TOKEN" | npx wrangler secret put ADMIN_TOKEN

# 새 비밀번호는 이미 적용됐으니, 아래 단계가 실패해도 먼저 보여준다
COPIED=""
if command -v pbcopy >/dev/null 2>&1; then
  printf '%s' "$TOKEN" | pbcopy && COPIED=" (클립보드에 복사됨)" || true
fi

echo
echo "새 관리자 비밀번호${COPIED}:"
echo
echo "    $TOKEN"
echo
echo "비밀번호 관리자에 저장하세요. 이 값은 다시 볼 수 없어요."
echo "https://wookje.dance/admin/ 에서 이 값으로 로그인하면 돼요."

if ! npx wrangler d1 execute wookje-blog --remote --command "DELETE FROM auth_failures" >/dev/null; then
  echo
  echo "주의: 틀린 로그인 기록을 지우지 못했어요. 잠겨 있다면 1시간 뒤에 풀려요. (비밀번호는 위 값으로 바뀌었어요)"
fi
