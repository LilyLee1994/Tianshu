-- 运营阶段增加「已停止」：房子不做了，但数据还没清理。
-- 已停止的房源：不再出“不可订 / 合同到期 / 可上线”等待办，不再生成清洁单，不再同步日历；历史数据都保留。
do $$
declare cn text;
begin
  for cn in
    select c.conname from pg_constraint c
    where c.conrelid = 'public.property_contracts'::regclass and c.contype = 'c'
      and pg_get_constraintdef(c.oid) like '%base_status%'
  loop
    execute format('alter table public.property_contracts drop constraint %I', cn);
  end loop;
end $$;
alter table public.property_contracts
  add constraint property_contracts_base_status_check check (base_status in ('筹备中','运营中','已停止'));
