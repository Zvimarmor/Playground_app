-- =========================================================
--  Migration: personal offer links for the waitlist
--  Run once on the LIVE database, after migration_waitlist_sell.sql.
--  Idempotent, one transaction.
--
--  /admin sends someone on the waitlist a personal link (/offer/<token>) that
--  works for as many hours as the admin chose. The link opens the order form
--  for up to the tickets they asked for: they fill in the names, place the
--  order and pay in PayBox as on the regular site. The order is then like any
--  site order - pending until "אשר תשלום" in /admin, which issues the receipt.
--
--  * waitlist.offer_token / offer_sent_at / offer_expires_at / order_id.
--  * admin_offer_waitlist(): a new link (the old one stops working), status
--    'contacted'. Setting an entry back to waiting or removing it kills its link.
--  * get_waitlist_offer(): what the link page shows - first name, email,
--    tickets, expiry and the price. Never the phone.
--  * claim_waitlist_offer(): the order. Taken while sales are paused or past
--    the cap - the admin decides who gets a link - but only for that entry,
--    once, before it expires, for up to its tickets. The price is the current
--    round's: groups of 4 at the group price (while the round has one), the
--    rest at the single price.
--  Changes no existing order, ticket, receipt, price, PIN, cap or PayBox link,
--  and leaves sales_paused as it is.
-- =========================================================

begin;

alter table public.waitlist add column if not exists offer_token      uuid unique;
alter table public.waitlist add column if not exists offer_sent_at    timestamptz;
alter table public.waitlist add column if not exists offer_expires_at timestamptz;
alter table public.waitlist add column if not exists order_id         uuid references public.orders (id);

-- The current round and the price of p_tickets in it.
create or replace function public._waitlist_quote(p_tickets int)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row  public.tiers;
  v_tier public.tiers;
  v_sold int;
begin
  for v_row in select * from public.tiers order by sort_order loop
    continue when v_row.ends_at is not null and now() >= v_row.ends_at;
    select coalesce(sum(tickets_count), 0)::int into v_sold
    from public.orders
    where payment_status <> 'cancelled' and not is_manual and tier_name = v_row.name;
    if v_sold < v_row.capacity then
      v_tier := v_row;
      exit;
    end if;
  end loop;
  if v_tier.id is null then
    return null;
  end if;
  return jsonb_build_object(
    'tier_name', v_tier.name,
    'price_single', v_tier.price_single,
    'price_quad', v_tier.price_quad,
    'total', case when v_tier.price_quad is null then p_tickets * v_tier.price_single
                  else (p_tickets / 4) * v_tier.price_quad + (p_tickets % 4) * v_tier.price_single end);
end;
$$;

revoke all on function public._waitlist_quote(int) from public, anon, authenticated;

create or replace function public.admin_offer_waitlist(p_pin text, p_id uuid, p_hours numeric)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_entry public.waitlist;
begin
  perform public._require_pin(p_pin, 'admin');
  if p_hours is null or p_hours < 0.25 or p_hours > 72 then
    raise exception 'תוקף הלינק: בין רבע שעה ל-72 שעות';
  end if;
  update public.waitlist
     set offer_token = gen_random_uuid(), offer_sent_at = now(),
         offer_expires_at = now() + make_interval(secs => round(p_hours * 3600)::int),
         status = 'contacted', updated_at = now()
   where id = p_id and status in ('waiting', 'contacted')
  returning * into v_entry;
  if not found then
    raise exception 'הרשומה לא נמצאה, או שכבר נמכרה או הוסרה';
  end if;
  return to_jsonb(v_entry);
end;
$$;

revoke all on function public.admin_offer_waitlist(text, uuid, numeric) from public;
grant execute on function public.admin_offer_waitlist(text, uuid, numeric) to anon, authenticated;

