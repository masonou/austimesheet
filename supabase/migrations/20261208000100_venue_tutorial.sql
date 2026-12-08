begin;

create table timesheet_private.venue_tutorial_progress (
  organisation_id uuid primary key references public.organisations on delete cascade,
  steps text[] not null default '{}'
    check(steps <@ array['employee','kiosk','clock_in','clock_out','add_session','edit_session','void_session','export_report']::text[])
);
create table timesheet_private.venue_tutorial_preferences (
  organisation_id uuid references public.organisations on delete cascade,
  user_id uuid references auth.users on delete cascade,
  minimized boolean not null default false,
  dismissed_at timestamptz,
  primary key(organisation_id,user_id)
);
alter table timesheet_private.venue_tutorial_progress enable row level security;
alter table timesheet_private.venue_tutorial_preferences enable row level security;
revoke all on timesheet_private.venue_tutorial_progress,timesheet_private.venue_tutorial_preferences from public,anon,authenticated,service_role;

create function timesheet_private.complete_venue_tutorial_step(org uuid, step text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not exists(select from timesheet_private.venue_registrations where organisation_id=org and owner_user_id is not null) then return; end if;
  insert into timesheet_private.venue_tutorial_progress(organisation_id,steps) values(org,array[step])
    on conflict(organisation_id) do update set steps=array_append(venue_tutorial_progress.steps,step)
      where not step=any(venue_tutorial_progress.steps);
end $$;
revoke all on function timesheet_private.complete_venue_tutorial_step(uuid,text) from public,anon,authenticated,service_role;

-- Record successful operations in their original transactions. Completion is
-- retained when a device is later removed or an employee is archived.
create function timesheet_private.track_venue_tutorial() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='employees' then
    if new.active then perform timesheet_private.complete_venue_tutorial_step(new.organisation_id,'employee'); end if;
  elsif tg_table_name='kiosk_devices' then
    if new.activated_at is not null then perform timesheet_private.complete_venue_tutorial_step(new.organisation_id,'kiosk'); end if;
  elsif tg_table_name='work_sessions' then
    if new.clock_in_device_id is not null then perform timesheet_private.complete_venue_tutorial_step(new.organisation_id,'clock_in'); end if;
    if new.clock_out_device_id is not null and new.ended_at is not null then
      perform timesheet_private.complete_venue_tutorial_step(new.organisation_id,'clock_out');
    end if;
  elsif tg_table_name='timesheet_edit_history' then
    if new.event in ('create','edit','void') then
      perform timesheet_private.complete_venue_tutorial_step(new.organisation_id,
        case new.event when 'create' then 'add_session' when 'edit' then 'edit_session' else 'void_session' end);
    end if;
  end if;
  return null;
end $$;
revoke all on function timesheet_private.track_venue_tutorial() from public,anon,authenticated,service_role;
create trigger employee_tutorial_progress after insert or update on public.employees
  for each row execute function timesheet_private.track_venue_tutorial();
create trigger kiosk_tutorial_progress after insert or update on public.kiosk_devices
  for each row execute function timesheet_private.track_venue_tutorial();
create trigger attendance_tutorial_progress after insert or update on public.work_sessions
  for each row execute function timesheet_private.track_venue_tutorial();
create trigger session_tutorial_progress after insert on public.timesheet_edit_history
  for each row execute function timesheet_private.track_venue_tutorial();

-- Recover the steps supported by existing records for previously created venues.
insert into timesheet_private.venue_tutorial_progress(organisation_id,steps)
select history.organisation_id,array_agg(distinct history.step) from (
  select organisation_id,'employee'::text step from public.employees
  union all select organisation_id,'kiosk' from public.kiosk_devices where activated_at is not null
  union all select organisation_id,'clock_in' from public.work_sessions where clock_in_device_id is not null
  union all select organisation_id,'clock_out' from public.work_sessions where clock_out_device_id is not null and ended_at is not null
  union all select organisation_id,case event when 'create' then 'add_session' when 'edit' then 'edit_session' else 'void_session' end
    from public.timesheet_edit_history where event in ('create','edit','void')
) history where exists(select from timesheet_private.venue_registrations r where r.organisation_id=history.organisation_id and r.owner_user_id is not null)
group by history.organisation_id;

create function public.venue_tutorial(org uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if timesheet_private.my_role(org) is distinct from 'admin' then raise insufficient_privilege; end if;
  if not exists(select from timesheet_private.venue_registrations where organisation_id=org and owner_user_id is not null) then return null; end if;
  return jsonb_build_object(
    'steps',coalesce((select to_jsonb(steps) from timesheet_private.venue_tutorial_progress where organisation_id=org),'[]'::jsonb),
    'minimized',coalesce((select minimized from timesheet_private.venue_tutorial_preferences where organisation_id=org and user_id=auth.uid()),false),
    'dismissed',exists(select from timesheet_private.venue_tutorial_preferences where organisation_id=org and user_id=auth.uid() and dismissed_at is not null));
end $$;

create function public.set_venue_tutorial_preference(org uuid, minimize boolean, dismiss boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if public.venue_tutorial(org) is null then raise insufficient_privilege; end if;
  if minimize is null or dismiss is null then raise exception 'Invalid preference'; end if;
  insert into timesheet_private.venue_tutorial_preferences(organisation_id,user_id,minimized,dismissed_at)
    values(org,auth.uid(),minimize,case when dismiss then clock_timestamp() end)
    on conflict(organisation_id,user_id) do update set minimized=excluded.minimized,
      dismissed_at=coalesce(venue_tutorial_preferences.dismissed_at,excluded.dismissed_at);
  return public.venue_tutorial(org);
end $$;

create function public.record_venue_report_export(org uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  if timesheet_private.my_role(org) is distinct from 'admin' then raise insufficient_privilege; end if;
  perform timesheet_private.complete_venue_tutorial_step(org,'export_report');
end $$;

revoke all on function public.venue_tutorial(uuid),public.set_venue_tutorial_preference(uuid,boolean,boolean),
  public.record_venue_report_export(uuid) from public,anon,service_role;
grant execute on function public.venue_tutorial(uuid),public.set_venue_tutorial_preference(uuid,boolean,boolean),
  public.record_venue_report_export(uuid) to authenticated;

commit;
