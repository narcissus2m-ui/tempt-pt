-- 마지막 확인: 백업과 비교해 하나라도 다르면 전체를 취소합니다 (운동 목록만 중복 복사본이 합쳐져 줄어듭니다).
do $$ declare t text; a bigint; b bigint; begin
  foreach t in array array['profiles', 'members', 'member_trainers', 'measurements', 'sessions', 'centers', 'center_staff', 'center_members', 'staff_notes'] loop
    execute format('select count(*) from backup_20261226.%I', t) into a;
    execute format('select count(*) from public.%I', t) into b;
    if a <> b then raise exception '% 표의 줄 수가 달라요 (전 %, 후 %). 아무것도 바꾸지 않고 취소했어요.', t, a, b; end if;
  end loop;
  select count(*) into b from public.sessions s, jsonb_array_elements(case when jsonb_typeof(s.entries) = 'array' then s.entries else '[]' end) e
    where e->>'exId' is not null and exists (select 1 from backup_20261226.exercises x where x.id = e->>'exId') and not exists (select 1 from public.exercises x where x.id = e->>'exId');
  if b > 0 then raise exception '운동 이름을 잃은 기록이 %개 있어요. 아무것도 바꾸지 않고 취소했어요.', b; end if;
end $$;
