-- =========================================================
--  Migration: a total limit on tickets (events_config.total_cap = 250)
--  Run once on the LIVE database, after migration_waitlist_offer_prices.sql.
--  Idempotent, one transaction.
--
--  Counted tickets (sold_count(): site orders, waitlist links and "שולם
--  ידנית", pending included, not helpers or cancelled) never pass total_cap
--  through the site:
--  * claim_waitlist_offer(): refused once the limit is reached; the last one
--    may order only what is left.
--  * get_waitlist_offer(): tickets_left (the page caps the count with it), and
--    state 'soldout' when nothing is left.
--  * _create_order(): a site order only for what is left (sales stay paused
--    anyway; this holds if they reopen).
--  Unlike sales_cap (150, when the site switches to the waitlist), there is no
--  overflow: 250 is the most (the 10 after it are sold to friends by hand). Sales in /admin by hand are not blocked.
--  A cancelled order frees its tickets again.
--  Changes no existing order, ticket, receipt, price, PIN or PayBox link.
-- =========================================================

begin;

alter table public.events_config add column if not exists total_cap int check (total_cap is null or total_cap > 0);

create or replace view public.events_config_public as
  select id, event_name, sales_start_at, sales_end_at, is_active, paybox_url, paybox_group_url, created_at, sales_cap,
         sales_paused, total_cap
  from public.events_config;

-- What may still be sold under total_cap (a big number when there is none).
create or replace function public._tickets_left()
returns int
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(greatest(0, (select total_cap from public.events_config order by created_at limit 1)
                              - public.sold_count()), 1000000);
$$;

revoke all on function public._tickets_left() from public, anon, authenticated;

create or replace function public._create_order(p_buyer_name text, p_buyer_phone text, p_ticket_type text, p_guest_names text[], p_guest_phones text[], p_status text, p_source text, p_buyer_id_number text DEFAULT NULL::text, p_buyer_email text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_name   text   := btrim(coalesce(p_buyer_name, ''));
  v_phone  text   := btrim(coalesce(p_buyer_phone, ''));
  v_id     text   := nullif(regexp_replace(coalesce(p_buyer_id_number, ''), '[\s-]', '', 'g'), '');
  v_email  text   := nullif(lower(btrim(coalesce(p_buyer_email, ''))), '');
  v_guests text[] := coalesce(p_guest_names, '{}');
  v_phones text[] := coalesce(p_guest_phones, '{}');
  v_count  int;
  v_guest  text;
  v_cfg    public.events_config;
  v_sold   int;
  v_row    public.tiers;
  v_tier   public.tiers;
  v_price  numeric;
  v_order  public.orders;
begin
  v_count := case p_ticket_type when 'single' then 1 when 'quad' then 4 end;
  if v_count is null then
    raise exception 'סוג כרטיס לא תקין';
  end if;
  if char_length(v_name) not between 2 and 80 then
    raise exception 'נא למלא שם מלא';
  end if;
  if char_length(v_phone) > 30
     or char_length(regexp_replace(v_phone, '\D', '', 'g')) not between 9 and 15 then
    raise exception 'נא למלא מספר טלפון תקין';
  end if;
  -- The receipt is issued to the buyer's ID number, so a public order needs
  -- one. Staff/helper tickets are free and get no receipt.
  if p_source = 'public' and v_id is null then
    raise exception 'נא למלא מספר תעודת זהות';
  end if;
  if v_id is not null and not public.valid_israeli_id(v_id) then
    raise exception 'מספר תעודת הזהות אינו תקין - בדקו את הספרות';
  end if;
  if v_id is not null then
    v_id := lpad(v_id, 9, '0');
  end if;
  -- The receipt is emailed, so a public order needs an address. Orders
  -- placed before this keep theirs empty.
  if p_source = 'public' and v_email is null then
    raise exception 'נא למלא כתובת אימייל';
  end if;
  if v_email is not null
     and (char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'כתובת האימייל אינה תקינה';
  end if;
  if coalesce(array_length(v_guests, 1), 0) <> v_count - 1 then
    raise exception 'נא למלא את שמות כל המשתתפים';
  end if;
  foreach v_guest in array v_guests loop
    if char_length(btrim(coalesce(v_guest, ''))) not between 2 and 80 then
      raise exception 'נא למלא את שמות כל המשתתפים';
    end if;
  end loop;
  if coalesce(array_length(v_phones, 1), 0) > v_count - 1 then
    raise exception 'מספר טלפון של משתתף אינו תקין';
  end if;
  foreach v_guest in array v_phones loop
    if btrim(coalesce(v_guest, '')) <> ''
       and (char_length(btrim(v_guest)) > 30
            or char_length(regexp_replace(v_guest, '\D', '', 'g')) not between 9 and 15) then
      raise exception 'מספר טלפון של משתתף אינו תקין';
    end if;
  end loop;

  select * into v_cfg
  from public.events_config
  order by created_at
  limit 1
  for update;
  if not found then
    raise exception 'האירוע לא הוגדר';
  end if;

  -- The admin can still add people once public sales have closed.
  if p_source = 'public'
     and (not v_cfg.is_active or now() < v_cfg.sales_start_at or now() > v_cfg.sales_end_at) then
    raise exception 'המכירה אינה פתוחה כרגע';
  end if;

  -- Sales stop at the cap (all counted tickets: site orders and "שולם ידנית",
  -- not helpers). An order is taken while fewer than the cap are sold, so a
  -- group may overflow it by up to 3. The admin can still add people by hand.
  -- Or paused by hand (sales_paused), whatever the count.
  if p_source = 'public'
     and (v_cfg.sales_paused
          or (v_cfg.sales_cap is not null and public.sold_count() >= v_cfg.sales_cap)) then
    raise exception 'מכירת הכרטיסים נעצרה כרגע';
  end if;

  -- The total limit (total_cap) holds even if sales reopen: a site order only
  -- for what is left. The admin can still add people by hand.
  if p_source = 'public' and v_cfg.total_cap is not null
     and public.sold_count() + v_count > v_cfg.total_cap then
    raise exception 'הכרטיסים אזלו';
  end if;

  if p_source = 'manual' then
    v_price := 0;
  else
    -- The first round that has neither passed its date nor sold its own quota.
    -- Each round's quota counts only the tickets sold in that round. A group
    -- may overflow a round's last seats; it is priced at that round in full.
    -- Fresh statements, so they see every order committed before we got the lock.
    for v_row in select * from public.tiers order by sort_order loop
      continue when v_row.ends_at is not null and now() >= v_row.ends_at;
      select coalesce(sum(tickets_count), 0)::int into v_sold
      from public.orders
      where payment_status <> 'cancelled'
        and not is_manual
        and tier_name = v_row.name;
      if v_sold < v_row.capacity then
        v_tier := v_row;
        exit;
      end if;
    end loop;

    if v_tier.id is null then
      raise exception 'הכרטיסים אזלו';
    end if;

    v_price := case p_ticket_type when 'single' then v_tier.price_single else v_tier.price_quad end;
    if v_price is null then
      raise exception 'כרטיסים קבוצתיים אזלו לסבב זה';
    end if;
  end if;

  insert into public.orders
    (buyer_name, buyer_phone, buyer_id_number, buyer_email, ticket_type, tickets_count, total_amount,
     payment_status, tier_name, source, is_manual)
  values
    (v_name, v_phone, v_id, v_email, p_ticket_type, v_count, v_price,
     p_status, v_tier.name, p_source, p_source = 'manual')
  returning * into v_order;

  -- Buyer first. clock_timestamp() keeps that order when sorting by created_at.
  -- v_phones[0] is null, so the buyer's own row always takes v_phone.
  insert into public.tickets (order_id, attendee_name, phone, created_at)
  select v_order.id, btrim(u.name), coalesce(nullif(btrim(v_phones[u.pos - 1]), ''), v_phone), clock_timestamp()
  from unnest(array[v_name] || v_guests) with ordinality as u(name, pos)
  order by u.pos;

  -- The confirmation page gets the order back; the ID number stays out of it.
  return jsonb_build_object('order', to_jsonb(v_order) - 'buyer_id_number', 'tier_name', v_tier.name);
end;
$function$;

-- state: open | expired | used | soldout | invalid. tickets_left: what may still be ordered (10 at most).
create or replace function public.get_waitlist_offer(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_entry public.waitlist;
  v_left  int := public._tickets_left();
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
  if v_left = 0 then
    return jsonb_build_object('state', 'soldout', 'name', v_entry.name);
  end if;
  return jsonb_build_object(
    'state', 'open', 'tickets_left', least(v_left, 10), 'name', v_entry.name, 'email', v_entry.email, 'tickets', v_entry.tickets,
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

  -- Locked, as in _create_order: orders queue here, so two at once cannot both take the last tickets.
  select * into v_cfg from public.events_config order by created_at limit 1 for update;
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

  -- Any number up to 10, whatever they asked for on the waitlist.
  if p_tickets is null or p_tickets not between 1 and 10 then
    raise exception 'אפשר להזמין בין 1 ל-10 כרטיסים';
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

  -- The total limit (total_cap): no more than what is left.
  if v_cfg.total_cap is not null then
    if public.sold_count() >= v_cfg.total_cap then
      raise exception 'הכרטיסים אזלו - הגענו למספר המקסימלי של משתתפים';
    end if;
    if p_tickets > v_cfg.total_cap - public.sold_count() then
      raise exception 'נשארו רק % כרטיסים - אפשר להזמין עד % בלבד', v_cfg.total_cap - public.sold_count(),
        v_cfg.total_cap - public.sold_count();
    end if;
  end if;

  v_quote := public._waitlist_quote(p_tickets);
  if v_quote is null then
    raise exception 'הכרטיסים אזלו';
  end if;

  insert into public.orders
    (buyer_name, buyer_phone, buyer_id_number, buyer_email, ticket_type, tickets_count, total_amount,
     payment_status, tier_name, source, is_manual)
  values
    (v_name, v_entry.phone, lpad(v_id, 9, '0'), v_email, case when p_tickets >= (v_quote ->> 'group_from')::int then 'quad' else 'single' end,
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

update public.events_config set total_cap = 250
where id = (select id from public.events_config order by created_at limit 1);

commit;

-- ---------- check -----------------------------------------------------------
select total_cap, public.sold_count() as sold, public._tickets_left() as tickets_left
from public.events_config order by created_at limit 1;
