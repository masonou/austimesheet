begin;

create table timesheet_private.venue_enquiries (
  id uuid primary key default gen_random_uuid(),
  venue_name text not null check (venue_name = btrim(venue_name) and length(venue_name) between 1 and 120),
  contact_email text not null check (
    contact_email = lower(btrim(contact_email)) and length(contact_email) <= 254
    and contact_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  ),
  source_digest text not null check (source_digest ~ '^[a-f0-9]{64}$'),
  received_at timestamptz not null default now(),
  handled_at timestamptz
);
alter table timesheet_private.venue_enquiries enable row level security;
revoke all on timesheet_private.venue_enquiries from public, anon, authenticated, service_role;
create unique index venue_enquiries_pending on timesheet_private.venue_enquiries (contact_email, lower(venue_name))
  where handled_at is null;
create index venue_enquiries_rate on timesheet_private.venue_enquiries (source_digest, received_at);

create function public.submit_venue_enquiry(venue text, email text, source_key text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  address text := lower(btrim(email));
  venue_label text := btrim(venue);
begin
  if source_key is null or source_key !~ '^[a-f0-9]{64}$' then
    raise exception 'Invalid request source';
  end if;
  -- Serialise submissions from this source so concurrent requests share the limit.
  perform pg_advisory_xact_lock(hashtextextended(source_key, 0));
  if exists (select 1 from timesheet_private.venue_enquiries
    where source_digest = source_key and contact_email = address
      and lower(venue_name) = lower(venue_label) and handled_at is null) then
    return true;
  end if;
  if (select count(*) from timesheet_private.venue_enquiries
    where source_digest = source_key and received_at >= now() - interval '1 hour') >= 5 then
    return false;
  end if;
  insert into timesheet_private.venue_enquiries (venue_name, contact_email, source_digest)
    values (venue_label, address, source_key)
    on conflict do nothing;
  return true;
end;
$$;
revoke all on function public.submit_venue_enquiry(text,text,text) from public, anon, authenticated;
grant execute on function public.submit_venue_enquiry(text,text,text) to service_role;

commit;
