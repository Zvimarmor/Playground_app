-- =========================================================
--  Migration: helpers off the door list
--  Run once on the LIVE database. Idempotent.
--
--  The team - helper tickets (orders.is_manual) and orders entered by hand in
--  /admin (source = 'manual': friends who help, some at a discount) - arrive
--  before the doors open, so the door list (/door) shows only tickets bought
--  on the site or through a waitlist link. The team stays in the database and
--  in /admin behind the "צוות" button. Changes no order or ticket.
-- =========================================================

create or replace function public.door_tickets(p_pin text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public._require_pin(p_pin, 'helper');
  return (
    select coalesce(jsonb_agg(
             to_jsonb(t) || jsonb_build_object('order', jsonb_build_object(
               'id', o.id,
               'buyer_name', o.buyer_name,
               'ticket_type', o.ticket_type,
               'payment_status', o.payment_status,
               'is_manual', o.is_manual
             ))
             order by t.attendee_name
           ), '[]'::jsonb)
    from public.tickets t
    join public.orders o on o.id = t.order_id
    where o.payment_status = 'paid'
      and not o.is_manual
      and o.source <> 'manual'
  );
end;
$$;
