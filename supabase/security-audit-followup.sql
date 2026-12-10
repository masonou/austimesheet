-- Read-only follow-up for the production rls_auto_enable() grant reported by
-- security-audit-summary.sql. Inspect the definition, return type and binding
-- before deciding whether the function is an ordinary callable API or a
-- database event-trigger helper. This does not call or change the function.
begin read only;

select jsonb_build_object(
  'rls_auto_enable', (
    select jsonb_build_object(
      'function_name', p.oid::regprocedure::text,
      'return_type', p.prorettype::regtype::text,
      'owner', pg_get_userbyid(p.proowner),
      'security_definer', p.prosecdef,
      'function_settings', p.proconfig,
      'definition', pg_get_functiondef(p.oid),
      'event_triggers', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'name', e.evtname,
          'event', e.evtevent,
          'enabled_state', e.evtenabled,
          'tags', e.evttags
        ) order by e.evtname), '[]'::jsonb)
        from pg_event_trigger e where e.evtfoid = p.oid
      )
    )
    from pg_proc p
    where p.oid = to_regprocedure('public.rls_auto_enable()')
  ),
  'legacy_enquiry_table_present', to_regclass('timesheet_private.venue_enquiries') is not null,
  'legacy_enquiry_function_present', to_regprocedure('public.submit_venue_enquiry(text,text,text)') is not null
) as security_audit_followup;

rollback;
