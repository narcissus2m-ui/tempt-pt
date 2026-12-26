#!/usr/bin/env python3
"""서버 규칙 시험: 빈 Postgres에 옛 서버를 만들고 upgrade.sql로 올린 뒤 계정 종류별 권한을 확인합니다.
사용법: PGPASSWORD=pg python3 tests/server.py   (로컬 Postgres 필요, 데이터베이스 tempt_test를 새로 만듦)"""
import json, os, subprocess, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB = "tempt_test"
bad = 0

def psql(args, db=DB, stop=True):
    r = subprocess.run(["psql", "-h", "localhost", "-U", "postgres", "-d", db, "-qAt", "-v", "ON_ERROR_STOP=1" if stop else "ON_ERROR_STOP=0", *args], capture_output=True, text=True)
    err = "\n".join(l for l in r.stderr.splitlines() if "ERROR" in l)
    return r.stdout.strip(), err
def sql(q):
    out, err = psql(["-c", q])
    if err: raise SystemExit(f"SQL 오류: {err}\n{q}")
    return out
def run(path, db=DB):
    out, err = psql(["-f", os.path.join(ROOT, path)], db)
    return err
U = {k: f"00000000-0000-0000-0000-00000000000{i}" for i, k in enumerate(["master", "adminA", "trA", "trA2", "trB", "mem", "solo", "indie", "adminB"], 1)}
A, B = "aaaaaaaa-0000-0000-0000-000000000001", "bbbbbbbb-0000-0000-0000-000000000002"
def as_(who, *qs, keep=False):
    """그 계정으로 실행: (결과, 오류). keep이면 저장, 아니면 되돌림"""
    a = ["-c", "begin", "-c", "set local role authenticated", "-c", f"set local request.jwt.claim.sub = '{U[who]}'"]
    for q in qs: a += ["-c", q]
    return psql(a + ["-c", "commit" if keep else "rollback"])
def check(name, got, want):
    global bad
    ok = got == want
    if not ok: bad += 1
    print(("  ok  " if ok else "FAIL  ") + name + ("" if ok else f"\n        받은 값 {got!r}\n        기대 값 {want!r}"))
def ids(who, table, where="true"): return as_(who, f"select coalesce(string_agg(id::text, ',' order by id), '') from public.{table} where {where}")[0]
def ok(name, who, *qs, keep=False):
    out, err = as_(who, *qs, keep=keep); check(name, err, ""); return out
def no(name, who, q, why=None):
    """막혀야 하는 일: 오류가 나거나(why가 있으면 그 오류) 한 줄도 안 바뀜"""
    out, err = as_(who, q)
    check(name, bool(err and (why is None or why in err)) or (not err and out in ("", "0") and "returning" in q.lower()), True)

