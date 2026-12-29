-- =========================================================
--  Migration: 350 hard limit + personal links from /admin
--  Run once on the LIVE database, after migration_market.sql.
--  Idempotent, one transaction.
--
--  Decided 29.12.2026: 350 counted tickets (sold_count(): site orders,
--  waitlist links, personal links and "שולם ידנית", pending included; not
--  helpers, not cancelled) and not one more. 268 + 82.
--
--  * events_config.total_cap = 350.
--  * orders_total_cap trigger: no insert or update of an order may take
--    sold_count() past total_cap, whatever the path - site, waitlist link,
--    personal link, "שולם ידנית", turning a helper into paid, or bringing a
--    cancelled order back. Helpers (is_manual) are not counted and not
--    blocked. Orders queue on the events_config row lock, so two at once
--    cannot both take the last tickets.
--  * orders.tickets_count may now be up to 100 (was 10): a personal link
--    orders as many tickets as the person wants, up to what is left.
--  * direct_links: a link an admin makes in /admin/links for someone by
--    name and phone, open for the hours chosen. The admin sends it by hand.
--    130 per ticket (tier_name 'קישור אישי'), paid to the singles PayBox
--    link; the order is pending until "אשר תשלום" in /admin, like any site
--    order. One order per link.
--  Changes no existing order, ticket, receipt, price, PIN or PayBox link.
-- =========================================================

begin;

-- ---------- the limit -----------------------------------------------------

create or replace function public._orders_total_cap()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cap   int;
  v_other int;
begin
  -- Only when the order newly counts, or counts more than before.
  if new.payment_status = 'cancelled' or new.is_manual then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.payment_status <> 'cancelled' and not old.is_manual
     and new.tickets_count <= old.tickets_count then
    return new;
  end if;

  select total_cap into v_cap from public.events_config order by created_at limit 1 for update;
  if v_cap is null then
    return new;
  end if;

  select coalesce(sum(tickets_count), 0)::int into v_other
  from public.orders
  where payment_status <> 'cancelled' and not is_manual and id <> new.id;

  if v_other + new.tickets_count > v_cap then
    if v_other >= v_cap then
      raise exception 'הגענו ל-% כרטיסים - אי אפשר להוסיף עוד', v_cap;
    end if;
    raise exception 'נשארו רק % כרטיסים עד % - אפשר להזמין עד % בלבד', v_cap - v_other, v_cap, v_cap - v_other;
  end if;
  return new;
end;
$$;

revoke all on function public._orders_total_cap() from public, anon, authenticated;

drop trigger if exists orders_total_cap on public.orders;
create trigger orders_total_cap
  before insert or update of payment_status, is_manual, tickets_count on public.orders
  for each row execute function public._orders_total_cap();

alter table public.orders drop constraint if exists orders_tickets_count_check;
alter table public.orders add constraint orders_tickets_count_check check (tickets_count between 1 and 100);

-- ---------- personal links ------------------------------------------------

create table if not exists public.direct_links (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  name        text not null check (char_length(name) between 2 and 80),
  phone       text not null check (char_length(phone) <= 30),
  token       uuid not null unique default gen_random_uuid(),
  expires_at  timestamptz not null,
  price       numeric not null default 130 check (price > 0),
  status      text not null default 'open' check (status in ('open', 'used', 'removed')),
  order_id    uuid references public.orders (id)
);

alter table public.direct_links enable row level security;
revoke all on public.direct_links from public, anon, authenticated;

-- Every link, newest first, with its order.
create or replace function public.admin_direct_links(p_pin text)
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
             to_jsonb(l) || jsonb_build_object('order',
               case when o.id is null then null else jsonb_build_object(
                 'id', o.id, 'buyer_name', o.buyer_name, 'tickets_count', o.tickets_count,
                 'total_amount', o.total_amount, 'payment_status', o.payment_status) end)
             order by l.created_at desc), '[]'::jsonb)
    from public.direct_links l
    left join public.orders o on o.id = l.order_id
  );
end;
$$;

create or replace function public.admin_create_direct_link(p_pin text, p_name text, p_phone text, p_hours numeric)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name  text := btrim(coalesce(p_name, ''));
  v_phone text := btrim(coalesce(p_phone, ''));
  v_link  public.direct_links;
begin
  perform public._require_pin(p_pin, 'admin');
  if char_length(v_name) not between 2 and 80 then
    raise exception 'נא למלא שם מלא';
  end if;
  if char_length(v_phone) > 30 or char_length(regexp_replace(v_phone, '\D', '', 'g')) not between 9 and 15 then
    raise exception 'נא למלא מספר טלפון תקין';
  end if;
  if p_hours is null or p_hours < 0.25 or p_hours > 168 then
    raise exception 'תוקף הלינק: בין רבע שעה לשבוע';
  end if;
  if public._tickets_left() = 0 then
    raise exception 'הגענו למספר הכרטיסים המקסימלי - אין מה למכור בלינק';
  end if;
  insert into public.direct_links (name, phone, expires_at)
  values (v_name, v_phone, now() + make_interval(secs => round(p_hours * 3600)::int))
  returning * into v_link;
  return to_jsonb(v_link);
