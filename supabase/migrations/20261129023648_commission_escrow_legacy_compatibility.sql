-- Preserve milestone approvals for legacy direct commissions that do not require Escrow.
-- Payment-required commissions still require a matching funded allocation and release it atomically.

create or replace function public.approve_commission_milestone(p_milestone_id uuid)
returns public.commission_milestones
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_role text;
  v_milestone public.commission_milestones;
  v_commission public.commissions;
  v_client_name text;
  v_payment public.commission_payments;
  v_allocation public.commission_escrow_allocations;
  v_requires_escrow boolean;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  select profile.role, profile.name into v_role, v_client_name
  from public.profiles as profile where profile.id = v_user;
  if v_role is distinct from 'client' then raise exception 'Only clients can approve milestones'; end if;

  select commission.* into v_commission
  from public.commissions as commission
  join public.commission_milestones as milestone on milestone.commission_id = commission.id
  where milestone.id = p_milestone_id
  for update of commission;
  if not found then raise exception 'Milestone not found'; end if;
  if v_commission.client_id is distinct from v_user then raise exception 'Not authorized for this commission'; end if;
  if v_commission.status not in ('IN_PROGRESS', 'REVISION_REQUESTED') then
    raise exception 'Commission is not accepting milestone approval';
  end if;

  select milestone.* into v_milestone
  from public.commission_milestones as milestone
  where milestone.id = p_milestone_id and milestone.commission_id = v_commission.id
  for update;
  if v_milestone.status <> 'SUBMITTED' then raise exception 'Only submitted milestones can be approved'; end if;

  v_requires_escrow := v_commission.service_id is not null
    or v_commission.public_post_id is not null
    or v_commission.quote_status = 'ACCEPTED';

  select payment.* into v_payment
  from public.commission_payments as payment
  where payment.commission_id = v_commission.id
    and payment.payer_id = v_commission.client_id
    and payment.payee_id = v_commission.artist_id
    and payment.amount = v_commission.amount
    and payment.currency = v_commission.currency
    and payment.status = 'PAID'
    and payment.provider = 'DEMO_SIMULATION'
    and payment.demo_paid_at is not null
    and payment.refunded_at is null
  order by payment.created_at desc limit 1
  for update;

  if not found then
    if v_requires_escrow then raise exception 'ESCROW_FUNDING_NOT_FOUND'; end if;

    update public.commission_milestones
    set status = 'APPROVED', approved_at = now()
    where id = v_milestone.id
    returning * into v_milestone;

    insert into public.notifications (
      recipient_id, notification_type, title, message, related_id, related_route
    ) values (
      v_commission.artist_id, 'commission', 'Milestone Approved',
      coalesce(v_client_name, 'The client') || ' approved the ' || v_milestone.name || ' milestone.',
      v_commission.id, '/home/workspace/' || v_commission.id::text
    );
    return v_milestone;
  end if;

  select allocation.* into v_allocation
  from public.commission_escrow_allocations as allocation
  where allocation.payment_id = v_payment.id and allocation.milestone_id = v_milestone.id
  for update;
  if not found or v_allocation.status <> 'HELD' then raise exception 'ESCROW_ALLOCATION_NOT_HELD'; end if;

  update public.commission_milestones
  set status = 'APPROVED', approved_at = now()
  where id = v_milestone.id
  returning * into v_milestone;

  update public.commission_escrow_allocations
  set status = 'RELEASED', released_at = now()
  where id = v_allocation.id and status = 'HELD';

  insert into public.notifications (
    recipient_id, notification_type, title, message, related_id, related_route
  ) values (
    v_commission.artist_id, 'commission', 'Milestone Approved · Funds Released',
    coalesce(v_client_name, 'The client') || ' approved ' || v_milestone.name || '. '
      || v_allocation.amount::text || ' ' || v_payment.currency || ' has been released to you.',
    v_commission.id, '/home/workspace/' || v_commission.id::text
  );
  return v_milestone;
end;
$$;

alter function public.approve_commission_milestone(uuid) owner to postgres;
revoke all on function public.approve_commission_milestone(uuid) from public, anon, authenticated;
grant execute on function public.approve_commission_milestone(uuid) to authenticated;
