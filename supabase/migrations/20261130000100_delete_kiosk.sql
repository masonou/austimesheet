begin;

create function public.delete_kiosk(org uuid, device uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if timesheet_private.my_role(org) is distinct from 'admin' then
    raise insufficient_privilege;
  end if;
  -- Serialize against heartbeat, activation and clocking on this device.
  perform 1 from public.kiosk_devices where id=device and organisation_id=org for update;
  if not found then return; end if;

  -- Keep attendance, review and edit history; only detach the deleted device.
  update public.work_sessions
    set clock_in_device_id=case when clock_in_device_id=device then null else clock_in_device_id end,
        clock_out_device_id=case when clock_out_device_id=device then null else clock_out_device_id end
    where organisation_id=org and (clock_in_device_id=device or clock_out_device_id=device);
  delete from timesheet_private.attendance_receipts where device_id=device;
  delete from timesheet_private.kiosk_credentials where device_id=device;
  delete from public.kiosk_devices where id=device and organisation_id=org;
end $$;

revoke all on function public.delete_kiosk(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.delete_kiosk(uuid,uuid) to authenticated;

commit;
