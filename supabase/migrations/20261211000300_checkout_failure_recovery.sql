begin;

-- A failed Stripe request must not leave the owner locked out for 90 seconds.
-- Match both proofs so an old request cannot release a newer request's lease.
create function public.release_onboarding_checkout(registration uuid, access_key text, lease_key uuid) returns void
language sql security definer set search_path='' as $$
  update timesheet_private.venue_registrations set lease_id=null,lease_until=null
    where id=registration and access_digest=access_key and lease_id=lease_key
      and owner_user_id is not null and paid_at is null
$$;

revoke all on function public.release_onboarding_checkout(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.release_onboarding_checkout(uuid,text,uuid) to service_role;

commit;
