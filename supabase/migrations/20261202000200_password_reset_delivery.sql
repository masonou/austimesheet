begin;

create table timesheet_private.password_reset_limits (
  user_id uuid primary key references auth.users on delete cascade,
  requested_at timestamptz not null
);
alter table timesheet_private.password_reset_limits enable row level security;
revoke all on table timesheet_private.password_reset_limits from public, anon, authenticated, service_role;

-- The caller can reserve only their own reset, with one shared cooldown across
-- all their venues. No recovery token or email address is stored here.
create function public.reserve_password_reset_email(org uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare reserved boolean;
begin
  if timesheet_private.my_role(org) is null then raise insufficient_privilege; end if;
  insert into timesheet_private.password_reset_limits(user_id,requested_at)
    values(auth.uid(),clock_timestamp())
    on conflict(user_id) do update set requested_at=excluded.requested_at
      where timesheet_private.password_reset_limits.requested_at <= excluded.requested_at-interval '60 seconds'
    returning true into reserved;
  return coalesce(reserved,false);
end $$;
revoke all on function public.reserve_password_reset_email(uuid) from public, anon, authenticated, service_role;
grant execute on function public.reserve_password_reset_email(uuid) to authenticated;

commit;
