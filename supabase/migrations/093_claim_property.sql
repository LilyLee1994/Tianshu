-- 助理认领还没有负责助理的房源：只有“还没人负责”的房源才能认领，已经有人负责的不会被抢走（可重复执行）
create or replace function public.claim_property(p_property bigint) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() <> 'assistant' then raise exception '只有客服助理可以认领房源'; end if;
  update public.properties set assistant_id = auth.uid() where id = p_property and assistant_id is null;
  return found;
end $$;
grant execute on function public.claim_property(bigint) to authenticated;
notify pgrst, 'reload schema';
