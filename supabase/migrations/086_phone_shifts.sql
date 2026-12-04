-- 电话客服排班：普通客服助理额外的工作。按天 + 时段（上午 / 下午 / 晚上）排；
-- 同一天不能既有休息或居家、又排了电话客服。随每月排班一起提交锁定，写入由服务器接口校验。
create table if not exists public.phone_shifts (
  user_id uuid not null references public.profiles(id) on delete cascade,
  date date not null,
  block text not null check (block in ('上午','下午','晚上')),
  primary key (user_id, date, block)
);
alter table public.phone_shifts enable row level security;
grant select on public.phone_shifts to authenticated;
grant all on public.phone_shifts to service_role;
drop policy if exists ph_read on public.phone_shifts;
create policy ph_read on public.phone_shifts for select to authenticated using (public.is_staff());
notify pgrst, 'reload schema';
