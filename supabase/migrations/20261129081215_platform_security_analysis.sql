-- Read-only, Owner-only catalog and audit overview for the Analytics dashboard.
-- This migration only installs the RPC; it does not change application tables or RLS.

begin;

do $$
declare
  v_owner_helper oid;
  v_owner_helper_owner name;
  v_owner_helper_is_function boolean;
  v_owner_helper_returns_boolean boolean;
  v_owner_helper_is_stable boolean;
  v_owner_helper_is_security_definer boolean;
  v_owner_helper_has_fixed_search_path boolean;
  v_owner_helper_is_executable boolean;
  v_owner_membership_columns_present boolean;
  v_auth_uid oid;
  v_auth_uid_returns_uuid boolean;
  v_auth_uid_is_stable boolean;
  v_auth_uid_is_executable boolean;
  v_auth_schema_usable boolean;
begin
  if to_regclass('public.platform_staff_memberships') is null then
    raise exception 'Platform Security Analysis requires the platform staff authorization migration';
  end if;

  select count(*) = 3
    into v_owner_membership_columns_present
  from pg_attribute as attribute
  where attribute.attrelid = to_regclass('public.platform_staff_memberships')
    and attribute.attnum > 0
    and not attribute.attisdropped
    and (
      (attribute.attname = 'user_id' and attribute.atttypid = 'uuid'::regtype)
      or (attribute.attname in ('role', 'status') and attribute.atttypid = 'text'::regtype)
    );

  if to_regprocedure('public.is_current_user_platform_owner()') is null then
    raise exception 'Platform Security Analysis requires public.is_current_user_platform_owner()';
  end if;

  v_owner_helper := to_regprocedure('public.is_current_user_platform_owner()');
  select pg_get_userbyid(procedure.proowner),
         procedure.prokind = 'f',
         procedure.prorettype = 'boolean'::regtype,
         procedure.provolatile = 's',
         procedure.prosecdef,
         'search_path=pg_catalog, public, auth, pg_temp' = any(coalesce(procedure.proconfig, array[]::text[])),
         has_function_privilege('postgres', procedure.oid, 'EXECUTE')
    into v_owner_helper_owner,
         v_owner_helper_is_function,
         v_owner_helper_returns_boolean,
         v_owner_helper_is_stable,
         v_owner_helper_is_security_definer,
         v_owner_helper_has_fixed_search_path,
         v_owner_helper_is_executable
  from pg_proc as procedure
  where procedure.oid = v_owner_helper;

  v_auth_uid := to_regprocedure('auth.uid()');
  v_auth_schema_usable := has_schema_privilege('postgres', 'auth', 'USAGE');
  if v_auth_uid is not null then
    select procedure.prorettype = 'uuid'::regtype,
           procedure.provolatile = 's',
           has_function_privilege('postgres', procedure.oid, 'EXECUTE')
      into v_auth_uid_returns_uuid, v_auth_uid_is_stable, v_auth_uid_is_executable
    from pg_proc as procedure
    where procedure.oid = v_auth_uid
      and procedure.prokind = 'f';
  end if;

  if v_owner_helper is null
    or v_owner_helper_owner is distinct from 'postgres'
    or v_owner_helper_is_function is not true
    or v_owner_helper_returns_boolean is not true
    or v_owner_helper_is_stable is not true
    or v_owner_helper_is_security_definer is not true
    or v_owner_helper_has_fixed_search_path is not true
    or v_owner_helper_is_executable is not true
    or v_owner_membership_columns_present is not true
    or v_auth_uid is null
    or v_auth_uid_returns_uuid is not true
    or v_auth_uid_is_stable is not true
    or v_auth_uid_is_executable is not true
    or v_auth_schema_usable is not true then
    raise exception 'Platform Security Analysis requires the established stable, callable Owner helper and auth.uid() catalog contracts';
  end if;
end;
$$;

create or replace function public.get_platform_security_analysis()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $function$
declare
  v_checked_at timestamptz := statement_timestamp();
  v_checks jsonb := '[]'::jsonb;
  v_events jsonb := '[]'::jsonb;
  v_event_sources jsonb := '[]'::jsonb;
  v_source_events jsonb := '[]'::jsonb;
  v_expected record;
  v_column record;
  v_acl_privilege text;
  v_actual_privilege boolean;
  v_expected_privilege boolean;
  v_table_privilege_mismatches integer;
  v_column_privilege_mismatches integer;
  v_actual_table_privileges text[];
  v_actual_column_privileges integer;
  v_relation oid;
  v_relkind "char";
  v_rls_enabled boolean;
  v_auth_role_oid oid;
  v_anon_role_oid oid;
  v_policy_found boolean;
  v_extra_policy_count integer;
  v_policy_count integer;
  v_policy_anon_count integer;
  v_privilege_issue boolean;
  v_role_name text;
  v_privilege_name text;
  v_expected_columns_present boolean;
  v_unclassified_function_count integer;
  v_unclassified_anon_function_count integer;
  v_function record;
  v_function_path_setting text;
  v_function_path_ok boolean;
  v_function_ok boolean;
  v_acl_mismatch boolean;
  v_acl_unknown boolean;
  v_acl_status text;
  v_legacy_path_warning boolean;
  v_owner_status text;
  v_definer_status text;
  v_path_status text;
  v_configuration_status text;
  v_property_results jsonb;
  v_bucket_found boolean;
  v_bucket_public boolean;
  v_bucket_limit bigint;
  v_bucket_mime_types text[];
  v_bucket_limits_ok boolean;
  v_event_source_count integer;
  v_incident_source_configured boolean;
  v_trigger_count integer;
  v_trigger_function_attachment_count integer;
  v_trigger_contract_match_count integer;
  v_trigger_contract_applicable boolean;
  v_trigger_check record;
  v_trigger_function_inventory jsonb;
  v_trigger_function_count integer;
  v_unclassified_trigger_function_count integer;
  v_unclassified_procedure_count integer;
  v_unclassified_anon_procedure_count integer;
  v_unclassified_routines jsonb;
