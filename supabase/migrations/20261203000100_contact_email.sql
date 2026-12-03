begin;

create table timesheet_private.contact_email_limits (
  user_id uuid primary key references auth.users on delete cascade,
  requested_at timestamptz not null
);
alter table timesheet_private.contact_email_limits enable row level security;
revoke all on table timesheet_private.contact_email_limits from public, anon, authenticated, service_role;

-- Only active administrators may reserve a send. One cooldown per account
-- across all venues; message contents are not stored in this table.
create function public.reserve_contact_email(org uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare reserved boolean;
begin
  if timesheet_private.my_role(org) is distinct from 'admin' then raise insufficient_privilege; end if;
  insert into timesheet_private.contact_email_limits(user_id,requested_at)
    values(auth.uid(),clock_timestamp())
    on conflict(user_id) do update set requested_at=excluded.requested_at
      where timesheet_private.contact_email_limits.requested_at <= excluded.requested_at-interval '60 seconds'
    returning true into reserved;
  return coalesce(reserved,false);
end $$;
revoke all on function public.reserve_contact_email(uuid) from public, anon, authenticated, service_role;
grant execute on function public.reserve_contact_email(uuid) to authenticated;

commit;
