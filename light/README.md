# 조명 (light.seorisae.com)

우리 집 조명 스위치. Cloudflare Worker 하나(`src/worker.js`)가 화면과 API를 같이 준다. 디자인은 SEORISAE UI 1.0(`src/seorisae-ui.css`, seorisae.com 것을 그대로 복사).

비밀값은 Cloudflare 대시보드(Worker `light` → Settings → Variables and Secrets)에만 둔다. 하나라도 없으면 "준비 중"만 보이고 아무것도 열리지 않는다.

- `LIGHT_PASS` 사이트 암호키 (8자 이상). 바꾸면 모든 기기가 잠긴다
- `HT_ID`, `HT_PW` 현대HT 홈서비스 계정
- `HT_HOUSE` siteId/동/호

배포: `npx wrangler deploy` (비밀값은 그대로 남는다). 현대HT 로그인이 거부되면 계정이 잠기지 않게 10분 동안 다시 시도하지 않는다.

아이폰 뒷면 탭: 방 화면의 "아이폰 뒷면 탭 주소 복사"가 그 방만 켜고 끄는 주소(`/t/전등번호들/서명`)를 준다. 단축어의 "URL 콘텐츠 가져오기"에 넣는다. 주소가 새면 `LIGHT_PASS`를 바꾼다.