subprocess.run(["psql", "-h", "localhost", "-U", "postgres", "-d", "postgres", "-q", "-c", f"drop database if exists {DB}", "-c", f"create database {DB}"], check=True, capture_output=True)
print("1. 옛 서버와 예시 데이터")
psql(["-f", os.path.join(ROOT, "tests/test-supabase-shim.sql")], stop=False)
# 센터가 생기기 전에 기본 운동 한 벌이 원본이 되도록, 옛 파일은 두 번 실행(실서버와 같은 순서)
check("옛 스키마", run("supabase/archive/schema-20261123.sql"), "")
sql("insert into auth.users(id, email, raw_user_meta_data) values " + ",".join(f"('{i}', '{k}@x', '{json.dumps({'role': 'member', 'display_name': k})}')" for k, i in U.items() if k != "indie"))
sql(f"""
update profiles set role = 'admin' where id in ('{U['master']}','{U['adminA']}','{U['adminB']}');
update profiles set role = 'trainer' where id in ('{U['trA']}','{U['trA2']}','{U['trB']}');
update profiles set is_master = true where id = '{U['master']}';
insert into centers(id, name, trainer_code) values ('{A}', '센터A', 'CODEAAAAAA'), ('{B}', '센터B', 'CODEBBBBBB');
insert into center_staff(center_id, user_id, role) select (select id from centers where name = 'TEMPT PT'), '{U['master']}', 'admin';
insert into center_staff(center_id, user_id, role) values ('{A}','{U['adminA']}','admin'), ('{A}','{U['trA']}','trainer'), ('{A}','{U['trA2']}','trainer'), ('{B}','{U['trB']}','trainer'), ('{B}','{U['adminB']}','admin');
insert into members(id, user_id, name, data) values ('m1', '{U['mem']}', '회원', '{{"memo":"허리 주의"}}'), ('m2', null, '배정없음', '{{}}'), ('m3', null, 'A2담당', '{{"sex":"","birth":"","goal":"maintain","activityMode":"auto","meals":4}}'), ('solo', '{U['solo']}', '혼자', '{{}}');
insert into center_members(center_id, member_id) values ('{A}','m1'), ('{B}','m1'), ('{A}','m2'), ('{A}','m3');
insert into member_trainers(member_id, trainer_id, center_id) values ('m1','{U['trA']}','{A}'), ('m1','{U['trB']}','{B}'), ('m3','{U['trA2']}','{A}');
""")
pa, pb = A[:8], B[:8]
sql(f"""insert into exercises(id, name, category, muscles, muscles2, equipment, center_id, is_base, created_by)
  select p.x || '_' || t.id, t.name, t.category, t.muscles, t.muscles2, t.equipment, p.c, true, p.u from exercise_templates t, (values ('{pa}', '{A}'::uuid, '{U['adminA']}'::uuid), ('{pb}', '{B}'::uuid, '{U['adminB']}'::uuid)) p(x, c, u);
update exercises set note = '팔꿈치 45도' where id = '{pa}_bench';
update exercises set name = '우리 스쿼트' where id = 'squat';
insert into exercises(id, name, center_id, created_by) values ('exA', 'A센터 운동', '{A}', '{U['trA']}'), ('exM', '회원 운동', null, '{U['mem']}');
insert into sessions(id, member_id, date, center_id, is_public, created_by, created_at, entries) values
 ('s_priv', 'm1', '2026-11-01', '{A}', false, '{U['trA']}', now() - interval '20 days', '[{{"id":"1","kind":"strength","exId":"{pa}_bench","sets":[{{"w":40,"r":10,"rir":2}}]}},{{"id":"2","kind":"strength","exId":"{pa}_row","sets":[{{"w":40,"r":10,"rir":2}}]}},{{"id":"3","kind":"cardio","mode":"걷기","minutes":20,"avgHR":110}}]'),
 ('s_pub',  'm1', '2026-11-02', '{A}', true,  '{U['trA']}', now(), '[{{"id":"1","kind":"strength","exId":"squat","sets":[{{"w":40,"r":10,"rir":2}}]}},{{"id":"2","kind":"strength","exId":"exA","sets":[{{"w":40,"r":10,"rir":2}}]}}]'),
 ('s_own',  'm1', '2026-11-03', null,  true,  '{U['mem']}', now() - interval '20 days', '[{{"id":"1","kind":"strength","exId":"bench","sets":[{{"w":40,"r":10,"rir":2}}]}}]'),
 ('s_ownpriv', 'm1', '2026-11-04', null, false, '{U['mem']}', now(), '[]'),
 ('s_m2', 'm2', '2026-11-05', '{A}', true, '{U['adminA']}', now(), '[]');
insert into measurements(id, member_id, date, weight_kg, center_id, created_by, is_public) values ('b1', 'm1', '2026-11-01', 60, '{A}', '{U['trA']}', false);
update profiles set fav_exercises = '{{{pa}_row,{pa}_bench,row}}' where id = '{U['trA']}';
""")
T = ["profiles", "members", "center_members", "center_staff", "member_trainers", "sessions", "measurements", "centers"]
snap = lambda: {t: sql(f"select count(*) from {t}") for t in T}
stable = lambda: sql("select md5(string_agg(id||member_id||date||is_public||coalesce(center_id::text,'')||coalesce(created_by::text,'')||created_at, '|' order by id)) from sessions")
vis = lambda: {(w, t): ids(w, t) for w in ["master", "adminA", "trA", "trA2", "trB", "mem", "solo", "adminB"] for t in ["members", "sessions", "measurements"]}
before, sb, vb = snap(), stable(), vis()

