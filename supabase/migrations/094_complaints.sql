-- 客诉记录：助理手动录入，内容和处理结果自己写
create table if not exists public.complaints (
  id bigserial primary key,
  property_id bigint references public.properties(id) on delete set null,
  content text not null,
  result text,
  status text not null default '处理中' check (status in ('处理中','已解决')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.complaints enable row level security;
grant select, insert, update, delete on public.complaints to authenticated;
grant all on public.complaints to service_role;
grant usage, select on sequence public.complaints_id_seq to authenticated;
drop policy if exists cp_read on public.complaints;
create policy cp_read on public.complaints for select to authenticated using (public.is_staff());
drop policy if exists cp_write on public.complaints;
create policy cp_write on public.complaints for all to authenticated
  using (public.my_role() in ('admin','assistant')) with check (public.my_role() in ('admin','assistant'));
notify pgrst, 'reload schema';
