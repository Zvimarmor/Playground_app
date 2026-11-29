-- =========================================================
--  New Year's Eve prices. Run once in the Supabase SQL editor on the LIVE
--  database (after reset_for_nye.sql). Safe to re-run.
--
--  round           tickets   single   group of 4 (per person)
--  מוקדמות             60       90      340  (85)
--  כרטיס רגיל          90      100      380  (95)
--  מאוחרות             70      110      ----  (singles only)
--  רגע אחרון     unlimited     130      ----  (singles only, also on the night)
--
--  The last round has no real limit; the table needs a number, so it holds
--  100000 (OPEN_ENDED_CAPACITY in src/lib/tiers.js).
--
--  Orders already placed keep the price they paid - only new orders use
--  these prices. Touches no order, ticket, PayBox link or PIN.
-- =========================================================

begin;

insert into public.tiers (sort_order, name, capacity, price_single, price_quad)
values
  (1, 'מוקדמות',       60,  90::numeric, 340::numeric),
  (2, 'כרטיס רגיל',    90, 100::numeric, 380::numeric),
  (3, 'מאוחרות',       70, 110::numeric, null::numeric),
  (4, 'רגע אחרון', 100000, 130::numeric, null::numeric)
on conflict (sort_order) do update set
  name         = excluded.name,
  capacity     = excluded.capacity,
  price_single = excluded.price_single,
  price_quad   = excluded.price_quad;

-- Any older round past the fourth would never be reached anyway; remove it
-- so the price list is exactly the four above.
delete from public.tiers where sort_order > 4;

-- Sales stay open through the party itself, until it ends at 04:00.
update public.events_config set sales_end_at = timestamptz '2027-01-01 04:00+02'
where id = (select id from public.events_config order by created_at limit 1);

commit;

-- ---------- check ---------------------------------------------------------
select t.sort_order, t.name, t.capacity, t.price_single, t.price_quad,
       public.sold_count() as sold_so_far,
       (select sales_end_at from public.events_config order by created_at limit 1) as sales_end_at
from public.tiers t
order by t.sort_order;
