-- =========================================================
--  Migration: sell to the waitlist from /admin, and an email on the waitlist
--  Run once on the LIVE database, after migration_waitlist.sql.
--  Idempotent, one transaction.
--
--  * waitlist.email (new, nullable: entries from before it have none).
--    join_waitlist() now asks for it - for the receipt when they buy.
--  * orders.tickets_count may be 1-10 (was 1 or 4): a waitlist sale is for
--    exactly as many tickets as were asked. Site orders still make 1 or 4.
--  * admin_sell_from_waitlist(): "נמכר" in the waitlist. In one transaction:
--    a "שולם ידנית" order (counted, the amount in the money) with a ticket per
--    person, and the entry marked sold. The receipt is then issued by /admin
--    through the issue-receipt function as for any paid order. Refuses an
--    entry that is already sold or removed, so a double click sells once.
--  Changes no existing order, ticket, receipt, price, PIN or PayBox link.
-- =========================================================

begin;

alter table public.waitlist add column if not exists email text
  check (email is null or (char_length(email) <= 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'));

alter table public.orders drop constraint if exists orders_tickets_count_check;
alter table public.orders add constraint orders_tickets_count_check check (tickets_count between 1 and 10);

drop function if exists public.join_waitlist(text, text, int);

create or replace function public.join_waitlist(p_name text, p_phone text, p_tickets int, p_email text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name   text := btrim(coalesce(p_name, ''));
  v_phone  text := btrim(coalesce(p_phone, ''));
  v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_email  text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_entry  public.waitlist;
  v_update boolean := false;
begin
  if char_length(v_name) not between 2 and 80 then
    raise exception 'נא למלא שם מלא';
  end if;
  if char_length(v_phone) > 30 or char_length(v_digits) not between 9 and 15 then
    raise exception 'נא למלא מספר טלפון תקין';
  end if;
  if v_email is null then
    raise exception 'נא למלא כתובת אימייל';
  end if;
  if char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'כתובת האימייל אינה תקינה';
  end if;
  if p_tickets is null or p_tickets not between 1 and 10 then
    raise exception 'אפשר לבקש בין 1 ל-10 כרטיסים';
  end if;
  if v_digits like '00%' then
    v_digits := substr(v_digits, 3);
  elsif v_digits like '0%' then
    v_digits := '972' || substr(v_digits, 2);
  end if;

  select * into v_entry from public.waitlist
  where phone_digits = v_digits and status in ('waiting', 'contacted')
  for update;

  if found then
    update public.waitlist
       set name = v_name, phone = v_phone, email = v_email, tickets = p_tickets, updated_at = now()
     where id = v_entry.id
    returning * into v_entry;
    v_update := true;
  else
    insert into public.waitlist (name, phone, phone_digits, email, tickets)
    values (v_name, v_phone, v_digits, v_email, p_tickets)
    returning * into v_entry;
  end if;

  return jsonb_build_object('position', public._waitlist_position(v_entry.id),
                            'tickets', v_entry.tickets, 'updated', v_update);
end;
$$;

revoke all on function public.join_waitlist(text, text, int, text) from public;
grant execute on function public.join_waitlist(text, text, int, text) to anon, authenticated;

create or replace function public.admin_sell_from_waitlist(
  p_pin             text,
  p_id              uuid,
  p_tickets         int,
  p_amount          numeric,
  p_payment_method  text,
  p_buyer_email     text    default null,
  p_buyer_id_number text    default null,
  p_guest_names     text[]  default '{}'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id    text := nullif(regexp_replace(coalesce(p_buyer_id_number, ''), '[\s-]', '', 'g'), '');
  v_email text := nullif(lower(btrim(coalesce(p_buyer_email, ''))), '');
  v_entry public.waitlist;
  v_order public.orders;
  v_names text[];
  i       int;
begin
  perform public._require_pin(p_pin, 'admin');
  perform public._check_manual_payment(p_amount, p_payment_method, v_id, v_email);
  if p_tickets is null or p_tickets not between 1 and 10 then
    raise exception 'אפשר למכור בין 1 ל-10 כרטיסים';
  end if;

  select * into v_entry from public.waitlist where id = p_id for update;
  if not found then
    raise exception 'הרשומה לא נמצאה';
  end if;
  if v_entry.status not in ('waiting', 'contacted') then
    raise exception 'הרשומה הזו כבר סומנה כנמכרה או הוסרה';
  end if;

  -- The buyer first, then a name per guest: the one typed in, or a stand-in
  -- the door team can still match to the buyer.
  v_names := array[v_entry.name];
  for i in 1 .. p_tickets - 1 loop
    v_names := v_names || coalesce(nullif(btrim(p_guest_names[i]), ''), 'אורח/ת ' || (i + 1) || ' של ' || v_entry.name);
  end loop;

  insert into public.orders
    (buyer_name, buyer_phone, buyer_id_number, buyer_email, ticket_type, tickets_count, total_amount,
     payment_status, tier_name, source, is_manual, payment_method)
  values
    (v_entry.name, v_entry.phone, lpad(v_id, 9, '0'), v_email, case when p_tickets = 1 then 'single' else 'quad' end,
     p_tickets, round(p_amount, 2), 'paid', null, 'manual', false, p_payment_method)
  returning * into v_order;

  insert into public.tickets (order_id, attendee_name, phone, created_at)
  select v_order.id, u.name, v_entry.phone, clock_timestamp()
  from unnest(v_names) with ordinality as u(name, pos)
  order by u.pos;

  update public.waitlist set status = 'sold', updated_at = now() where id = p_id;

  return jsonb_build_object('order', to_jsonb(v_order) - 'buyer_id_number');
end;
$$;

revoke all on function public.admin_sell_from_waitlist(text, uuid, int, numeric, text, text, text, text[]) from public;
grant execute on function public.admin_sell_from_waitlist(text, uuid, int, numeric, text, text, text, text[])
  to anon, authenticated;

commit;

-- ---------- check -----------------------------------------------------------
select count(*) filter (where status in ('waiting', 'contacted')) as in_line,
       count(*) filter (where email is not null)                  as with_email
from public.waitlist;
