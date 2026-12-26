# TEMPT PT

센터 관리자·강사·회원이 함께 쓰는 운동·수업 관리 앱. 주소: https://tempt-fit.github.io/

저장소: `tempt-fit/tempt-fit.github.io` (2026-12-26에 `narcissus2m-ui/tempt-pt`에서 옮김). `main`의 `index.html`이 그대로 공개되므로 `main`에 합치면 바로 반영됩니다.

## 계정
| 계정 | 볼 수 있는 회원 | 구독 |
|---|---|---|
| 마스터 | 모든 센터 | 필요 없음 |
| 센터 관리자 | 자기 센터 회원 전부 | 필요 없음 |
| 센터 강사 | 배정받은 회원 | 필요 없음 |
| 개인 강사 (센터 코드 없이 가입) | 초대 코드로 연결한 회원 | 필요 |
| 회원 | 본인 | 무료 |

권한은 화면과 서버(`supabase/schema.sql`의 행 단위 규칙) 양쪽에서 막습니다.

## 폴더
- `app/app.jsx`, `app/head.html`: 앱 소스. `npm ci && npm run build` → `index.html`
- `supabase/schema.sql`: 서버 전체 (여러 번 실행해도 됨). `supabase/functions`: 결제·푸시·구글 캘린더 등 (켜지 않아도 앱은 동작)
- `manual-src/`: 안내서·용어집·약관 원본 → `guide/`, `legal/`

## 2026-11-23 서버를 새 구조로 올리기 (한 번만)
1. Supabase → Database → Backups에서 백업 확인
2. SQL Editor에서 `supabase/upgrade-check.sql` 전체 실행: 끝까지 시험하고 전부 되돌림
3. 오류가 없으면 `supabase/upgrade.sql` 전체 실행: 모든 표를 `backup_20261226`에 복사한 뒤 바꿈. 오류가 나면 아무것도 안 바뀜
4. 곧바로 이 변경을 `main`에 합치기 (예전 화면은 새 서버 규칙과 맞지 않음)

그 뒤의 서버 변경은 `supabase/schema.sql`만 다시 실행합니다.

## 시험
로컬 PostgreSQL(localhost, postgres/pg)과 Playwright가 필요합니다. 실제 서버에는 연결하지 않습니다.
```
PGPASSWORD=pg python3 tests/server.py                # 옛 서버 → 올리기 → 계정별 권한
TZ=Asia/Seoul node tests/e2e-center.js               # 위 DB로 센터·관리자·마스터 화면
TZ=Asia/Seoul node tests/e2e-{fit,billing,store,social,back}.js
```
`e2e-fit`·`billing`·`store`는 `sb` DB(`tests/test-supabase-shim.sql` + `supabase/schema.sql`)를 씁니다.

회원 실제 정보와 비밀 키(`service_role`, `sb_secret_`)는 이 저장소에 넣지 않습니다.
