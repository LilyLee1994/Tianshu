-- 补齐账号库两张表的“最后修改人”列（可重复执行，不改任何现有数据）
alter table public.platform_accounts add column if not exists updated_by uuid;
alter table public.platform_accounts add column if not exists updated_by_name text;
alter table public.company_accounts add column if not exists updated_by uuid;
alter table public.company_accounts add column if not exists updated_by_name text;
notify pgrst, 'reload schema';
