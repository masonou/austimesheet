begin;

create table timesheet_private.dashboard_invitations (
  employee_id uuid primary key references public.employees,
  user_id uuid not null unique references auth.users on delete cascade,
  actor uuid not null,
  address text not null,
  nonce uuid not null unique default gen_random_uuid()
);
alter table timesheet_private.dashboard_invitations enable row level security;
revoke all on timesheet_private.dashboard_invitations from public, anon, authenticated, service_role;

-- JWTs can outlive Auth session revocation. A setup link opened before a resend
-- or recipient change must not gain access when a later recipient accepts.
create table timesheet_private.dashboard_access_sessions (
  user_id uuid primary key references auth.users on delete cascade,
  setup_session uuid not null,
  enabled_at timestamptz not null default clock_timestamp()
);
alter table timesheet_private.dashboard_access_sessions enable row level security;
revoke all on timesheet_private.dashboard_access_sessions from public, anon, authenticated, service_role;

create or replace function timesheet_private.my_role(org uuid) returns text
language sql stable security definer set search_path='' as $$
  select m.role from public.organisation_memberships m
    where m.organisation_id=org and m.user_id=(select auth.uid()) and m.active
      and (not exists(select from timesheet_private.dashboard_access_sessions where user_id=m.user_id)
        or exists(select from timesheet_private.dashboard_access_sessions g join auth.sessions s on s.user_id=g.user_id
          where g.user_id=m.user_id and s.id=nullif(auth.jwt()->>'session_id','')::uuid
            and (s.id=g.setup_session or s.created_at>=g.enabled_at)))
      and (m.role='admin' or exists(select from public.employees e where e.organisation_id=org and e.user_id=m.user_id and e.active))
$$;

-- Existing dashboard accounts remain active. Only newly provisioned accounts
-- carrying the server-only invitation marker wait for password setup.
create function timesheet_private.stage_dashboard_invitation() returns trigger
language plpgsql security definer set search_path='' as $$
declare sponsor uuid;
begin
  if old.user_id is null and new.user_id is not null and exists (
    select from auth.users where id=new.user_id and raw_app_meta_data->>'shiftbook_employee_invitation'='true'
  ) then
    select actor into strict sponsor from timesheet_private.dashboard_login_changes where employee_id=new.id;
    insert into timesheet_private.dashboard_invitations(employee_id,user_id,actor,address)
      values(new.id,new.user_id,sponsor,new.contact_email);
    update public.organisation_memberships set active=false where user_id=new.user_id and organisation_id=new.organisation_id;
  elsif exists(select from timesheet_private.dashboard_invitations where employee_id=new.id)
    and old.contact_email is distinct from new.contact_email then
    update timesheet_private.dashboard_invitations set address=new.contact_email,nonce=gen_random_uuid() where employee_id=new.id;
  end if;
  return null;
end $$;
create trigger stage_dashboard_invitation after update of user_id,contact_email on public.employees
  for each row execute function timesheet_private.stage_dashboard_invitation();

create or replace function timesheet_private.exclusive_employee_login(org uuid, target uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from auth.users u join public.organisation_memberships m on m.user_id=u.id
    where u.id=target and u.role='authenticated' and u.is_super_admin is not true
      and u.email_confirmed_at is not null and m.organisation_id=org and m.role='employee'
      and (m.active or exists(select from timesheet_private.dashboard_invitations where user_id=target)))
    and not exists(select from public.organisation_memberships where user_id=target and organisation_id<>org)
    and not exists(select from auth.identities where user_id=target and provider<>'email')
$$;

