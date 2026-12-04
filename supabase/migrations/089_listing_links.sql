-- 一套房的“其他 listing”记下自己的名字和 Airbnb / Booking 链接，在房源档案里显示（可重复执行）
alter table public.property_listings add column if not exists name text;
alter table public.property_listings add column if not exists airbnb_url text;
alter table public.property_listings add column if not exists booking_url text;
notify pgrst, 'reload schema';
