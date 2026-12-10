begin;

create table timesheet_private.auth_attempt_limits (
  bucket text primary key,
  expires_at timestamptz not null,
  attempts integer not null check (attempts > 0)
);
alter table timesheet_private.auth_attempt_limits enable row level security;
revoke all on timesheet_private.auth_attempt_limits from public, anon, authenticated, service_role;
create index auth_attempt_limits_expiry on timesheet_private.auth_attempt_limits (expires_at);

create function public.reserve_auth_attempt(kind text, source_key text, account_key text)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  stamp timestamptz := clock_timestamp();
  source_limit integer := case kind when 'password' then 24 else 12 end;
  account_limit integer := case kind when 'password' then 8 else 6 end;
  allowed boolean;
begin
  if kind is null or kind not in ('password', 'owner-otp')
    or source_key is null or source_key !~ '^[a-f0-9]{64}$'
    or account_key is null or account_key !~ '^[a-f0-9]{64}$' then
    raise invalid_parameter_value;
  end if;

  -- Bounded cleanup, skipping rows held by a concurrent request.
  delete from timesheet_private.auth_attempt_limits where bucket in (
    select bucket from timesheet_private.auth_attempt_limits
    where expires_at <= stamp - interval '5 minutes'
    order by expires_at limit 20 for update skip locked
  );

  insert into timesheet_private.auth_attempt_limits as l (bucket, expires_at, attempts)
    values (kind || ':source:' || source_key, stamp + interval '5 minutes', 1)
    on conflict (bucket) do update set
      expires_at = case when l.expires_at <= stamp then excluded.expires_at else l.expires_at end,
      attempts = case when l.expires_at <= stamp then 1 else l.attempts + 1 end
    where l.expires_at <= stamp or l.attempts < source_limit
    returning true into allowed;
  if not coalesce(allowed, false) then return false; end if;

  insert into timesheet_private.auth_attempt_limits as l (bucket, expires_at, attempts)
    values (kind || ':account:' || account_key, stamp + interval '5 minutes', 1)
    on conflict (bucket) do update set
      expires_at = case when l.expires_at <= stamp then excluded.expires_at else l.expires_at end,
      attempts = case when l.expires_at <= stamp then 1 else l.attempts + 1 end
    where l.expires_at <= stamp or l.attempts < account_limit
    returning true into allowed;
  return coalesce(allowed, false);
end $$;

revoke all on function public.reserve_auth_attempt(text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.reserve_auth_attempt(text,text,text) to service_role;

commit;
