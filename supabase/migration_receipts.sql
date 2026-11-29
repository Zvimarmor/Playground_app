-- =========================================================
--  Migration: buyer ID number + SUMIT receipts
--  Run once in the Supabase SQL editor on the LIVE database, right after
--  the matching site deploy. Idempotent and in one transaction.
--
--  * orders gets buyer_id_number (תעודת זהות) and buyer_email. Both are
--    nullable, so orders placed before this keep working. New public orders
--    must carry a valid ID number; the email stays optional.
--  * receipts: one row per order, written only by the issue-receipt Edge
--    Function (service role). It is what makes issuing idempotent - see
--    receipt_claim() below.
--  * admin_orders() now returns each order's receipt.
--
--  Touches no existing order, ticket, tier, PIN or PayBox link.
-- =========================================================

begin;

-- ---------- orders: buyer ID number and email -----------------------------

alter table public.orders add column if not exists buyer_id_number text;
alter table public.orders add column if not exists buyer_email     text;

-- Israeli ID check digit: pad to 9 digits, multiply alternately by 1 and 2,
-- sum the digits of each product; the total must divide by 10. Leading
-- zeros may be left out, so 5-9 digits are accepted. All zeros is not an ID.
create or replace function public.valid_israeli_id(p_id text)
returns boolean
language plpgsql
immutable
set search_path = public
as $$
declare
  v_digits text := regexp_replace(coalesce(p_id, ''), '[\s-]', '', 'g');
  v_sum    int  := 0;
  v_step   int;
begin
  if v_digits !~ '^\d{5,9}$' or v_digits ~ '^0+$' then
    return false;
  end if;
  v_digits := lpad(v_digits, 9, '0');
  for i in 1..9 loop
    v_step := substr(v_digits, i, 1)::int * (2 - i % 2);
    v_sum  := v_sum + case when v_step > 9 then v_step - 9 else v_step end;
  end loop;
  return v_sum % 10 = 0;
end;
$$;

-- ---------- order creation ------------------------------------------------
-- Same as schema.sql, plus the ID number and email. The old signatures are
-- dropped first: an extra overload would leave PostgREST unable to pick one.

drop function if exists public._create_order(text, text, text, text[], text[], text, text);
drop function if exists public.create_order(text, text, text, text[], text[]);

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

