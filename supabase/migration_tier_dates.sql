-- =========================================================
--  Migration: rounds end on a date as well as on their quota
--  Run once on the LIVE database, AFTER migration_email_delivery.sql.
--  Idempotent, one transaction.
--
--  round        single  group   ends                        quota
--  מוקדמות        90     340    Sun 13.12.2026 00:00        60
--  כרטיס רגיל    100     380    Fri 25.12.2026 00:00        90
--  מאוחרות       110      -     Thu 31.12.2026 21:30        70
--  רגע אחרון     130      -     (open: the night itself)    -
--
--  A round ends at its date OR when its own quota sells out, whichever comes
--  first. The quota now counts each round's own tickets (by orders.tier_name)
--  instead of a running total, so a round cut short by its date does not hand
--  its unsold seats to the next one.
--
--  * tiers.ends_at (new, nullable: null = no date limit).
--  * tier_sales(): tickets sold per round, for the price ladder on the site.
--    Counts only - no names, phones or anything personal.
--  * _create_order(): same as migration_email_delivery.sql except for the
--    round it picks (see the comment inside).
--  Changes no order, ticket, receipt, price, PIN or PayBox link.
-- =========================================================

begin;

alter table public.tiers add column if not exists ends_at timestamptz;

update public.tiers set ends_at = case sort_order
    when 1 then timestamptz '2026-12-13 00:00+02'
    when 2 then timestamptz '2026-12-25 00:00+02'
    when 3 then timestamptz '2026-12-31 21:30+02'
    else null
  end;

create or replace function public.tier_sales()
returns table (tier_name text, sold int)
language sql
stable
security definer
set search_path = public
as $$
  select tier_name, coalesce(sum(tickets_count), 0)::int
  from public.orders
  where payment_status <> 'cancelled'
    and not is_manual
    and tier_name is not null
  group by tier_name;
$$;

revoke all on function public.tier_sales() from public;
grant execute on function public.tier_sales() to anon, authenticated;

create or replace function public._create_order(
  p_buyer_name      text,
  p_buyer_phone     text,
  p_ticket_type     text,
  p_guest_names     text[],
  p_guest_phones    text[],
  p_status          text,
  p_source          text,
  p_buyer_id_number text default null,
  p_buyer_email     text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
$$;

revoke all on function public._create_order(text, text, text, text[], text[], text, text, text, text)
  from public, anon, authenticated;

commit;

-- ---------- check: the four rounds, their dates and what each has sold ------
select t.sort_order, t.name, t.price_single, t.price_quad, t.capacity, t.ends_at,
       coalesce(s.sold, 0) as sold
from public.tiers t
left join public.tier_sales() s on s.tier_name = t.name
order by t.sort_order;
