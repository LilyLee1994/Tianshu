-- 079 / 080 新建的表漏了授权，登录用户读写会报 permission denied。补上，并刷新接口缓存。
grant select, insert, update, delete on public.todo_snoozes to authenticated;
grant all on public.todo_snoozes to service_role;
grant select, insert, update, delete on public.property_listings to authenticated;
grant all on public.property_listings to service_role;
notify pgrst, 'reload schema';
