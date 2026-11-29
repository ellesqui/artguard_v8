-- ArtGuard Hub: milestone-based numeric Escrow ledger.
-- Existing migration 20261129022625_commission_escrow_workflow has already
-- been applied to the Original Supabase project.

begin;

create table if not exists public.commission_escrow_allocations (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.commission_payments(id) on delete cascade,
  commission_id uuid not null references public.commissions(id) on delete cascade,
  milestone_id uuid not null references public.commission_milestones(id) on delete cascade,
  milestone_name text not null,
  sort_order integer not null check (sort_order >= 1),
  amount numeric(12,2) not null check (amount >= 0),
  status text not null default 'HELD' check (status in ('HELD', 'RELEASED', 'REFUNDED')),
  created_at timestamptz not null default now(),
  released_at timestamptz,
  refunded_at timestamptz,
  constraint commission_escrow_allocations_payment_milestone_key unique (payment_id, milestone_id)
);
create index if not exists commission_escrow_allocations_commission_idx
  on public.commission_escrow_allocations(commission_id, sort_order);
create index if not exists commission_escrow_allocations_payment_status_idx
  on public.commission_escrow_allocations(payment_id, status);

alter table public.commission_escrow_allocations enable row level security;
revoke all on table public.commission_escrow_allocations from public, anon, authenticated;
grant select on table public.commission_escrow_allocations to authenticated;

drop policy if exists "commission parties can read escrow allocations" on public.commission_escrow_allocations;
create policy "commission parties can read escrow allocations"
on public.commission_escrow_allocations for select to authenticated
using (exists (
  select 1 from public.commissions as commission
  where commission.id = commission_escrow_allocations.commission_id
    and (commission.client_id = (select auth.uid()) or commission.artist_id = (select auth.uid()))
));
drop policy if exists "artguard_active_account_access" on public.commission_escrow_allocations;
create policy "artguard_active_account_access"
on public.commission_escrow_allocations as restrictive for all to authenticated
using (public.is_my_account_active())
with check (public.is_my_account_active());

-- Backfill all existing internal numeric payment rows from the saved milestone status.
with ordered_milestones as (
  select payment.id as payment_id, payment.commission_id, milestone.id as milestone_id,
    milestone.name as milestone_name, milestone.sort_order, payment.amount,
    commission.status as commission_status, milestone.status as milestone_status,
    row_number() over (partition by payment.id order by milestone.sort_order) as milestone_number,
    count(*) over (partition by payment.id) as milestone_count
  from public.commission_payments as payment
  join public.commissions as commission on commission.id = payment.commission_id
  join public.commission_milestones as milestone on milestone.commission_id = commission.id
  where payment.provider = 'DEMO_SIMULATION' and payment.demo_paid_at is not null and payment.status in ('PAID', 'REFUNDED')
),
allocation_values as (
  select payment_id, commission_id, milestone_id, milestone_name, sort_order,
    case when milestone_number = milestone_count then amount - (round(amount / milestone_count, 2) * (milestone_count - 1))
      else round(amount / milestone_count, 2) end as allocation_amount,
    case when milestone_status = 'APPROVED' then 'RELEASED'
      when commission_status = 'CANCELLED' then 'REFUNDED' else 'HELD' end as allocation_status
  from ordered_milestones
)
insert into public.commission_escrow_allocations (payment_id, commission_id, milestone_id, milestone_name, sort_order, amount, status, released_at, refunded_at)
select payment_id, commission_id, milestone_id, milestone_name, sort_order, allocation_amount, allocation_status,
  case when allocation_status = 'RELEASED' then now() end,
  case when allocation_status = 'REFUNDED' then now() end
from allocation_values
on conflict (payment_id, milestone_id) do nothing;

update public.commission_payments as payment
set status = case when totals.refunded_amount > 0 then 'REFUNDED' else 'PAID' end,
    refunded_amount = totals.refunded_amount,
    refunded_at = case when totals.refunded_amount > 0 then coalesce(payment.refunded_at, now()) else payment.refunded_at end
