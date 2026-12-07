begin;

-- Only the server can bind a password-checked, unconfirmed owner to a
-- registration continuation. Employee accounts use their invitation flow.
create function public.pending_owner_id(address text) returns uuid
language sql stable security definer set search_path='' as $$
  select id from auth.users where lower(email)=lower(address) and email_confirmed_at is null
    and raw_app_meta_data->>'venue_signup'='true' and role='authenticated' and is_super_admin is not true
$$;
revoke all on function public.pending_owner_id(text) from public,anon,authenticated;
grant execute on function public.pending_owner_id(text) to service_role;

-- Keep one in-flight onboarding registration when a returning owner edits the
-- venue name. Preserve existing registrations, including legacy guest claims.
create function public.begin_onboarding_checkout(actor uuid, venue text, source_key text,
  access_key text, billing text, lease_key uuid, zone text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare draft timesheet_private.venue_registrations; result jsonb;
begin
  if venue is null or length(btrim(venue)) not between 1 and 120 then raise exception 'Invalid venue'; end if;
  perform pg_advisory_xact_lock(hashtextextended('onboarding:' || actor::text, 0));
  select * into draft from timesheet_private.venue_registrations
    where owner_user_id=actor and closed_at is null
    order by (paid_at is null) desc, received_at desc limit 1 for update;
  if draft.lease_until > clock_timestamp() and draft.paid_at is null then return jsonb_build_object('error','busy'); end if;
  result := public.begin_owner_registration(actor,coalesce(draft.venue_name,venue),source_key,access_key,billing,lease_key,zone);
  if result ? 'error' then return result; end if;
  update timesheet_private.venue_registrations set venue_name=btrim(venue) where id=(result->>'id')::uuid;
  -- A portal customer belongs to its registration. Sharing it across venues
  -- would expose one venue’s billing to administrators of another.
  return result || jsonb_build_object('venue_name',btrim(venue),'customer',draft.stripe_customer,
    'contact_email',(timesheet_private.owner_registration_account(actor)->>'email'));
end $$;

revoke all on function public.begin_onboarding_checkout(uuid,text,text,text,text,uuid,text) from public,anon,authenticated;
grant execute on function public.begin_onboarding_checkout(uuid,text,text,text,text,uuid,text) to service_role;

create function public.save_onboarding_customer(registration uuid, lease_key uuid, customer text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if customer is null or customer !~ '^cus_[A-Za-z0-9_]+$' then raise exception 'Invalid customer'; end if;
  update timesheet_private.venue_registrations set stripe_customer=customer
    where id=registration and owner_user_id is not null and lease_id=lease_key and lease_until>clock_timestamp()
      and paid_at is null and (stripe_customer is null or stripe_customer=customer);
  if not found then raise exception 'Checkout changed'; end if;
end $$;
revoke all on function public.save_onboarding_customer(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.save_onboarding_customer(uuid,uuid,text) to service_role;

-- A mistyped or previously claimed address must remain recoverable by its
-- mailbox owner. Extend the existing, throttled recovery eligibility only to
-- the new class of unconfirmed password-bearing venue signups.
create or replace function public.reserve_forgot_password_email(address text, source_key text) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  requested timestamptz := clock_timestamp();
  allowed boolean;
  account_id uuid;
  reserved_id uuid;
begin
  if address is null or length(address) > 254 or source_key is null or source_key !~ '^[a-f0-9]{64}$' then
    return null;
  end if;

  delete from timesheet_private.forgot_password_limits where window_started_at < requested - interval '1 day';
  insert into timesheet_private.forgot_password_limits as limits(source_digest, window_started_at, attempts)
    values(source_key, requested, 1)
    on conflict(source_digest) do update set
      window_started_at = case when limits.window_started_at <= requested - interval '10 minutes'
        then requested else limits.window_started_at end,
      attempts = case when limits.window_started_at <= requested - interval '10 minutes'
        then 1 else limits.attempts + 1 end
    where limits.window_started_at <= requested - interval '10 minutes' or limits.attempts < 10
    returning true into allowed;
  if not coalesce(allowed, false) then return null; end if;

  select id into account_id from auth.users
    where email = lower(trim(address)) and (email_confirmed_at is not null or raw_app_meta_data->>'venue_signup'='true')
      and role = 'authenticated' and is_super_admin is not true
      and nullif(encrypted_password, '') is not null
    limit 1;
  if account_id is null then return null; end if;

  insert into timesheet_private.password_reset_limits as limits(user_id, requested_at)
    values(account_id, requested)
    on conflict(user_id) do update set requested_at = excluded.requested_at
      where limits.requested_at <= excluded.requested_at - interval '60 seconds'
    returning user_id into reserved_id;
  return reserved_id;
end $$;

commit;