print("2. 올리기")
check("upgrade-check.sql", run("supabase/upgrade-check.sql"), "")
check("미리 시험은 아무것도 안 바꿈", (snap(), stable(), vis(), sql("select to_regnamespace('backup_20261226') is null and to_regclass('public.packages') is null and to_regclass('public.exercise_templates') is not null")), (before, sb, vb, "t"))
check("upgrade.sql", run("supabase/upgrade.sql"), "")
check("표마다 줄 수 그대로", snap(), before)
check("기록의 날짜·센터·공개 여부·쓴 사람 그대로", stable(), sb)
va = vis()
for k in vb: check(f"보이는 범위 그대로: {k[0]} {k[1]}", va[k], vb[k])
check("두 번 올리면 멈춤", "ERROR" in run("supabase/upgrade.sql"), True)
check("schema.sql 다시 실행", run("supabase/schema.sql"), "")
ex = lambda s: sql(f"select string_agg(coalesce(e->>'exId','-'), ',' order by n) from sessions, jsonb_array_elements(entries) with ordinality x(e, n) where id = '{s}'")
check("안 고친 복사본은 기본 운동으로, 고친 것은 그대로", ex("s_priv"), f"{pa}_bench,row,-")
check("고친 기본 id는 새 id로", ex("s_pub"), "own_squat,exA")
check("원래 기본 운동 id는 그대로", ex("s_own"), "bench")
check("고친 운동 이름·설명 남음", sql(f"select string_agg(name||':'||note, ',' order by id) from exercises where id in ('own_squat', '{pa}_bench')"), "벤치프레스:팔꿈치 45도,우리 스쿼트:")
check("기본 스쿼트는 새로 들어옴", sql("select name||coalesce(created_by::text,'')||coalesce(center_id::text,'') from exercises where id = 'squat'"), "백스쿼트")
check("즐겨찾기 중복 없이", sql(f"select fav_exercises from profiles where id = '{U['trA']}'"), f"{{row,{pa}_bench}}")
check("사라진 운동을 가리키는 기록 없음", sql("select count(*) from sessions s, jsonb_array_elements(entries) e where e->>'exId' is not null and not exists (select 1 from exercises x where x.id = e->>'exId')"), "0")
check("남은 중복 복사본", sql("select count(*) from exercises where center_id is not null"), "3")
check("백업은 앱에서 못 읽음", "permission denied" in as_("adminA", "select count(*) from backup_20261226.members")[1], True)

