-- 电话客服改成按整天排（不分上午、下午、晚上）。已有的按时段数据合并成“全天”，同一人同一天只留一条。
delete from public.phone_shifts a using public.phone_shifts b
 where a.user_id = b.user_id and a.date = b.date and a.ctid < b.ctid;
alter table public.phone_shifts drop constraint if exists phone_shifts_block_check;
update public.phone_shifts set block = '全天';
alter table public.phone_shifts add constraint phone_shifts_block_check check (block in ('全天'));
notify pgrst, 'reload schema';