create or replace function public.create_order(
  p_buyer_name      text,
  p_buyer_phone     text,
  p_ticket_type     text,
  p_guest_names     text[] default '{}',
  p_guest_phones    text[] default '{}',
  p_buyer_id_number text   default null,
  p_buyer_email     text   default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  return public._create_order(p_buyer_name, p_buyer_phone, p_ticket_type, p_guest_names, p_guest_phones,
                              'pending', 'public', p_buyer_id_number, p_buyer_email);
end;
$$;

-- Unchanged signature; staff/helper tickets carry no ID number.
create or replace function public.admin_create_order(
  p_pin          text,
  p_buyer_name   text,
  p_buyer_phone  text,
  p_ticket_type  text,
  p_guest_names  text[] default '{}',
  p_guest_phones text[] default '{}'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._require_pin(p_pin, 'admin');
  return public._create_order(p_buyer_name, p_buyer_phone, p_ticket_type, p_guest_names, p_guest_phones, 'paid', 'manual');
end;
$$;

-- ---------- receipts -------------------------------------------------------

-- One row per order. status:
--   issuing  an Edge Function call holds the claim and is talking to SUMIT
--   issued   SUMIT returned the receipt; sumit_document_id is set
--   failed   the last attempt ended without a receipt (error says why)
-- delivery_*: how the receipt link reached the buyer's phone.
create table if not exists public.receipts (
  order_id          uuid primary key references public.orders (id) on delete cascade,
  status            text not null check (status in ('issuing', 'issued', 'failed')),
  attempts          int  not null default 1,
  first_claimed_at  timestamptz not null default now(),
  claimed_at        timestamptz not null default now(),
  sumit_document_id bigint,
  document_number   bigint,
  download_url      text,
  error             text,
  delivery_channel  text check (delivery_channel in ('whatsapp', 'sms')),
  delivery_status   text not null default 'pending' check (delivery_status in ('pending', 'sent', 'failed')),
  delivery_error    text,
  delivered_at      timestamptz,
  email_status      text not null default 'none' check (email_status in ('none', 'queued')),
  updated_at        timestamptz not null default now()
);

alter table public.receipts enable row level security;
revoke all on public.receipts from anon, authenticated;
grant all on public.receipts to service_role;

-- The single gate in front of SUMIT. Under a lock on the order it decides
-- what the caller may do:
--   issue    create the receipt (lookup = true: an earlier attempt may have
--            reached SUMIT, so search there for it before creating one)
--   deliver  the receipt exists; (re)send it to the buyer
--   busy     another call is issuing right now
--   done     issued and delivered, nothing to do
-- A claim older than 5 minutes is taken to be dead - well past the Edge
-- Function's own time limit and its 30 s SUMIT timeouts.
create or replace function public.receipt_claim(p_pin text, p_order_id uuid, p_redeliver boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order   public.orders;
  v_receipt public.receipts;
  v_event   text;
begin
  perform public._require_pin(p_pin, 'admin');

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'ההזמנה לא נמצאה';
  end if;
  if v_order.payment_status <> 'paid' then
    raise exception 'קבלה מופקת רק להזמנה ששולמה';
  end if;
  if v_order.is_manual or v_order.total_amount <= 0 then
    raise exception 'לכרטיס הלפר / ידני אין קבלה';
  end if;

  select event_name into v_event from public.events_config order by created_at limit 1;
  select * into v_receipt from public.receipts where order_id = p_order_id for update;

  if not found then
    insert into public.receipts (order_id, status) values (p_order_id, 'issuing')
    returning * into v_receipt;
    return jsonb_build_object('action', 'issue', 'lookup', false,
                              'order', to_jsonb(v_order), 'receipt', to_jsonb(v_receipt), 'event_name', v_event);
  end if;

  if v_receipt.status = 'issued' then
    return jsonb_build_object(
      'action', case when p_redeliver or v_receipt.delivery_status <> 'sent' then 'deliver' else 'done' end,
      'order', to_jsonb(v_order), 'receipt', to_jsonb(v_receipt), 'event_name', v_event);
  end if;

  if v_receipt.status = 'issuing' and v_receipt.claimed_at > now() - interval '5 minutes' then
    return jsonb_build_object('action', 'busy', 'receipt', to_jsonb(v_receipt));
  end if;

  update public.receipts
     set status = 'issuing', attempts = attempts + 1, claimed_at = now(), error = null, updated_at = now()
   where order_id = p_order_id
  returning * into v_receipt;
  return jsonb_build_object('action', 'issue', 'lookup', true,
                            'order', to_jsonb(v_order), 'receipt', to_jsonb(v_receipt), 'event_name', v_event);
end;
$$;

-- Only the Edge Function (service role) calls this; browsers never do.
revoke all on function public.receipt_claim(text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.receipt_claim(text, uuid, boolean) to service_role;

-- ---------- admin_orders: now with the receipt ----------------------------

create or replace function public.admin_orders(p_pin text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public._require_pin(p_pin, 'admin');
  return (
    select coalesce(jsonb_agg(
             to_jsonb(o) || jsonb_build_object(
               'tickets', coalesce((
                 select jsonb_agg(to_jsonb(t) order by t.created_at, t.id)
                 from public.tickets t
                 where t.order_id = o.id
               ), '[]'::jsonb),
               'receipt', (select to_jsonb(r) from public.receipts r where r.order_id = o.id)
             )
             order by o.created_at desc
           ), '[]'::jsonb)
    from public.orders o
  );
end;
$$;

-- /admin refreshes on the 'event-updates' ping; a receipt changing is news too.
drop trigger if exists receipts_notify_change on public.receipts;
create trigger receipts_notify_change after insert or update or delete on public.receipts
  for each statement execute function public._notify_change();

-- ---------- function privileges -------------------------------------------

revoke all on function public._create_order(text, text, text, text[], text[], text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.valid_israeli_id(text)                                      to anon, authenticated;
grant execute on function public.create_order(text, text, text, text[], text[], text, text) to anon, authenticated;
grant execute on function public.admin_create_order(text, text, text, text, text[], text[]) to anon, authenticated;
grant execute on function public.admin_orders(text)                                          to anon, authenticated;

commit;

-- ---------- check -----------------------------------------------------------
-- Expect: true, false, false.
select public.valid_israeli_id('000000018')                      as valid_id_accepted,
       public.valid_israeli_id('123456789')                      as invalid_id_accepted,
       has_table_privilege('anon', 'public.receipts', 'select') as anon_can_read_receipts;