begin
  if auth.uid() is null or coalesce(public.is_current_user_platform_owner(), false) is not true then
    raise exception using errcode = '42501', message = 'Platform Owner access required';
  end if;

  select oid into v_auth_role_oid from pg_roles where rolname = 'authenticated';
  select oid into v_anon_role_oid from pg_roles where rolname = 'anon';

  v_checks := v_checks || jsonb_build_array(jsonb_build_object(
    'check_id', 'staff.current_owner',
    'category', 'Platform Staff Authorization',
    'title', 'Active Owner authorization',
    'description', 'The analysis request must be made by an authenticated user with an active platform Owner membership.',
    'status', 'PASS',
    'severity', 'INFO',
    'summary', 'The caller passed the active Owner membership check.',
    'evidence_summary', 'Authorization was verified with public.is_current_user_platform_owner(); marketplace profile roles are not used.',
    'checked_at', v_checked_at,
    'source', 'public.is_current_user_platform_owner() and platform_staff_memberships',
    'remediation_guidance', null
  ));

  for v_expected in
    select expected.schema_name, expected.table_name
    from (values
      ('public', 'profiles'),
      ('public', 'conversations'),
      ('public', 'conversation_participants'),
      ('public', 'messages'),
      ('public', 'commissions'),
      ('public', 'commission_payments'),
      ('public', 'commission_milestones'),
      ('public', 'commission_deliverables'),
      ('public', 'revision_requests'),
      ('public', 'commission_progress_updates'),
      ('public', 'commission_posts'),
      ('public', 'commission_post_applications'),
      ('public', 'artworks'),
      ('public', 'notifications'),
      ('public', 'artist_commission_services'),
      ('public', 'artist_reviews'),
      ('public', 'artwork_likes'),
      ('public', 'artwork_comments'),
      ('public', 'artwork_protection_settings'),
      ('public', 'commission_post_comments'),
      ('public', 'conversation_notification_preferences'),
      ('public', 'user_blocks'),
      ('public', 'platform_staff_memberships'),
      ('public', 'platform_staff_audit'),
      ('public', 'account_lifecycle'),
      ('public', 'account_deletion_requests'),
      ('public', 'account_deletion_request_reviews'),
      ('public', 'content_reports'),
      ('public', 'content_report_reviews'),
      ('public', 'protection_events'),
      ('public', 'profile_private_details'),
      ('public', 'commission_demo_payment_config'),
      ('public', 'commission_final_deliveries'),
      ('public', 'commission_final_delivery_files'),
      ('storage', 'objects')
    ) as expected(schema_name, table_name)
  loop
    v_relation := to_regclass(format('%I.%I', v_expected.schema_name, v_expected.table_name));
    v_rls_enabled := null;
    v_relkind := null;

    if v_relation is not null then
      select relation.relrowsecurity, relation.relkind
        into v_rls_enabled, v_relkind
      from pg_class as relation
      where relation.oid = v_relation;
    end if;

    v_checks := v_checks || jsonb_build_array(jsonb_build_object(
      'check_id', format('database.rls.%s.%s', v_expected.schema_name, v_expected.table_name),
      'category', 'Database & RLS',
      'title', format('RLS enabled: %s.%s', v_expected.schema_name, v_expected.table_name),
      'description', 'Checks whether Row Level Security is enabled for a table identified as sensitive or user-scoped by the repository access architecture.',
      'status', case
        when v_relation is null then 'NOT_CHECKED'
        when v_relkind not in ('r', 'p') then 'NOT_CHECKED'
        when v_rls_enabled is true then 'PASS'
        else 'FAIL'
      end,
      'severity', case
        when v_relation is null or v_relkind not in ('r', 'p') then 'INFO'
        when v_rls_enabled is true then 'INFO'
        else 'HIGH'
      end,
      'summary', case
        when v_relation is null then 'The expected relation is not present in the inspected database.'
        when v_relkind not in ('r', 'p') then 'The relation is not a table that this check can assess.'
        when v_rls_enabled is true then 'Row Level Security is enabled.'
        else 'Row Level Security is not enabled on this expected table.'
      end,
      'evidence_summary', case
        when v_relation is null then 'No catalog relation was found; this is not treated as a pass.'
        when v_relkind not in ('r', 'p') then 'Catalog relation kind is not a regular or partitioned table.'
        when v_rls_enabled is true then 'pg_class.relrowsecurity is true.'
        else 'pg_class.relrowsecurity is false.'
      end,
      'checked_at', v_checked_at,
      'source', 'pg_catalog.pg_class',
      'remediation_guidance', case
        when v_relation is not null and v_relkind in ('r', 'p') and v_rls_enabled is not true
          then 'Review the table''s intended access model and enable RLS with narrowly scoped policies if required.'
        else null
      end
    ));
  end loop;

  for v_expected in
    select expected.check_category,
           expected.table_name,
           expected.trigger_name,
           expected.function_signature,
           expected.trigger_type,
           expected.table_required
    from (values
      ('Authentication & Account Protection', 'profiles', 'artguard_account_write_guard', 'public.guard_account_write()', 27, true),
      ('Authentication & Account Protection', 'conversations', 'artguard_account_write_guard', 'public.guard_account_write()', 31, true),
      ('Authentication & Account Protection', 'conversation_participants', 'artguard_account_write_guard', 'public.guard_account_write()', 31, true),
      ('Authentication & Account Protection', 'messages', 'artguard_account_write_guard', 'public.guard_account_write()', 31, true),
      ('Authentication & Account Protection', 'commissions', 'artguard_account_write_guard', 'public.guard_account_write()', 31, true),
      ('Authentication & Account Protection', 'commission_payments', 'artguard_account_write_guard', 'public.guard_account_write()', 31, true),
      ('Authentication & Account Protection', 'commission_milestones', 'artguard_account_write_guard', 'public.guard_account_write()', 31, true),
      ('Authentication & Account Protection', 'commission_deliverables', 'artguard_account_write_guard', 'public.guard_account_write()', 31, true),
      ('Authentication & Account Protection', 'revision_requests', 'artguard_account_write_guard', 'public.guard_account_write()', 31, true),
      ('Authentication & Account Protection', 'commission_progress_updates', 'artguard_account_write_guard', 'public.guard_account_write()', 31, true),
      ('Authentication & Account Protection', 'commission_posts', 'artguard_account_write_guard', 'public.guard_account_write()', 31, true),
      ('Authentication & Account Protection', 'commission_post_applications', 'artguard_account_write_guard', 'public.guard_account_write()', 31, true),
      ('Authentication & Account Protection', 'artworks', 'artguard_account_write_guard', 'public.guard_account_write()', 31, true),
      ('Authentication & Account Protection', 'notifications', 'artguard_account_write_guard', 'public.guard_account_write()', 31, true),
      ('Authentication & Account Protection', 'artist_commission_services', 'artguard_account_write_guard', 'public.guard_account_write()', 31, true),
      ('Authentication & Account Protection', 'artist_reviews', 'artguard_account_write_guard', 'public.guard_account_write()', 31, false),
      ('Authentication & Account Protection', 'artwork_likes', 'artguard_account_write_guard', 'public.guard_account_write()', 31, false),
      ('Authentication & Account Protection', 'artwork_comments', 'artguard_account_write_guard', 'public.guard_account_write()', 31, false),
      ('Authentication & Account Protection', 'artwork_protection_settings', 'artguard_account_write_guard', 'public.guard_account_write()', 31, false),
      ('Authentication & Account Protection', 'commission_post_comments', 'artguard_account_write_guard', 'public.guard_account_write()', 31, false),
      ('Authentication & Account Protection', 'conversation_notification_preferences', 'artguard_account_write_guard', 'public.guard_account_write()', 31, false),
      ('Authentication & Account Protection', 'user_blocks', 'artguard_account_write_guard', 'public.guard_account_write()', 31, false),
      ('Authentication & Account Protection', 'profiles', 'profiles_ensure_account_lifecycle_row', 'public.ensure_account_lifecycle_row()', 5, true),
      ('Authentication & Account Protection', 'commissions', 'commissions_require_writable_participants', 'public.require_writable_commission_participants()', 7, true),
      ('Platform Staff Authorization', 'platform_staff_memberships', 'platform_staff_owner_membership_guard', 'public.guard_platform_owner_membership()', 31, true),
      ('Platform Staff Authorization', 'platform_staff_audit', 'platform_staff_audit_append_only', 'public.reject_platform_staff_audit_mutation()', 27, true),
      ('Platform Staff Authorization', 'profiles', 'profiles_guard_self_insert', 'public.guard_profile_self_insert()', 7, true)
    ) as expected(check_category, table_name, trigger_name, function_signature, trigger_type, table_required)
  loop
    v_relation := to_regclass(format('public.%I', v_expected.table_name));
    v_relkind := null;
    v_trigger_function_attachment_count := 0;
    v_trigger_contract_applicable := v_relation is not null or v_expected.table_required;

    if v_relation is not null then
      select relation.relkind
        into v_relkind
      from pg_class as relation
      where relation.oid = v_relation;

      select count(*)::integer
        into v_trigger_function_attachment_count
      from pg_trigger as trigger
      where trigger.tgrelid = v_relation
        and trigger.tgfoid = to_regprocedure(v_expected.function_signature);
    end if;

    select count(*)::integer as trigger_count,
           count(*) filter (where not trigger.tgisinternal)::integer as noninternal_count,
           count(*) filter (where trigger.tgenabled = 'O')::integer as origin_enabled_count,
           count(*) filter (where trigger.tgfoid = to_regprocedure(v_expected.function_signature))::integer as function_match_count,
           count(*) filter (where trigger.tgtype = v_expected.trigger_type)::integer as type_match_count,
           count(*) filter (
             where cardinality(trigger.tgattr) = 0
               and trigger.tgqual is null
           )::integer as column_and_when_match_count,
           count(*) filter (
             where trigger.tgnargs = 0
               and octet_length(trigger.tgargs) = 0
           )::integer as argument_match_count,
           count(*) filter (
             where trigger.tgconstraint = 0
               and trigger.tgconstrrelid = 0
               and not trigger.tgdeferrable
               and not trigger.tginitdeferred
           )::integer as constraint_match_count,
           count(*) filter (
             where trigger.tgparentid = 0
               and trigger.tgoldtable is null
               and trigger.tgnewtable is null
           )::integer as partition_and_transition_match_count,
           count(*) filter (
             where not trigger.tgisinternal
               and trigger.tgenabled = 'O'
               and trigger.tgfoid = to_regprocedure(v_expected.function_signature)
               and trigger.tgtype = v_expected.trigger_type
               and cardinality(trigger.tgattr) = 0
               and trigger.tgqual is null
               and trigger.tgnargs = 0
               and octet_length(trigger.tgargs) = 0
               and trigger.tgconstraint = 0
               and trigger.tgconstrrelid = 0
               and not trigger.tgdeferrable
               and not trigger.tginitdeferred
               and trigger.tgparentid = 0
               and trigger.tgoldtable is null
               and trigger.tgnewtable is null
           )::integer as full_contract_match_count,
           coalesce(jsonb_agg(jsonb_build_object(
             'trigger_name', trigger.tgname,
             'function', format(
               '%I.%I(%s)',
               function_namespace.nspname,
               trigger_function.proname,
               pg_get_function_identity_arguments(trigger_function.oid)
             ),
             'internal', trigger.tgisinternal,
             'enabled_mode', trigger.tgenabled,
             'tgtype', trigger.tgtype,
             'timing', case
               when (trigger.tgtype & 64) = 64 then 'INSTEAD OF'
               when (trigger.tgtype & 2) = 2 then 'BEFORE'
               else 'AFTER'
             end,
             'row_level', (trigger.tgtype & 1) = 1,
             'events', jsonb_build_array(
               jsonb_build_object('insert', (trigger.tgtype & 4) = 4),
               jsonb_build_object('delete', (trigger.tgtype & 8) = 8),
               jsonb_build_object('update', (trigger.tgtype & 16) = 16),
               jsonb_build_object('truncate', (trigger.tgtype & 32) = 32)
             ),
             'update_columns', (
               select coalesce(array_agg(attribute.attname::text order by attribute.attnum), array[]::text[])
               from pg_attribute as attribute
               where attribute.attrelid = trigger.tgrelid
                 and attribute.attnum = any(trigger.tgattr)
             ),
             'has_when_clause', trigger.tgqual is not null,
             'argument_count', trigger.tgnargs,
             'argument_bytes', octet_length(trigger.tgargs),
             'constraint_oid', trigger.tgconstraint,
             'constraint_relation_oid', trigger.tgconstrrelid,
             'deferrable', trigger.tgdeferrable,
             'initially_deferred', trigger.tginitdeferred,
             'parent_trigger_oid', trigger.tgparentid,
             'old_transition_table', trigger.tgoldtable,
             'new_transition_table', trigger.tgnewtable
           ) order by trigger.oid), '[]'::jsonb) as actual_triggers
      into v_trigger_check
      from pg_trigger as trigger
      join pg_proc as trigger_function on trigger_function.oid = trigger.tgfoid
      join pg_namespace as function_namespace on function_namespace.oid = trigger_function.pronamespace
      where trigger.tgrelid = v_relation
        and trigger.tgname = v_expected.trigger_name;

    v_trigger_count := v_trigger_check.trigger_count;
    v_trigger_contract_match_count := v_trigger_check.full_contract_match_count;

    v_checks := v_checks || jsonb_build_array(jsonb_build_object(
      'check_id', format('database.trigger_contract.%s.%s', v_expected.table_name, v_expected.trigger_name),
      'category', v_expected.check_category,
      'title', format('Reviewed trigger contract: %s on %s', v_expected.trigger_name, v_expected.table_name),
      'description', 'Verifies the source-migration trigger wiring and every relevant pg_trigger property. PASS means catalog configuration matches the reviewed CREATE TRIGGER contract; it does not prove trigger-function behavior.',
      'status', case
        when not v_trigger_contract_applicable then 'NOT_CHECKED'
        when v_relation is null or v_relkind is distinct from 'r' then 'FAIL'
        when v_trigger_count = 1
          and v_trigger_function_attachment_count = 1
          and v_trigger_contract_match_count = 1 then 'PASS'
        else 'FAIL'
      end,
      'severity', case
        when not v_trigger_contract_applicable then 'INFO'
        when v_relation is not null
          and v_relkind = 'r'
          and v_trigger_count = 1
          and v_trigger_function_attachment_count = 1
          and v_trigger_contract_match_count = 1 then 'INFO'
        else 'HIGH'
      end,
      'summary', case
        when v_relation is null and not v_expected.table_required then 'The source migration only attaches this trigger when the optional table exists; this trigger contract is not applicable.'
        when v_relation is null then 'The required trigger table is missing.'
        when v_relkind is distinct from 'r' then 'The required relation is not the regular table defined by the source migration.'
        when v_trigger_count = 0 then 'The required trigger is missing.'
        when v_trigger_count > 1 then 'Multiple triggers use the required trigger name.'
        when v_trigger_function_attachment_count <> 1 then 'The reviewed trigger function has a missing or unexpected additional attachment on this table.'
        when v_trigger_contract_match_count = 0 then 'The trigger differs from the reviewed function, enabled mode, timing, level, event, column, WHEN, argument, constraint, partition, or transition-table contract.'
        else 'The enabled trigger matches the reviewed migration contract.'
      end,
      'evidence_summary', format(
        'table=public.%s; table_required=%s; trigger=%s; expected_function=%s; expected_enabled_mode=O; expected_tgtype=%s; trigger_count=%s; same_function_attachment_count=%s; properties={noninternal:%s,enabled_O:%s,function:%s,tgtype:%s,no_update_of_or_when:%s,no_args:%s,nonconstraint:%s,no_partition_or_transition:%s}; actual=%s.',
        v_expected.table_name,
        v_expected.table_required,
        v_expected.trigger_name,
        v_expected.function_signature,
        v_expected.trigger_type,
        v_trigger_count,
        v_trigger_function_attachment_count,
        v_trigger_check.noninternal_count,
        v_trigger_check.origin_enabled_count,
        v_trigger_check.function_match_count,
        v_trigger_check.type_match_count,
        v_trigger_check.column_and_when_match_count,
        v_trigger_check.argument_match_count,
        v_trigger_check.constraint_match_count,
        v_trigger_check.partition_and_transition_match_count,
        v_trigger_check.actual_triggers
      ),
      'property_results', jsonb_build_array(
        jsonb_build_object('property', 'Target relation', 'status', case when not v_trigger_contract_applicable then 'NOT_CHECKED' when v_relkind = 'r' then 'PASS' else 'FAIL' end, 'expected', format('public.%s regular table', v_expected.table_name), 'actual', v_relkind),
        jsonb_build_object('property', 'Unique trigger name', 'status', case when not v_trigger_contract_applicable then 'NOT_CHECKED' when v_trigger_count = 1 then 'PASS' else 'FAIL' end, 'expected', 1, 'actual', v_trigger_count),
        jsonb_build_object('property', 'Non-internal trigger', 'status', case when not v_trigger_contract_applicable then 'NOT_CHECKED' when v_trigger_check.noninternal_count = 1 then 'PASS' else 'FAIL' end, 'expected', true, 'actual_count', v_trigger_check.noninternal_count),
        jsonb_build_object('property', 'Trigger function identity', 'status', case when not v_trigger_contract_applicable then 'NOT_CHECKED' when v_trigger_check.function_match_count = 1 then 'PASS' else 'FAIL' end, 'expected', v_expected.function_signature, 'actual_match_count', v_trigger_check.function_match_count),
        jsonb_build_object('property', 'Enabled mode', 'status', case when not v_trigger_contract_applicable then 'NOT_CHECKED' when v_trigger_check.origin_enabled_count = 1 then 'PASS' else 'FAIL' end, 'expected', 'O', 'actual_match_count', v_trigger_check.origin_enabled_count),
        jsonb_build_object('property', 'Timing, level, and event coverage', 'status', case when not v_trigger_contract_applicable then 'NOT_CHECKED' when v_trigger_check.type_match_count = 1 then 'PASS' else 'FAIL' end, 'expected_tgtype', v_expected.trigger_type, 'actual_match_count', v_trigger_check.type_match_count),
        jsonb_build_object('property', 'UPDATE OF and WHEN restrictions', 'status', case when not v_trigger_contract_applicable then 'NOT_CHECKED' when v_trigger_check.column_and_when_match_count = 1 then 'PASS' else 'FAIL' end, 'expected_update_columns', jsonb_build_array(), 'expected_when_clause', null, 'actual_match_count', v_trigger_check.column_and_when_match_count),
        jsonb_build_object('property', 'Trigger arguments', 'status', case when not v_trigger_contract_applicable then 'NOT_CHECKED' when v_trigger_check.argument_match_count = 1 then 'PASS' else 'FAIL' end, 'expected_count', 0, 'expected_bytes', 0, 'actual_match_count', v_trigger_check.argument_match_count),
        jsonb_build_object('property', 'Constraint/deferred properties', 'status', case when not v_trigger_contract_applicable then 'NOT_CHECKED' when v_trigger_check.constraint_match_count = 1 then 'PASS' else 'FAIL' end, 'expected_constraint', false, 'expected_deferrable', false, 'expected_initially_deferred', false, 'actual_match_count', v_trigger_check.constraint_match_count),
        jsonb_build_object('property', 'Partition/transition-table properties', 'status', case when not v_trigger_contract_applicable then 'NOT_CHECKED' when v_trigger_check.partition_and_transition_match_count = 1 then 'PASS' else 'FAIL' end, 'expected_parent_trigger_oid', 0, 'expected_transition_tables', null, 'actual_match_count', v_trigger_check.partition_and_transition_match_count)
      ),
      'checked_at', v_checked_at,
      'source', 'pg_catalog.pg_class, pg_catalog.pg_trigger, and source CREATE TRIGGER contracts',
      'remediation_guidance', case
        when not v_trigger_contract_applicable then null
        when v_relation is null
          or v_relkind is distinct from 'r'
          or v_trigger_count <> 1
          or v_trigger_function_attachment_count <> 1
          or v_trigger_contract_match_count <> 1
          then 'Restore the reviewed trigger contract from its source migration after verifying the table and trigger function.'
        else null
      end
    ));
  end loop;

  with expected(signature, owner_name, security_definer, search_path, public_execute, anon_execute, authenticated_execute, service_role_execute) as (
    values
      ('public.ensure_account_lifecycle_row()', null::text, true, 'pg_catalog, public, pg_temp', false, false, false, null::boolean),
      ('public.guard_account_write()', null::text, true, 'pg_catalog, public, pg_temp', false, false, false, null::boolean),
      ('public.require_writable_commission_participants()', null::text, true, 'pg_catalog, public, pg_temp', false, false, false, null::boolean),
      ('public.guard_platform_owner_membership()', 'postgres', false, 'pg_catalog, public, pg_temp', false, false, false, false),
      ('public.reject_platform_staff_audit_mutation()', 'postgres', false, 'pg_catalog, public, pg_temp', false, false, false, false),
      ('public.guard_profile_self_insert()', 'postgres', false, 'pg_catalog, public, auth, pg_temp', false, false, false, false)
  ),
  routines as (
    select procedure.*,
           namespace.nspname,
           language.lanname,
           format(
             '%I.%I(%s)',
             namespace.nspname,
             procedure.proname,
             pg_get_function_identity_arguments(procedure.oid)
           ) as signature,
           (
             select split_part(setting, '=', 2)
             from unnest(procedure.proconfig) as config(setting)
             where setting like 'search_path=%'
             limit 1
           ) as search_path,
           expected.owner_name as expected_owner,
           expected.security_definer as expected_security_definer,
           expected.search_path as expected_search_path,
           expected.public_execute as expected_public_execute,
           expected.anon_execute as expected_anon_execute,
           expected.authenticated_execute as expected_authenticated_execute,
           expected.service_role_execute as expected_service_role_execute
    from pg_proc as procedure
    join pg_namespace as namespace on namespace.oid = procedure.pronamespace
    join pg_language as language on language.oid = procedure.prolang
    left join expected on procedure.oid = to_regprocedure(expected.signature)
    where namespace.nspname = 'public'
      and procedure.prorettype = 'trigger'::regtype
  )
  select count(*)::integer,
         count(*) filter (where routine.expected_security_definer is null)::integer,
         coalesce(jsonb_agg(jsonb_build_object(
           'signature', routine.signature,
           'routine_type', 'TRIGGER FUNCTION (trigger-invoked; not a PostgREST RPC endpoint)',
           'owner', pg_get_userbyid(routine.proowner),
           'language', routine.lanname,
           'security_definer', routine.prosecdef,
           'volatility', case routine.provolatile
             when 'i' then 'IMMUTABLE'
             when 's' then 'STABLE'
             else 'VOLATILE'
           end,
           'search_path', routine.search_path,
           'execute', jsonb_build_object(
             'PUBLIC', exists (
               select 1
               from aclexplode(coalesce(routine.proacl, acldefault('f', routine.proowner))) as privilege
               where privilege.grantee = 0
                 and privilege.privilege_type = 'EXECUTE'
             ),
             'anon', has_function_privilege('anon', routine.oid, 'EXECUTE'),
             'authenticated', has_function_privilege('authenticated', routine.oid, 'EXECUTE'),
             'service_role', has_function_privilege('service_role', routine.oid, 'EXECUTE')
           ),
           'reviewed_catalog_contract', routine.expected_security_definer is not null,
           'catalog_contract_status', case
             when routine.expected_security_definer is null then 'NOT_CHECKED'
             when (routine.expected_owner is not null and pg_get_userbyid(routine.proowner) is distinct from routine.expected_owner)
               or routine.prosecdef is distinct from routine.expected_security_definer
               or routine.search_path is distinct from routine.expected_search_path
               or (
                 routine.expected_public_execute is not null
                 and exists (
                   select 1
                   from aclexplode(coalesce(routine.proacl, acldefault('f', routine.proowner))) as privilege
                   where privilege.grantee = 0
                     and privilege.privilege_type = 'EXECUTE'
                 ) is distinct from routine.expected_public_execute
               )
               or (routine.expected_anon_execute is not null and has_function_privilege('anon', routine.oid, 'EXECUTE') is distinct from routine.expected_anon_execute)
               or (routine.expected_authenticated_execute is not null and has_function_privilege('authenticated', routine.oid, 'EXECUTE') is distinct from routine.expected_authenticated_execute)
               or (routine.expected_service_role_execute is not null and has_function_privilege('service_role', routine.oid, 'EXECUTE') is distinct from routine.expected_service_role_execute)
               then 'FAIL'
             when routine.expected_owner is null
               or routine.expected_public_execute is null
               or routine.expected_anon_execute is null
               or routine.expected_authenticated_execute is null
               or routine.expected_service_role_execute is null
               then 'NOT_CHECKED'
             else 'PASS'
           end,
           'properties', jsonb_build_array(
             jsonb_build_object('property', 'owner', 'status', case when routine.expected_owner is null then 'NOT_CHECKED' when pg_get_userbyid(routine.proowner) = routine.expected_owner then 'PASS' else 'FAIL' end, 'expected', routine.expected_owner, 'actual', pg_get_userbyid(routine.proowner)),
             jsonb_build_object('property', 'SECURITY DEFINER', 'status', case when routine.expected_security_definer is null then 'NOT_CHECKED' when routine.prosecdef = routine.expected_security_definer then 'PASS' else 'FAIL' end, 'expected', routine.expected_security_definer, 'actual', routine.prosecdef),
             jsonb_build_object('property', 'search_path', 'status', case when routine.expected_security_definer is null then 'NOT_CHECKED' when routine.search_path = routine.expected_search_path then 'PASS' else 'FAIL' end, 'expected', routine.expected_search_path, 'actual', routine.search_path),
             jsonb_build_object('property', 'PUBLIC EXECUTE', 'status', case when routine.expected_public_execute is null then 'NOT_CHECKED' when exists (select 1 from aclexplode(coalesce(routine.proacl, acldefault('f', routine.proowner))) as privilege where privilege.grantee = 0 and privilege.privilege_type = 'EXECUTE') = routine.expected_public_execute then 'PASS' else 'FAIL' end, 'expected', routine.expected_public_execute, 'actual', exists (select 1 from aclexplode(coalesce(routine.proacl, acldefault('f', routine.proowner))) as privilege where privilege.grantee = 0 and privilege.privilege_type = 'EXECUTE')),
             jsonb_build_object('property', 'anon EXECUTE', 'status', case when routine.expected_anon_execute is null then 'NOT_CHECKED' when has_function_privilege('anon', routine.oid, 'EXECUTE') = routine.expected_anon_execute then 'PASS' else 'FAIL' end, 'expected', routine.expected_anon_execute, 'actual', has_function_privilege('anon', routine.oid, 'EXECUTE')),
             jsonb_build_object('property', 'authenticated EXECUTE', 'status', case when routine.expected_authenticated_execute is null then 'NOT_CHECKED' when has_function_privilege('authenticated', routine.oid, 'EXECUTE') = routine.expected_authenticated_execute then 'PASS' else 'FAIL' end, 'expected', routine.expected_authenticated_execute, 'actual', has_function_privilege('authenticated', routine.oid, 'EXECUTE')),
             jsonb_build_object('property', 'service_role EXECUTE', 'status', case when routine.expected_service_role_execute is null then 'NOT_CHECKED' when has_function_privilege('service_role', routine.oid, 'EXECUTE') = routine.expected_service_role_execute then 'PASS' else 'FAIL' end, 'expected', routine.expected_service_role_execute, 'actual', has_function_privilege('service_role', routine.oid, 'EXECUTE'))
           ),
           'attachments', coalesce((
             select jsonb_agg(jsonb_build_object(
               'table', format('%I.%I', table_namespace.nspname, relation.relname),
               'trigger_name', trigger.tgname,
               'internal', trigger.tgisinternal,
               'enabled_mode', trigger.tgenabled,
               'tgtype', trigger.tgtype
             ) order by table_namespace.nspname, relation.relname, trigger.tgname)
             from pg_trigger as trigger
             join pg_class as relation on relation.oid = trigger.tgrelid
             join pg_namespace as table_namespace on table_namespace.oid = relation.relnamespace
             where trigger.tgfoid = routine.oid
           ), '[]'::jsonb)
         ) order by routine.signature), '[]'::jsonb)
    into v_trigger_function_count,
         v_unclassified_trigger_function_count,
         v_trigger_function_inventory
  from routines as routine;

  v_checks := v_checks || jsonb_build_array(jsonb_build_object(
    'check_id', 'database.trigger_function_inventory',
    'category', 'Authentication & Account Protection',
    'title', 'Public trigger-function inventory and catalog configuration',
    'description', 'Inventories every public trigger-returning function, its catalog security configuration, effective EXECUTE privileges, and all trigger attachments. EXECUTE ACLs are recorded for completeness but do not authorize or prevent PostgreSQL trigger invocation.',
    'status', 'NOT_CHECKED',
    'severity', 'INFO',
    'summary', format(
      'Catalog inventory includes %s trigger function(s), of which %s lack a source-derived catalog contract. Function-body behavior and complete dependency safety require manual review.',
      v_trigger_function_count,
      v_unclassified_trigger_function_count
    ),
    'evidence_summary', format(
      'All public routines returning trigger are inventoried, including unattached functions. Reviewed catalog contracts are compared where repository migrations establish them. SECURITY DEFINER trigger function behavior remains NOT_CHECKED. inventory=%s',
      v_trigger_function_inventory
    ),
    'property_results', jsonb_build_array(
      jsonb_build_object('property', 'Trigger function catalog inventory', 'status', 'PASS', 'actual_count', v_trigger_function_count),
      jsonb_build_object('property', 'Unclassified trigger functions', 'status', case when v_unclassified_trigger_function_count = 0 then 'PASS' else 'NOT_CHECKED' end, 'actual_count', v_unclassified_trigger_function_count),
      jsonb_build_object('property', 'Trigger function behavior and dependency safety', 'status', 'NOT_CHECKED', 'expected', 'Reviewed versioned definition or behavior tests')
    ),
    'checked_at', v_checked_at,
    'source', 'pg_catalog.pg_proc, pg_catalog.pg_trigger, repository trigger-function definitions',
    'remediation_guidance', case
      when v_unclassified_trigger_function_count > 0 then 'Review each trigger function without a source-derived catalog contract, including its body, dependencies, owner, search_path, and attachments. Do not treat EXECUTE ACLs as trigger-invocation controls.'
      else 'Review trigger-function behavior and dependencies separately; the catalog inventory does not prove control-flow safety.'
    end
  ));

  for v_expected in
    select expected.schema_name,
           expected.table_name,
           expected.policy_name,
           expected.expected_expression
    from (values
      (
        'public',
        'account_deletion_requests',
        'users can read their own account deletion requests',
        'user_id=auth.uid()'
      ),
      (
        'public',
        'content_reports',
        'reporters can read their own report status',
        'reporter_id=(selectauth.uid()asuid)'
      )
    ) as expected(schema_name, table_name, policy_name, expected_expression)
  loop
    v_relation := to_regclass(format('%I.%I', v_expected.schema_name, v_expected.table_name));
    v_policy_found := false;
    v_extra_policy_count := 0;

    if v_relation is not null and v_auth_role_oid is not null and v_anon_role_oid is not null then
      select exists (
        select 1
        from pg_policy as policy
        where policy.polrelid = v_relation
          and policy.polname = v_expected.policy_name
          and policy.polcmd = 'r'
          and policy.polpermissive
          and policy.polroles = array[v_auth_role_oid]::oid[]
          and regexp_replace(
            regexp_replace(
              lower(coalesce(pg_get_expr(policy.polqual, policy.polrelid), '')),
              '^\((.*)\)$',
              '\1'
            ),
            '\s+',
            '',
            'g'
          ) = v_expected.expected_expression
      )
      into v_policy_found;

      select count(*)::integer
        into v_extra_policy_count
      from pg_policy as policy
      where policy.polrelid = v_relation
        and policy.polcmd in ('r', '*')
        and policy.polpermissive
        and policy.polroles && array[v_auth_role_oid, v_anon_role_oid, 0::oid]::oid[]
        and not (
          policy.polname = v_expected.policy_name
          and policy.polcmd = 'r'
          and policy.polroles = array[v_auth_role_oid]::oid[]
          and regexp_replace(
            regexp_replace(
              lower(coalesce(pg_get_expr(policy.polqual, policy.polrelid), '')),
              '^\((.*)\)$',
              '\1'
            ),
            '\s+',
            '',
            'g'
          ) = v_expected.expected_expression
        );
    end if;

    v_checks := v_checks || jsonb_build_array(jsonb_build_object(
      'check_id', format('database.policy.%s', v_expected.table_name),
      'category', 'Database & RLS',
      'title', format('Own-row read policy: %s', v_expected.table_name),
      'description', 'Verifies the documented authenticated own-row SELECT policy and detects additional permissive SELECT/ALL policies for application roles.',
      'status', case
        when v_relation is null or v_auth_role_oid is null or v_anon_role_oid is null then 'NOT_CHECKED'
        when v_policy_found and v_extra_policy_count = 0 then 'PASS'
        else 'FAIL'
      end,
      'severity', case
        when v_relation is null or v_auth_role_oid is null or v_anon_role_oid is null then 'INFO'
        when v_policy_found and v_extra_policy_count = 0 then 'INFO'
        else 'HIGH'
      end,
      'summary', case
        when v_relation is null then 'The table is not present; its row policy could not be checked.'
        when v_auth_role_oid is null or v_anon_role_oid is null then 'The expected Supabase database roles are unavailable.'
        when v_policy_found and v_extra_policy_count = 0 then 'The expected own-row policy is present with no additional permissive read policy for application roles.'
        else 'The expected own-row policy is missing, differs from its reviewed expression, or is broadened by another permissive policy.'
      end,
      'evidence_summary', case
        when v_relation is null or v_auth_role_oid is null or v_anon_role_oid is null then 'Catalog metadata required for this check is unavailable.'
        else format('Expected policy present: %s; additional applicable permissive policies: %s.', v_policy_found, v_extra_policy_count)
      end,
      'checked_at', v_checked_at,
      'source', 'pg_catalog.pg_policy and pg_get_expr',
      'remediation_guidance', case
        when v_relation is not null and (not v_policy_found or v_extra_policy_count > 0)
          then 'Compare the live policies with the reviewed migration and remove or narrow any unintended permissive policy.'
        else null
      end
    ));
  end loop;

  v_relation := to_regclass('public.profiles');
  v_policy_found := false;
  if v_relation is not null and v_auth_role_oid is not null then
    select exists (
      select 1
      from pg_policy as policy
      where policy.polrelid = v_relation
        and policy.polname = 'authenticated users can read profiles'
        and policy.polcmd = 'r'
        and policy.polpermissive
        and policy.polroles = array[v_auth_role_oid]::oid[]
        and regexp_replace(
          regexp_replace(
            lower(coalesce(pg_get_expr(policy.polqual, policy.polrelid), '')),
            '^\((.*)\)$',
            '\1'
          ),
          '\s+',
          '',
          'g'
        ) = 'true'
    )
    into v_policy_found;
  end if;
  v_policy_anon_count := 0;
  if v_relation is not null and v_anon_role_oid is not null then
    select count(*)::integer
      into v_policy_anon_count
    from pg_policy as policy
    where policy.polrelid = v_relation
      and policy.polcmd in ('r', '*')
      and policy.polpermissive
      and (0::oid = any(policy.polroles) or v_anon_role_oid = any(policy.polroles));
  end if;
  v_checks := v_checks || jsonb_build_array(jsonb_build_object(
    'check_id', 'database.policy.profiles_authenticated_public_read',
    'category', 'Database & RLS',
    'title', 'Intentional authenticated profile reads',
    'description', 'Recognizes the repository policy that makes public profile fields readable to signed-in users; this is not treated as an exposure finding.',
    'status', case
      when v_relation is null or v_auth_role_oid is null or v_anon_role_oid is null or not v_policy_found then 'NOT_CHECKED'
      when v_policy_anon_count > 0 then 'WARNING'
      else 'PASS'
    end,
    'severity', case when v_policy_anon_count > 0 then 'MEDIUM' else 'INFO' end,
    'summary', case
      when v_relation is null or v_auth_role_oid is null then 'Profile policy metadata is unavailable.'
      when v_policy_anon_count > 0 then format('%s permissive profile read policy/policies target anon or PUBLIC.', v_policy_anon_count)
      when v_policy_found then 'The intended authenticated profile-read policy is present.'
      else 'The documented profile-read policy was not found; this check does not infer a vulnerability from its absence.'
    end,
    'evidence_summary', case
      when v_relation is null or v_auth_role_oid is null or v_anon_role_oid is null then 'No profile policy evidence was available.'
      when v_policy_anon_count > 0 then format('%s permissive SELECT/ALL policy/policies target anon or PUBLIC.', v_policy_anon_count)
      when v_policy_found then 'The policy targets authenticated and uses a true predicate, as documented for signed-in public profiles.'
      else 'The expected policy name, role, or predicate differs from the repository contract.'
    end,
    'checked_at', v_checked_at,
    'source', 'pg_catalog.pg_policy and repository profile-access contract',
    'remediation_guidance', case
      when v_policy_anon_count > 0 then 'Review profile policies and preserve authenticated profile visibility without unintended anonymous access.'
      when not v_policy_found then 'Review the profile-read contract and update this check only after confirming the intended visibility.'
      else null
    end
  ));

  for v_expected in
    select expected.schema_name, expected.table_name
    from (values
      ('public', 'platform_staff_memberships'),
      ('public', 'platform_staff_audit')
    ) as expected(schema_name, table_name)
  loop
    v_relation := to_regclass(format('%I.%I', v_expected.schema_name, v_expected.table_name));
    v_privilege_issue := false;

    if v_relation is not null then
      foreach v_role_name in array array['anon', 'authenticated', 'service_role']
      loop
        foreach v_privilege_name in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']
        loop
          if has_table_privilege(v_role_name, v_relation, v_privilege_name) then
            v_privilege_issue := true;
          end if;
        end loop;

        foreach v_privilege_name in array array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']
        loop
          if exists (
            select 1
            from pg_attribute as attribute
            where attribute.attrelid = v_relation
              and attribute.attnum > 0
              and not attribute.attisdropped
              and has_column_privilege(
                v_role_name,
                v_relation,
                attribute.attname,
                v_privilege_name
              )
          ) then
            v_privilege_issue := true;
          end if;
        end loop;
      end loop;
    end if;

    v_checks := v_checks || jsonb_build_array(jsonb_build_object(
      'check_id', format('database.staff_direct_access.%s', v_expected.table_name),
      'category', 'Platform Staff Authorization',
      'title', format('No direct application-role access: %s', v_expected.table_name),
      'description', 'Checks effective table-level and column-level privileges for anon, authenticated, and service_role across all supported operations.',
      'status', case
        when v_relation is null then 'NOT_CHECKED'
        when v_privilege_issue then 'FAIL'
        else 'PASS'
      end,
      'severity', case when v_relation is not null and v_privilege_issue then 'CRITICAL' else 'INFO' end,
      'summary', case
        when v_relation is null then 'The protected staff table is missing from the inspected database.'
        when v_privilege_issue then 'An application role has a direct privilege on a protected staff table.'
        else 'No direct table privileges were found for anon, authenticated, or service_role.'
      end,
      'evidence_summary', case
        when v_relation is null then 'The staff table privilege state could not be inspected.'
        when v_privilege_issue then 'At least one effective table-level or column-level privilege is present.'
        else 'Effective privileges were checked for all three Supabase application roles.'
      end,
      'checked_at', v_checked_at,
      'source', 'pg_catalog privileges via has_table_privilege and has_column_privilege',
      'remediation_guidance', case when v_privilege_issue then 'Revoke direct privileges and retain access only through reviewed Owner-checked RPCs.' else null end
    ));
  end loop;

  for v_expected in
    select expected.table_name
    from (values
      ('account_lifecycle'),
      ('account_deletion_requests'),
      ('account_deletion_request_reviews'),
      ('commission_payments'),
      ('commission_demo_payment_config'),
      ('commission_final_deliveries'),
      ('commission_final_delivery_files'),
      ('content_reports'),
      ('content_report_reviews'),
      ('profile_private_details')
    ) as expected(table_name)
  loop
    v_relation := to_regclass(format('public.%I', v_expected.table_name));
    v_privilege_issue := false;

    if v_relation is not null then
      foreach v_privilege_name in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']
      loop
        if has_table_privilege('anon', v_relation, v_privilege_name) then
          v_privilege_issue := true;
        end if;
      end loop;

      foreach v_privilege_name in array array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']
      loop
        if exists (
          select 1
          from pg_attribute as attribute
          where attribute.attrelid = v_relation
            and attribute.attnum > 0
            and not attribute.attisdropped
            and has_column_privilege('anon', v_relation, attribute.attname, v_privilege_name)
        ) then
          v_privilege_issue := true;
        end if;
      end loop;
    end if;

    v_checks := v_checks || jsonb_build_array(jsonb_build_object(
      'check_id', format('database.anon_sensitive_access.%s', v_expected.table_name),
      'category', 'Database & RLS',
      'title', format('No anonymous access: %s', v_expected.table_name),
      'description', 'Checks every supported effective anonymous table-level and column-level privilege on tables whose migrations explicitly deny anon access.',
      'status', case
        when v_relation is null then 'NOT_CHECKED'
        when v_privilege_issue then 'FAIL'
        else 'PASS'
      end,
      'severity', case when v_relation is not null and v_privilege_issue then 'CRITICAL' else 'INFO' end,
      'summary', case
        when v_relation is null then 'The sensitive table is not present; its anonymous privileges could not be checked.'
        when v_privilege_issue then 'The anon role has an effective table-level or column-level privilege on this sensitive table.'
        else 'No effective anonymous table or column privileges were found.'
      end,
      'evidence_summary', case
        when v_relation is null then 'Table-level and column-level grants were not available.'
        when v_privilege_issue then 'Effective anon privileges include direct grants and privileges inherited from PUBLIC; all supported table and column privileges were checked.'
        else 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, and supported column privileges were checked without reading table contents.'
      end,
      'checked_at', v_checked_at,
      'source', 'pg_catalog privileges via has_table_privilege and has_column_privilege',
      'remediation_guidance', case when v_privilege_issue then 'Revoke anonymous access and review RLS and RPC-mediated access separately.' else null end
    ));
  end loop;

  v_relation := to_regclass('public.account_deletion_requests');
  if v_relation is null then
    v_checks := v_checks || jsonb_build_array(jsonb_build_object(
      'check_id', 'database.columns.account_deletion_requests',
      'category', 'Database & RLS',
      'title', 'Account deletion column grants',
      'description', 'Verifies intentional status-only authenticated column grants while keeping direct row identity private.',
      'status', 'NOT_CHECKED',
      'severity', 'INFO',
      'summary', 'The account deletion table is unavailable.',
      'evidence_summary', 'No column grant metadata was available.',
      'checked_at', v_checked_at,
      'source', 'pg_catalog column privileges',
      'remediation_guidance', null
    ));
  else
    select count(*) = 6
      into v_expected_columns_present
    from pg_attribute as attribute
    where attribute.attrelid = v_relation
      and attribute.attnum > 0
      and not attribute.attisdropped
      and attribute.attname in ('id', 'user_id', 'status', 'requested_at', 'reviewed_at', 'completed_at');
    v_privilege_issue := not v_expected_columns_present;
    if v_expected_columns_present then
      v_privilege_issue := has_table_privilege('authenticated', v_relation, 'SELECT')
        or has_column_privilege('authenticated', 'public.account_deletion_requests', 'id', 'SELECT')
        or has_column_privilege('authenticated', 'public.account_deletion_requests', 'user_id', 'SELECT')
        or not has_column_privilege('authenticated', 'public.account_deletion_requests', 'status', 'SELECT')
        or not has_column_privilege('authenticated', 'public.account_deletion_requests', 'requested_at', 'SELECT')
        or not has_column_privilege('authenticated', 'public.account_deletion_requests', 'reviewed_at', 'SELECT')
        or not has_column_privilege('authenticated', 'public.account_deletion_requests', 'completed_at', 'SELECT');
    end if;

    v_checks := v_checks || jsonb_build_array(jsonb_build_object(
      'check_id', 'database.columns.account_deletion_requests',
      'category', 'Database & RLS',
      'title', 'Account deletion column grants',
      'description', 'Verifies intentional status-only authenticated column grants while keeping direct row identity private.',
      'status', case when v_privilege_issue then 'FAIL' else 'PASS' end,
      'severity', case when v_privilege_issue then 'HIGH' else 'INFO' end,
      'summary', case
        when not v_expected_columns_present then 'The account deletion table does not match the reviewed column contract.'
        when v_privilege_issue then 'Account deletion column grants differ from the documented restricted contract.'
        else 'Authenticated users retain only the intended status/timestamp columns; RLS scopes reads to their own request.'
      end,
      'evidence_summary', 'Checked the expected columns, table-level SELECT, and id, user_id, status, requested_at, reviewed_at, and completed_at column privileges.',
      'checked_at', v_checked_at,
      'source', 'pg_catalog privileges and account-lifecycle migrations',
      'remediation_guidance', case when v_privilege_issue then 'Restore the reviewed column-level grants and own-request policy; do not grant full-table SELECT.' else null end
    ));
  end if;

  v_relation := to_regclass('public.content_reports');
  if v_relation is null then
    v_checks := v_checks || jsonb_build_array(jsonb_build_object(
      'check_id', 'database.columns.content_reports',
      'category', 'Database & RLS',
      'title', 'Content report column grants',
      'description', 'Verifies that authenticated reporters can read only the intentionally exposed report status fields.',
      'status', 'NOT_CHECKED',
      'severity', 'INFO',
      'summary', 'The content reports table is unavailable.',
      'evidence_summary', 'No column grant metadata was available.',
      'checked_at', v_checked_at,
      'source', 'pg_catalog column privileges',
      'remediation_guidance', null
    ));
  else
    select count(*) = 11
      into v_expected_columns_present
    from pg_attribute as attribute
    where attribute.attrelid = v_relation
      and attribute.attnum > 0
      and not attribute.attisdropped
      and attribute.attname in (
        'id', 'target_type', 'category', 'status', 'created_at', 'updated_at',
        'reporter_id', 'target_id', 'target_owner_id', 'target_label', 'details'
      );
    v_privilege_issue := not v_expected_columns_present;
    if v_expected_columns_present then
      v_privilege_issue := has_table_privilege('authenticated', v_relation, 'SELECT')
        or has_column_privilege('authenticated', 'public.content_reports', 'reporter_id', 'SELECT')
        or has_column_privilege('authenticated', 'public.content_reports', 'target_id', 'SELECT')
        or has_column_privilege('authenticated', 'public.content_reports', 'target_owner_id', 'SELECT')
        or has_column_privilege('authenticated', 'public.content_reports', 'target_label', 'SELECT')
        or has_column_privilege('authenticated', 'public.content_reports', 'details', 'SELECT')
        or not has_column_privilege('authenticated', 'public.content_reports', 'id', 'SELECT')
        or not has_column_privilege('authenticated', 'public.content_reports', 'target_type', 'SELECT')
        or not has_column_privilege('authenticated', 'public.content_reports', 'category', 'SELECT')
        or not has_column_privilege('authenticated', 'public.content_reports', 'status', 'SELECT')
        or not has_column_privilege('authenticated', 'public.content_reports', 'created_at', 'SELECT')
        or not has_column_privilege('authenticated', 'public.content_reports', 'updated_at', 'SELECT');
    end if;

    v_checks := v_checks || jsonb_build_array(jsonb_build_object(
      'check_id', 'database.columns.content_reports',
      'category', 'Database & RLS',
      'title', 'Content report column grants',
      'description', 'Verifies that authenticated reporters can read only the intentionally exposed report status fields.',
      'status', case when v_privilege_issue then 'FAIL' else 'PASS' end,
      'severity', case when v_privilege_issue then 'HIGH' else 'INFO' end,
      'summary', case
        when not v_expected_columns_present then 'The content report table does not match the reviewed column contract.'
        when v_privilege_issue then 'Content report column grants differ from the documented restricted contract.'
        else 'Authenticated direct reads are limited to the intended report status fields and remain row-scoped.'
      end,
      'evidence_summary', 'Checked table-level SELECT, six intended status columns, and reporter/target/details columns; report content was not read.',
      'checked_at', v_checked_at,
      'source', 'pg_catalog privileges and reports-moderation migration',
      'remediation_guidance', case when v_privilege_issue then 'Restore the reviewed column-level grants and reporter-own-row RLS policy.' else null end
    ));
  end if;

  for v_expected in
    select expected.table_name,
           expected.role_name,
           expected.table_privileges,
           expected.column_privileges,
           expected.contract_known,
           expected.severity
    from (values
      ('platform_staff_memberships', 'anon', array[]::text[], array[]::text[], true, 'CRITICAL'),
      ('platform_staff_memberships', 'authenticated', array[]::text[], array[]::text[], true, 'CRITICAL'),
      ('platform_staff_memberships', 'service_role', array[]::text[], array[]::text[], true, 'CRITICAL'),
      ('platform_staff_audit', 'anon', array[]::text[], array[]::text[], true, 'CRITICAL'),
      ('platform_staff_audit', 'authenticated', array[]::text[], array[]::text[], true, 'CRITICAL'),
      ('platform_staff_audit', 'service_role', array[]::text[], array[]::text[], true, 'CRITICAL'),
      ('account_lifecycle', 'anon', array[]::text[], array[]::text[], true, 'HIGH'),
      ('account_lifecycle', 'authenticated', array[]::text[], array[]::text[], true, 'HIGH'),
      ('account_lifecycle', 'service_role', array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']::text[], array[]::text[], true, 'HIGH'),
      ('account_deletion_requests', 'anon', array[]::text[], array[]::text[], true, 'HIGH'),
      ('account_deletion_requests', 'authenticated', array[]::text[], array['status:SELECT', 'requested_at:SELECT', 'reviewed_at:SELECT', 'completed_at:SELECT']::text[], true, 'HIGH'),
      ('account_deletion_requests', 'service_role', array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']::text[], array[]::text[], true, 'HIGH'),
      ('account_deletion_request_reviews', 'anon', array[]::text[], array[]::text[], true, 'HIGH'),
      ('account_deletion_request_reviews', 'authenticated', array[]::text[], array[]::text[], true, 'HIGH'),
      ('account_deletion_request_reviews', 'service_role', array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']::text[], array[]::text[], true, 'HIGH'),
      ('commission_payments', 'anon', array[]::text[], array[]::text[], true, 'HIGH'),
      ('commission_payments', 'authenticated', array['SELECT']::text[], array[]::text[], true, 'HIGH'),
      ('commission_payments', 'service_role', null::text[], null::text[], false, 'HIGH'),
      ('commission_demo_payment_config', 'anon', array[]::text[], array[]::text[], true, 'HIGH'),
      ('commission_demo_payment_config', 'authenticated', array[]::text[], array[]::text[], true, 'HIGH'),
      ('commission_demo_payment_config', 'service_role', array[]::text[], array[]::text[], true, 'HIGH'),
      ('commission_final_deliveries', 'anon', array[]::text[], array[]::text[], true, 'HIGH'),
      ('commission_final_deliveries', 'authenticated', array['SELECT']::text[], array[]::text[], true, 'HIGH'),
      ('commission_final_deliveries', 'service_role', null::text[], null::text[], false, 'HIGH'),
      ('commission_final_delivery_files', 'anon', array[]::text[], array[]::text[], true, 'HIGH'),
      ('commission_final_delivery_files', 'authenticated', array[]::text[], array[
        'id:SELECT', 'delivery_id:SELECT', 'display_filename:SELECT',
        'declared_mime_type:SELECT', 'client_reported_size_bytes:SELECT',
        'verification_status:SELECT', 'verified_mime_type:SELECT',
        'file_size_bytes:SELECT', 'sha256:SELECT', 'created_at:SELECT',
        'verified_at:SELECT'
      ]::text[], true, 'HIGH'),
      ('commission_final_delivery_files', 'service_role', null::text[], null::text[], false, 'HIGH'),
      ('content_reports', 'anon', array[]::text[], array[]::text[], true, 'HIGH'),
      ('content_reports', 'authenticated', array[]::text[], array[
        'id:SELECT', 'target_type:SELECT', 'category:SELECT',
        'status:SELECT', 'created_at:SELECT', 'updated_at:SELECT'
      ]::text[], true, 'HIGH'),
      ('content_reports', 'service_role', array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']::text[], array[]::text[], true, 'HIGH'),
      ('content_report_reviews', 'anon', array[]::text[], array[]::text[], true, 'HIGH'),
      ('content_report_reviews', 'authenticated', array[]::text[], array[]::text[], true, 'HIGH'),
      ('content_report_reviews', 'service_role', array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']::text[], array[]::text[], true, 'HIGH'),
      ('profile_private_details', 'anon', array[]::text[], array[]::text[], true, 'HIGH'),
      ('profile_private_details', 'authenticated', array[]::text[], array[]::text[], true, 'HIGH'),
      ('profile_private_details', 'service_role', null::text[], null::text[], false, 'HIGH'),
      ('protection_events', 'anon', null::text[], null::text[], false, 'MEDIUM'),
      ('protection_events', 'authenticated', array['SELECT', 'INSERT']::text[], array[]::text[], true, 'MEDIUM'),
      ('protection_events', 'service_role', null::text[], null::text[], false, 'MEDIUM')
    ) as expected(table_name, role_name, table_privileges, column_privileges, contract_known, severity)
  loop
    v_relation := to_regclass(format('public.%I', v_expected.table_name));
    v_table_privilege_mismatches := 0;
    v_column_privilege_mismatches := 0;
    v_actual_table_privileges := array[]::text[];
    v_actual_column_privileges := 0;

    if v_relation is not null then
      foreach v_acl_privilege in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']
      loop
        v_actual_privilege := has_table_privilege(v_expected.role_name, v_relation, v_acl_privilege);
        if v_actual_privilege then
          v_actual_table_privileges := array_append(v_actual_table_privileges, v_acl_privilege);
        end if;
        if v_expected.contract_known
          and v_actual_privilege is distinct from (v_acl_privilege = any(v_expected.table_privileges)) then
          v_table_privilege_mismatches := v_table_privilege_mismatches + 1;
        end if;
      end loop;

      for v_column in
        select attribute.attname
        from pg_attribute as attribute
        where attribute.attrelid = v_relation
          and attribute.attnum > 0
          and not attribute.attisdropped
      loop
        foreach v_acl_privilege in array array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']
        loop
          v_actual_privilege := has_column_privilege(
            v_expected.role_name,
            v_relation,
            v_column.attname,
            v_acl_privilege
          );
          if v_actual_privilege then
            v_actual_column_privileges := v_actual_column_privileges + 1;
          end if;
          v_expected_privilege := v_acl_privilege = any(v_expected.table_privileges)
            or format('%s:%s', v_column.attname, v_acl_privilege) = any(v_expected.column_privileges);
          if v_expected.contract_known
            and v_actual_privilege is distinct from v_expected_privilege then
            v_column_privilege_mismatches := v_column_privilege_mismatches + 1;
          end if;
        end loop;
      end loop;
    end if;

    v_checks := v_checks || jsonb_build_array(jsonb_build_object(
      'check_id', format('database.sensitive_acl.%s.%s', v_expected.table_name, v_expected.role_name),
      'category', case
        when v_expected.table_name in ('platform_staff_memberships', 'platform_staff_audit') then 'Platform Staff Authorization'
        else 'Database & RLS'
      end,
      'title', format('Sensitive table ACL: %s (%s)', v_expected.table_name, v_expected.role_name),
      'description', 'Compares effective table and column privileges with the migration-derived contract. Column checks include every current non-dropped column and detect newly added unexpected grants.',
      'status', case
        when v_relation is null or not v_expected.contract_known then 'NOT_CHECKED'
        when v_table_privilege_mismatches > 0 or v_column_privilege_mismatches > 0 then 'FAIL'
        else 'PASS'
      end,
      'severity', case
        when v_expected.contract_known and v_relation is not null
          and (v_table_privilege_mismatches > 0 or v_column_privilege_mismatches > 0)
          then v_expected.severity
        else 'INFO'
      end,
      'summary', case
        when v_relation is null then 'The table is missing; its effective privileges could not be inspected.'
        when not v_expected.contract_known then 'Repository migrations do not establish a complete expected privilege contract for this role; observed privileges are not graded.'
        when v_table_privilege_mismatches > 0 or v_column_privilege_mismatches > 0 then 'Effective table or column privileges differ from the reviewed contract.'
        else 'Effective table and column privileges match the reviewed contract.'
      end,
      'evidence_summary', format(
        'role=%s; table=%s; actual table privileges=%s; table privilege mismatches=%s; effective column privilege count=%s; column privilege mismatches=%s; contract_known=%s.',
        v_expected.role_name,
        v_expected.table_name,
        coalesce(array_to_string(v_actual_table_privileges, ', '), 'none'),
        v_table_privilege_mismatches,
        v_actual_column_privileges,
        v_column_privilege_mismatches,
        v_expected.contract_known
      ),
      'checked_at', v_checked_at,
      'source', 'pg_catalog privileges via has_table_privilege, has_column_privilege, and repository migrations',
      'remediation_guidance', case
        when v_expected.contract_known and v_relation is not null
          and (v_table_privilege_mismatches > 0 or v_column_privilege_mismatches > 0)
          then 'Review the source grant contract and remove unexpected privileges without changing intended application access.'
        else null
      end
    ));
  end loop;

  for v_expected in
    select expected.signature,
           expected.title,
           expected.guard_key,
           expected.owner_name,
           expected.search_path,
           expected.path_mode,
           expected.expected_anon_execute,
           expected.expected_authenticated_execute,
           expected.expected_service_role_execute
    from (values
      ('public.get_platform_security_analysis()', 'Security analysis RPC', 'owner', 'postgres', 'pg_catalog, public, auth, pg_temp', 'FIXED', false, true, false),
      ('public.is_current_user_admin()', 'Active staff Admin/Moderator helper', 'admin_helper', 'postgres', 'pg_catalog, public, auth, pg_temp', 'FIXED', false, true, false),
      ('public.is_current_user_platform_owner()', 'Active platform Owner helper', 'owner_helper', 'postgres', 'pg_catalog, public, auth, pg_temp', 'FIXED', false, true, false),
      ('public.get_my_platform_staff_role()', 'Current-user staff role RPC', 'active_role_helper', 'postgres', 'pg_catalog, public, auth, pg_temp', 'FIXED', false, true, false),
      ('public.list_platform_staff()', 'Platform staff listing RPC', 'owner', 'postgres', 'pg_catalog, public, auth, pg_temp', 'FIXED', false, true, false),
      ('public.list_platform_staff_audit(uuid)', 'Platform staff audit RPC', 'owner', 'postgres', 'pg_catalog, public, auth, pg_temp', 'FIXED', false, true, false),
      ('public.appoint_platform_staff(text, text, text)', 'Staff appointment RPC', 'owner', 'postgres', 'pg_catalog, public, auth, pg_temp', 'FIXED', false, true, false),
      ('public.revoke_platform_staff(uuid, text)', 'Staff revocation RPC', 'owner', 'postgres', 'pg_catalog, public, auth, pg_temp', 'FIXED', false, true, false),
      ('public.list_pending_artist_verifications()', 'Artist verification list RPC', 'admin', 'postgres', 'pg_catalog, public, auth, pg_temp', 'FIXED', false, true, false),
      ('public.approve_artist_verification(uuid)', 'Artist verification approval RPC', 'admin', 'postgres', 'pg_catalog, public, auth, pg_temp', 'FIXED', false, true, false),
      ('public.reject_artist_verification(uuid, text)', 'Artist verification rejection RPC', 'admin', 'postgres', 'pg_catalog, public, auth, pg_temp', 'FIXED', false, true, false),
      ('public.list_account_deletion_requests_for_admin()', 'Account deletion list RPC', 'owner', 'postgres', 'pg_catalog, public, auth, pg_temp', 'FIXED', false, true, false),
      ('public.get_account_deletion_request_review(uuid)', 'Account deletion review detail RPC', 'owner', 'postgres', 'pg_catalog, public, auth, pg_temp', 'FIXED', false, true, false),
      ('public.review_account_deletion_request(uuid, text, text)', 'Account deletion review RPC', 'owner', 'postgres', 'pg_catalog, public, auth, pg_temp', 'FIXED', false, true, false),
      ('public.is_my_account_active()', 'Current account lifecycle status helper', 'account_lifecycle', null::text, 'pg_catalog, public, pg_temp', 'FIXED', false, true, null::boolean),
      ('public.is_my_account_writable()', 'Current account write-access helper', 'account_lifecycle', null::text, 'pg_catalog, public, pg_temp', 'FIXED', false, true, null::boolean),
      ('public.submit_content_report(text, uuid, text, text)', 'Content report submission RPC', 'authenticated', 'postgres', 'pg_catalog, public, auth, pg_temp', 'FIXED', false, true, false),
      ('public.list_content_reports_for_admin(text, text)', 'Moderation report list RPC', 'admin', 'postgres', 'pg_catalog, public, auth, pg_temp', 'FIXED', false, true, false),
      ('public.get_content_report_detail(uuid)', 'Moderation report detail RPC', 'admin', 'postgres', 'pg_catalog, public, auth, pg_temp', 'FIXED', false, true, false),
      ('public.review_content_report(uuid, text, text)', 'Moderation review RPC', 'admin', 'postgres', 'pg_catalog, public, auth, pg_temp', 'FIXED', false, true, false),
      ('public.create_commission_payment(uuid)', 'Commission payment creation RPC', 'payment', null::text, 'pg_catalog, public, pg_temp', 'FIXED', false, true, null::boolean),
      ('public.simulate_commission_payment_success(uuid)', 'Payment provider success RPC', 'payment_simulation', null::text, 'pg_catalog, public, pg_temp', 'FIXED', false, false, true),
      ('public.simulate_commission_payment_failure(uuid)', 'Demo payment failure RPC', 'payment_simulation', null::text, 'pg_catalog, public, pg_temp', 'FIXED', false, true, false),
      ('public.simulate_commission_payment_demo_success(uuid)', 'Demo payment success RPC', 'payment_simulation', null::text, 'pg_catalog, public, pg_temp', 'FIXED', false, true, false),
      ('public.simulate_commission_payment_refund(uuid)', 'Demo payment refund RPC', 'payment_simulation', null::text, 'pg_catalog, public, pg_temp', 'FIXED', false, true, false),
      -- Reviewed legacy bodies use schema-qualified application references; keep path drift visible without changing business functions here.
      ('public.update_my_artwork_visibility(uuid, text)', 'Artwork publication RPC', 'artist_artwork', null::text, 'pg_catalog, public, auth, pg_temp', 'LEGACY_REVIEWED', false, true, null::boolean),
      ('public.list_public_artist_artworks(uuid)', 'Public artist portfolio RPC', 'artwork_derivative', null::text, 'pg_catalog, public, pg_temp', 'LEGACY_REVIEWED', false, true, null::boolean),
      ('public.list_discover_artworks()', 'Public Discover artwork RPC', 'artwork_derivative', null::text, 'pg_catalog, public, pg_temp', 'LEGACY_REVIEWED', false, true, null::boolean),
      ('public.is_public_artwork_derivative(text)', 'Protected artwork derivative access helper', 'artwork_derivative', 'postgres', 'pg_catalog, public, pg_temp', 'FIXED', false, true, null::boolean),
      ('public.is_submitted_commission_derivative(text)', 'Submitted commission derivative access helper', 'commission_derivative', 'postgres', 'pg_catalog, public, pg_temp', 'FIXED', false, true, true),
      ('public.can_upload_chat_attachment(text)', 'Chat attachment upload authorization helper', 'chat_attachment', 'postgres', 'pg_catalog, public, pg_temp', 'FIXED', false, true, null::boolean),
      ('public.is_final_render_approved(uuid)', 'Final render approval helper', 'final_approval', null::text, 'pg_catalog, public, pg_temp', 'FIXED', false, false, false),
      ('public.can_upload_final_delivery_object(text)', 'Final-delivery upload authorization helper', 'final_upload', null::text, 'pg_catalog, public, pg_temp', 'FIXED', false, true, null::boolean),
      ('public.can_read_final_delivery_object(text)', 'Final-delivery read authorization helper', 'final_read', null::text, 'pg_catalog, public, pg_temp', 'FIXED', false, true, null::boolean)
    ) as expected(
      signature, title, guard_key, owner_name, search_path, path_mode,
      expected_anon_execute, expected_authenticated_execute, expected_service_role_execute
    )
  loop
    v_function := null;
    select procedure.oid,
           pg_get_userbyid(procedure.proowner) as owner_name,
           procedure.prosecdef,
           procedure.proconfig,
           procedure.prorettype,
           has_function_privilege('anon', procedure.oid, 'EXECUTE') as anon_execute,
           has_function_privilege('authenticated', procedure.oid, 'EXECUTE') as authenticated_execute,
           has_function_privilege('service_role', procedure.oid, 'EXECUTE') as service_role_execute
      into v_function
    from pg_proc as procedure
    where procedure.oid = to_regprocedure(v_expected.signature);

    v_function_path_setting := null;
    if v_function.oid is not null then
      select split_part(setting.value, '=', 2)
        into v_function_path_setting
      from unnest(coalesce(v_function.proconfig, array[]::text[])) as setting(value)
      where lower(split_part(setting.value, '=', 1)) = 'search_path'
      limit 1;
    end if;
    v_function_path_ok := v_function.oid is not null
      and v_function_path_setting is not null
      and regexp_replace(lower(v_function_path_setting), '\s+', '', 'g')
        = regexp_replace(lower(v_expected.search_path), '\s+', '', 'g');
    v_legacy_path_warning := v_function.oid is not null
      and v_expected.path_mode = 'LEGACY_REVIEWED'
      and v_function_path_setting is not null
      and regexp_replace(lower(v_function_path_setting), '\s+', '', 'g') = 'public'
      and not v_function_path_ok;

    v_acl_mismatch := v_function.oid is not null and (
      (v_expected.expected_anon_execute is not null
        and v_function.anon_execute is distinct from v_expected.expected_anon_execute)
      or (v_expected.expected_authenticated_execute is not null
        and v_function.authenticated_execute is distinct from v_expected.expected_authenticated_execute)
      or (v_expected.expected_service_role_execute is not null
        and v_function.service_role_execute is distinct from v_expected.expected_service_role_execute)
    );
    v_acl_unknown := v_expected.expected_anon_execute is null
      or v_expected.expected_authenticated_execute is null
      or v_expected.expected_service_role_execute is null;

    v_owner_status := case
      when v_function.oid is null or v_expected.owner_name is null then 'NOT_CHECKED'
      when v_function.owner_name = v_expected.owner_name then 'PASS'
      else 'FAIL'
    end;
    v_definer_status := case
      when v_function.oid is null then 'NOT_CHECKED'
      when v_function.prosecdef then 'PASS'
      else 'FAIL'
    end;
    v_path_status := case
      when v_function.oid is null then 'NOT_CHECKED'
      when v_function_path_ok then 'PASS'
      when v_legacy_path_warning then 'WARNING'
      else 'FAIL'
    end;
    v_acl_status := case
      when v_function.oid is null then 'NOT_CHECKED'
      when v_acl_mismatch then 'FAIL'
      when v_acl_unknown then 'NOT_CHECKED'
      else 'PASS'
    end;

    v_function_ok := v_function.oid is not null
      and (v_expected.owner_name is null or v_function.owner_name = v_expected.owner_name)
      and v_function.prosecdef is true
      and (v_function_path_ok or v_legacy_path_warning)
      and (v_expected.expected_anon_execute is null
        or v_function.anon_execute is not distinct from v_expected.expected_anon_execute)
      and (v_expected.expected_authenticated_execute is null
        or v_function.authenticated_execute is not distinct from v_expected.expected_authenticated_execute)
      and (v_expected.expected_service_role_execute is null
        or v_function.service_role_execute is not distinct from v_expected.expected_service_role_execute);
    v_configuration_status := case
      when v_function.oid is null then 'NOT_CHECKED'
      when not v_function_ok then 'FAIL'
      when v_legacy_path_warning then 'WARNING'
      else 'NOT_CHECKED'
    end;

    v_property_results := jsonb_build_array(
      jsonb_build_object(
        'property', 'Function owner',
        'status', v_owner_status,
        'expected', v_expected.owner_name,
        'actual', v_function.owner_name
      ),
      jsonb_build_object(
        'property', 'SECURITY DEFINER',
        'status', v_definer_status,
        'expected', true,
        'actual', v_function.prosecdef
      ),
      jsonb_build_object(
        'property', 'search_path',
        'status', v_path_status,
        'expected', v_expected.search_path,
        'actual', v_function_path_setting
      ),
      jsonb_build_object(
        'property', 'anon EXECUTE',
        'status', case when v_expected.expected_anon_execute is null then 'NOT_CHECKED'
          when v_function.oid is null then 'NOT_CHECKED'
          when v_function.anon_execute is not distinct from v_expected.expected_anon_execute then 'PASS'
          else 'FAIL' end,
        'expected', v_expected.expected_anon_execute,
        'actual', v_function.anon_execute
      ),
      jsonb_build_object(
        'property', 'authenticated EXECUTE',
        'status', case when v_expected.expected_authenticated_execute is null then 'NOT_CHECKED'
          when v_function.oid is null then 'NOT_CHECKED'
          when v_function.authenticated_execute is not distinct from v_expected.expected_authenticated_execute then 'PASS'
          else 'FAIL' end,
        'expected', v_expected.expected_authenticated_execute,
        'actual', v_function.authenticated_execute
      ),
      jsonb_build_object(
        'property', 'service_role EXECUTE',
        'status', case when v_expected.expected_service_role_execute is null then 'NOT_CHECKED'
          when v_function.oid is null then 'NOT_CHECKED'
          when v_function.service_role_execute is not distinct from v_expected.expected_service_role_execute then 'PASS'
          else 'FAIL' end,
        'expected', v_expected.expected_service_role_execute,
        'actual', v_function.service_role_execute
      ),
      jsonb_build_object(
        'property', 'EXECUTE ACL matrix',
        'status', v_acl_status,
        'expected', jsonb_build_object(
          'anon', v_expected.expected_anon_execute,
          'authenticated', v_expected.expected_authenticated_execute,
          'service_role', v_expected.expected_service_role_execute
        ),
        'actual', jsonb_build_object(
          'anon', v_function.anon_execute,
          'authenticated', v_function.authenticated_execute,
          'service_role', v_function.service_role_execute
        )
      ),
      jsonb_build_object(
        'property', 'Authorization guard control flow',
        'status', 'NOT_CHECKED',
        'expected', format('Manual control-flow review of %s authorization', v_expected.guard_key),
        'actual', 'Not evaluated from source-text heuristics'
      )
    );

    v_checks := v_checks || jsonb_build_array(jsonb_build_object(
      'check_id', format('rpc.security.%s', replace(replace(v_expected.signature, 'public.', ''), ' ', '')),
      'category', case
        when v_expected.signature in (
          'public.get_platform_security_analysis()',
          'public.is_current_user_admin()',
          'public.is_current_user_platform_owner()',
          'public.get_my_platform_staff_role()',
          'public.list_platform_staff()',
          'public.list_platform_staff_audit(uuid)',
          'public.appoint_platform_staff(text, text, text)',
          'public.revoke_platform_staff(uuid, text)'
        ) then 'Platform Staff Authorization'
        when v_expected.signature in (
          'public.list_account_deletion_requests_for_admin()',
          'public.get_account_deletion_request_review(uuid)',
          'public.review_account_deletion_request(uuid, text, text)',
          'public.is_my_account_active()',
          'public.is_my_account_writable()'
        ) then 'Authentication & Account Protection'
        when v_expected.signature in (
          'public.create_commission_payment(uuid)',
          'public.simulate_commission_payment_success(uuid)',
          'public.simulate_commission_payment_failure(uuid)',
          'public.simulate_commission_payment_demo_success(uuid)',
          'public.simulate_commission_payment_refund(uuid)'
        ) then 'Payments & Commissions'
        when v_expected.signature in (
          'public.update_my_artwork_visibility(uuid, text)',
          'public.list_public_artist_artworks(uuid)',
          'public.list_discover_artworks()',
          'public.is_public_artwork_derivative(text)',
          'public.is_submitted_commission_derivative(text)',
          'public.can_upload_chat_attachment(text)',
          'public.is_final_render_approved(uuid)',
          'public.can_upload_final_delivery_object(text)',
          'public.can_read_final_delivery_object(text)'
        ) then 'Storage Security'
        else 'RPC & Function Security'
      end,
      'title', format('RPC security: %s', v_expected.title),
      'description', 'Checks catalog-verifiable function ownership, SECURITY DEFINER status, search_path, and the per-function EXECUTE ACL contract. Authorization guard control flow is reported separately as not checked.',
      'status', v_configuration_status,
      'severity', case
        when v_function.oid is null then 'INFO'
        when not v_function_ok and v_function.anon_execute is true then 'CRITICAL'
        when not v_function_ok then 'HIGH'
        when v_legacy_path_warning then 'MEDIUM'
        else 'INFO'
      end,
      'summary', case
        when v_function.oid is null then 'The expected function signature is absent; its security contract could not be checked.'
        when not v_function_ok then 'At least one catalog-verifiable function property differs from the reviewed contract.'
        when v_legacy_path_warning then 'The reviewed body uses schema-qualified application objects, but its deployed search_path remains legacy; hardening belongs in a separate business migration.'
        else 'Catalog properties match where an explicit contract exists; authorization guard behavior remains unverified.'
      end,
      'evidence_summary', case
        when v_function.oid is null then 'No function catalog entry was found for the expected signature.'
        else format(
          'owner=%s (expected %s); SECURITY DEFINER=%s; actual search_path=%s (recommended %s; mode %s); anon EXECUTE=%s (expected %s); authenticated EXECUTE=%s (expected %s); service_role EXECUTE=%s (expected %s).',
          v_function.owner_name,
          v_expected.owner_name,
          v_function.prosecdef,
          v_function_path_setting,
          v_expected.search_path,
          v_expected.path_mode,
          v_function.anon_execute,
          v_expected.expected_anon_execute,
          v_function.authenticated_execute,
          v_expected.expected_authenticated_execute,
          v_function.service_role_execute,
          v_expected.expected_service_role_execute
        )
      end,
      'property_results', v_property_results,
      'checked_at', v_checked_at,
      'source', 'pg_catalog.pg_proc, pg_catalog function ACLs, and migration-derived contracts',
      'remediation_guidance', case
        when v_function.oid is not null and not v_function_ok
          then 'Review the specific property results and restore only the per-function contract established by source migrations.'
        when v_legacy_path_warning
          then 'Consider hardening this function to the documented explicit search_path in a separate migration; this analysis migration does not modify business functions.'
        when v_function.oid is not null
          then 'Manually review authorization control flow or add a reviewed, versioned function-definition contract before treating this RPC as verified.'
        else null
      end
    ));

    v_checks := v_checks || jsonb_build_array(jsonb_build_object(
      'check_id', format('rpc.guard_review.%s', replace(replace(v_expected.signature, 'public.', ''), ' ', '')),
      'category', case
        when v_expected.signature in (
          'public.get_platform_security_analysis()',
          'public.is_current_user_admin()',
          'public.is_current_user_platform_owner()',
          'public.get_my_platform_staff_role()',
          'public.list_platform_staff()',
          'public.list_platform_staff_audit(uuid)',
          'public.appoint_platform_staff(text, text, text)',
          'public.revoke_platform_staff(uuid, text)'
        ) then 'Platform Staff Authorization'
        when v_expected.signature in (
          'public.list_account_deletion_requests_for_admin()',
          'public.get_account_deletion_request_review(uuid)',
          'public.review_account_deletion_request(uuid, text, text)',
          'public.is_my_account_active()',
          'public.is_my_account_writable()'
        ) then 'Authentication & Account Protection'
        when v_expected.signature in (
          'public.create_commission_payment(uuid)',
          'public.simulate_commission_payment_success(uuid)',
          'public.simulate_commission_payment_failure(uuid)',
          'public.simulate_commission_payment_demo_success(uuid)',
          'public.simulate_commission_payment_refund(uuid)'
        ) then 'Payments & Commissions'
        when v_expected.signature in (
          'public.update_my_artwork_visibility(uuid, text)',
          'public.list_public_artist_artworks(uuid)',
          'public.list_discover_artworks()',
          'public.is_public_artwork_derivative(text)',
          'public.is_submitted_commission_derivative(text)',
          'public.can_upload_chat_attachment(text)',
          'public.is_final_render_approved(uuid)',
          'public.can_upload_final_delivery_object(text)',
          'public.can_read_final_delivery_object(text)'
        ) then 'Storage Security'
        else 'RPC & Function Security'
      end,
      'title', format('Manual authorization review: %s', v_expected.title),
      'description', 'A textual token, comment, unused variable, or unreachable branch cannot establish that an authorization guard is enforced.',
      'status', 'NOT_CHECKED',
      'severity', 'MEDIUM',
      'summary', case
        when v_function.oid is null then 'The expected function is missing; no authorization review can be performed.'
        else 'Authorization guard control flow is not verified by this catalog-only analysis.'
      end,
      'evidence_summary', 'No function-definition text search is used as proof. Owner, SECURITY DEFINER, search_path, and EXECUTE ACL are reported independently.',
      'checked_at', v_checked_at,
      'source', 'Manual review required; no source-text heuristic',
      'remediation_guidance', 'Review the complete function body and dependencies, or add a reviewed/versioned definition contract with explicit drift detection.'
    ));
  end loop;

  with expected(signature) as (
    values
      ('public.get_platform_security_analysis()'),
      ('public.is_current_user_admin()'),
      ('public.is_current_user_platform_owner()'),
      ('public.get_my_platform_staff_role()'),
      ('public.list_platform_staff()'),
      ('public.list_platform_staff_audit(uuid)'),
      ('public.appoint_platform_staff(text, text, text)'),
      ('public.revoke_platform_staff(uuid, text)'),
      ('public.list_pending_artist_verifications()'),
      ('public.approve_artist_verification(uuid)'),
      ('public.reject_artist_verification(uuid, text)'),
      ('public.list_account_deletion_requests_for_admin()'),
      ('public.get_account_deletion_request_review(uuid)'),
      ('public.review_account_deletion_request(uuid, text, text)'),
      ('public.is_my_account_active()'),
      ('public.is_my_account_writable()'),
      ('public.submit_content_report(text, uuid, text, text)'),
      ('public.list_content_reports_for_admin(text, text)'),
      ('public.get_content_report_detail(uuid)'),
      ('public.review_content_report(uuid, text, text)'),
      ('public.create_commission_payment(uuid)'),
      ('public.simulate_commission_payment_success(uuid)'),
      ('public.simulate_commission_payment_failure(uuid)'),
      ('public.simulate_commission_payment_demo_success(uuid)'),
      ('public.simulate_commission_payment_refund(uuid)'),
      ('public.update_my_artwork_visibility(uuid, text)'),
      ('public.list_public_artist_artworks(uuid)'),
      ('public.list_discover_artworks()'),
      ('public.is_public_artwork_derivative(text)'),
      ('public.is_submitted_commission_derivative(text)'),
      ('public.can_upload_chat_attachment(text)'),
      ('public.is_final_render_approved(uuid)'),
      ('public.can_upload_final_delivery_object(text)'),
      ('public.can_read_final_delivery_object(text)'),
      ('public.ensure_account_lifecycle_row()'),
      ('public.guard_account_write()'),
      ('public.require_writable_commission_participants()')
  ),
  unclassified as (
    select procedure.oid, procedure.prokind
    from pg_proc as procedure
    join pg_namespace as namespace on namespace.oid = procedure.pronamespace
    where namespace.nspname = 'public'
      and procedure.prosecdef
      and procedure.prokind in ('f', 'p')
      and not exists (
        select 1
        from expected
        where to_regprocedure(expected.signature) = procedure.oid
      )
  )
  select count(*) filter (where unclassified.prokind = 'f')::integer,
         count(*) filter (where unclassified.prokind = 'p')::integer,
         count(*) filter (
           where unclassified.prokind = 'f'
             and has_function_privilege('anon', unclassified.oid, 'EXECUTE')
         )::integer,
         count(*) filter (
           where unclassified.prokind = 'p'
             and has_function_privilege('anon', unclassified.oid, 'EXECUTE')
         )::integer,
         coalesce(jsonb_agg(
           jsonb_build_object(
             'routine_type', case
               when routine.prokind = 'p' then 'PROCEDURE (PostgreSQL CALL; not assumed to be PostgREST RPC)'
               when routine.prorettype = 'trigger'::regtype then 'TRIGGER FUNCTION (trigger-invoked; not a PostgREST RPC endpoint)'
               else 'FUNCTION (PostgREST RPC candidate)'
             end,
             'signature', format(
               '%I.%I(%s)',
               namespace.nspname,
               routine.proname,
               pg_get_function_identity_arguments(routine.oid)
             ),
             'execute', jsonb_build_object(
               'anon', has_function_privilege('anon', routine.oid, 'EXECUTE'),
               'authenticated', has_function_privilege('authenticated', routine.oid, 'EXECUTE'),
               'service_role', has_function_privilege('service_role', routine.oid, 'EXECUTE')
             )
           )
           order by namespace.nspname, routine.proname, routine.oid
         ), '[]'::jsonb)
    into v_unclassified_function_count,
         v_unclassified_procedure_count,
         v_unclassified_anon_function_count,
         v_unclassified_anon_procedure_count,
         v_unclassified_routines
  from unclassified
  join pg_proc as routine on routine.oid = unclassified.oid
  join pg_namespace as namespace on namespace.oid = routine.pronamespace;

  v_checks := v_checks || jsonb_build_array(jsonb_build_object(
    'check_id', 'rpc.security.unclassified_definers',
    'category', 'RPC & Function Security',
    'title', 'Unclassified SECURITY DEFINER routines',
    'description', 'Inventories public SECURITY DEFINER functions, trigger-returning functions, and procedures outside the named function inventory. Ordinary functions may be PostgREST RPC candidates; trigger functions are invoked by triggers; procedures are PostgreSQL CALL routines and are not assumed to be exposed through PostgREST RPC.',
    'status', case
      when v_unclassified_function_count + v_unclassified_procedure_count = 0 then 'PASS'
      else 'NOT_CHECKED'
    end,
    'severity', 'INFO',
    'summary', case
      when v_unclassified_function_count + v_unclassified_procedure_count = 0 then 'All public SECURITY DEFINER functions and procedures are covered by the explicit inventory; no unclassified SECURITY DEFINER routine was found.'
      else format(
        '%s unclassified SECURITY DEFINER function(s) and %s procedure(s) require individual review.',
        v_unclassified_function_count,
        v_unclassified_procedure_count
      )
    end,
    'evidence_summary', format(
      'Unclassified public SECURITY DEFINER routines outside the explicit function inventory: functions=%s (PostgREST RPC candidates), procedures=%s (PostgreSQL CALL routines, not assumed to be PostgREST RPC); per-routine effective EXECUTE ACLs=%s.',
      v_unclassified_function_count,
      v_unclassified_procedure_count,
      v_unclassified_routines
    ),
    'checked_at', v_checked_at,
    'source', 'pg_catalog.pg_proc',
    'remediation_guidance', case
      when v_unclassified_function_count + v_unclassified_procedure_count > 0
        then 'Review each unclassified routine and its effective EXECUTE ACL. Treat functions as possible RPC endpoints only where PostgREST exposure rules allow; review procedures as SQL CALL routines.'
      else null
    end
  ));

  v_checks := v_checks || jsonb_build_array(jsonb_build_object(
    'check_id', 'rpc.security.unclassified_anon_execution',
    'category', 'RPC & Function Security',
    'title', 'Anonymous execution of unclassified SECURITY DEFINER routines',
    'description', 'Finds anonymous EXECUTE grants on unclassified SECURITY DEFINER functions and procedures without conflating PostgreSQL CALL procedures with PostgREST RPC functions.',
    'status', case
      when v_unclassified_anon_function_count + v_unclassified_anon_procedure_count = 0 then 'PASS'
      else 'WARNING'
    end,
    'severity', case
      when v_unclassified_anon_function_count + v_unclassified_anon_procedure_count = 0 then 'INFO'
      else 'MEDIUM'
    end,
    'summary', case
      when v_unclassified_anon_function_count + v_unclassified_anon_procedure_count = 0 then 'No unclassified SECURITY DEFINER functions or procedures are executable by anon.'
      else format(
        '%s unclassified SECURITY DEFINER function(s) and %s procedure(s) are executable by anon and need review.',
        v_unclassified_anon_function_count,
        v_unclassified_anon_procedure_count
      )
    end,
    'evidence_summary', format(
      'Effective anon EXECUTE counts outside the explicit function inventory: functions=%s; procedures=%s.',
      v_unclassified_anon_function_count,
      v_unclassified_anon_procedure_count
    ),
    'checked_at', v_checked_at,
    'source', 'pg_catalog.pg_proc and effective EXECUTE privileges',
    'remediation_guidance', case
      when v_unclassified_anon_function_count + v_unclassified_anon_procedure_count > 0
        then 'Review effective anon EXECUTE privileges. Procedures are invoked with PostgreSQL CALL and are not assumed to be PostgREST RPC endpoints.'
      else null
    end
  ));

  v_privilege_issue := has_schema_privilege('anon', 'public', 'CREATE')
    or has_schema_privilege('authenticated', 'public', 'CREATE');
  v_checks := v_checks || jsonb_build_array(jsonb_build_object(
    'check_id', 'rpc.public_schema_create',
    'category', 'RPC & Function Security',
    'title', 'Untrusted CREATE on public schema',
    'description', 'Checks whether anonymous or authenticated users can create objects in public, which can undermine functions that resolve names through that schema.',
    'status', case when v_privilege_issue then 'FAIL' else 'PASS' end,
    'severity', case when v_privilege_issue then 'HIGH' else 'INFO' end,
    'summary', case
      when v_privilege_issue then 'An untrusted application role can create objects in public; review SECURITY DEFINER search_path exposure.'
      else 'Neither anon nor authenticated can create objects in public.'
    end,
    'evidence_summary', format('anon CREATE=%s; authenticated CREATE=%s.', has_schema_privilege('anon', 'public', 'CREATE'), has_schema_privilege('authenticated', 'public', 'CREATE')),
    'checked_at', v_checked_at,
    'source', 'pg_catalog schema privileges via has_schema_privilege',
    'remediation_guidance', case when v_privilege_issue then 'Revoke untrusted CREATE privileges on public or move privileged functions to a protected schema and use fully qualified references.' else null end
  ));

  if to_regclass('storage.buckets') is null then
    for v_expected in
      select expected.bucket_id
      from (values
        ('artworks'),
        ('chat-attachments'),
        ('commission-final-deliveries'),
        ('profile-covers')
      ) as expected(bucket_id)
    loop
      v_checks := v_checks || jsonb_build_array(jsonb_build_object(
        'check_id', format('storage.bucket.%s', v_expected.bucket_id),
        'category', 'Storage Security',
        'title', format('Storage bucket: %s', v_expected.bucket_id),
        'description', 'Checks the expected private bucket metadata and upload restrictions.',
        'status', 'NOT_CHECKED',
        'severity', 'INFO',
        'summary', 'The Supabase Storage bucket catalog is unavailable.',
        'evidence_summary', 'storage.buckets could not be inspected.',
        'checked_at', v_checked_at,
        'source', 'storage.buckets',
        'remediation_guidance', null
      ));
    end loop;
  else
    for v_expected in
      select expected.bucket_id,
             expected.expected_limit,
             expected.expected_mime_types
      from (values
        ('artworks', 41943040::bigint, array['image/jpeg', 'image/png']::text[]),
        (
          'chat-attachments',
          20971520::bigint,
          array[
            'image/jpeg', 'image/png', 'image/webp', 'image/gif',
            'application/pdf', 'text/plain', 'text/rtf', 'application/rtf',
            'application/msword',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'application/vnd.ms-excel',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'application/vnd.ms-powerpoint',
            'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            'application/zip'
          ]::text[]
        ),
        (
          'commission-final-deliveries',
          41943040::bigint,
          array['image/jpeg', 'image/png', 'application/pdf']::text[]
        ),
        (
          'profile-covers',
          2097152::bigint,
          array['image/jpeg', 'image/png']::text[]
        )
      ) as expected(bucket_id, expected_limit, expected_mime_types)
    loop
      v_bucket_found := false;
      v_bucket_public := null;
      v_bucket_limit := null;
      v_bucket_mime_types := null;

      select true, bucket.public, bucket.file_size_limit, bucket.allowed_mime_types
        into v_bucket_found, v_bucket_public, v_bucket_limit, v_bucket_mime_types
      from storage.buckets as bucket
      where bucket.id = v_expected.bucket_id;

      if not found then
        v_bucket_found := false;
      end if;

      v_bucket_limits_ok := v_bucket_found
        and v_bucket_limit = v_expected.expected_limit
        and cardinality(v_bucket_mime_types) = cardinality(v_expected.expected_mime_types)
        and v_bucket_mime_types @> v_expected.expected_mime_types;

      v_checks := v_checks || jsonb_build_array(jsonb_build_object(
        'check_id', format('storage.bucket_private.%s', v_expected.bucket_id),
        'category', 'Storage Security',
        'title', format('Private bucket: %s', v_expected.bucket_id),
        'description', 'Verifies that artwork originals and private application files are not configured as public buckets.',
        'status', case
          when not v_bucket_found then 'NOT_CHECKED'
          when v_bucket_public then 'FAIL'
          else 'PASS'
        end,
        'severity', case when v_bucket_found and v_bucket_public then 'CRITICAL' else 'INFO' end,
        'summary', case
          when not v_bucket_found then 'The expected bucket is not configured.'
          when v_bucket_public then 'The bucket is public although the repository defines it as private.'
          else 'The bucket is configured as private.'
        end,
        'evidence_summary', case
          when not v_bucket_found then 'No bucket metadata was found.'
          when v_bucket_public then 'storage.buckets.public is true.'
          else 'storage.buckets.public is false.'
        end,
        'checked_at', v_checked_at,
        'source', 'storage.buckets',
        'remediation_guidance', case when v_bucket_found and v_bucket_public then 'Set the bucket to private and review its Storage policies before exposing files.' else null end
      ));

      v_checks := v_checks || jsonb_build_array(jsonb_build_object(
        'check_id', format('storage.bucket_upload_limits.%s', v_expected.bucket_id),
        'category', 'Storage Security',
        'title', format('Upload limits: %s', v_expected.bucket_id),
        'description', 'Compares the configured per-file size limit and MIME allowlist with the repository bucket contract.',
        'status', case
          when not v_bucket_found then 'NOT_CHECKED'
          when v_bucket_limits_ok then 'PASS'
          else 'WARNING'
        end,
        'severity', case when v_bucket_found and not v_bucket_limits_ok then 'MEDIUM' else 'INFO' end,
        'summary', case
          when not v_bucket_found then 'Upload restrictions could not be checked because the bucket is missing.'
          when v_bucket_limits_ok then 'File-size and MIME restrictions match the repository contract.'
          else 'File-size or MIME restrictions differ from the repository contract and need review.'
        end,
        'evidence_summary', case
          when not v_bucket_found then 'No bucket metadata was found.'
          else format('Configured file-size limit: %s bytes; MIME allowlist matches expected: %s.', v_bucket_limit, v_bucket_limits_ok)
        end,
        'checked_at', v_checked_at,
        'source', 'storage.buckets',
        'remediation_guidance', case when v_bucket_found and not v_bucket_limits_ok then 'Compare the live bucket limit and MIME allowlist with its source migration; retain any intentional documented differences.' else null end
      ));
    end loop;
  end if;

  v_relation := to_regclass('storage.objects');
  v_policy_count := 0;
  v_policy_anon_count := 0;
  if v_relation is not null then
    select count(*)::integer,
           count(*) filter (
             where policy.polcmd in ('r', '*')
               and (0::oid = any(policy.polroles) or v_anon_role_oid = any(policy.polroles))
           )::integer
      into v_policy_count, v_policy_anon_count
    from pg_policy as policy
    where policy.polrelid = v_relation;
  end if;

  v_checks := v_checks || jsonb_build_array(jsonb_build_object(
    'check_id', 'storage.anonymous_policy_targets',
    'category', 'Storage Security',
    'title', 'Anonymous Storage policy targets',
    'description', 'Looks for Storage SELECT/ALL policies targeting anon or PUBLIC; policy predicates are not treated as proven safe by name alone.',
    'status', case
      when v_relation is null then 'NOT_CHECKED'
      when v_policy_anon_count > 0 then 'WARNING'
      else 'PASS'
    end,
    'severity', case when v_relation is not null and v_policy_anon_count > 0 then 'MEDIUM' else 'INFO' end,
    'summary', case
      when v_relation is null then 'Storage object policy metadata is unavailable.'
      when v_policy_anon_count > 0 then format('%s SELECT/ALL Storage policy/policies target anon or PUBLIC and require bucket-scope review.', v_policy_anon_count)
      else 'No SELECT/ALL Storage policy directly targets anon or PUBLIC.'
    end,
    'evidence_summary', case when v_relation is null then 'storage.objects is unavailable.' else format('%s total policies inspected; %s anon/PUBLIC read policies.', v_policy_count, v_policy_anon_count) end,
    'checked_at', v_checked_at,
    'source', 'pg_catalog.pg_policy for storage.objects',
    'remediation_guidance', case when v_policy_anon_count > 0 then 'Review every anon/PUBLIC policy expression against the intended bucket visibility; do not infer safety from a policy name.' else null end
  ));

  v_checks := v_checks || jsonb_build_array(jsonb_build_object(
    'check_id', 'storage.policy_semantics',
    'category', 'Storage Security',
    'title', 'Storage ownership-policy semantics',
    'description', 'Bucket metadata and policy targets are inspected, but the complete semantics of every Storage policy are not inferred automatically.',
    'status', 'NOT_CHECKED',
    'severity', 'INFO',
    'summary', 'Storage owner, participant, and protected-derivative predicates need manual semantic review.',
    'evidence_summary', format('%s Storage policy definitions were present; no policy body or file contents are returned to the frontend.', v_policy_count),
    'checked_at', v_checked_at,
    'source', 'pg_catalog.pg_policy and Storage migrations',
    'remediation_guidance', 'Review the source policies for artwork originals, protected derivatives, profile covers, chat attachments, and final deliveries.'
  ));

  v_checks := v_checks || jsonb_build_array(jsonb_build_object(
    'check_id', 'authentication.live_project_settings',
    'category', 'Authentication & Account Protection',
    'title', 'Live Supabase Auth settings',
    'description', 'Email confirmation, password rules, MFA, redirect configuration, and session settings require the Supabase Auth configuration source.',
    'status', 'NOT_CHECKED',
    'severity', 'INFO',
    'summary', 'Live Supabase Auth settings were not checked.',
    'evidence_summary', 'PostgreSQL catalogs and this repository''s Supabase config do not provide the live project Auth settings; no Management API credentials are used.',
    'checked_at', v_checked_at,
    'source', 'Supabase Auth project configuration (not available to this RPC)',
    'remediation_guidance', 'Review these settings in the authorized Supabase project dashboard or an approved read-only Management API integration.'
  ));

  v_checks := v_checks || jsonb_build_array(jsonb_build_object(
    'check_id', 'database.policy_semantics_remaining',
    'category', 'Database & RLS',
    'title', 'Remaining RLS policy semantics',
    'description', 'The dashboard verifies selected own-row policies and sensitive grants; it does not prove the semantics of every application policy.',
    'status', 'NOT_CHECKED',
    'severity', 'INFO',
    'summary', 'Other table policies require review against their intended application access patterns.',
    'evidence_summary', 'Policy definitions are read from pg_catalog, but broad semantic equivalence is not inferred for unrelated application tables.',
    'checked_at', v_checked_at,
    'source', 'pg_catalog.pg_policy and repository SQL',
    'remediation_guidance', 'Review each table''s policy commands, target roles, USING, WITH CHECK, and permissive/restrictive combination against its source migration.'
  ));

  if to_regclass('public.platform_staff_audit') is not null then
    select coalesce(jsonb_agg(recent.event_data order by recent.occurred_at desc), '[]'::jsonb)
      into v_source_events
    from (
      select jsonb_build_object(
        'category', 'Privileged Platform Activity',
        'event_type', 'Staff ' || audit.action,
        'action', audit.action,
        'staff_role', audit.staff_role,
        'occurred_at', audit.created_at
      ) as event_data,
      audit.created_at as occurred_at
      from public.platform_staff_audit as audit
      order by audit.created_at desc, audit.event_id desc
      limit 20
    ) as recent;
    v_events := v_events || v_source_events;
    v_event_source_count := jsonb_array_length(v_source_events);

    v_event_sources := v_event_sources || jsonb_build_array(jsonb_build_object(
      'source_id', 'platform_staff_audit',
      'kind', 'workflow',
      'status', 'AVAILABLE',
      'events_returned', v_event_source_count,
      'summary', format('%s recent staff workflow event(s) were loaded; identifiers and audit reasons are excluded.', v_event_source_count)
    ));
  else
    v_event_sources := v_event_sources || jsonb_build_array(jsonb_build_object(
      'source_id', 'platform_staff_audit',
      'kind', 'workflow',
      'status', 'MISSING',
      'events_returned', 0,
      'summary', 'The platform staff audit source is unavailable.'
    ));
  end if;

  if to_regclass('public.account_deletion_request_reviews') is not null
    and to_regclass('public.account_deletion_requests') is not null then
    select coalesce(jsonb_agg(recent.event_data order by recent.occurred_at desc), '[]'::jsonb)
      into v_source_events
    from (
      select jsonb_build_object(
        'category', 'Account Review Activity',
        'event_type', 'Account deletion review',
        'action', review.action,
        'occurred_at', review.created_at
      ) as event_data,
      review.created_at as occurred_at
      from public.account_deletion_request_reviews as review
      join public.account_deletion_requests as request on request.id = review.request_id
      order by review.created_at desc, review.id desc
      limit 10
    ) as recent;
    v_events := v_events || v_source_events;
    v_event_source_count := jsonb_array_length(v_source_events);

    v_event_sources := v_event_sources || jsonb_build_array(jsonb_build_object(
      'source_id', 'account_deletion_reviews',
      'kind', 'workflow',
      'status', 'AVAILABLE',
      'events_returned', v_event_source_count,
      'summary', format('%s recent account-review workflow event(s) were loaded; account and reviewer identifiers are excluded.', v_event_source_count)
    ));
  else
    v_event_sources := v_event_sources || jsonb_build_array(jsonb_build_object(
      'source_id', 'account_deletion_reviews',
      'kind', 'workflow',
      'status', 'MISSING',
      'events_returned', 0,
      'summary', 'The account deletion review source is unavailable.'
    ));
  end if;

  if to_regclass('public.content_report_reviews') is not null
    and to_regclass('public.content_reports') is not null then
    select coalesce(jsonb_agg(recent.event_data order by recent.occurred_at desc), '[]'::jsonb)
      into v_source_events
    from (
      select jsonb_build_object(
        'category', 'Moderation Activity',
        'event_type', 'Content report review',
        'action', review.action,
        'occurred_at', review.created_at,
        'target_type', report.target_type,
        'report_category', report.category
      ) as event_data,
      review.created_at as occurred_at
      from public.content_report_reviews as review
      join public.content_reports as report on report.id = review.report_id
      order by review.created_at desc, review.id desc
      limit 10
    ) as recent;
    v_events := v_events || v_source_events;
    v_event_source_count := jsonb_array_length(v_source_events);

    v_event_sources := v_event_sources || jsonb_build_array(jsonb_build_object(
      'source_id', 'content_report_reviews',
      'kind', 'workflow',
      'status', 'AVAILABLE',
      'events_returned', v_event_source_count,
      'summary', format('%s recent moderation workflow event(s) were loaded; reviewer IDs, report details, and reasons are excluded.', v_event_source_count)
    ));
  else
    v_event_sources := v_event_sources || jsonb_build_array(jsonb_build_object(
      'source_id', 'content_report_reviews',
      'kind', 'workflow',
      'status', 'MISSING',
      'events_returned', 0,
      'summary', 'The moderation review source is unavailable.'
    ));
  end if;

  if to_regclass('public.protection_events') is not null then
    select coalesce(jsonb_agg(recent.event_data order by recent.occurred_at desc), '[]'::jsonb)
      into v_source_events
    from (
      select jsonb_build_object(
        'category', 'Artwork Protection Activity',
        'event_type', protection.event_type,
        'occurred_at', protection.created_at
      ) as event_data,
      protection.created_at as occurred_at
      from public.protection_events as protection
      order by protection.created_at desc, protection.id desc
      limit 10
    ) as recent;
    v_events := v_events || v_source_events;
    v_event_source_count := jsonb_array_length(v_source_events);

    v_event_sources := v_event_sources || jsonb_build_array(jsonb_build_object(
      'source_id', 'protection_events',
      'kind', 'workflow',
      'status', 'AVAILABLE',
      'events_returned', v_event_source_count,
      'summary', format('%s application protection-activity event(s) were loaded; no attack classification is inferred.', v_event_source_count)
    ));
  else
    v_event_sources := v_event_sources || jsonb_build_array(jsonb_build_object(
      'source_id', 'protection_events',
      'kind', 'workflow',
      'status', 'MISSING',
      'events_returned', 0,
      'summary', 'The artwork protection-activity source is unavailable.'
    ));
  end if;

  v_incident_source_configured :=
    to_regclass('public.security_incidents') is not null
    or to_regclass('public.security_incident_events') is not null;

  v_event_sources := v_event_sources || jsonb_build_array(jsonb_build_object(
    'source_id', 'security_incidents',
    'kind', 'incident',
    'status', case when v_incident_source_configured then 'NOT_INTEGRATED' else 'MISSING' end,
    'events_returned', 0,
    'summary', case
      when v_incident_source_configured then 'A possible incident table exists but is not validated or integrated.'
      else 'No dedicated security-incident source is configured.'
    end
  ));

  return jsonb_build_object(
    'schema_version', 1,
    'checked_at', v_checked_at,
    'areas_included', jsonb_build_array(
      'Database & RLS',
      'RPC & Function Security',
      'Storage Security',
      'Authentication & Account Protection',
      'Platform Staff Authorization',
      'Security Events & Privileged Activity'
    ),
    'checks', v_checks,
    'events', v_events,
    'event_sources', v_event_sources,
    'incident_source_configured', v_incident_source_configured
  );
end;
$function$;

alter function public.get_platform_security_analysis() owner to postgres;
revoke all on function public.get_platform_security_analysis() from public, anon, authenticated, service_role;
grant execute on function public.get_platform_security_analysis() to authenticated;

commit;
