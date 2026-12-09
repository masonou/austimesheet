begin;

-- Store only keyed hashes and counters, never visitor details or messages.
create table timesheet_private.public_contact_email_limits (
  key text primary key,
  started_at timestamptz not null,
  attempts integer not null check (attempts > 0)
);
alter table timesheet_private.public_contact_email_limits enable row level security;
revoke all on table timesheet_private.public_contact_email_limits from public, anon, authenticated, service_role;
create index public_contact_email_limits_started_at on timesheet_private.public_contact_email_limits(started_at);

create function public.reserve_public_contact_email(source_key text, email_key text) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  requested_at timestamptz := clock_timestamp();
  reserved boolean;
begin
  if source_key is null or email_key is null or source_key !~ '^[a-f0-9]{64}$' or email_key !~ '^[a-f0-9]{64}$' then
    raise invalid_parameter_value;
  end if;
  delete from timesheet_private.public_contact_email_limits where started_at < requested_at - interval '1 day';

  -- Atomic upserts bound attempts across server instances. Failed sends count
  -- too: ten attempts per source per hour, one per email per minute.
  insert into timesheet_private.public_contact_email_limits as limits (key, started_at, attempts)
    values ('source:' || source_key, requested_at, 1)
    on conflict (key) do update set
      started_at = case when limits.started_at <= requested_at - interval '1 hour' then requested_at else limits.started_at end,
      attempts = case when limits.started_at <= requested_at - interval '1 hour' then 1 else limits.attempts + 1 end
    where limits.started_at <= requested_at - interval '1 hour' or limits.attempts < 10
    returning true into reserved;
  if not coalesce(reserved, false) then return false; end if;

  reserved := false;
  insert into timesheet_private.public_contact_email_limits as limits (key, started_at, attempts)
    values ('email:' || email_key, requested_at, 1)
    on conflict (key) do update set started_at = excluded.started_at, attempts = 1
    where limits.started_at <= requested_at - interval '60 seconds'
    returning true into reserved;
  return coalesce(reserved, false);
end $$;
revoke all on function public.reserve_public_contact_email(text, text) from public, anon, authenticated, service_role;
grant execute on function public.reserve_public_contact_email(text, text) to service_role;

commit;
