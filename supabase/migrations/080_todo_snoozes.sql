-- 首页待办“暂不提醒”：某张提醒（比如某套房不可订）确认过后，到期前不再显示。
create table if not exists public.todo_snoozes (
  key text primary key,
  until date not null,
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
alter table public.todo_snoozes enable row level security;
drop policy if exists ts_read on public.todo_snoozes;
create policy ts_read on public.todo_snoozes for select to authenticated using (public.is_staff());
drop policy if exists ts_write on public.todo_snoozes;
create policy ts_write on public.todo_snoozes for all to authenticated using (public.is_staff()) with check (public.is_staff());

grant select, insert, update, delete on public.todo_snoozes to authenticated;
grant all on public.todo_snoozes to service_role;
