-- =========================================================
--  Migration: the resale board ("לוח כרטיסים")
--  Run once on the LIVE database. Idempotent, one transaction.
--
--  After the sell-out the home page becomes a board: people who hold a ticket
--  post it for sale, people who want one post that they are looking. They talk
--  on WhatsApp and pay each other; the site moves the ticket to the buyer's
--  name.
--
--  * Only real holders sell: posting needs the ID number + phone of the order
--    that bought the ticket (paid, not a helper ticket, not checked in).
--  * The price is capped at what was paid per ticket.
--  * A ticket changes hands through the site at most once: ticket_transfers
--    has one row per ticket (unique), and a transferred ticket can't be posted
--    again. That table is the ticket's path (from -> to, price, when).
--  * Phones are never in the board itself; market_contact() gives one listing's
--    phone when someone presses "talk to me".
--  * Listings expire 72 hours after posting unless renewed. No cron: the board
--    just filters on expires_at.
--  * Tables: RLS on, no grants; the site only goes through these functions.
--    No realtime trigger on the listings, so the board adds no broadcast load.
--  Changes no order, price, receipt, PIN or PayBox link. A transfer rewrites
--  the ticket's attendee name and phone (the door list follows it).
-- =========================================================

begin;

alter table public.tickets add column if not exists transferred_from text;
alter table public.tickets add column if not exists transferred_at timestamptz;

create table if not exists public.market_listings (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  kind         text not null check (kind in ('sell', 'buy')),
  name         text not null check (char_length(name) between 2 and 40),
  phone        text not null check (char_length(phone) <= 30),
  phone_digits text not null,
  tickets      int  not null check (tickets between 0 and 10),
  -- sell: per ticket, at most what was paid.
  price        numeric(10, 2) check (price >= 0),
  order_id     uuid references public.orders (id),
  -- sell: the tickets still on offer.
  ticket_ids   uuid[] not null default '{}',
  manage_token uuid not null unique default gen_random_uuid(),
  status       text not null default 'active' check (status in ('active', 'done', 'removed')),
  expires_at   timestamptz not null default now() + interval '72 hours'
);

-- Posts last 72 hours (was 48 at first).
alter table public.market_listings alter column expires_at set default now() + interval '72 hours';

create index if not exists market_listings_active_idx on public.market_listings (kind, created_at) where status = 'active';
-- One live "looking" post per phone.
create unique index if not exists market_buy_phone_idx
  on public.market_listings (phone_digits) where kind = 'buy' and status = 'active';

alter table public.market_listings enable row level security;
revoke all on public.market_listings from public, anon, authenticated;

create table if not exists public.ticket_transfers (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  -- unique: a ticket is resold at most once.
  ticket_id  uuid not null unique references public.tickets (id),
  order_id   uuid not null references public.orders (id),
  listing_id uuid references public.market_listings (id),
  from_name  text not null,
  from_phone text,
  to_name    text not null,
  to_phone   text not null,
  price      numeric(10, 2)
);

alter table public.ticket_transfers enable row level security;
revoke all on public.ticket_transfers from public, anon, authenticated;

-- Phone digits in international form (9725...), like the waitlist keeps them.
create or replace function public._phone_digits(p_phone text)
returns text
language plpgsql
immutable
as $$
declare
  v text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if v like '00%' then
    v := substr(v, 3);
  elsif v like '0%' then
    v := '972' || substr(v, 2);
  end if;
  return v;
end;
$$;

revoke all on function public._phone_digits(text) from public, anon, authenticated;

-- Tickets the holder of (ID number, phone) may post: paid public orders, not
-- checked in, never transferred. Each with what was paid for it and whether
-- it sits in a live listing already.
create or replace function public._market_holder_tickets(p_id_number text, p_phone text)
returns table (ticket_id uuid, order_id uuid, attendee_name text, paid numeric, listed boolean)
language sql
stable
security definer
set search_path = public
as $$
  select t.id, o.id, t.attendee_name,
         round(o.total_amount / greatest(o.tickets_count, 1), 2),
         exists (select 1 from public.market_listings l
                 where l.kind = 'sell' and l.status = 'active' and t.id = any (l.ticket_ids))
  from public.orders o
  join public.tickets t on t.order_id = o.id
  where o.payment_status = 'paid'
    and not o.is_manual
    and o.buyer_id_number is not null
    and regexp_replace(o.buyer_id_number, '\D', '', 'g') = regexp_replace(coalesce(p_id_number, ''), '\D', '', 'g')
    and public._phone_digits(o.buyer_phone) = public._phone_digits(p_phone)
    and char_length(public._phone_digits(p_phone)) >= 9
    and not t.is_checked_in
    and t.transferred_at is null
    and not exists (select 1 from public.ticket_transfers x where x.ticket_id = t.id)
  order by o.created_at, t.created_at, t.id;
