-- 쓰던 TEMPT PT 서버(2026-11-23 규칙)를 새 구조에 맞추는 앞부분. 혼자 실행하지 않습니다.
-- tools/build-upgrade.sh가 이 파일 + schema.sql을 이어 붙여 supabase/upgrade.sql을 만듭니다.
-- 회원·운동 기록·인바디·센터·직원·배정은 지우거나 옮기지 않습니다. 바뀌는 데이터는 기본 운동의 중복 복사본뿐입니다.

-- 잘못된 서버에서 실행하는 것을 막음
do $$ begin
  if to_regclass('public.center_staff') is null or to_regclass('public.exercise_templates') is null then
    raise exception '2026-11-23 TEMPT PT 서버가 아니거나 이미 올린 서버예요. 이미 올렸다면 supabase/schema.sql만 다시 실행하세요.';
  end if;
  if to_regnamespace('backup_20261226') is not null then
    raise exception 'backup_20261226 백업이 이미 있어요. 덮어쓰지 않으려고 멈췄어요.';
  end if;
end $$;

-- 1. 백업: public의 모든 표를 backup_20261226에 그대로 복사 (앱에서는 접근할 수 없음)
create schema backup_20261226;
revoke all on schema backup_20261226 from public, anon, authenticated;
do $$ declare r record; begin
  for r in select tablename from pg_tables where schemaname = 'public' loop
    execute format('create table backup_20261226.%1$I as table public.%1$I', r.tablename);
  end loop;
end $$;

-- 2. 옛 규칙·트리거 걷어내기 (새 규칙은 뒤에서 다시 만듦)
do $$ declare r record; begin
  for r in select tablename, policyname from pg_policies where schemaname = 'public'
      and tablename in ('profiles', 'members', 'member_trainers', 'member_aliases', 'measurements', 'sessions', 'exercises', 'exercise_templates', 'centers', 'center_staff', 'center_members', 'staff_notes', 'admin_invites') loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;
drop policy if exists exercise_media_select on storage.objects;
drop policy if exists exercise_media_insert on storage.objects;
drop policy if exists exercise_media_delete on storage.objects;
drop trigger if exists members_keep_staff_memo on public.members;
drop trigger if exists sessions_stamp on public.sessions;
drop trigger if exists measurements_stamp on public.measurements;
drop trigger if exists exercises_stamp on public.exercises;
drop function if exists public.keep_staff_memo();
drop function if exists public.unlink_member(text);
drop function if exists public.my_member_users();
drop function if exists public.is_admin() cascade;   -- 쓰지 않는 gym_settings 규칙이 있으면 같이

-- 3. 새 구조에서 늘어난 칸
alter table public.profiles add column if not exists tprofile jsonb not null default '{}'::jsonb;
alter table public.profiles add column if not exists sub_until date;
alter table public.sessions add column if not exists schedule_id text;
alter table public.sessions add column if not exists assignment_id text;

-- 4. 기본 운동: 센터마다 복사하던 것을 모두가 같이 보는 한 벌로 합침
--    설명·사진을 넣었거나 이름·부위·도구를 고친 복사본은 그 센터 운동으로 그대로 남김
alter table public.exercises alter column created_by drop default;
create temp table _ex on commit drop as
  select e.id, t.id as tid, (e.note <> '' or e.media <> '[]'::jsonb or (e.name, e.category, e.muscles, e.muscles2, e.equipment) is distinct from (t.name, t.category, t.muscles, t.muscles2, t.equipment)) as edited,
    e.id as new_id
  from public.exercises e join public.exercise_templates t on e.is_base and (e.id = t.id or e.id = left(replace(e.center_id::text, '-', ''), 8) || '_' || t.id);
-- 고친 복사본이 기본 운동 id를 쓰고 있으면 새 id로, 안 고친 복사본은 기본 운동 id로
update _ex set new_id = case when not edited then tid when id = tid then 'own_' || tid else id end;
insert into public.exercises (id, name, category, muscles, muscles2, equipment, note, media, created_by, center_id, created_at, updated_at)
  select x.new_id, e.name, e.category, e.muscles, e.muscles2, e.equipment, e.note, e.media, e.created_by, e.center_id, e.created_at, e.updated_at
  from _ex x join public.exercises e on e.id = x.id where x.edited and x.new_id <> x.id;
-- 지난 기록과 즐겨찾기가 가리키는 운동 id 바꾸기
update public.sessions s set entries = (
    select jsonb_agg(case when x.new_id is not null then jsonb_set(en, '{exId}', to_jsonb(x.new_id)) else en end order by n)
    from jsonb_array_elements(s.entries) with ordinality as a(en, n) left join _ex x on x.id = en->>'exId' and x.new_id <> x.id)
  where jsonb_typeof(s.entries) = 'array' and exists (select 1 from jsonb_array_elements(s.entries) en join _ex x on x.id = en->>'exId' and x.new_id <> x.id);
update public.profiles p set fav_exercises = (
    select coalesce(array_agg(f order by n), '{}') from (
      select coalesce(x.new_id, f0) as f, min(n) as n from unnest(p.fav_exercises) with ordinality as u(f0, n) left join _ex x on x.id = f0 group by 1) z)
  where exists (select 1 from _ex x where x.id = any(p.fav_exercises) and x.new_id <> x.id);
delete from public.exercises e using _ex x where e.id = x.id and (not x.edited or x.new_id <> x.id);
insert into public.exercises (id, name, category, muscles, muscles2, equipment, created_by) select id, name, category, muscles, muscles2, equipment, null from public.exercise_templates
  on conflict (id) do nothing;
alter table public.exercises drop column is_base;
drop table public.exercise_templates;   -- backup_20261226에 남아 있음

