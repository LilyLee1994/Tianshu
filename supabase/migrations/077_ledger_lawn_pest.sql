-- 公司款项新增类型“除草除虫”（线下联系师傅，费用在这里记账）
alter table public.ledger drop constraint if exists ledger_kind_check;
alter table public.ledger add constraint ledger_kind_check check (kind in
  ('收款','退款','协商退款','清洁问题退款','押金收取','押金退还','线下转账','线下转出','平台扣款','赔付房东','垫付费用','清洁公司费用','除草除虫'));
notify pgrst, 'reload schema';