from (
  select allocation.payment_id, coalesce(sum(allocation.amount) filter (where allocation.status = 'REFUNDED'), 0)::numeric(12,2) as refunded_amount
  from public.commission_escrow_allocations as allocation group by allocation.payment_id
) as totals
where payment.id = totals.payment_id
  and exists (select 1 from public.commissions as commission where commission.id = payment.commission_id and commission.status = 'CANCELLED')
  and payment.provider = 'DEMO_SIMULATION' and payment.demo_paid_at is not null;

create or replace function public.initialize_commission_escrow_allocations(p_payment_id uuid)
returns void language plpgsql security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_payment public.commission_payments;
  v_commission public.commissions;
  v_milestone_count integer;
  v_allocated_amount numeric(12,2);
begin
  select payment.* into v_payment from public.commission_payments as payment where payment.id = p_payment_id for update;
  if not found then raise exception 'ESCROW_PAYMENT_NOT_FOUND'; end if;
  if v_payment.status <> 'PAID' or v_payment.provider <> 'DEMO_SIMULATION'
    or v_payment.demo_paid_at is null or v_payment.provider_reference is not null then raise exception 'ESCROW_FUNDING_NOT_RECORDED'; end if;
  select commission.* into v_commission from public.commissions as commission where commission.id = v_payment.commission_id for update;
  if not found then raise exception 'Commission not found'; end if;
  select count(*)::integer into v_milestone_count from public.commission_milestones as milestone where milestone.commission_id = v_commission.id;
  if v_milestone_count = 0 then
    if v_commission.status not in ('ACCEPTED', 'IN_PROGRESS', 'REVISION_REQUESTED') then raise exception 'ESCROW_MILESTONES_REQUIRED'; end if;
    insert into public.commission_milestones (commission_id, name, sort_order)
    values (v_commission.id, 'Thumbnail', 1), (v_commission.id, 'Sketch', 2), (v_commission.id, 'Line Art', 3), (v_commission.id, 'Final Render', 4)
    on conflict (commission_id, sort_order) do nothing;
  end if;
  if exists (select 1 from public.commission_escrow_allocations where payment_id = v_payment.id) then
    select coalesce(sum(allocation.amount), 0)::numeric(12,2) into v_allocated_amount from public.commission_escrow_allocations as allocation where allocation.payment_id = v_payment.id;
    if v_allocated_amount <> v_payment.amount then raise exception 'ESCROW_ALLOCATION_TOTAL_MISMATCH'; end if;
    return;
  end if;
  if v_commission.status = 'CANCELLED' then raise exception 'COMMISSION_CANCELLED'; end if;
  select count(*)::integer into v_milestone_count from public.commission_milestones as milestone where milestone.commission_id = v_commission.id;
  if v_milestone_count = 0 then raise exception 'ESCROW_MILESTONES_REQUIRED'; end if;
  with ordered_milestones as (
    select milestone.id, milestone.name, milestone.sort_order, milestone.status as milestone_status,
      row_number() over (order by milestone.sort_order) as milestone_number, count(*) over () as milestone_count
    from public.commission_milestones as milestone where milestone.commission_id = v_commission.id
  )
  insert into public.commission_escrow_allocations (payment_id, commission_id, milestone_id, milestone_name, sort_order, amount, status, released_at)
  select v_payment.id, v_commission.id, milestone.id, milestone.name, milestone.sort_order,
    case when milestone.milestone_number = milestone.milestone_count
      then v_payment.amount - (round(v_payment.amount / milestone.milestone_count, 2) * (milestone.milestone_count - 1))
      else round(v_payment.amount / milestone.milestone_count, 2) end,
    case when milestone.milestone_status = 'APPROVED' then 'RELEASED' else 'HELD' end,
    case when milestone.milestone_status = 'APPROVED' then now() end
  from ordered_milestones as milestone;
  select coalesce(sum(allocation.amount), 0)::numeric(12,2) into v_allocated_amount from public.commission_escrow_allocations as allocation where allocation.payment_id = v_payment.id;
  if v_allocated_amount <> v_payment.amount then raise exception 'ESCROW_ALLOCATION_TOTAL_MISMATCH'; end if;
