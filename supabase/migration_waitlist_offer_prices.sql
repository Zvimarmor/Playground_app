-- =========================================================
--  Migration: waitlist offer prices
--  Run once on the LIVE database, after migration_waitlist_offers.sql.
--  Idempotent, one transaction.
--
--  Orders through a waitlist link (decided 23.12.2026):
--    1-3 tickets   120 per ticket   paid to the singles PayBox link
--    4-10 tickets  115 per ticket   paid to the groups PayBox link
--  Fixed, whatever the site's rounds say. The person picks how many tickets
--  (1-10), not only up to what they asked for on the waitlist.
--  * _waitlist_quote(): these prices (tier_name 'רשימת המתנה', so the orders
--    stay out of the rounds' counts).
--  * claim_waitlist_offer(): 1-10 tickets; 4 or more is a 'quad' order, which
--    sends the buyer to the groups PayBox link.
--  Changes no existing order, ticket, receipt, round, PIN or PayBox link.
-- =========================================================

begin;

create or replace function public._waitlist_quote(p_tickets int)
returns jsonb
language sql
immutable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'tier_name', 'רשימת המתנה',
    'price_small', 120,
    'price_group', 115,
    'group_from', 4,
    'max_tickets', 10,
    'unit', case when p_tickets >= 4 then 115 else 120 end,
    'total', p_tickets * case when p_tickets >= 4 then 115 else 120 end);
$$;

revoke all on function public._waitlist_quote(int) from public, anon, authenticated;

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

commit;

-- ---------- check -----------------------------------------------------------
select public._waitlist_quote(3) ->> 'total' as three, public._waitlist_quote(4) ->> 'total' as four;
