-- 客诉发生日期（助理填写）
alter table public.complaints add column if not exists occurred_on date;
update public.complaints set occurred_on = created_at::date where occurred_on is null;
notify pgrst, 'reload schema';