-- As before, and back to waiting or removed kills the entry's link.
create or replace function public.admin_set_waitlist_status(p_pin text, p_id uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_entry public.waitlist;
begin
  perform public._require_pin(p_pin, 'admin');
  if p_status not in ('waiting', 'contacted', 'sold', 'removed') then
    raise exception 'סטטוס לא תקין';
  end if;
  update public.waitlist
     set status = p_status, updated_at = now(),
         offer_token      = case when p_status in ('waiting', 'removed') then null else offer_token end,
         offer_expires_at = case when p_status in ('waiting', 'removed') then null else offer_expires_at end
   where id = p_id
  returning * into v_entry;
  if not found then
    raise exception 'הרשומה לא נמצאה';
  end if;
  return to_jsonb(v_entry);
exception when unique_violation then
  raise exception 'למספר הזה כבר יש רישום פעיל אחר ברשימה';
end;
$$;

-- state: open | expired | used | invalid
create or replace function public.get_waitlist_offer(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_entry public.waitlist;
begin
  if p_token is null or p_token !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return jsonb_build_object('state', 'invalid');
  end if;
  select * into v_entry from public.waitlist where offer_token = p_token::uuid;
  if not found or v_entry.status = 'removed' then
    return jsonb_build_object('state', 'invalid');
  end if;
  if v_entry.status = 'sold' then
    return jsonb_build_object('state', 'used', 'name', v_entry.name);
  end if;
  if v_entry.offer_expires_at <= now() then
    return jsonb_build_object('state', 'expired', 'name', v_entry.name);
  end if;
  return jsonb_build_object(
    'state', 'open', 'name', v_entry.name, 'email', v_entry.email, 'tickets', v_entry.tickets,
    'expires_at', v_entry.offer_expires_at, 'quote', public._waitlist_quote(1));
end;
$$;

revoke all on function public.get_waitlist_offer(text) from public;
grant execute on function public.get_waitlist_offer(text) to anon, authenticated;

create or replace function public.claim_waitlist_offer(
  p_token           text,
  p_tickets         int,
  p_buyer_name      text,
  p_buyer_id_number text,
  p_buyer_email     text,
  p_guest_names     text[] default '{}',
  p_guest_phones    text[] default '{}'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name   text   := btrim(coalesce(p_buyer_name, ''));
  v_id     text   := nullif(regexp_replace(coalesce(p_buyer_id_number, ''), '[\s-]', '', 'g'), '');
  v_email  text   := nullif(lower(btrim(coalesce(p_buyer_email, ''))), '');
  v_guests text[] := coalesce(p_guest_names, '{}');
  v_phones text[] := coalesce(p_guest_phones, '{}');
  v_guest  text;
  v_cfg    public.events_config;
  v_entry  public.waitlist;
  v_quote  jsonb;
  v_order  public.orders;
begin
  if p_token is null or p_token !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'הלינק אינו תקין';
  end if;

  select * into v_cfg from public.events_config order by created_at limit 1;
  if not found or not v_cfg.is_active or now() > v_cfg.sales_end_at then
    raise exception 'המכירה אינה פתוחה כרגע';
  end if;

  select * into v_entry from public.waitlist where offer_token = p_token::uuid for update;
  if not found or v_entry.status = 'removed' then
    raise exception 'הלינק אינו תקין';
  end if;
  if v_entry.status = 'sold' then
    raise exception 'כבר הוזמנו כרטיסים בלינק הזה';
  end if;
  if v_entry.offer_expires_at <= now() then
    raise exception 'תוקף הלינק פג - כתבו לנו בוואטסאפ';
  end if;

  if p_tickets is null or p_tickets < 1 or p_tickets > v_entry.tickets then
    raise exception 'אפשר להזמין עד % כרטיסים בלינק הזה', v_entry.tickets;
  end if;
  if char_length(v_name) not between 2 and 80 then
    raise exception 'נא למלא שם מלא';
  end if;
  if v_id is null then
    raise exception 'נא למלא מספר תעודת זהות';
  end if;
  if not public.valid_israeli_id(v_id) then
    raise exception 'מספר תעודת הזהות אינו תקין - בדקו את הספרות';
  end if;
  if v_email is null then
    raise exception 'נא למלא כתובת אימייל';
  end if;
  if char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'כתובת האימייל אינה תקינה';
  end if;
  if coalesce(array_length(v_guests, 1), 0) <> p_tickets - 1 then
    raise exception 'נא למלא את שמות כל המשתתפים';
  end if;
  foreach v_guest in array v_guests loop
    if char_length(btrim(coalesce(v_guest, ''))) not between 2 and 80 then
      raise exception 'נא למלא את שמות כל המשתתפים';
    end if;
  end loop;
  if coalesce(array_length(v_phones, 1), 0) > p_tickets - 1 then
    raise exception 'מספר טלפון של משתתף אינו תקין';
  end if;
  foreach v_guest in array v_phones loop
    if btrim(coalesce(v_guest, '')) <> ''
       and (char_length(btrim(v_guest)) > 30
            or char_length(regexp_replace(v_guest, '\D', '', 'g')) not between 9 and 15) then
      raise exception 'מספר טלפון של משתתף אינו תקין';
    end if;
  end loop;

  v_quote := public._waitlist_quote(p_tickets);
  if v_quote is null then
    raise exception 'הכרטיסים אזלו';
  end if;

  insert into public.orders
    (buyer_name, buyer_phone, buyer_id_number, buyer_email, ticket_type, tickets_count, total_amount,
     payment_status, tier_name, source, is_manual)
  values
    (v_name, v_entry.phone, lpad(v_id, 9, '0'), v_email, case when p_tickets = 1 then 'single' else 'quad' end,
     p_tickets, (v_quote ->> 'total')::numeric, 'pending', v_quote ->> 'tier_name', 'public', false)
  returning * into v_order;

  insert into public.tickets (order_id, attendee_name, phone, created_at)
  select v_order.id, btrim(u.name), coalesce(nullif(btrim(v_phones[u.pos - 1]), ''), v_entry.phone), clock_timestamp()
  from unnest(array[v_name] || v_guests) with ordinality as u(name, pos)
  order by u.pos;

  update public.waitlist set status = 'sold', order_id = v_order.id, updated_at = now() where id = v_entry.id;

  return jsonb_build_object('order', to_jsonb(v_order) - 'buyer_id_number', 'tier_name', v_quote ->> 'tier_name');
end;
$$;

revoke all on function public.claim_waitlist_offer(text, int, text, text, text, text[], text[]) from public;
grant execute on function public.claim_waitlist_offer(text, int, text, text, text, text[], text[]) to anon, authenticated;

commit;

-- ---------- check -----------------------------------------------------------
select count(*) filter (where offer_token is not null) as offers, public._waitlist_quote(5) as quote_for_5
from public.waitlist;
