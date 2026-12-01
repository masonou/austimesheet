begin;

create table timesheet_private.forgot_password_limits (
  source_digest text primary key,
  window_started_at timestamptz not null,
  attempts integer not null
);
create index forgot_password_limits_window_idx on timesheet_private.forgot_password_limits(window_started_at);
alter table timesheet_private.forgot_password_limits enable row level security;
revoke all on timesheet_private.forgot_password_limits from public, anon, authenticated, service_role;

-- Only the application server can look up an address. Both reset flows share
-- the account cooldown so a repeat request cannot immediately replace a link.
create function public.reserve_forgot_password_email(address text, source_key text) returns uuid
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
    where email = lower(trim(address)) and email_confirmed_at is not null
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

revoke all on function public.reserve_forgot_password_email(text,text) from public, anon, authenticated, service_role;
grant execute on function public.reserve_forgot_password_email(text,text) to service_role;

commit;
