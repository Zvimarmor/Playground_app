-- =========================================================
--  Sales reopen for the last tickets up to 350 (30.12.2026)
--  * 'מאוחרות' ends now; 'רגע אחרון' sells at 140 (singles only).
--  * sales_cap off (it was 150: the switch to the waitlist); total_cap 350
--    and the orders_total_cap trigger still stop everything at 350.
--  * sales_paused off: the order form is back on /.
--  Orders already placed keep their price. Changes no order, ticket, PIN or PayBox link.
-- =========================================================
begin;
update public.tiers set ends_at = now() where sort_order = 3 and (ends_at is null or ends_at > now());
update public.tiers set price_single = 140 where sort_order = 4;
update public.events_config set sales_cap = null, sales_paused = false
where id = (select id from public.events_config order by created_at limit 1);
commit;
select (select sales_paused from events_config order by created_at limit 1) paused,
       (select sales_cap from events_config order by created_at limit 1) sales_cap,
       (select total_cap from events_config order by created_at limit 1) total_cap,
       public.sold_count() sold,
       (select price_single from tiers where sort_order = 4) price;
