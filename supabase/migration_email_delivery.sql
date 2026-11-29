-- =========================================================
--  Migration: receipts go by email; no SMS, no WhatsApp API
--  Run once in the Supabase SQL editor, AFTER migration_receipts.sql and
--  migration_receipts_manual.sql. Idempotent, one transaction.
--
--  * New public orders must carry an email (the receipt is emailed).
--    Orders already placed keep working without one.
--  * receipts.delivery_channel gains 'email'; delivery_status gains
--    'manual' = no email on file, send the link by WhatsApp from /admin.
--  Changes no existing order or receipt.
-- =========================================================

begin;

alter table public.receipts drop constraint if exists receipts_delivery_channel_check;
alter table public.receipts add constraint receipts_delivery_channel_check
  check (delivery_channel in ('email', 'whatsapp', 'sms'));
alter table public.receipts drop constraint if exists receipts_delivery_status_check;
alter table public.receipts add constraint receipts_delivery_status_check
  check (delivery_status in ('pending', 'sent', 'failed', 'manual'));

-- Same as migration_receipts.sql, except that a public order needs an email.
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
  v_cum    int := 0;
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
    -- A fresh statement, so it sees every order committed before we got the lock.
    select coalesce(sum(tickets_count), 0)::int into v_sold
    from public.orders
    where payment_status <> 'cancelled'
      and not is_manual;

    for v_row in select * from public.tiers order by sort_order loop
      v_cum := v_cum + v_row.capacity;
      if v_tier.id is null and v_sold < v_cum then
        v_tier := v_row;
      end if;
    end loop;

    if v_tier.id is null then
      raise exception 'הכרטיסים אזלו';
    end if;
    if v_sold + v_count > v_cum then
      raise exception 'נותרו רק % כרטיסים - בחרו כרטיס יחיד', v_cum - v_sold;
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

-- ---------- check -----------------------------------------------------------
-- Expect: the three constraint definitions, including 'email' and 'manual'.
select conname, pg_get_constraintdef(oid)
from pg_constraint
where conrelid = 'public.receipts'::regclass
  and conname in ('receipts_delivery_channel_check', 'receipts_delivery_status_check', 'receipts_status_check')
order by conname;
