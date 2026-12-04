begin;

alter table timesheet_private.venue_registrations
  add column owner_user_id uuid references auth.users,
  add column timezone text not null default 'Australia/Brisbane'
    check(timezone in ('Australia/Adelaide','Australia/Brisbane','Australia/Broken_Hill','Australia/Darwin','Australia/Eucla',
      'Australia/Hobart','Australia/Lindeman','Australia/Lord_Howe','Australia/Melbourne','Australia/Perth','Australia/Sydney'));
create index venue_registration_owner on timesheet_private.venue_registrations(owner_user_id);

create table timesheet_private.owner_verification_limits(address text primary key, sent_at timestamptz not null);
alter table timesheet_private.owner_verification_limits enable row level security;
revoke all on timesheet_private.owner_verification_limits from public,anon,authenticated,service_role;

create function public.reserve_owner_verification(address text, source_key text) returns boolean
language plpgsql security definer set search_path='' as $$
declare attempts integer; reserved boolean;
begin
  if address is null or address<>lower(btrim(address)) or length(address)>254
    or address !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or source_key is null or source_key !~ '^[a-f0-9]{64}$' then raise exception 'Invalid verification request'; end if;
  insert into timesheet_private.venue_checkout_limits values(source_key,clock_timestamp(),1)
    on conflict(source_digest) do update set
      attempts=case when timesheet_private.venue_checkout_limits.window_start<clock_timestamp()-interval '1 hour' then 1 else timesheet_private.venue_checkout_limits.attempts+1 end,
      window_start=case when timesheet_private.venue_checkout_limits.window_start<clock_timestamp()-interval '1 hour' then clock_timestamp() else timesheet_private.venue_checkout_limits.window_start end
    returning venue_checkout_limits.attempts into attempts;
  if attempts>10 then return false; end if;
  insert into timesheet_private.owner_verification_limits values(address,clock_timestamp())
    on conflict on constraint owner_verification_limits_pkey do update set sent_at=excluded.sent_at
      where timesheet_private.owner_verification_limits.sent_at<=excluded.sent_at-interval '60 seconds'
    returning true into reserved;
  return coalesce(reserved,false);
end $$;

create function timesheet_private.owner_registration_account(target uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',u.id,'email',u.email,'needs_password',coalesce(u.encrypted_password,'')='',
    'staff_invitation_pending',exists(select from timesheet_private.dashboard_invitations i where i.user_id=u.id))
    from auth.users u where u.id=target and u.role='authenticated' and u.is_super_admin is not true and u.email_confirmed_at is not null
$$;
revoke all on function timesheet_private.owner_registration_account(uuid) from public,anon,authenticated,service_role;
create function public.owner_registration_account() returns jsonb
language sql stable security definer set search_path='' as $$
  select timesheet_private.owner_registration_account(auth.uid())
$$;

create function public.begin_owner_registration(actor uuid, venue text, source_key text, access_key text, billing text, lease_key uuid, zone text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare account jsonb; r timesheet_private.venue_registrations; result jsonb; address text;
begin
  account:=timesheet_private.owner_registration_account(actor);
  if account is null or (account->>'needs_password')::boolean or (account->>'staff_invitation_pending')::boolean then raise insufficient_privilege; end if;
  if zone is null or zone not in ('Australia/Adelaide','Australia/Brisbane','Australia/Broken_Hill','Australia/Darwin','Australia/Eucla',
    'Australia/Hobart','Australia/Lindeman','Australia/Lord_Howe','Australia/Melbourne','Australia/Perth','Australia/Sydney') then raise exception 'Invalid venue timezone'; end if;
  address:=lower(account->>'email');
  perform pg_advisory_xact_lock(hashtextextended(address||':'||lower(btrim(venue)),0));
  select * into r from timesheet_private.venue_registrations where closed_at is null
    and lower(venue_name)=lower(btrim(venue)) and (owner_user_id=actor or contact_email=address) for update;
  if found then
    if r.owner_user_id is not null and r.owner_user_id<>actor then raise insufficient_privilege; end if;
    -- A verified email may claim an earlier guest registration. An account that
    -- already owns it can resume on another device without the original cookie.
    if r.owner_user_id is null and r.contact_email<>address then raise insufficient_privilege; end if;
    update timesheet_private.venue_registrations set owner_user_id=actor,access_digest=access_key,
      timezone=case when organisation_id is null then zone else timezone end where id=r.id;
    if r.paid_at is not null then return jsonb_build_object('error','paid','id',r.id,'organisation_id',r.organisation_id); end if;
    address:=r.contact_email;
  end if;
  result:=public.begin_venue_registration(venue,address,source_key,access_key,billing,lease_key);
  if result->>'error' is not null then return result; end if;
  update timesheet_private.venue_registrations set owner_user_id=actor,timezone=zone where id=(result->>'id')::uuid;
  return result;
end $$;

create function public.owner_venue_registrations() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'venue_name',r.venue_name,'plan',r.plan,'timezone',r.timezone,
    'paid_at',r.paid_at,'organisation_id',r.organisation_id,'subscription_status',r.subscription_status,'checkout_id',r.checkout_id) order by r.received_at desc),'[]'::jsonb)
    from timesheet_private.venue_registrations r where r.owner_user_id=auth.uid() and r.closed_at is null
$$;

create function public.owner_registration_for_checkout(checkout text) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',r.id,'plan',r.plan,'attempt_id',r.attempt_id,'checkout_id',r.checkout_id,
    'contact_email',r.contact_email,'venue_name',r.venue_name,'paid_at',r.paid_at,'version',r.version,'organisation_id',r.organisation_id)
    from timesheet_private.venue_registrations r where r.checkout_id=checkout and r.owner_user_id=auth.uid()
$$;

create function public.provision_paid_venue(registration uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare r timesheet_private.venue_registrations; account auth.users; org uuid;
begin
  select * into r from timesheet_private.venue_registrations where id=registration for update;
  if not found or r.owner_user_id is null then return null; end if;
  if r.organisation_id is not null then return r.organisation_id; end if;
  if r.paid_at is null or r.subscription_status<>'active' or r.stripe_subscription is null then return null; end if;
  select * into account from auth.users where id=r.owner_user_id for share;
  if not found or account.email_confirmed_at is null or coalesce(account.encrypted_password,'')='' or account.role<>'authenticated' or account.is_super_admin is true
    or exists(select from timesheet_private.dashboard_invitations where user_id=account.id) then raise insufficient_privilege; end if;
  insert into public.organisations(name,timezone) values(r.venue_name,r.timezone) returning id into org;
  insert into public.organisation_memberships(organisation_id,user_id,role) values(org,account.id,'admin');
  update timesheet_private.venue_registrations set organisation_id=org where id=registration;
  return org;
end $$;

revoke all on function public.reserve_owner_verification(text,text),public.provision_paid_venue(uuid),public.begin_owner_registration(uuid,text,text,text,text,uuid,text) from public,anon,authenticated;
grant execute on function public.reserve_owner_verification(text,text),public.provision_paid_venue(uuid),public.begin_owner_registration(uuid,text,text,text,text,uuid,text) to service_role;
revoke all on function public.owner_registration_account(),
  public.owner_venue_registrations(),public.owner_registration_for_checkout(text) from public,anon,service_role;
grant execute on function public.owner_registration_account(),
  public.owner_venue_registrations(),public.owner_registration_for_checkout(text) to authenticated;

commit;