end;
$$;
alter function public.initialize_commission_escrow_allocations(uuid) owner to postgres;
revoke all on function public.initialize_commission_escrow_allocations(uuid) from public, anon, authenticated, service_role;

create or replace function public.simulate_commission_payment_demo_success(p_commission_id uuid)
returns public.commission_payments language plpgsql security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid(); v_role text; v_commission public.commissions;
  v_payment public.commission_payments; v_payment_found boolean; v_paid_at timestamptz := now();
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  select profile.role into v_role from public.profiles as profile where profile.id = v_user;
  if v_role is distinct from 'client' then raise exception 'Only client accounts can confirm commission funding'; end if;
  select commission.* into v_commission from public.commissions as commission where commission.id = p_commission_id for update;
  if not found then raise exception 'Commission not found'; end if;
  if v_commission.client_id is distinct from v_user then raise exception 'Only the commission Client can fund this commission'; end if;
  if v_commission.amount is null or v_commission.amount <= 0 or v_commission.amount::text in ('NaN', 'Infinity', '-Infinity')
    or v_commission.currency is null or v_commission.currency !~ '^[A-Z]{3}$' then raise exception 'COMMISSION_PRICE_UNAVAILABLE'; end if;
  if not exists (select 1 from public.profiles as artist where artist.id = v_commission.artist_id and artist.role = 'artist') then raise exception 'Commission Artist not found'; end if;
  select payment.* into v_payment from public.commission_payments as payment
  where payment.commission_id = v_commission.id and payment.status in ('PENDING', 'PAID')
  order by payment.created_at desc limit 1 for update;
  v_payment_found := found;
  if v_payment_found then
    if v_payment.payer_id is distinct from v_commission.client_id or v_payment.payee_id is distinct from v_commission.artist_id
      or v_payment.amount is distinct from v_commission.amount or v_payment.currency is distinct from v_commission.currency then raise exception 'Payment does not match the commission participants and agreed price'; end if;
    if v_payment.status = 'PAID' and v_payment.provider = 'DEMO_SIMULATION' and v_payment.provider_reference is null
      and v_payment.paid_at is not null and v_payment.demo_paid_at is not null then
      perform public.initialize_commission_escrow_allocations(v_payment.id); return v_payment;
    end if;
    if v_payment.status <> 'PENDING' then raise exception 'This commission already has a settled payment'; end if;
    if v_payment.provider is not null or v_payment.provider_reference is not null or v_payment.demo_paid_at is not null then raise exception 'Provider-associated payment records cannot use this funding action'; end if;
  end if;
  if v_commission.status = 'CANCELLED' then raise exception 'COMMISSION_CANCELLED'; end if;
  if v_commission.status <> 'ACCEPTED' then raise exception 'Only accepted commissions can be funded'; end if;
  if not v_payment_found then
    insert into public.commission_payments (commission_id, payer_id, payee_id, amount, currency, status, created_by)
    values (v_commission.id, v_commission.client_id, v_commission.artist_id, v_commission.amount, v_commission.currency, 'PENDING', v_user)
    returning * into v_payment;
  end if;
  update public.commission_payments as payment set status = 'PAID', provider = 'DEMO_SIMULATION', paid_at = v_paid_at, demo_paid_at = v_paid_at
  where payment.id = v_payment.id and payment.status = 'PENDING' and payment.provider is null and payment.provider_reference is null and payment.demo_paid_at is null
  returning payment.* into v_payment;
  if not found then raise exception 'Commission funding is no longer available'; end if;
  perform public.initialize_commission_escrow_allocations(v_payment.id); return v_payment;
