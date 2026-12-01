begin;

create function public.rename_venue(org uuid, new_name text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if timesheet_private.my_role(org) is distinct from 'admin' then raise insufficient_privilege; end if;
  if new_name is null or length(trim(new_name)) not between 1 and 120 then raise exception 'Invalid name'; end if;
  update public.organisations set name=trim(new_name) where id=org;
  if not found then raise exception 'Venue unavailable'; end if;
end $$;

create function public.rename_own_employee(org uuid, new_name text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if timesheet_private.my_role(org) is distinct from 'employee' then raise insufficient_privilege; end if;
  if new_name is null or length(trim(new_name)) not between 1 and 120 then raise exception 'Invalid name'; end if;
  update public.employees set display_name=trim(new_name)
    where organisation_id=org and user_id=auth.uid() and active;
  if not found then raise exception 'Employee unavailable'; end if;
end $$;

-- Keep the directory in sync only after Auth has committed a confirmed email
-- change. Pending confirmation addresses must never become login addresses here.
create function timesheet_private.sync_account_email() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update public.employees set contact_email=lower(trim(new.email))
    where user_id=new.id;
  return new;
end $$;
create trigger shiftbook_account_email after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function timesheet_private.sync_account_email();

revoke all on function public.rename_venue(uuid,text), public.rename_own_employee(uuid,text),
  timesheet_private.sync_account_email() from public, anon, authenticated, service_role;
grant execute on function public.rename_venue(uuid,text), public.rename_own_employee(uuid,text) to authenticated;

commit;