print("3. 센터 관리자")
check("센터 회원 전부", ids("adminA", "members"), "m1,m2,m3")
check("센터 직원 이름", as_("adminA", "select string_agg(display_name, ',' order by display_name) from profiles where role <> 'member'")[0], "adminA,trA,trA2")
sess = lambda i, m, x="": f"insert into sessions(id, member_id, date{',center_id' if x else ''}) values ('{i}', '{m}', '2026-12-01'{x and ','+repr(x)}) returning center_id::text || is_public"
check("관리자가 쓴 기록은 센터 기록", ok("기록 쓰기", "adminA", sess("n1", "m2")), A + "true")
check("다른 센터로 위조 못 함", ok("기록 쓰기(위조)", "adminA", sess("n1", "m2", B)), A + "true")
ok("20일 지난 센터 기록 고치기", "adminA", "update sessions set note = 'x' where id = 's_priv'")
check("20일 지난 센터 기록 고쳐짐", as_("adminA", "update sessions set note='x' where id='s_priv' returning id")[0], "s_priv")
no("회원이 쓴 기록은 못 고침", "adminA", "update sessions set note='x' where id='s_own' returning id")
check("일정", ok("배정 없이도 센터 회원 수업 일정", "adminA", "insert into schedules(id, member_id, starts_at) values ('c1','m2', now() + interval '1 day') returning id"), "c1")
no("다른 센터 회원 일정", "adminB", "insert into schedules(id, member_id, starts_at) values ('c2','m2', now()) returning id")
ok("배정", "adminA", f"select assign_trainer('m2','{U['trA']}')")
no("다른 센터 강사 배정", "adminA", f"select assign_trainer('m2','{U['trB']}')", "not_allowed")
no("다른 센터 회원 배정", "adminB", f"select assign_trainer('m2','{U['trB']}')", "not_allowed")
no("강사를 관리자로(마스터만)", "adminA", f"select save_staff('{U['trA']}','a','admin','','')", "master_only")
no("직접 역할 바꾸기", "trA", f"update profiles set role='admin', is_master=true, sub_until='2099-01-01' where id='{U['trA']}' and false returning id")
check("직접 역할 바꾸기는 무시됨", as_("trA", f"update profiles set role='admin', is_master=true, sub_until='2099-01-01' where id='{U['trA']}'", f"select role||is_master||coalesce(sub_until::text,'-') from profiles where id='{U['trA']}'")[0], "trainerfalse-")
no("센터 직원 표 직접 쓰기", "trA", f"update center_staff set role='admin' where user_id='{U['trA']}'", "permission denied")
no("강사 코드 직접 보기", "adminA", "select trainer_code from centers", "permission denied")
check("강사 코드는 자기 센터 것만", as_("adminA", "select string_agg(trainer_code, ',') from my_center_codes()")[0], "CODEAAAAAA")
check("강사는 강사 코드를 못 봄", as_("trA", "select count(*) from my_center_codes()")[0], "0")
check("관리자가 등록한 회원은 센터 회원, 배정은 비어 있음", ok("등록", "adminA", f"insert into members(id, trainer_id, name) values ('n9','{U['adminA']}','새')",
  "select (select count(*) from center_members where member_id='n9')||'/'||(select count(*) from member_trainers where member_id='n9')||'/'||(select count(*) from members where id='n9')"), "1/0/1")
check("강사 해제: 담당 풀리고 회원은 센터에 남음", ok("해제", "adminA", f"select save_staff('{U['trA2']}','','member','','')", f"select (select count(*) from member_trainers where trainer_id='{U['trA2']}')||'/'||(select count(*) from members where id='m3')"), "\n0/1".strip("\n"))
no("하나뿐인 관리자는 계정 삭제 전 넘겨야 함", "adminA", "select delete_my_account()", "last_admin")

print("4. 강사")
check("다른 센터의 비공개 기록은 날짜만", as_("trB", "select string_agg(id||center_name, ',' order by id) from private_records()")[0], "b1센터A,s_ownpriv,s_priv센터A")
no("3일 지난 기록", "trA", "update sessions set note='x' where id='s_priv' returning id")
check("3일 안 기록", as_("trA", "update sessions set note='x' where id='s_pub' returning id")[0], "s_pub")
no("다른 센터 기록", "trB", "delete from sessions where id='s_pub' returning id")
no("배정 안 된 회원 기록", "trA", sess("n2", "m2"))
check("구독 없이 센터 강사 일정", ok("일정", "trA", "insert into schedules(id, member_id, starts_at) values ('c3','m1', now() + interval '1 day') returning id"), "c3")
check("구독 없이 패키지·과제", ok("패키지", "trA", "insert into packages(id, member_id, total, expires_on) values ('p1','m1',10,'2027-12-31') returning id", "insert into assignments(id, member_id, due_on) values ('a1','m1','2027-01-01') returning id"), "p1\na1")
check("등급 한도 없음", ok("회원 20명 등록", "trA", f"insert into members(id, trainer_id, name) select 'z'||g, '{U['trA']}', 'z' from generate_series(1,20) g", "select count(*) from members where id like 'z%'"), "20")
check("등록한 회원의 센터·담당", ok("등록", "trA", f"insert into members(id, trainer_id, name) values ('n8','{U['trA']}','새')", "select center_id from member_trainers where member_id='n8'"), A)
check("센터 운동 같이 봄", as_("trA2", "select string_agg(id, ',' order by id) from exercises where created_by is not null")[0], f"{pa}_bench,exA")
check("다른 센터는 맡은 회원의 센터 운동까지만", as_("adminB", "select string_agg(id, ',' order by id) from exercises where created_by is not null")[0], f"{pa}_bench,exA,exM")
no("남의 운동 고치기", "trA2", "update exercises set name='x' where id='exA' returning id")
no("기본 운동 고치기", "adminA", "update exercises set name='x' where id='bench' returning id")
check("센터 회원은 해제돼도 안 지워짐", ok("담당 해제", "trA2", f"select unlink_trainer('m3','{U['trA2']}')", "reset role", "select count(*) from members where id='m3'").strip(), "1")

