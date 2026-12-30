-- 30.12: close site sales; the home page shows the sold-out page with the board
-- (EVENT.pausedMode = 'soldout'). Changes no order, price, PIN or PayBox link.
update public.events_config set sales_paused = true
where id = (select id from public.events_config order by created_at limit 1);
select sales_paused, total_cap, public.sold_count() as sold from public.events_config;
