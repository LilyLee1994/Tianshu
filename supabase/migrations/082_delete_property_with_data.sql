-- 管理员删除房源，并连同它名下的订单、工单、款项、索赔等记录一起删（用于测试房源 / 误建房源）。
-- 返回每张表删了多少行。任何一步失败（比如还有别的表引用这些记录）整个操作回滚，什么都不会少。
create or replace function public.delete_property_with_data(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; n int; out jsonb := '{}'::jsonb;
begin
  if public.my_role() <> 'admin' then raise exception '只有管理员可以删除房源'; end if;
  if not exists (select 1 from public.properties where id = p_id) then raise exception '房源不存在'; end if;
  for r in
    select c.conrelid::regclass::text as tbl, a.attname as col
    from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'public.properties'::regclass and array_length(c.conkey, 1) = 1
  loop
    execute format('delete from %s where %I = $1', r.tbl, r.col) using p_id;
    get diagnostics n = row_count;
    if n > 0 then out := out || jsonb_build_object(r.tbl, n); end if;
  end loop;
  delete from public.properties where id = p_id;
  return out;
end $$;
grant execute on function public.delete_property_with_data(bigint) to authenticated;
