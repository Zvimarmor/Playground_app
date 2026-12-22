-- =========================================================
--  New Year's Eve prices. Run once in the Supabase SQL editor on the LIVE
--  database (after reset_for_nye.sql). Safe to re-run.
--
--  round           tickets     single   group of 4 (per person)   ends
--  מוקדמות             60         90      340  (85)                 Sun 13.12 00:00
--  כרטיס רגיל     unlimited       100      380  (95)                 Tue 22.12 20:00
--  מאוחרות        unlimited       115      ----  (singles only)      Wed 30.12 20:00
--  רגע אחרון     unlimited       135      ----  (singles only)      (open: the night itself)
--
--  From 16.12 the rounds change by date only: no quota moves the price up.
--  (The early round had already sold its 60.) The regular round was brought
--  forward from 25.12 to 22.12 20:00, as the waitlist offers opened at 115. "Unlimited" is 100000 in the
--  table (OPEN_ENDED_CAPACITY in src/lib/tiers.js).
--
--  Orders already placed keep the price they paid - only new orders use
--  these prices. Touches no order, ticket, PayBox link or PIN.
-- =========================================================

begin;

insert into public.tiers (sort_order, name, capacity, price_single, price_quad)
values
  (1, 'מוקדמות',       60,  90::numeric, 340::numeric),
  (2, 'כרטיס רגיל', 100000, 100::numeric, 380::numeric),
  (3, 'מאוחרות',    100000, 115::numeric, null::numeric),
  (4, 'רגע אחרון', 100000, 135::numeric, null::numeric)
on conflict (sort_order) do update set
  name         = excluded.name,
  capacity     = excluded.capacity,
  price_single = excluded.price_single,
  price_quad   = excluded.price_quad;

-- Rounds change by date (see the table above).
update public.tiers set ends_at = case sort_order
    when 1 then timestamptz '2026-12-13 00:00+02'
    when 2 then timestamptz '2026-12-22 20:00+02'
    when 3 then timestamptz '2026-12-30 20:00+02'
    else null
  end;

-- Any older round past the fourth would never be reached anyway; remove it
-- so the price list is exactly the four above.
delete from public.tiers where sort_order > 4;

-- Sales stay open through the party itself, until it ends at 04:30.
update public.events_config set sales_end_at = timestamptz '2027-01-01 04:30+02'
where id = (select id from public.events_config order by created_at limit 1);

commit;

-- ---------- check ---------------------------------------------------------
select t.sort_order, t.name, t.capacity, t.price_single, t.price_quad, t.ends_at,
       public.sold_count() as sold_so_far,
       (select sales_end_at from public.events_config order by created_at limit 1) as sales_end_at
from public.tiers t
order by t.sort_order;
