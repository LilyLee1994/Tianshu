-- 总览“房源不可订”检查：在数据库里把日历按房源汇总，只返回每个房源一行，不用把几千行日历传到浏览器。
create or replace function public.calendar_availability(p_snap date, p_from date, p_to date)
returns table(property_id bigint, days int, blocked int)
language sql stable security invoker set search_path = public as $$
  select c.property_id, count(*)::int,
         (count(*) filter (where c.is_available is not true and c.status is distinct from 'reserved'))::int
    from public.calendar_snapshots c
   where c.snapshot_date = p_snap and c.date >= p_from and c.date <= p_to
   group by c.property_id
$$;
grant execute on function public.calendar_availability(date, date, date) to authenticated;
notify pgrst, 'reload schema';
