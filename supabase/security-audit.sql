-- Read-only launch verification. Run against the intended production database
-- as its owner. This reads schema metadata only, never customer or Auth records.
-- Compare the results with SECURITY_AUDIT.md; it does not apply migrations.
-- For SQL editors that show only the last result set, use
-- security-audit-summary.sql to return every section in one JSON cell.
begin read only;

-- Expect every application table to have rls_enabled = true.
select n.nspname as schema_name, c.relname as table_name,
       c.relrowsecurity as rls_enabled
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('public', 'timesheet_private') and c.relkind = 'r'
order by 1, 2;

-- Expect zero rows: clients must not write tables directly, and neither
-- anonymous users nor authenticated users may read private operational tables.
select roles.role_name, n.nspname as schema_name, c.relname as table_name,
       privileges.privilege_name
from pg_class c join pg_namespace n on n.oid = c.relnamespace
cross join (values ('anon'), ('authenticated')) as roles(role_name)
cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'),
                   ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) as privileges(privilege_name)
where n.nspname in ('public', 'timesheet_private') and c.relkind = 'r'
  and (privileges.privilege_name <> 'SELECT'
       or roles.role_name = 'anon' or n.nspname = 'timesheet_private')
  and has_table_privilege(roles.role_name, c.oid, privileges.privilege_name)
order by 1, 2, 3, 4;

-- Expect zero application RPCs. A platform helper returning trigger/event_trigger
-- requires trigger context; review its definition before classifying a grant.
select p.oid::regprocedure as function_name,
       p.prorettype::regtype::text as return_type
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('public', 'timesheet_private') and p.prosecdef
  and has_function_privilege('anon', p.oid, 'EXECUTE')
order by 1;

-- Review definer search paths and caller grants against the checked-in SQL.
-- Definer functions should pin an empty search_path; one role helper is
-- intentionally callable by authenticated users through its private schema.
select p.oid::regprocedure as function_name, p.proconfig as function_settings,
       p.prorettype::regtype::text as return_type,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as customer_can_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE') as service_can_execute
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('public', 'timesheet_private') and p.prosecdef
order by 1;

-- Expect all installed = true. Presence alone does not prove the definition
-- matches this checkout; also review grants/policies and migration history.
select signature, to_regprocedure(signature) is not null as installed
from (values
  ('public.prepare_dashboard_login(uuid,uuid,uuid,text,text)'),
  ('public.accept_dashboard_invitation(uuid,uuid,uuid)'),
  ('public.owner_registration_account()'),
  ('public.begin_onboarding_checkout(uuid,text,text,text,text,uuid,text)'),
  ('public.save_onboarding_customer(uuid,uuid,text)'),
  ('public.provision_paid_venue(uuid)'),
  ('public.venue_tutorial(uuid)'),
  ('public.reserve_public_contact_email(text,text)')
) as required(signature);

-- These retired APIs should have all three caller columns false.
select p.oid::regprocedure as retired_function,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anonymous_can_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as customer_can_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE') as service_can_execute
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in (
  'assign_employee_pin', 'activate_kiosk', 'verify_kiosk_pin',
  'record_kiosk_attendance', 'begin_kiosk_pairing', 'pair_kiosk',
  'prepare_employee_invite', 'finish_employee_invite',
  'employee_invite_details', 'accept_employee_invite'
)
order by 1;

select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname in ('public', 'timesheet_private')
order by 1, 2, 3;

-- Verify the Auth integration triggers exist and are enabled. This reveals
-- no user addresses, password hashes, sessions or invitation tokens.
select n.nspname as schema_name, c.relname as table_name,
       t.tgname as trigger_name, t.tgenabled as enabled_state
from pg_trigger t join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where not t.tgisinternal and n.nspname in ('auth', 'public')
  and t.tgname like '%shiftbook%'
order by 1, 2, 3;

rollback;
