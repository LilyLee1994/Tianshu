-- 订单异常提醒新增一种：临时单（今天 / 明天入住、临近才订进来的订单）
alter table public.order_alerts drop constraint if exists order_alerts_kind_check;
alter table public.order_alerts add constraint order_alerts_kind_check check (kind in ('清洁费','房费','临时单'));