print("5. 회원")
ok("공개 바꾸기", "mem", "select set_record_public('session','s_priv',true)")
no("남이 공개 바꾸기", "trA", "select set_record_public('session','s_priv',true)", "not_allowed")
check("직접 공개 바꾸기·센터 바꾸기는 무시됨", as_("mem", "update sessions set is_public=false, center_id=null, note='q' where id='s_own'", "select is_public||note from sessions where id='s_own'")[0], "trueq")
check("강사 메모는 못 바꿈", as_("mem", "update members set data='{\"memo\":\"x\"}' where id='m1'", "select data->>'memo' from members where id='m1'")[0], "허리 주의")
check("센터 나가기: 그 센터만 끊김", ok("나가기", "mem", f"select leave_center('m1','{A}')", "select (select string_agg(center_id::text, ',') from center_members where member_id='m1')||'/'||(select count(*) from member_trainers where member_id='m1')").strip(), B + "/1")
no("남의 센터 연결 끊기", "solo", f"select leave_center('m1','{A}')", "not_allowed")
code = sql("select invite_code from members where id='m3'")
sql(f"insert into sessions(id, member_id, date, center_id, created_by) values ('s_m3','m3','2026-11-09','{A}','{U['trA2']}'); insert into packages(id, trainer_id, member_id, total, expires_on) values ('pk3','{U['trA2']}','m3',10,'2027-12-31')")
check("혼자 쓰던 회원이 코드로 연결: 기록·패키지·센터가 합쳐짐", ok("연결", "solo", f"select claim_member('{code}')",
  "select (select string_agg(id, ',') from sessions)||'/'||(select member_id from packages)||'/'||(select center_id from center_members)||'/'||(select count(*) from member_trainers)"), f"solo\ns_m3/solo/{A}/1")
check("연결된 회원이 계정을 지우면 센터 기록은 남음", ok("계정 삭제", "mem", "select delete_my_account()", "reset role", "select count(*)||coalesce(max(user_id::text),'') from members where id='m1'").strip(), "1")
no("회원은 회원 등록 못 함", "mem", f"insert into members(id, trainer_id, name) values ('h','{U['mem']}','h') returning id")

