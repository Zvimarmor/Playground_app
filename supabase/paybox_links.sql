-- =========================================================
--  PayBox groups for New Year's Eve. Run once in the Supabase SQL editor
--  on the LIVE database. Safe to re-run. Touches nothing but the two links.
--
--  paybox_url        single tickets   - "Playground יחיד"
--  paybox_group_url  group tickets    - "Playground קבוצתי"
-- =========================================================

update public.events_config
set paybox_url       = 'https://links.payboxapp.com/bMR19zGKs8b',
    paybox_group_url = 'https://links.payboxapp.com/TH5mD2SKs8b'
where id = (select id from public.events_config order by created_at limit 1);

-- ---------- check: expect the two links above -----------------------------
select paybox_url as single_tickets, paybox_group_url as group_tickets
from public.events_config
order by created_at
limit 1;
