-- Personal links: one ticket for one person, at 140 (was: any number at 130).
-- 30.12. The total limit (orders_total_cap trigger, 350) is unchanged.
-- Changes no order, ticket, used/removed link, PIN or PayBox link; raises the
-- price of links still open (not yet ordered) to 140.
begin;

alter table public.direct_links alter column price set default 140;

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
                            'price', v_link.price, 'tickets_left', least(v_left, 1));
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
  if p_tickets <> 1 then
    raise exception 'הלינק הזה הוא לכרטיס אחד בלבד';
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


update public.direct_links set price = 140 where status = 'open';

commit;

-- ---------- check -----------------------------------------------------------
select status, price, count(*) from public.direct_links group by 1, 2 order by 1, 2;