end;
$$;
alter function public.simulate_commission_payment_demo_success(uuid) owner to postgres;
revoke all on function public.simulate_commission_payment_demo_success(uuid) from public, anon, authenticated;
grant execute on function public.simulate_commission_payment_demo_success(uuid) to authenticated;

create or replace function public.approve_commission_milestone(p_milestone_id uuid)
returns public.commission_milestones language plpgsql security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid(); v_role text; v_milestone public.commission_milestones;
  v_commission public.commissions; v_client_name text; v_payment public.commission_payments; v_allocation public.commission_escrow_allocations;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  select profile.role, profile.name into v_role, v_client_name from public.profiles as profile where profile.id = v_user;
  if v_role is distinct from 'client' then raise exception 'Only clients can approve milestones'; end if;
  select commission.* into v_commission
  from public.commissions as commission join public.commission_milestones as milestone on milestone.commission_id = commission.id
  where milestone.id = p_milestone_id for update of commission;
  if not found then raise exception 'Milestone not found'; end if;
  if v_commission.client_id is distinct from v_user then raise exception 'Not authorized for this commission'; end if;
  if v_commission.status not in ('IN_PROGRESS', 'REVISION_REQUESTED') then raise exception 'Commission is not accepting milestone approval'; end if;
  select milestone.* into v_milestone from public.commission_milestones as milestone
  where milestone.id = p_milestone_id and milestone.commission_id = v_commission.id for update;
  if v_milestone.status <> 'SUBMITTED' then raise exception 'Only submitted milestones can be approved'; end if;
  select payment.* into v_payment from public.commission_payments as payment
  where payment.commission_id = v_commission.id and payment.payer_id = v_commission.client_id and payment.payee_id = v_commission.artist_id
    and payment.amount = v_commission.amount and payment.currency = v_commission.currency and payment.status = 'PAID'
    and payment.provider = 'DEMO_SIMULATION' and payment.demo_paid_at is not null and payment.refunded_at is null
  order by payment.created_at desc limit 1 for update;
  if not found then raise exception 'ESCROW_FUNDING_NOT_FOUND'; end if;
  select allocation.* into v_allocation from public.commission_escrow_allocations as allocation
  where allocation.payment_id = v_payment.id and allocation.milestone_id = v_milestone.id for update;
  if not found or v_allocation.status <> 'HELD' then raise exception 'ESCROW_ALLOCATION_NOT_HELD'; end if;
  update public.commission_milestones set status = 'APPROVED', approved_at = now() where id = v_milestone.id returning * into v_milestone;
  update public.commission_escrow_allocations set status = 'RELEASED', released_at = now() where id = v_allocation.id and status = 'HELD';
  insert into public.notifications (recipient_id, notification_type, title, message, related_id, related_route)
  values (v_commission.artist_id, 'commission', 'Milestone Approved · Funds Released',
    coalesce(v_client_name, 'The client') || ' approved ' || v_milestone.name || '. ' || v_allocation.amount::text || ' ' || v_payment.currency || ' has been released to you.',
    v_commission.id, '/home/workspace/' || v_commission.id::text);
  return v_milestone;
end;
$$;
alter function public.approve_commission_milestone(uuid) owner to postgres;
revoke all on function public.approve_commission_milestone(uuid) from public, anon, authenticated;
grant execute on function public.approve_commission_milestone(uuid) to authenticated;

