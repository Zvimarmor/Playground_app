-- =========================================================
--  Migration: manual entries are either a helper or "שולם ידנית"
--  Run once on the LIVE database, after migration_credit_receipts.sql.
--  Idempotent, one transaction.
--
--  Until now every order added from /admin was a free helper ticket
--  (is_manual = true): not counted in the 220, no money, no receipt. Now the
--  admin chooses:
--    * הלפר         - as before: is_manual = true, ₪0, no receipt.
--    * שולם ידנית   - someone who paid outside the site (or paid the site's
--                     PayBox without ordering). source = 'manual' but
--                     is_manual = false, so it counts like any public order:
--                     in the 220, in the money, and it gets a SUMIT receipt
--                     (emailed if there is an address). Any amount.
--
--  * orders.payment_method (new, nullable): how a manual payment was made -
--    paybox / bit / cash / transfer. Null on public orders (= PayBox). The
--    receipt's payment line follows it.
--  * admin_create_paid_order(): a new "שולם ידנית" order.
--  * admin_set_manual_paid(): turns an existing helper entry into a paid one
--    (for entries made before this, entered as helpers by mistake).
--  Changes no existing order, ticket, receipt, price, PIN or PayBox link.
-- =========================================================

begin;

alter table public.orders add column if not exists payment_method text;
alter table public.orders drop constraint if exists orders_payment_method_check;
alter table public.orders add constraint orders_payment_method_check
  check (payment_method is null or payment_method in ('paybox', 'bit', 'cash', 'transfer'));

-- Checks shared by both functions below; raises in Hebrew for the admin.
create or replace function public._check_manual_payment(
  p_amount numeric, p_method text, p_id_number text, p_email text
)
returns void
language plpgsql
immutable
set search_path = public
as $$
begin
  if p_amount is null or p_amount <= 0 or p_amount > 100000 then
    raise exception 'נא למלא את הסכום ששולם';
  end if;
  if p_method is null or p_method not in ('paybox', 'bit', 'cash', 'transfer') then
    raise exception 'נא לבחור איך שולם';
  end if;
  if p_id_number is not null and not public.valid_israeli_id(p_id_number) then
    raise exception 'מספר תעודת הזהות אינו תקין - בדקו את הספרות';
  end if;
  if p_email is not null
     and (char_length(p_email) > 254 or p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'כתובת האימייל אינה תקינה';
  end if;
end;
$$;

revoke all on function public._check_manual_payment(numeric, text, text, text) from public, anon, authenticated;

create or replace function public.admin_create_paid_order(
  p_pin             text,
  p_buyer_name      text,
  p_buyer_phone     text,
  p_ticket_type     text,
  p_guest_names     text[]  default '{}',
  p_guest_phones    text[]  default '{}',
  p_amount          numeric default null,
  p_payment_method  text    default null,
  p_buyer_id_number text    default null,
  p_buyer_email     text    default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id     text := nullif(regexp_replace(coalesce(p_buyer_id_number, ''), '[\s-]', '', 'g'), '');
  v_email  text := nullif(lower(btrim(coalesce(p_buyer_email, ''))), '');
  v_result jsonb;
  v_order  public.orders;
begin
  perform public._require_pin(p_pin, 'admin');
  perform public._check_manual_payment(p_amount, p_payment_method, v_id, v_email);

  -- The usual manual entry (validation, tickets, is_manual = true, ₪0), then
  -- in the same transaction made a paid order.
  v_result := public._create_order(p_buyer_name, p_buyer_phone, p_ticket_type, p_guest_names, p_guest_phones,
                                   'paid', 'manual', v_id, v_email);

  update public.orders
     set is_manual = false, total_amount = round(p_amount, 2), payment_method = p_payment_method
   where id = (v_result -> 'order' ->> 'id')::uuid
  returning * into v_order;

  return jsonb_build_object('order', to_jsonb(v_order) - 'buyer_id_number', 'tier_name', null);
end;
$$;

revoke all on function public.admin_create_paid_order(text, text, text, text, text[], text[], numeric, text, text, text)
  from public;
grant execute on function public.admin_create_paid_order(text, text, text, text, text[], text[], numeric, text, text, text)
  to anon, authenticated;

create or replace function public.admin_set_manual_paid(
  p_pin             text,
  p_order_id        uuid,
  p_amount          numeric,
  p_payment_method  text,
  p_buyer_id_number text default null,
  p_buyer_email     text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id    text := nullif(regexp_replace(coalesce(p_buyer_id_number, ''), '[\s-]', '', 'g'), '');
  v_email text := nullif(lower(btrim(coalesce(p_buyer_email, ''))), '');
  v_order public.orders;
begin
  perform public._require_pin(p_pin, 'admin');
  perform public._check_manual_payment(p_amount, p_payment_method, v_id, v_email);

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'ההזמנה לא נמצאה';
  end if;
  if not v_order.is_manual then
    raise exception 'ההזמנה הזו כבר לא כרטיס הלפר';
  end if;
  if v_order.payment_status <> 'paid' then
    raise exception 'לא ניתן לשנות הזמנה שבוטלה';
  end if;

  update public.orders
     set is_manual = false,
         total_amount = round(p_amount, 2),
         payment_method = p_payment_method,
         buyer_id_number = coalesce(lpad(v_id, 9, '0'), buyer_id_number),
         buyer_email = coalesce(v_email, buyer_email)
   where id = p_order_id
  returning * into v_order;

  return to_jsonb(v_order) - 'buyer_id_number';
end;
$$;

revoke all on function public.admin_set_manual_paid(text, uuid, numeric, text, text, text) from public;
grant execute on function public.admin_set_manual_paid(text, uuid, numeric, text, text, text) to anon, authenticated;

commit;

-- ---------- check -----------------------------------------------------------
select count(*) filter (where is_manual)                            as helpers,
       count(*) filter (where source = 'manual' and not is_manual) as paid_manually,
       count(*) filter (where payment_method is not null)          as with_method
from public.orders;