end;
$$;

-- Stops a link that has not been used.
create or replace function public.admin_remove_direct_link(p_pin text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_link public.direct_links;
begin
  perform public._require_pin(p_pin, 'admin');
  update public.direct_links set status = 'removed' where id = p_id and status = 'open'
  returning * into v_link;
  if not found then
    raise exception 'הלינק לא נמצא, או שכבר הוזמן בו';
  end if;
  return to_jsonb(v_link);
end;
$$;

-- state: open | expired | used | soldout | invalid. Never the phone.
create or replace function public.get_direct_link(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_link public.direct_links;
  v_left int := public._tickets_left();
begin
  if p_token is null or p_token !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return jsonb_build_object('state', 'invalid');
  end if;
  select * into v_link from public.direct_links where token = p_token::uuid;
  if not found or v_link.status = 'removed' then
    return jsonb_build_object('state', 'invalid');
  end if;
  if v_link.status = 'used' then
    return jsonb_build_object('state', 'used', 'name', v_link.name);
  end if;
  if v_link.expires_at <= now() then
    return jsonb_build_object('state', 'expired', 'name', v_link.name);
  end if;
  if v_left = 0 then
    return jsonb_build_object('state', 'soldout', 'name', v_link.name);
  end if;
  return jsonb_build_object('state', 'open', 'name', v_link.name, 'expires_at', v_link.expires_at,
                            'price', v_link.price, 'tickets_left', least(v_left, 100));
end;
$$;

create or replace function public.claim_direct_link(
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
  v_link   public.direct_links;
  v_left   int;
  v_order  public.orders;
begin
  if p_token is null or p_token !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'הלינק אינו תקין';
  end if;

  -- Locked first, as everywhere: orders queue here.
  select * into v_cfg from public.events_config order by created_at limit 1 for update;
  if not found or not v_cfg.is_active or now() > v_cfg.sales_end_at then
    raise exception 'המכירה אינה פתוחה כרגע';
  end if;

  select * into v_link from public.direct_links where token = p_token::uuid for update;
  if not found or v_link.status = 'removed' then
    raise exception 'הלינק אינו תקין';
  end if;
  if v_link.status = 'used' then
    raise exception 'כבר הוזמנו כרטיסים בלינק הזה';
  end if;
  if v_link.expires_at <= now() then
    raise exception 'תוקף הלינק פג - כתבו לנו בוואטסאפ';
  end if;

  v_left := public._tickets_left();
  if v_left = 0 then
    raise exception 'הכרטיסים אזלו - הגענו למספר המקסימלי של משתתפים';
  end if;
  if p_tickets is null or p_tickets < 1 then
    raise exception 'נא לבחור כמה כרטיסים';
  end if;
  if p_tickets > least(v_left, 100) then
    raise exception 'נשארו רק % כרטיסים - אפשר להזמין עד % בלבד', least(v_left, 100), least(v_left, 100);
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

  insert into public.orders
    (buyer_name, buyer_phone, buyer_id_number, buyer_email, ticket_type, tickets_count, total_amount,
     payment_status, tier_name, source, is_manual)
  values
    (v_name, v_link.phone, lpad(v_id, 9, '0'), v_email, 'single', p_tickets, p_tickets * v_link.price,
     'pending', 'קישור אישי', 'public', false)
  returning * into v_order;

  insert into public.tickets (order_id, attendee_name, phone, created_at)
  select v_order.id, btrim(u.name), coalesce(nullif(btrim(v_phones[u.pos - 1]), ''), v_link.phone), clock_timestamp()
  from unnest(array[v_name] || v_guests) with ordinality as u(name, pos)
  order by u.pos;

  update public.direct_links set status = 'used', order_id = v_order.id where id = v_link.id;

  return jsonb_build_object('order', to_jsonb(v_order) - 'buyer_id_number', 'tier_name', 'קישור אישי');
end;
$$;

revoke all on function public.admin_direct_links(text) from public;
revoke all on function public.admin_create_direct_link(text, text, text, numeric) from public;
revoke all on function public.admin_remove_direct_link(text, uuid) from public;
revoke all on function public.get_direct_link(text) from public;
revoke all on function public.claim_direct_link(text, int, text, text, text, text[], text[]) from public;
grant execute on function public.admin_direct_links(text) to anon, authenticated;
grant execute on function public.admin_create_direct_link(text, text, text, numeric) to anon, authenticated;
grant execute on function public.admin_remove_direct_link(text, uuid) to anon, authenticated;
grant execute on function public.get_direct_link(text) to anon, authenticated;
grant execute on function public.claim_direct_link(text, int, text, text, text, text[], text[]) to anon, authenticated;

update public.events_config set total_cap = 350
where id = (select id from public.events_config order by created_at limit 1);

commit;

-- ---------- check -----------------------------------------------------------
select total_cap, public.sold_count() as sold, public._tickets_left() as tickets_left
from public.events_config order by created_at limit 1;
