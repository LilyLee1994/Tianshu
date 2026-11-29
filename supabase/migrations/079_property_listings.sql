-- 一套房在 Hostaway 里有多个 listing：
--   properties.hostaway_id 仍然是主 listing；其余的 listing 记在这张表，订单/评价按它归到同一套房。
--   property_id 为空 = 这个 Hostaway listing 被标记为“忽略”（重复 / 已下架），同步时不再提示。
create table if not exists public.property_listings (
  hostaway_id bigint primary key,
  property_id bigint references public.properties(id) on delete cascade,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists property_listings_property_idx on public.property_listings(property_id);
alter table public.property_listings enable row level security;
drop policy if exists pl_read on public.property_listings;
create policy pl_read on public.property_listings for select to authenticated using (public.is_staff());
drop policy if exists pl_write on public.property_listings;
create policy pl_write on public.property_listings for all to authenticated
  using (public.my_role() in ('admin','onboarding')) with check (public.my_role() in ('admin','onboarding'));

-- 合并重复房源：把 p_source 的全部数据（订单、评价、清洁单、款项、索赔、结算、日历……）并到 p_target，
-- p_source 的 Hostaway ID 变成 p_target 的“其他 listing”，最后删除 p_source。
-- 通过外键自动找到所有引用房源的表；个别行因唯一约束冲突（目标房源已有同月结算等）无法移动时，
-- 只要 p_source 上还有残留且不能级联删除，整个操作会报错并回滚，不会丢数据。
create or replace function public.merge_properties(p_target bigint, p_source bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r record; rec record; moved int; skipped int; hid bigint; out jsonb := '{}'::jsonb;
begin
  if public.my_role() <> 'admin' then raise exception '只有管理员可以合并房源'; end if;
  if p_target = p_source then raise exception '不能合并到自己'; end if;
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

grant select, insert, update, delete on public.property_listings to authenticated;
grant all on public.property_listings to service_role;
