begin;

alter table timesheet_private.venue_registrations add column past_due_since timestamptz;
update timesheet_private.venue_registrations set past_due_since=coalesce(last_event_at, clock_timestamp())
where subscription_status='past_due';

create function timesheet_private.track_venue_delinquency() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.subscription_status='past_due' then
    new.past_due_since := coalesce(old.past_due_since, clock_timestamp());
  else
    new.past_due_since := null;
  end if;
  return new;
end $$;
create trigger track_venue_delinquency before update of subscription_status
on timesheet_private.venue_registrations for each row
execute function timesheet_private.track_venue_delinquency();

-- Prefer the current subscription when an operator links a replacement.
-- Manually managed venues without a linked Stripe record remain writable.
create function timesheet_private.venue_writes_allowed(org uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce((
    select case r.subscription_status
      when 'active' then case when r.cancel_at_period_end
        then coalesce(r.current_period_end > statement_timestamp(), false)
        else true end
      when 'past_due' then coalesce(r.past_due_since + interval '7 days' > statement_timestamp(), false)
        and (not r.cancel_at_period_end or coalesce(r.current_period_end > statement_timestamp(), false))
      else false
    end
    from timesheet_private.venue_registrations r where r.organisation_id=org
    order by (r.closed_at is null) desc, r.paid_at desc nulls last, r.received_at desc, r.id limit 1
  ), true)
$$;

create function public.venue_writes_allowed(org uuid) returns boolean
language plpgsql stable security definer set search_path='' as $$
begin
  if timesheet_private.my_role(org) is null then raise insufficient_privilege; end if;
  return timesheet_private.venue_writes_allowed(org);
end $$;

create function timesheet_private.require_venue_writes() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  -- Serialize attendance/edits with updates to the venue's subscription rows.
  perform 1 from timesheet_private.venue_registrations
    where organisation_id=new.organisation_id order by id for share;
  if not timesheet_private.venue_writes_allowed(new.organisation_id) then
    raise exception 'This venue’s subscription is inactive. Attendance and timesheet changes are paused.';
  end if;
  return new;
end $$;

-- Device removal can still detach device references from historical shifts.
create trigger require_venue_writes before insert or update of
  organisation_id, employee_id, started_at, ended_at, note, reviewed_at, reviewed_by, voided_at
on public.work_sessions for each row execute function timesheet_private.require_venue_writes();

-- Check initial kiosk activation and reactivation. Heartbeats, revocation and
-- device removal stay available while billing is inactive.
create trigger require_venue_writes before insert or update of activated_at, organisation_id
on public.kiosk_devices for each row when (new.activated_at is not null)
execute function timesheet_private.require_venue_writes();

create or replace function public.kiosk_context(credential_digest text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('org',o.id,'name',d.name,'zone',o.timezone,'challenge',k.challenge,
    'locked',k.locked_until>now(),'writesAllowed',timesheet_private.venue_writes_allowed(o.id))
  from timesheet_private.kiosk_credentials k join public.kiosk_devices d on d.id=k.device_id
  join public.organisations o on o.id=d.organisation_id
  where (k.digest=credential_digest or (k.previous_digest=credential_digest and k.previous_until>now()))
    and d.revoked_at is null and d.expires_at>now()
$$;

revoke all on function timesheet_private.track_venue_delinquency(),
  timesheet_private.venue_writes_allowed(uuid), timesheet_private.require_venue_writes(),
  public.venue_writes_allowed(uuid) from public, anon, authenticated, service_role;
grant execute on function public.venue_writes_allowed(uuid) to authenticated;

commit;
