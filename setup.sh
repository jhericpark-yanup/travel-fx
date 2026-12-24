#!/bin/bash
# 여행 환율정보 설치: 저장소 만들기 → 키 입력 → 첫 실행
set -euo pipefail
cd "$(dirname "$0")"
REPO="${1:-travel-fx}"
say() { printf '\n\033[1m%s\033[0m\n' "$1"; }
command -v git >/dev/null || { echo "git이 없습니다. 터미널에 xcode-select --install 을 입력해 설치하세요."; exit 1; }
command -v gh >/dev/null || { echo "GitHub CLI가 없습니다. brew install gh 로 설치한 뒤 다시 실행하세요."; exit 1; }
gh auth status >/dev/null 2>&1 || { say "GitHub 로그인"; gh auth login -h github.com -p https -w -s workflow; }
gh auth status 2>&1 | grep -q workflow || { say "자동 실행 파일을 올릴 권한 추가"; gh auth refresh -h github.com -s workflow; }
gh auth setup-git
OWNER=$(gh api user -q .login)

if ! gh repo view "$OWNER/$REPO" >/dev/null 2>&1; then
  say "공개 저장소 $OWNER/$REPO 를 만듭니다. 코드와 환율은 공개되고 키는 공개되지 않습니다."
  read -r -p "계속할까요? (y/n) " a; [ "$a" = y ] || { echo "멈췄습니다."; exit 0; }
  gh repo create "$REPO" --public --description "여행 환율정보"
fi
gh api -X POST "repos/$OWNER/$REPO/pages" -f build_type=workflow >/dev/null 2>&1 \
  || gh api -X PUT "repos/$OWNER/$REPO/pages" -f build_type=workflow >/dev/null 2>&1 || true

say "키 입력 (붙여 넣어도 화면에는 보이지 않습니다. 이미 등록한 키는 건너뜁니다)"
HAVE=$(gh secret list -R "$OWNER/$REPO" --json name -q '.[].name')
ask() {
  if grep -qx "$1" <<<"$HAVE"; then echo "$2: 등록됨"; return; fi
  local v=""; while [ -z "$v" ]; do read -r -s -p "$2: " v; echo; done
  printf '%s' "$v" | gh secret set "$1" -R "$OWNER/$REPO"
}
ask DATA_GO_KR_KEY "관세청 인증키"
ask ECOS_KEY "한국은행 ECOS 인증키"
ask TELEGRAM_BOT_TOKEN "텔레그램 봇 토큰"
ask TELEGRAM_CHAT_ID "텔레그램 대화방 ID"

say "코드 올리기"
[ -d .git ] || git init -q -b main
git config user.name >/dev/null || git config user.name "$OWNER"
git config user.email >/dev/null || git config user.email "$OWNER@users.noreply.github.com"
git add -A
git diff --cached --quiet || git commit -q -m "여행 환율정보"
git remote get-url origin >/dev/null 2>&1 || git remote add origin "https://github.com/$OWNER/$REPO.git"
git push -u origin main

say "첫 실행"
for i in 1 2 3 4 5 6; do sleep 5; gh workflow run update.yml -R "$OWNER/$REPO" -f send_test=true 2>/dev/null && break; done
echo "2~3분 뒤 텔레그램으로 테스트 알림이 옵니다."
echo "진행 상황: https://github.com/$OWNER/$REPO/actions"
echo "앱 주소:   https://$(tr '[:upper:]' '[:lower:]' <<<"$OWNER").github.io/$REPO/"
