-- 差评向平台申诉：增加申诉结果（申诉中 / 申诉成功 / 申诉失败），复用 review_actions.result
alter table public.review_actions drop constraint if exists review_actions_result_check;
alter table public.review_actions add constraint review_actions_result_check
  check (result in ('等待客人删评','客人已删评','客人没删','申诉中','申诉成功','申诉失败'));