create function public.dashboard_invitation(target uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('nonce',i.nonce,'address',i.address,'org',e.organisation_id,'name',e.display_name,'venue',o.name)
    from timesheet_private.dashboard_invitations i join public.employees e on e.id=i.employee_id
    join public.organisations o on o.id=e.organisation_id join auth.users u on u.id=i.user_id
    where i.user_id=target and e.active and e.user_id=target and lower(u.email)=i.address
      and timesheet_private.exclusive_employee_login(e.organisation_id,target)
      and exists(select from public.organisation_memberships where organisation_id=e.organisation_id and user_id=i.actor and active and role='admin')
$$;

create function public.reserve_employee_access_email(org uuid, employee uuid, actor uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare staff public.employees; address text; allowed boolean; invitation uuid;
begin
  if not exists(select from public.organisation_memberships where organisation_id=org and user_id=actor and active and role='admin')
    then raise insufficient_privilege; end if;
  select * into strict staff from public.employees where id=employee and organisation_id=org and active for update;
  if not timesheet_private.exclusive_employee_login(org,staff.user_id) then raise insufficient_privilege; end if;
  select email into strict address from auth.users where id=staff.user_id;
  insert into timesheet_private.password_reset_limits as limits(user_id,requested_at) values(staff.user_id,clock_timestamp())
    on conflict(user_id) do update set requested_at=excluded.requested_at
      where limits.requested_at <= excluded.requested_at-interval '60 seconds'
    returning true into allowed;
  if not coalesce(allowed,false) then return jsonb_build_object('limited',true); end if;
  update timesheet_private.dashboard_invitations set nonce=gen_random_uuid(),actor=reserve_employee_access_email.actor
    where employee_id=employee returning nonce into invitation;
  return jsonb_build_object('userId',staff.user_id,'address',address,'name',staff.display_name,
    'venue',(select name from public.organisations where id=org),'invitation',invitation);
end $$;

create function public.accept_dashboard_invitation(target uuid, invitation uuid, setup_session uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare details jsonb; staff uuid;
begin
  select employee_id into strict staff from timesheet_private.dashboard_invitations where user_id=target and nonce=invitation;
  perform 1 from public.employees where id=staff for update;
  perform 1 from timesheet_private.dashboard_invitations where user_id=target and nonce=invitation for update;
  if not found then raise insufficient_privilege; end if;
  details:=public.dashboard_invitation(target);
  if details is null or details->>'nonce'<>invitation::text then raise insufficient_privilege; end if;
  if not exists(select from auth.sessions where id=setup_session and user_id=target) then raise insufficient_privilege; end if;
  insert into timesheet_private.dashboard_access_sessions(user_id,setup_session) values(target,setup_session);
  update public.organisation_memberships set active=true where user_id=target and organisation_id=(details->>'org')::uuid and role='employee';
  delete from timesheet_private.dashboard_invitations where user_id=target and nonce=invitation;
  return (details->>'org')::uuid;
end $$;

create or replace function public.employee_profile(org uuid, employee uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if timesheet_private.my_role(org) is distinct from 'admin' then raise insufficient_privilege; end if;
  return (select jsonb_build_object('id',e.id,'name',e.display_name,'active',e.active,'email',u.email,
    'accountStatus',case when e.user_id is null then 'Kiosk only' when i.user_id is not null then 'Invitation pending' else 'Linked' end,
    'canManageLogin',e.user_id is null or timesheet_private.exclusive_employee_login(org,e.user_id),
    'pinStatus',case when p.employee_id is null then 'none' when p.sealed_pin is null then 'legacy' else 'assigned' end)
    from public.employees e left join auth.users u on u.id=e.user_id
    left join timesheet_private.employee_pins p on p.employee_id=e.id
    left join timesheet_private.dashboard_invitations i on i.employee_id=e.id where e.organisation_id=org and e.id=employee);
end $$;

revoke all on function timesheet_private.stage_dashboard_invitation(),public.dashboard_invitation(uuid),
  public.reserve_employee_access_email(uuid,uuid,uuid),public.accept_dashboard_invitation(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.dashboard_invitation(uuid),public.reserve_employee_access_email(uuid,uuid,uuid),public.accept_dashboard_invitation(uuid,uuid,uuid) to service_role;
commit;