$$;

revoke all on function public._market_holder_tickets(text, text) from public, anon, authenticated;

-- First name only, for the public board.
create or replace function public._first_name(p_name text)
returns text
language sql
immutable
as $$
  select split_part(btrim(coalesce(p_name, '')), ' ', 1);
$$;

revoke all on function public._first_name(text) from public, anon, authenticated;

-- ---------------------------------------------------------------- the board

create or replace function public.market_board()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'sell', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', l.id, 'name', public._first_name(l.name), 'tickets', l.tickets,
               'price', l.price, 'created_at', l.created_at, 'expires_at', l.expires_at)
             order by l.created_at)
      from (select * from public.market_listings
            where kind = 'sell' and status = 'active' and expires_at > now() and tickets > 0
            order by created_at limit 200) l
    ), '[]'::jsonb),
    'buy', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', l.id, 'name', public._first_name(l.name), 'tickets', l.tickets,
               'created_at', l.created_at, 'expires_at', l.expires_at)
             order by l.created_at)
      from (select * from public.market_listings
            where kind = 'buy' and status = 'active' and expires_at > now() and tickets > 0
            order by created_at limit 200) l
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.market_board() from public;
grant execute on function public.market_board() to anon, authenticated;

-- One live listing's phone (digits), for the WhatsApp button.
create or replace function public.market_contact(p_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select phone_digits from public.market_listings
  where id = p_id and status = 'active' and expires_at > now();
$$;

revoke all on function public.market_contact(uuid) from public;
grant execute on function public.market_contact(uuid) to anon, authenticated;

-- ------------------------------------------------------------------ selling

create or replace function public.market_seller_tickets(p_id_number text, p_phone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v jsonb;
begin
  select jsonb_agg(jsonb_build_object('id', h.ticket_id, 'name', h.attendee_name,
                                      'paid', h.paid, 'listed', h.listed))
    into v
  from public._market_holder_tickets(p_id_number, p_phone) h;

  if v is null then
    raise exception 'לא מצאנו כרטיסים פנויים למכירה עם תעודת הזהות והטלפון האלה. צריך את הפרטים של מי שביצע את ההזמנה';
  end if;
  return v;
end;
$$;

revoke all on function public.market_seller_tickets(text, text) from public;
grant execute on function public.market_seller_tickets(text, text) to anon, authenticated;

create or replace function public.market_create_sell(
  p_id_number     text,
  p_phone         text,
  p_ticket_ids    uuid[],
  p_price         numeric,
  p_name          text,
  p_contact_phone text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name    text := btrim(coalesce(p_name, ''));
  v_contact text := btrim(coalesce(nullif(btrim(p_contact_phone), ''), p_phone, ''));
  v_ids     uuid[];
  v_count   int;
  v_ok      int;
  v_max     numeric;
  v_order   uuid;
  v_listing public.market_listings;
begin
  select array_agg(distinct x) into v_ids from unnest(coalesce(p_ticket_ids, '{}')) x;
  v_count := coalesce(array_length(v_ids, 1), 0);
  if v_count = 0 then
    raise exception 'בחרו לפחות כרטיס אחד';
  end if;
  if char_length(v_name) not between 2 and 40 then
    raise exception 'נא למלא שם';
  end if;
  if char_length(v_contact) > 30 or char_length(public._phone_digits(v_contact)) not between 9 and 15 then
    raise exception 'נא למלא מספר טלפון תקין';
  end if;

  -- Lock the tickets so two tabs can't post the same one.
  perform 1 from public.tickets where id = any (v_ids) for update;

  select count(*), min(h.paid), min(h.order_id::text)::uuid
    into v_ok, v_max, v_order
  from public._market_holder_tickets(p_id_number, p_phone) h
  where h.ticket_id = any (v_ids) and not h.listed;

  if v_ok <> v_count then
    raise exception 'חלק מהכרטיסים כבר מפורסמים, הועברו או לא שייכים להזמנה הזו';
  end if;
  if p_price is null or p_price < 0 or p_price > v_max then
    raise exception 'המחיר יכול להיות עד % ₪ לכרטיס - מה ששולם עליו', trim(to_char(v_max, 'FM999990.##'));
  end if;

  insert into public.market_listings (kind, name, phone, phone_digits, tickets, price, order_id, ticket_ids)
  values ('sell', v_name, v_contact, public._phone_digits(v_contact), v_count, round(p_price, 2), v_order, v_ids)
  returning * into v_listing;

  return jsonb_build_object('id', v_listing.id, 'token', v_listing.manage_token);
end;
$$;

revoke all on function public.market_create_sell(text, text, uuid[], numeric, text, text) from public;
grant execute on function public.market_create_sell(text, text, uuid[], numeric, text, text) to anon, authenticated;

-- ------------------------------------------------------------------ looking

create or replace function public.market_create_buy(p_name text, p_phone text, p_tickets int)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name    text := btrim(coalesce(p_name, ''));
  v_phone   text := btrim(coalesce(p_phone, ''));
  v_digits  text := public._phone_digits(p_phone);
  v_listing public.market_listings;
begin
  if char_length(v_name) not between 2 and 40 then
    raise exception 'נא למלא שם';
  end if;
  if char_length(v_phone) > 30 or char_length(v_digits) not between 9 and 15 then
    raise exception 'נא למלא מספר טלפון תקין';
  end if;
  if p_tickets is null or p_tickets not between 1 and 10 then
    raise exception 'אפשר לחפש בין 1 ל-10 כרטיסים';
  end if;

  -- Same phone looking already: update that post (and renew it).
  update public.market_listings
     set name = v_name, phone = v_phone, tickets = p_tickets,
         updated_at = now(), expires_at = now() + interval '72 hours'
   where kind = 'buy' and status = 'active' and phone_digits = v_digits
  returning * into v_listing;

  if not found then
    insert into public.market_listings (kind, name, phone, phone_digits, tickets)
    values ('buy', v_name, v_phone, v_digits, p_tickets)
    returning * into v_listing;
  end if;

  return jsonb_build_object('id', v_listing.id, 'token', v_listing.manage_token);
end;
$$;

revoke all on function public.market_create_buy(text, text, int) from public;
grant execute on function public.market_create_buy(text, text, int) to anon, authenticated;

-- ------------------------------------------------------ managing one's post

create or replace function public.market_get(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_listing public.market_listings;
begin
  begin
    select * into v_listing from public.market_listings where manage_token = p_token::uuid;
  exception when invalid_text_representation then
    return null;
  end;
  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'id', v_listing.id, 'kind', v_listing.kind, 'name', v_listing.name, 'phone', v_listing.phone,
    'tickets', v_listing.tickets, 'price', v_listing.price, 'status', v_listing.status,
    'created_at', v_listing.created_at, 'expires_at', v_listing.expires_at,
    'expired', v_listing.expires_at <= now(),
    'on_offer', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.attendee_name) order by t.created_at, t.id)
      from public.tickets t where t.id = any (v_listing.ticket_ids)
    ), '[]'::jsonb),
    'transferred', coalesce((
      select jsonb_agg(jsonb_build_object('from', x.from_name, 'to', x.to_name, 'at', x.created_at) order by x.created_at)
      from public.ticket_transfers x where x.listing_id = v_listing.id
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.market_get(text) from public;
grant execute on function public.market_get(text) to anon, authenticated;

create or replace function public.market_update(p_token text, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_listing public.market_listings;
begin
  if p_action not in ('renew', 'remove') then
    raise exception 'פעולה לא תקינה';
  end if;
  begin
    select * into v_listing from public.market_listings where manage_token = p_token::uuid for update;
  exception when invalid_text_representation then
    raise exception 'המודעה לא נמצאה';
  end;
  if not found or v_listing.status <> 'active' then
    raise exception 'המודעה כבר לא פעילה';
  end if;

  if p_action = 'renew' then
    update public.market_listings set expires_at = now() + interval '72 hours', updated_at = now()
     where id = v_listing.id;
  else
    update public.market_listings set status = 'removed', updated_at = now()
     where id = v_listing.id;
  end if;
  return public.market_get(p_token);
end;
$$;

revoke all on function public.market_update(text, text) from public;
grant execute on function public.market_update(text, text) to anon, authenticated;

-- The seller moves one ticket of their post to the buyer's name. Needs the
-- post's link and the ID number of the order again.
create or replace function public.market_transfer(
  p_token     text,
  p_id_number text,
  p_ticket_id uuid,
  p_to_name   text,
  p_to_phone  text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_to_name  text := btrim(coalesce(p_to_name, ''));
  v_to_phone text := btrim(coalesce(p_to_phone, ''));
  v_listing  public.market_listings;
  v_order    public.orders;
  v_ticket   public.tickets;
begin
  if char_length(v_to_name) not between 2 and 80 or position(' ' in v_to_name) = 0 then
    raise exception 'נא למלא את השם המלא של מי שקונה (שם ושם משפחה)';
  end if;
  if char_length(v_to_phone) > 30 or char_length(public._phone_digits(v_to_phone)) not between 9 and 15 then
    raise exception 'נא למלא את הטלפון של מי שקונה';
  end if;

  begin
    select * into v_listing from public.market_listings
    where manage_token = p_token::uuid and kind = 'sell' for update;
  exception when invalid_text_representation then
    raise exception 'המודעה לא נמצאה';
  end;
  if not found or v_listing.status <> 'active' then
    raise exception 'המודעה כבר לא פעילה';
  end if;
  if not (p_ticket_id = any (v_listing.ticket_ids)) then
    raise exception 'הכרטיס הזה לא במודעה';
  end if;

  select o.* into v_order from public.orders o
  join public.tickets t on t.order_id = o.id
  where t.id = p_ticket_id;
  if v_order.buyer_id_number is null
     or regexp_replace(v_order.buyer_id_number, '\D', '', 'g') <> regexp_replace(coalesce(p_id_number, ''), '\D', '', 'g') then
    raise exception 'תעודת הזהות לא תואמת להזמנה';
  end if;
  if v_order.payment_status <> 'paid' then
    raise exception 'ההזמנה של הכרטיס לא בתוקף';
  end if;

  select * into v_ticket from public.tickets where id = p_ticket_id for update;
  if v_ticket.is_checked_in then
    raise exception 'הכרטיס כבר נסרק בכניסה';
  end if;
  if v_ticket.transferred_at is not null or exists (select 1 from public.ticket_transfers where ticket_id = p_ticket_id) then
    raise exception 'הכרטיס הזה כבר הועבר פעם אחת, ואפשר להעביר כרטיס רק פעם אחת';
  end if;

  insert into public.ticket_transfers (ticket_id, order_id, listing_id, from_name, from_phone, to_name, to_phone, price)
  values (v_ticket.id, v_order.id, v_listing.id, v_ticket.attendee_name, v_ticket.phone, v_to_name, v_to_phone, v_listing.price);

  update public.tickets
     set attendee_name = v_to_name, phone = v_to_phone,
         transferred_from = v_ticket.attendee_name, transferred_at = now()
   where id = v_ticket.id;

  update public.market_listings
     set ticket_ids = array_remove(ticket_ids, v_ticket.id),
         tickets = tickets - 1,
         status = case when tickets - 1 <= 0 then 'done' else status end,
         updated_at = now()
   where id = v_listing.id;

  -- The buyer's own "looking" post, if any, needs one ticket fewer.
  update public.market_listings
     set tickets = tickets - 1,
         status = case when tickets - 1 <= 0 then 'done' else status end,
         updated_at = now()
   where kind = 'buy' and status = 'active' and phone_digits = public._phone_digits(v_to_phone);

  return public.market_get(p_token);
end;
$$;

revoke all on function public.market_transfer(text, text, uuid, text, text) from public;
grant execute on function public.market_transfer(text, text, uuid, text, text) to anon, authenticated;

-- A buyer checks that a ticket is now in their name: full name + phone.
create or replace function public.market_check_ticket(p_name text, p_phone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  if char_length(public._phone_digits(p_phone)) < 9 or char_length(btrim(coalesce(p_name, ''))) < 2 then
    raise exception 'נא למלא שם מלא וטלפון';
  end if;
  select count(*) into v_count
  from public.tickets t
  join public.orders o on o.id = t.order_id
  where o.payment_status = 'paid'
    and lower(regexp_replace(btrim(t.attendee_name), '\s+', ' ', 'g'))
        = lower(regexp_replace(btrim(p_name), '\s+', ' ', 'g'))
    and public._phone_digits(t.phone) = public._phone_digits(p_phone);
  return jsonb_build_object('tickets', v_count);
end;
$$;

revoke all on function public.market_check_ticket(text, text) from public;
grant execute on function public.market_check_ticket(text, text) to anon, authenticated;

-- -------------------------------------------------------------------- admin

create or replace function public.admin_market(p_pin text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public._require_pin(p_pin, 'admin');
  return jsonb_build_object(
    'listings', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', l.id, 'created_at', l.created_at, 'kind', l.kind, 'name', l.name, 'phone', l.phone,
               'tickets', l.tickets, 'price', l.price, 'status', l.status, 'expires_at', l.expires_at)
             order by l.created_at desc)
      from public.market_listings l
    ), '[]'::jsonb),
    'transfers', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.created_at desc) from public.ticket_transfers x
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.admin_market(text) from public;
grant execute on function public.admin_market(text) to anon, authenticated;

create or replace function public.admin_remove_listing(p_pin text, p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._require_pin(p_pin, 'admin');
  update public.market_listings set status = 'removed', updated_at = now()
   where id = p_id and status = 'active';
end;
$$;

revoke all on function public.admin_remove_listing(text, uuid) from public;
grant execute on function public.admin_remove_listing(text, uuid) to anon, authenticated;

commit;

-- ---------- check (run separately)
-- select public.market_board();
