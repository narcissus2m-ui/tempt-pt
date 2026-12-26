#!/bin/sh
# 쓰던 서버에 넣을 파일 두 개를 만듭니다.
#   supabase/upgrade-check.sql  미리 시험: 끝까지 실행해 보고 전부 되돌림 (바뀌는 것 없음)
#   supabase/upgrade.sql        실제 적용: 중간에 오류가 나면 아무것도 바뀌지 않음
set -e
cd "$(dirname "$0")/../supabase"
make() { # 파일 설명 마지막줄
  { echo "-- $2"; echo "-- 자동으로 만든 파일이라 직접 고치지 않습니다: upgrade-pre.sql, schema.sql, upgrade-post.sql을 고치고 tools/build-upgrade.sh 실행"
    echo "begin;"; cat upgrade-pre.sql schema.sql upgrade-post.sql; echo "$3;"; } > "$1"
}
make upgrade-check.sql "미리 시험: 실제 서버에서 끝까지 실행해 보고 전부 되돌립니다. 오류 없이 끝나면 upgrade.sql을 실행해도 됩니다." rollback
make upgrade.sql "쓰던 TEMPT PT 서버를 새 구조로 올립니다. 한 번만 실행합니다." commit