print("6. 가입과 개인 강사")
def signup(k, meta): return psql(["-c", f"insert into auth.users(id, email, raw_user_meta_data) values ('{U[k]}', '{k}@x', '{json.dumps(meta)}')"])[1]
check("틀린 강사 코드", "bad_signup_code" in signup("indie", {"role": "trainer", "signup_code": "NOPE"}), True)
check("코드 없는 강사", signup("indie", {"role": "trainer", "display_name": "indie", "center_id": A}), "")
check("가입 정보로 센터를 꾸며낼 수 없음", sql(f"select role||in_center(id) from profiles where id='{U['indie']}'"), "trainerfalse")
reg = f"insert into members(id, trainer_id, name) values ('i1','{U['indie']}','개인') returning id"
no("구독 전 회원 등록", "indie", reg)
no("강사가 직접 구독 늘리기", "indie", f"select set_subscription('{U['indie']}','2099-01-01','pro')", "master_only")
ok("마스터가 구독 지정", "master", f"select set_subscription('{U['indie']}','2099-01-01','basic')", keep=True)
ok("구독 후 회원 등록", "indie", reg, keep=True)
check("개인 회원 연결", sql("select count(*)||coalesce(max(center_id::text),'없음') from member_trainers where member_id='i1'"), "1없음")
check("개인 강사 기록", ok("쓰기", "indie", sess("i_s", "i1").replace("center_id::text || is_public", "coalesce(center_id::text,'없음')"), keep=True), "없음")
check("센터는 개인 회원을 못 봄", ids("adminA", "members", "id='i1'"), "")
ok("센터 코드로 들어가기", "indie", "select join_center('codebbbbbb')")
no("틀린 코드로 들어가기", "indie", "select join_center('zzz')", "invalid_code")
no("회원이 강사 코드 쓰기", "mem", "select join_center('CODEBBBBBB')", "trainer_only")
for k in ("indie",):
    ok("개인 강사 계정 삭제", k, "select delete_my_account()", keep=True)
    check("계정 없는 개인 회원은 함께 지워짐", sql("select count(*) from members where id='i1'"), "0")
check("코드로 가입한 센터 강사", signup("indie", {"role": "trainer", "signup_code": "codeaaaaaa", "display_name": "새강사"}), "")
check("센터에 바로 들어감", sql(f"select (select role from profiles where id='{U['indie']}')||center_id from center_staff where user_id='{U['indie']}'"), "trainer" + A)
sql(f"delete from auth.users where id='{U['indie']}'")
check("관리자 가입", signup("indie", {"role": "admin", "display_name": "새관리자"}), "")
check("코드를 넣기 전에는 회원 권한", sql(f"select role from profiles where id='{U['indie']}'"), "member")
no("관리자 초대 코드는 마스터만", "adminA", "select issue_admin_code('x')", "not_allowed")
inv = ok("초대 코드 발급", "master", "select issue_admin_code('테스트')", keep=True)
no("틀린 초대 코드", "indie", "select activate_admin('NOPE','새 센터')", "invalid_code")
ok("센터 열기", "indie", f"select activate_admin('{inv}','새 센터')", keep=True)
check("관리자가 됨", sql(f"select p.role||s.role from profiles p join center_staff s on s.user_id=p.id where p.id='{U['indie']}'"), "adminadmin")
no("쓴 코드 다시 쓰기", "solo", f"select activate_admin('{inv}','x')")
check("빈 센터 관리자는 계정과 센터를 지울 수 있음", ok("삭제", "indie", "select delete_my_account()", "reset role", "select count(*) from centers where name='새 센터'").strip(), "0")

print("7. 마스터")
check("모든 회원", ids("master", "members"), "m1,m2,m3,solo")
check("고른 센터로 회원 등록", ok("등록", "master", f"insert into members(id, trainer_id, name, data) values ('q1','{U['master']}','새','{{\"_center\":\"{B}\"}}')", "select center_id from center_members where member_id='q1'"), B)
check("고른 센터로 기록", ok("기록", "master", sess("q2", "m1", B)), B + "true")
ok("강사를 관리자로", "master", f"select save_staff('{U['trB']}','','admin','','')")
for t in ["billing_keys", "billing_secrets", "push_tokens", "payments_archive", "apple_tokens"]: no(f"{t}는 앱에서 못 읽음", "master", f"select * from {t}", "permission denied")
no("링크 정리 함수는 앱에서 못 부름", "adminA", f"select drop_link('m1','{U['trA']}')", "permission denied")

print("\n모두 통과" if not bad else f"\n실패 {bad}개"); sys.exit(bool(bad))
