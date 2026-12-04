begin;

create table timesheet_private.venue_registrations (
  id uuid primary key default gen_random_uuid(),
  venue_name text not null check (venue_name = btrim(venue_name) and length(venue_name) between 1 and 120),
  contact_email text not null check (contact_email = lower(btrim(contact_email)) and length(contact_email) <= 254
    and contact_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  access_digest text not null check (access_digest ~ '^[a-f0-9]{64}$'),
  plan text not null check (plan in ('monthly','annual')),
  attempt_id uuid not null default gen_random_uuid(),
  checkout_id text unique,
  lease_id uuid,
  lease_until timestamptz,
  received_at timestamptz not null default now(),
  paid_at timestamptz,
  stripe_customer text,
  stripe_subscription text unique,
  subscription_plan text check (subscription_plan in ('monthly','annual')),
  subscription_status text check (subscription_status in ('active','past_due','canceled','unpaid','incomplete','incomplete_expired','paused')),
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  last_event_at timestamptz,
  organisation_id uuid references public.organisations,
  version integer not null default 0,
  closed_at timestamptz
);
create unique index venue_registration_open on timesheet_private.venue_registrations (contact_email, lower(venue_name)) where closed_at is null;
create unique index venue_billing_active on timesheet_private.venue_registrations (organisation_id) where closed_at is null;
create table timesheet_private.venue_checkout_limits (source_digest text primary key, window_start timestamptz not null, attempts integer not null);
create table timesheet_private.stripe_events (id text primary key, registration_id uuid not null references timesheet_private.venue_registrations, received_at timestamptz not null default now());
alter table timesheet_private.venue_registrations enable row level security;
alter table timesheet_private.venue_checkout_limits enable row level security;
alter table timesheet_private.stripe_events enable row level security;
revoke all on timesheet_private.venue_registrations, timesheet_private.venue_checkout_limits, timesheet_private.stripe_events from public, anon, authenticated, service_role;

create function public.begin_venue_registration(venue text, email text, source_key text, access_key text, billing text, lease_key uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r timesheet_private.venue_registrations; attempts integer;
begin
  if source_key is null or source_key !~ '^[a-f0-9]{64}$' or access_key is null or access_key !~ '^[a-f0-9]{64}$'
    or billing is null or billing not in ('monthly','annual') or lease_key is null
    or venue is null or length(btrim(venue)) not between 1 and 120
    or email is null or length(email)>254 or lower(btrim(email)) !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Invalid registration';
  end if;
  insert into timesheet_private.venue_checkout_limits values(source_key,clock_timestamp(),1)
  on conflict (source_digest) do update set
    attempts = case when timesheet_private.venue_checkout_limits.window_start < clock_timestamp()-interval '1 hour' then 1 else timesheet_private.venue_checkout_limits.attempts+1 end,
    window_start = case when timesheet_private.venue_checkout_limits.window_start < clock_timestamp()-interval '1 hour' then clock_timestamp() else timesheet_private.venue_checkout_limits.window_start end
  returning venue_checkout_limits.attempts into attempts;
  if attempts>20 then return jsonb_build_object('error','rate'); end if;
  perform pg_advisory_xact_lock(hashtextextended(lower(btrim(email))||':'||lower(btrim(venue)),0));
  select * into r from timesheet_private.venue_registrations
    where contact_email=lower(btrim(email)) and lower(venue_name)=lower(btrim(venue)) and closed_at is null for update;
  if found then
    if r.access_digest<>access_key then return jsonb_build_object('error','existing'); end if;
    if r.paid_at is not null then return jsonb_build_object('error','paid'); end if;
    if r.lease_until>clock_timestamp() then return jsonb_build_object('error','busy'); end if;
    -- A session whose ID was never saved was never returned to the browser.
    -- Start a fresh attempt after a failed/expired lease instead of replaying
    -- an old idempotency key with different expiration parameters.
    if r.checkout_id is null then
      update timesheet_private.venue_registrations set attempt_id=gen_random_uuid(),plan=billing where id=r.id returning * into r;
    end if;
  else
    insert into timesheet_private.venue_registrations(venue_name,contact_email,access_digest,plan)
      values(btrim(venue),lower(btrim(email)),access_key,billing) returning * into r;
  end if;
  update timesheet_private.venue_registrations set lease_id=lease_key,lease_until=clock_timestamp()+interval '90 seconds' where id=r.id;
  return jsonb_build_object('id',r.id,'plan',r.plan,'attempt_id',r.attempt_id,'checkout_id',r.checkout_id,'contact_email',r.contact_email,'venue_name',r.venue_name,'paid_at',r.paid_at,'version',r.version);
end $$;

create function public.rotate_venue_checkout(registration uuid, access_key text, lease_key uuid, previous_checkout text, billing text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r timesheet_private.venue_registrations;
begin
  if billing is null or billing not in ('monthly','annual') then raise exception 'Invalid plan'; end if;
  update timesheet_private.venue_registrations set checkout_id=null,plan=billing,attempt_id=gen_random_uuid()
    where id=registration and access_digest=access_key and lease_id=lease_key and lease_until>clock_timestamp()
      and checkout_id is not distinct from previous_checkout and paid_at is null
    returning * into r;
  if not found then raise exception 'Checkout changed'; end if;
  return jsonb_build_object('id',r.id,'plan',r.plan,'attempt_id',r.attempt_id,'checkout_id',r.checkout_id,'contact_email',r.contact_email,'venue_name',r.venue_name,'paid_at',r.paid_at,'version',r.version);
end $$;

create function public.finish_venue_checkout(registration uuid, access_key text, lease_key uuid, checkout text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if checkout is null or checkout !~ '^cs_' then raise exception 'Invalid Checkout'; end if;
  update timesheet_private.venue_registrations set checkout_id=checkout,lease_id=null,lease_until=null
    where id=registration and access_digest=access_key and lease_id=lease_key and lease_until>clock_timestamp() and paid_at is null;
  if not found then raise exception 'Checkout changed'; end if;
end $$;

create function public.venue_registration_for_checkout(checkout text, access_key text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id',r.id,'plan',r.plan,'attempt_id',r.attempt_id,'checkout_id',r.checkout_id,'contact_email',r.contact_email,'venue_name',r.venue_name,'paid_at',r.paid_at,'version',r.version)
  from timesheet_private.venue_registrations r where r.checkout_id=checkout and r.access_digest=access_key
$$;
create function public.venue_registration_for_event(registration uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id',r.id,'plan',r.plan,'attempt_id',r.attempt_id,'checkout_id',r.checkout_id,'contact_email',r.contact_email,'venue_name',r.venue_name,'paid_at',r.paid_at,'version',r.version)
  from timesheet_private.venue_registrations r where r.id=registration
$$;

create function public.record_venue_subscription(registration uuid, checkout text, customer text, subscription text, billing text,
  subscription_state text, period_end timestamptz, cancel_at_end boolean, stripe_event text, event_time timestamptz, expected_version integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare r timesheet_private.venue_registrations;
begin
  select * into r from timesheet_private.venue_registrations where id=registration for update;
  if not found or r.checkout_id is distinct from checkout
    or (r.stripe_customer is not null and r.stripe_customer<>customer)
    or (r.stripe_subscription is not null and r.stripe_subscription<>subscription)
    or customer is null or customer !~ '^cus_' or subscription is null or subscription !~ '^sub_'
    or billing is null or billing not in ('monthly','annual')
    or subscription_state is null or subscription_state not in ('active','past_due','canceled','unpaid','incomplete','incomplete_expired','paused') then
    raise exception 'Subscription does not match registration';
  end if;
  if stripe_event is not null then
    insert into timesheet_private.stripe_events(id,registration_id) values(stripe_event,registration) on conflict do nothing;
    if not found then return false; end if;
  end if;
  -- Old deliveries and a racing success-page request cannot revive a canceled subscription.
  if (event_time is not null and r.last_event_at>event_time) or
    (r.subscription_status in ('canceled','incomplete_expired') and subscription_state<>r.subscription_status) then return false; end if;
  if stripe_event is null and r.paid_at is not null then return false; end if;
  -- Two canonical reads can race. Retry a stale read instead of overwriting a
  -- newer reconciliation, including when Stripe events share a timestamp.
  if expected_version is distinct from r.version then raise exception 'Subscription changed; retry reconciliation'; end if;
  update timesheet_private.venue_registrations set paid_at=coalesce(paid_at,clock_timestamp()),stripe_customer=customer,
    stripe_subscription=subscription,subscription_plan=billing,subscription_status=subscription_state,
    current_period_end=period_end,cancel_at_period_end=cancel_at_end,
    last_event_at=greatest(last_event_at,event_time),version=version+1,
    closed_at=case when subscription_state in ('canceled','incomplete_expired') then coalesce(closed_at,clock_timestamp()) else closed_at end
    where id=registration;
  return true;
end $$;

-- Called by the operator only after setting up the paid venue and verifying the owner.
create function public.link_paid_venue_registration(registration uuid, org uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update timesheet_private.venue_registrations r set organisation_id=org
    where r.id=registration and r.paid_at is not null and r.subscription_status='active'
      and (r.organisation_id is null or r.organisation_id=org)
      and exists(select 1 from public.organisation_memberships m join auth.users u on u.id=m.user_id
        where m.organisation_id=org and m.role='admin' and m.active and lower(u.email)=r.contact_email and u.email_confirmed_at is not null);
  if not found then raise exception 'A paid registration and verified venue administrator are required'; end if;
end $$;

create function public.venue_billing(org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if timesheet_private.my_role(org) is distinct from 'admin' then raise insufficient_privilege; end if;
  return (select jsonb_build_object('customer',r.stripe_customer,'plan',r.subscription_plan,'status',r.subscription_status,
    'period_end',r.current_period_end,'cancel_at_period_end',r.cancel_at_period_end)
    from timesheet_private.venue_registrations r where r.organisation_id=org order by r.paid_at desc,r.received_at desc limit 1);
end $$;

revoke all on function public.begin_venue_registration(text,text,text,text,text,uuid),public.rotate_venue_checkout(uuid,text,uuid,text,text),
  public.finish_venue_checkout(uuid,text,uuid,text),public.venue_registration_for_checkout(text,text),public.venue_registration_for_event(uuid),
  public.record_venue_subscription(uuid,text,text,text,text,text,timestamptz,boolean,text,timestamptz,integer),public.link_paid_venue_registration(uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.begin_venue_registration(text,text,text,text,text,uuid),public.rotate_venue_checkout(uuid,text,uuid,text,text),
  public.finish_venue_checkout(uuid,text,uuid,text),public.venue_registration_for_checkout(text,text),public.venue_registration_for_event(uuid),
  public.record_venue_subscription(uuid,text,text,text,text,text,timestamptz,boolean,text,timestamptz,integer),public.link_paid_venue_registration(uuid,uuid) to service_role;
revoke all on function public.venue_billing(uuid) from public,anon,service_role;
grant execute on function public.venue_billing(uuid) to authenticated;

commit;