create or replace function public.simulate_commission_payment_refund(p_payment_id uuid)
returns public.commission_payments language plpgsql security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid(); v_role text; v_commission_id uuid; v_commission public.commissions;
  v_payment public.commission_payments; v_held_amount numeric(12,2);
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  select profile.role into v_role from public.profiles as profile where profile.id = v_user;
  if v_role is distinct from 'client' then raise exception 'Only clients can return escrow funds'; end if;
  select payment.commission_id into v_commission_id from public.commission_payments as payment where payment.id = p_payment_id and payment.payer_id = v_user;
  if not found then raise exception 'Payment not found or not owned by the current Client'; end if;
  select commission.* into v_commission from public.commissions as commission where commission.id = v_commission_id for update;
  if not found then raise exception 'Commission not found'; end if;
  select payment.* into v_payment from public.commission_payments as payment where payment.id = p_payment_id for update;
  if not found then raise exception 'Payment not found'; end if;
  if v_payment.commission_id is distinct from v_commission.id or v_payment.payer_id is distinct from v_commission.client_id
    or v_payment.payee_id is distinct from v_commission.artist_id or v_payment.payer_id is distinct from v_user then
    raise exception 'Payment does not match the commission participants';
  end if;
  if v_commission.status <> 'CANCELLED' then raise exception 'Only cancelled commissions can return held escrow funds'; end if;
  if v_payment.status = 'REFUNDED' then return v_payment; end if;
  if v_payment.status <> 'PAID' then raise exception 'Only funded payments can return escrow funds'; end if;
  select coalesce(sum(allocation.amount), 0)::numeric(12,2) into v_held_amount
  from public.commission_escrow_allocations as allocation where allocation.payment_id = v_payment.id and allocation.status = 'HELD';
  if v_held_amount <= 0 then raise exception 'NO_HELD_ESCROW_TO_RETURN'; end if;
  update public.commission_escrow_allocations set status = 'REFUNDED', refunded_at = now() where payment_id = v_payment.id and status = 'HELD';
  update public.commission_payments set status = 'REFUNDED', refunded_amount = v_held_amount, refunded_at = now()
  where id = v_payment.id and status = 'PAID' returning * into v_payment;
  if not found then raise exception 'Escrow balance is no longer available to return'; end if;
  return v_payment;
end;
$$;
alter function public.simulate_commission_payment_refund(uuid) owner to postgres;
revoke all on function public.simulate_commission_payment_refund(uuid) from public, anon, authenticated;
grant execute on function public.simulate_commission_payment_refund(uuid) to authenticated;

create or replace function public.require_commission_escrow_before_start()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare v_payment_id uuid; v_held_amount numeric(12,2);
begin
  if new.status = 'IN_PROGRESS' and old.status is distinct from 'IN_PROGRESS'
    and (new.service_id is not null or new.public_post_id is not null or new.quote_status = 'ACCEPTED') then
    select payment.id into v_payment_id from public.commission_payments as payment
    where payment.commission_id = new.id and payment.payer_id = new.client_id and payment.payee_id = new.artist_id
      and payment.amount = new.amount and payment.currency = new.currency and payment.status = 'PAID'
      and payment.provider = 'DEMO_SIMULATION' and payment.demo_paid_at is not null and payment.paid_at is not null
      and payment.provider_reference is null and payment.refunded_at is null and coalesce(payment.refunded_amount, 0) = 0
    order by payment.created_at desc limit 1;
    if v_payment_id is null then raise exception 'ESCROW_FUNDING_REQUIRED'; end if;
    select coalesce(sum(allocation.amount), 0)::numeric(12,2) into v_held_amount
    from public.commission_escrow_allocations as allocation where allocation.payment_id = v_payment_id and allocation.status = 'HELD';
    if v_held_amount <> new.amount then raise exception 'ESCROW_MUST_BE_FULLY_FUNDED_BEFORE_START'; end if;
  end if;
  return new;
end;
$$;
alter function public.require_commission_escrow_before_start() owner to postgres;
revoke all on function public.require_commission_escrow_before_start() from public, anon, authenticated, service_role;
drop trigger if exists commissions_require_escrow_before_start on public.commissions;
create trigger commissions_require_escrow_before_start before update of status on public.commissions
for each row execute function public.require_commission_escrow_before_start();

commit;
