-- 助理可以合并自己名下的重复房源（两条都必须分配给她）；管理员不变。函数其余部分与 079 相同。
create or replace function public.merge_properties(p_target bigint, p_source bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r record; rec record; moved int; skipped int; hid bigint; out jsonb := '{}'::jsonb;
begin
  if p_target = p_source then raise exception '不能合并到自己'; end if;
  -- 管理员可以合并任意房源；助理只能合并分配给自己的房源（两条都必须是自己的）
  if public.my_role() = 'assistant' then
    if (select count(*) from public.properties where id in (p_target, p_source) and assistant_id = auth.uid()) < 2 then
      raise exception '只能合并分配给你的房源';
    end if;
  elsif public.my_role() <> 'admin' then
    raise exception '没有权限合并房源';
  end if;
  if not exists (select 1 from public.properties where id = p_target) or not exists (select 1 from public.properties where id = p_source) then
    raise exception '房源不存在';
  end if;
  select hostaway_id into hid from public.properties where id = p_source;
  -- 先释放来源的 hostaway_id（它有唯一约束），再挂到目标
  update public.properties set hostaway_id = null where id = p_source;
  for r in
    select c.conrelid::regclass::text as tbl, a.attname as col
    from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'public.properties'::regclass and array_length(c.conkey, 1) = 1
  loop
    moved := 0; skipped := 0;
    for rec in execute format('select ctid from %s where %I = $1', r.tbl, r.col) using p_source loop
      begin
        execute format('update %s set %I = $1 where ctid = $2', r.tbl, r.col) using p_target, rec.ctid;
        moved := moved + 1;
      exception when unique_violation then
        skipped := skipped + 1;
      end;
    end loop;
    if moved + skipped > 0 then out := out || jsonb_build_object(r.tbl, jsonb_build_object('moved', moved, 'skipped', skipped)); end if;
  end loop;
  if hid is not null then
    insert into public.property_listings(hostaway_id, property_id, note) values (hid, p_target, '合并自重复房源')
      on conflict (hostaway_id) do update set property_id = excluded.property_id;
    update public.properties set hostaway_id = hid where id = p_target and hostaway_id is null;
    delete from public.property_listings where hostaway_id = hid and exists (select 1 from public.properties where id = p_target and hostaway_id = hid);
  end if;
  -- 订单 / 评价里的 listing_id 对应的归属一并改到目标
  update public.reservations set property_id = p_target where property_id is null and listing_id in (select hostaway_id from public.property_listings where property_id = p_target);
  update public.reviews set property_id = p_target where property_id is null and listing_id in (select hostaway_id from public.property_listings where property_id = p_target);
  delete from public.properties where id = p_source;  -- 仍有无法级联的残留引用时这里会报错，整个合并回滚
  return out;
end $$;
grant execute on function public.merge_properties(bigint, bigint) to authenticated;
notify pgrst, 'reload schema';
