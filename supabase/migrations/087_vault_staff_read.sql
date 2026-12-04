-- 账号库：内部员工（管理员、助理、运营、财务、上线专员）都能查看；增删改仍只有管理员。
drop policy if exists ca_staff_read on public.company_accounts;
create policy ca_staff_read on public.company_accounts for select to authenticated using (public.is_staff());
drop policy if exists pa_staff_read on public.platform_accounts;
create policy pa_staff_read on public.platform_accounts for select to authenticated using (public.is_staff());
