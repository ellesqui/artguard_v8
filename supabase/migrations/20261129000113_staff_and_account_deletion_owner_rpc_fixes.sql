begin;

do $$
declare
  v_review_table oid := to_regclass('public.account_deletion_request_reviews');
  v_review_columns text[];
  v_review_constraints text[];
  v_review_indexes text[];
  v_definition text;
  v_status_constraint oid;
  v_status_index record;
begin
  if to_regclass('public.account_deletion_requests') is null then
    raise exception 'Account deletion review requires public.account_deletion_requests';
  end if;

  if v_review_table is null then
    create table public.account_deletion_request_reviews (
      id uuid not null default gen_random_uuid(),
      request_id uuid not null,
      reviewer_id uuid not null,
      action text not null,
      reason text,
      created_at timestamptz not null default clock_timestamp(),
      constraint account_deletion_request_reviews_pkey primary key (id),
      constraint account_deletion_request_reviews_request_id_fkey
        foreign key (request_id)
        references public.account_deletion_requests(id)
        on delete restrict,
      constraint account_deletion_request_reviews_action_check
        check (action in ('IN_REVIEW', 'APPROVED', 'REJECTED')),
      constraint account_deletion_request_reviews_decision_reason_check
        check (action = 'IN_REVIEW' or nullif(btrim(reason), '') is not null),
      constraint account_deletion_request_reviews_reason_length_check
        check (reason is null or char_length(reason) <= 2000)
    );
    create unique index account_deletion_request_reviews_request_action_idx
      on public.account_deletion_request_reviews(request_id, action);
    create index account_deletion_request_reviews_request_created_idx
      on public.account_deletion_request_reviews(request_id, created_at, id);
    alter table public.account_deletion_request_reviews enable row level security;
    alter table public.account_deletion_request_reviews owner to postgres;
    revoke all on public.account_deletion_request_reviews from public, anon, authenticated;
    grant all on public.account_deletion_request_reviews to service_role;
  else
    select array_agg(column_name::text order by ordinal_position)
      into v_review_columns
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'account_deletion_request_reviews';
    if v_review_columns is distinct from array['id', 'request_id', 'reviewer_id', 'action', 'reason', 'created_at']::text[] then
      raise exception 'Existing account deletion review table has an incompatible column set';
    end if;

    if exists (
      select 1
      from (values
        ('id', 'uuid', 'NO', 'gen_random_uuid()'),
        ('request_id', 'uuid', 'NO', null),
        ('reviewer_id', 'uuid', 'NO', null),
        ('action', 'text', 'NO', null),
        ('reason', 'text', 'YES', null),
        ('created_at', 'timestamp with time zone', 'NO', 'clock_timestamp()')
      ) as expected(column_name, data_type, is_nullable, column_default)
      left join information_schema.columns as actual
        on actual.table_schema = 'public'
       and actual.table_name = 'account_deletion_request_reviews'
       and actual.column_name = expected.column_name
      where actual.column_name is null
        or actual.data_type <> expected.data_type
        or actual.is_nullable <> expected.is_nullable
        or (
          expected.column_default is not null
          and lower(regexp_replace(actual.column_default, '\s+', '', 'g'))
            <> lower(regexp_replace(expected.column_default, '\s+', '', 'g'))
        )
        or (expected.column_default is null and actual.column_default is not null)
    ) then
      raise exception 'Existing account deletion review table has incompatible column types, nullability, or defaults';
    end if;

    select array_agg(conname::text order by conname)
      into v_review_constraints
    from pg_constraint
    where conrelid = v_review_table;
    if v_review_constraints is distinct from array[
      'account_deletion_request_reviews_action_check',
      'account_deletion_request_reviews_decision_reason_check',
      'account_deletion_request_reviews_pkey',
      'account_deletion_request_reviews_reason_length_check',
      'account_deletion_request_reviews_request_id_fkey'
    ]::text[] then
      raise exception 'Existing account deletion review table has incompatible constraints';
    end if;

    if not exists (
      select 1 from pg_constraint
      where conrelid = v_review_table
        and conname = 'account_deletion_request_reviews_pkey'
        and contype = 'p'
        and conkey = array[(select attnum from pg_attribute where attrelid = v_review_table and attname = 'id')]::smallint[]
    ) or not exists (
      select 1 from pg_constraint
      where conrelid = v_review_table
        and conname = 'account_deletion_request_reviews_request_id_fkey'
        and contype = 'f'
        and confrelid = 'public.account_deletion_requests'::regclass
        and confdeltype = 'r'
        and conkey = array[(select attnum from pg_attribute where attrelid = v_review_table and attname = 'request_id')]::smallint[]
        and confkey = array[(select attnum from pg_attribute where attrelid = 'public.account_deletion_requests'::regclass and attname = 'id')]::smallint[]
    ) then
      raise exception 'Existing account deletion review primary or foreign key is incompatible';
    end if;

    if not exists (
      select 1 from pg_constraint
      where conrelid = v_review_table
        and conname = 'account_deletion_request_reviews_action_check'
        and contype = 'c'
        and lower(regexp_replace(pg_get_constraintdef(oid), '\s+', '', 'g'))
          = 'check((action=any(array[''in_review''::text,''approved''::text,''rejected''::text])))'
    ) or not exists (
      select 1 from pg_constraint
      where conrelid = v_review_table
        and conname = 'account_deletion_request_reviews_decision_reason_check'
        and contype = 'c'
        and lower(regexp_replace(pg_get_constraintdef(oid), '\s+', '', 'g'))
          = 'check(((action=''in_review''::text)or(nullif(btrim(reason),''''::text)isnotnull)))'
    ) or not exists (
      select 1 from pg_constraint
      where conrelid = v_review_table
        and conname = 'account_deletion_request_reviews_reason_length_check'
        and contype = 'c'
        and lower(regexp_replace(pg_get_constraintdef(oid), '\s+', '', 'g'))
          = 'check(((reasonisnull)or(char_length(reason)<=2000)))'
    ) then
      raise exception 'Existing account deletion review checks are incompatible';
    end if;

    select array_agg(index_class.relname order by index_class.relname)
      into v_review_indexes
    from pg_index as index
    join pg_class as index_class on index_class.oid = index.indexrelid
    where index.indrelid = v_review_table;
    if v_review_indexes is distinct from array[
      'account_deletion_request_reviews_pkey',
      'account_deletion_request_reviews_request_action_idx',
      'account_deletion_request_reviews_request_created_idx'
    ]::text[] then
      raise exception 'Existing account deletion review table has incompatible indexes';
    end if;

    if not exists (
      select 1 from pg_index as index
      where index.indrelid = v_review_table
        and index.indexrelid = 'public.account_deletion_request_reviews_request_action_idx'::regclass
        and index.indisunique
        and index.indisvalid
        and index.indisready
        and index.indpred is null
        and (select amname from pg_am where oid = (select relam from pg_class where oid = index.indexrelid)) = 'btree'
        and index.indkey::text = (
          select string_agg(attnum::text, ' ' order by ordinal)
          from unnest(array[
            (select attnum from pg_attribute where attrelid = v_review_table and attname = 'request_id'),
            (select attnum from pg_attribute where attrelid = v_review_table and attname = 'action')
          ]::smallint[]) with ordinality as expected(attnum, ordinal)
        )
    ) or not exists (
      select 1 from pg_index as index
      where index.indrelid = v_review_table
        and index.indexrelid = 'public.account_deletion_request_reviews_request_created_idx'::regclass
        and not index.indisunique
        and index.indisvalid
        and index.indisready
        and index.indpred is null
        and (select amname from pg_am where oid = (select relam from pg_class where oid = index.indexrelid)) = 'btree'
        and index.indkey::text = (
          select string_agg(attnum::text, ' ' order by ordinal)
          from unnest(array[
            (select attnum from pg_attribute where attrelid = v_review_table and attname = 'request_id'),
            (select attnum from pg_attribute where attrelid = v_review_table and attname = 'created_at'),
            (select attnum from pg_attribute where attrelid = v_review_table and attname = 'id')
          ]::smallint[]) with ordinality as expected(attnum, ordinal)
        )
    ) then
      raise exception 'Existing account deletion review indexes are incompatible';
    end if;

    if not exists (
      select 1 from pg_class where oid = v_review_table
        and relrowsecurity
        and pg_get_userbyid(relowner) = 'postgres'
    ) or exists (
      select 1 from pg_policy where polrelid = v_review_table
    ) or has_table_privilege('anon', v_review_table, 'SELECT')
      or has_table_privilege('authenticated', v_review_table, 'SELECT')
      or not has_table_privilege('service_role', v_review_table, 'SELECT')
      or not has_table_privilege('service_role', v_review_table, 'INSERT')
      or not has_table_privilege('service_role', v_review_table, 'UPDATE')
      or not has_table_privilege('service_role', v_review_table, 'DELETE')
      or not has_table_privilege('service_role', v_review_table, 'TRUNCATE')
      or not has_table_privilege('service_role', v_review_table, 'REFERENCES')
      or not has_table_privilege('service_role', v_review_table, 'TRIGGER')
      or exists (
        select 1
        from pg_attribute as attribute,
             unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) as privilege(name)
        where attribute.attrelid = v_review_table
          and attribute.attnum > 0
          and (
            has_column_privilege('anon', v_review_table, attribute.attname, privilege.name)
            or has_column_privilege('authenticated', v_review_table, attribute.attname, privilege.name)
          )
      ) then
      raise exception 'Existing account deletion review table RLS or privileges are incompatible';
    end if;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.account_deletion_requests'::regclass
      and conname = 'account_deletion_requests_status_check'
  ) then
    alter table public.account_deletion_requests
      add constraint account_deletion_requests_status_check
      check (status in ('PENDING', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'COMPLETED', 'CANCELLED'));
  else
    select oid into v_status_constraint
    from pg_constraint
    where conrelid = 'public.account_deletion_requests'::regclass
      and conname = 'account_deletion_requests_status_check'
      and contype = 'c';
    if v_status_constraint is null
      or lower(regexp_replace(pg_get_constraintdef(v_status_constraint), '\s+', '', 'g'))
        <> 'check((status=any(array[''pending''::text,''in_review''::text,''approved''::text,''rejected''::text,''completed''::text,''cancelled''::text])))' then
      raise exception 'Existing account deletion request status constraint is incompatible';
    end if;
  end if;

  if to_regclass('public.account_deletion_requests_one_open_per_user_idx') is null then
    create unique index account_deletion_requests_one_open_per_user_idx
      on public.account_deletion_requests(user_id)
      where status in ('PENDING', 'IN_REVIEW', 'APPROVED');
  else
    select index.indisunique,
           index.indisvalid,
           index.indisready,
           index.indpred,
           index.indkey::text,
           pg_get_expr(index.indpred, index.indrelid) as predicate,
           access_method.amname
      into v_status_index
    from pg_index as index
    join pg_class as index_class on index_class.oid = index.indexrelid
    join pg_am as access_method on access_method.oid = index_class.relam
    where index.indexrelid = 'public.account_deletion_requests_one_open_per_user_idx'::regclass;
    v_definition := lower(regexp_replace(coalesce(v_status_index.predicate, ''), '\s+', '', 'g'));
    if v_status_index.indisunique is not true
      or v_status_index.indisvalid is not true
      or v_status_index.indisready is not true
      or v_status_index.amname <> 'btree'
      or v_status_index.indkey::text <> (select attnum::text from pg_attribute
        where attrelid = 'public.account_deletion_requests'::regclass and attname = 'user_id')
      or v_definition <> '(status=any(array[''pending''::text,''in_review''::text,''approved''::text]))' then
      raise exception 'Existing open account deletion request index is incompatible';
    end if;
  end if;
end;
$$;

do $$
declare
  v_dependency record;
  v_argument_names text[];
  v_argument_modes "char"[];
  v_argument_types oid[];
  v_function_arguments text;
  v_return_type oid;
  v_default_argument_count smallint;
  v_function oid;
  v_actual_type text;
  v_helper_definition text;
  v_active_work_guard_definition text;
  v_write_guard_definition text;
  v_writable_account_definition text;
  v_commission_insert_guard_definition text;
  v_table_name text;
  v_column_name text;
  v_privilege text;
begin
  if to_regclass('public.profiles') is null
    or to_regclass('auth.users') is null
    or to_regclass('public.platform_staff_memberships') is null
    or to_regclass('public.platform_staff_audit') is null
    or to_regclass('public.account_lifecycle') is null
    or to_regclass('public.account_deletion_requests') is null
    or to_regclass('public.account_deletion_request_reviews') is null
    or to_regclass('public.commissions') is null
    or to_regclass('public.commission_payments') is null
    or to_regclass('public.commission_posts') is null
    or to_regclass('public.commission_post_applications') is null then
    raise exception 'Staff and account deletion RPC correction requires existing staff, account lifecycle, and commission tables';
  end if;

  if to_regprocedure('auth.uid()') is null
    or to_regprocedure('public.is_current_user_platform_owner()') is null
    or to_regprocedure('public.assert_account_has_no_active_work(uuid)') is null
    or to_regprocedure('public.guard_account_write()') is null
    or to_regprocedure('public.is_account_writable(uuid)') is null
    or to_regprocedure('public.require_writable_commission_participants()') is null then
    raise exception 'Staff and account deletion RPC correction requires auth.uid(), Owner and active-work helpers, and account-write guards';
  end if;

  select proc.prorettype
    into v_return_type
  from pg_proc as proc
  where proc.oid = to_regprocedure('auth.uid()');
  if v_return_type <> 'uuid'::regtype::oid then
    raise exception 'Staff and account deletion RPC correction requires auth.uid() to return uuid';
  end if;

  select proc.proowner, proc.prosecdef, proc.proconfig, proc.prorettype
    into v_dependency
  from pg_proc as proc
  where proc.oid = to_regprocedure('public.assert_account_has_no_active_work(uuid)');
  if pg_get_userbyid(v_dependency.proowner) <> 'postgres'
    or v_dependency.prosecdef is not true
    or v_dependency.prorettype <> 'void'::regtype::oid
    or not ('search_path=pg_catalog, public, pg_temp' = any(v_dependency.proconfig)) then
    raise exception 'The active-work guard must remain postgres-owned, SECURITY DEFINER, void-returning, and fixed-search-path';
  end if;
  v_active_work_guard_definition := lower(regexp_replace(
    pg_get_functiondef(to_regprocedure('public.assert_account_has_no_active_work(uuid)')),
    '\s+',
    ' ',
    'g'
  ));
  if position('commission.status in (''requested'', ''accepted'', ''in_progress'', ''revision_requested'')' in v_active_work_guard_definition) = 0
    or position('payment.status = ''pending''' in v_active_work_guard_definition) = 0
    or position('payment.status = ''paid''' in v_active_work_guard_definition) = 0
    or position('commission.status = ''cancelled''' in v_active_work_guard_definition) = 0
    or position('post.status in (''open'', ''selected'')' in v_active_work_guard_definition) = 0
    or position('application.status = ''pending''' in v_active_work_guard_definition) = 0 then
    raise exception 'The active-work guard must preserve commission, payment, post, and application eligibility checks';
  end if;

  select proc.proowner, proc.prosecdef, proc.proconfig, proc.prorettype
    into v_dependency
  from pg_proc as proc
  where proc.oid = to_regprocedure('public.guard_account_write()');
  if pg_get_userbyid(v_dependency.proowner) <> 'postgres'
    or v_dependency.prosecdef is not true
    or v_dependency.prorettype <> 'trigger'::regtype::oid
    or not coalesce('search_path=pg_catalog, public, pg_temp' = any(v_dependency.proconfig), false) then
    raise exception 'The account-write guard must remain postgres-owned, SECURITY DEFINER, trigger-returning, and fixed-search-path';
  end if;
  v_write_guard_definition := lower(regexp_replace(
    pg_get_functiondef(to_regprocedure('public.guard_account_write()')),
    '\s+',
    ' ',
    'g'
  ));
  if position('for key share' in v_write_guard_definition) = 0
    or position('request.status in (''pending'', ''in_review'', ''approved'')' in v_write_guard_definition) = 0 then
    raise exception 'Account-write guards must lock lifecycle rows and reject accounts with open deletion requests';
  end if;

  select proc.proowner, proc.prosecdef, proc.proconfig, proc.prorettype
    into v_dependency
  from pg_proc as proc
  where proc.oid = to_regprocedure('public.is_account_writable(uuid)');
  if pg_get_userbyid(v_dependency.proowner) <> 'postgres'
    or v_dependency.prosecdef is not true
    or v_dependency.prorettype <> 'boolean'::regtype::oid
    or not coalesce('search_path=pg_catalog, public, pg_temp' = any(v_dependency.proconfig), false) then
    raise exception 'The account-writable helper must remain postgres-owned, SECURITY DEFINER, boolean-returning, and fixed-search-path';
  end if;
  v_writable_account_definition := lower(regexp_replace(
    pg_get_functiondef(to_regprocedure('public.is_account_writable(uuid)')),
    '\s+',
    ' ',
    'g'
  ));
  if position('for key share' in v_writable_account_definition) = 0
    or position('request.status in (''pending'', ''in_review'', ''approved'')' in v_writable_account_definition) = 0 then
    raise exception 'Commission account-writable checks must lock lifecycle rows and reject open deletion requests';
  end if;

  select proc.proowner, proc.prosecdef, proc.proconfig, proc.prorettype
    into v_dependency
  from pg_proc as proc
  where proc.oid = to_regprocedure('public.require_writable_commission_participants()');
  if pg_get_userbyid(v_dependency.proowner) <> 'postgres'
    or v_dependency.prosecdef is not true
    or v_dependency.prorettype <> 'trigger'::regtype::oid
    or not coalesce('search_path=pg_catalog, public, pg_temp' = any(v_dependency.proconfig), false) then
    raise exception 'The commission participant guard must remain postgres-owned, SECURITY DEFINER, trigger-returning, and fixed-search-path';
  end if;
  v_commission_insert_guard_definition := lower(regexp_replace(
    pg_get_functiondef(to_regprocedure('public.require_writable_commission_participants()')),
    '\s+',
    ' ',
    'g'
  ));
  if position('public.is_account_writable(new.client_id)' in v_commission_insert_guard_definition) = 0
    or position('public.is_account_writable(new.artist_id)' in v_commission_insert_guard_definition) = 0 then
    raise exception 'New commissions must validate both participants through the lifecycle-locking account-writable helper';
  end if;

  foreach v_table_name in array array['profiles', 'commissions', 'commission_payments', 'commission_posts', 'commission_post_applications']
  loop
    if not exists (
      select 1
      from pg_trigger as trigger
      where trigger.tgrelid = format('public.%I', v_table_name)::regclass
        and trigger.tgname = 'artguard_account_write_guard'
        and not trigger.tgisinternal
        and trigger.tgenabled in ('O', 'A')
        and trigger.tgfoid = to_regprocedure('public.guard_account_write()')
    ) then
      raise exception 'The lifecycle-locking account-write trigger is missing or disabled on public.%', v_table_name;
    end if;
  end loop;

  if not exists (
    select 1
    from pg_trigger as trigger
    where trigger.tgrelid = 'public.commissions'::regclass
      and trigger.tgname = 'commissions_require_writable_participants'
      and not trigger.tgisinternal
      and trigger.tgenabled in ('O', 'A')
      and trigger.tgfoid = to_regprocedure('public.require_writable_commission_participants()')
  ) then
    raise exception 'The lifecycle-locking commission participant trigger is missing or disabled';
  end if;

  for v_dependency in
    select required.table_name, required.column_name
    from (values
      ('profiles', 'id'),
      ('profiles', 'name'),
      ('profiles', 'username'),
      ('profiles', 'role'),
      ('platform_staff_memberships', 'user_id'),
      ('platform_staff_memberships', 'role'),
      ('platform_staff_memberships', 'status'),
      ('platform_staff_memberships', 'appointed_at'),
      ('platform_staff_memberships', 'appointed_by'),
      ('platform_staff_memberships', 'revoked_at'),
      ('platform_staff_memberships', 'revoked_by'),
      ('platform_staff_memberships', 'revocation_reason'),
      ('platform_staff_audit', 'event_id'),
      ('platform_staff_audit', 'actor_id'),
      ('platform_staff_audit', 'target_user_id'),
      ('platform_staff_audit', 'action'),
      ('platform_staff_audit', 'staff_role'),
      ('platform_staff_audit', 'reason'),
      ('platform_staff_audit', 'created_at'),
      ('account_lifecycle', 'user_id'),
      ('account_lifecycle', 'status'),
      ('account_deletion_requests', 'id'),
      ('account_deletion_requests', 'user_id'),
      ('account_deletion_requests', 'status'),
      ('account_deletion_requests', 'requested_at'),
      ('account_deletion_requests', 'reviewed_at'),
      ('account_deletion_request_reviews', 'request_id'),
      ('account_deletion_request_reviews', 'id'),
      ('account_deletion_request_reviews', 'reviewer_id'),
      ('account_deletion_request_reviews', 'action'),
      ('account_deletion_request_reviews', 'reason'),
      ('account_deletion_request_reviews', 'created_at'),
      ('commissions', 'client_id'),
      ('commissions', 'artist_id'),
      ('commissions', 'status'),
      ('commission_payments', 'payer_id'),
      ('commission_payments', 'payee_id'),
      ('commission_payments', 'commission_id'),
      ('commission_payments', 'status'),
      ('commissions', 'id'),
      ('commission_posts', 'client_id'),
      ('commission_posts', 'status'),
      ('commission_post_applications', 'artist_id'),
      ('commission_post_applications', 'status')
    ) as required(table_name, column_name)
    where not exists (
      select 1
      from information_schema.columns as actual
      where actual.table_schema = 'public'
        and actual.table_name = required.table_name
        and actual.column_name = required.column_name
    )
  loop
    raise exception 'Staff and account deletion RPC correction requires public.%.% column',
      v_dependency.table_name, v_dependency.column_name;
  end loop;

  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'auth'
      and table_name = 'users'
      and column_name = 'id'
  ) or not exists (
    select 1
    from information_schema.columns
    where table_schema = 'auth'
      and table_name = 'users'
      and column_name = 'email'
  ) then
    raise exception 'Staff and account deletion RPC correction requires auth.users.id and auth.users.email';
  end if;

  for v_dependency in
    select required.table_name, required.column_name, required.expected_type
    from (values
      ('profiles', 'id', 'uuid'),
      ('profiles', 'name', 'string'),
      ('profiles', 'username', 'string'),
      ('profiles', 'role', 'string'),
      ('platform_staff_memberships', 'user_id', 'uuid'),
      ('platform_staff_memberships', 'role', 'string'),
      ('platform_staff_memberships', 'status', 'string'),
      ('platform_staff_memberships', 'appointed_at', 'timestamptz'),
      ('platform_staff_memberships', 'appointed_by', 'uuid'),
      ('platform_staff_memberships', 'revoked_at', 'timestamptz'),
      ('platform_staff_memberships', 'revoked_by', 'uuid'),
      ('platform_staff_memberships', 'revocation_reason', 'string'),
      ('platform_staff_audit', 'event_id', 'uuid'),
      ('platform_staff_audit', 'actor_id', 'uuid'),
      ('platform_staff_audit', 'target_user_id', 'uuid'),
      ('platform_staff_audit', 'action', 'string'),
      ('platform_staff_audit', 'staff_role', 'string'),
      ('platform_staff_audit', 'reason', 'string'),
      ('platform_staff_audit', 'created_at', 'timestamptz'),
      ('account_lifecycle', 'user_id', 'uuid'),
      ('account_lifecycle', 'status', 'string'),
      ('account_deletion_requests', 'id', 'uuid'),
      ('account_deletion_requests', 'user_id', 'uuid'),
      ('account_deletion_requests', 'status', 'string'),
      ('account_deletion_requests', 'requested_at', 'timestamptz'),
      ('account_deletion_requests', 'reviewed_at', 'timestamptz'),
      ('account_deletion_request_reviews', 'request_id', 'uuid'),
      ('account_deletion_request_reviews', 'id', 'uuid'),
      ('account_deletion_request_reviews', 'reviewer_id', 'uuid'),
      ('account_deletion_request_reviews', 'action', 'string'),
      ('account_deletion_request_reviews', 'reason', 'string'),
      ('account_deletion_request_reviews', 'created_at', 'timestamptz'),
      ('commissions', 'client_id', 'uuid'),
      ('commissions', 'artist_id', 'uuid'),
      ('commissions', 'status', 'string'),
      ('commission_payments', 'payer_id', 'uuid'),
      ('commission_payments', 'payee_id', 'uuid'),
      ('commission_payments', 'commission_id', 'uuid'),
      ('commission_payments', 'status', 'string'),
      ('commissions', 'id', 'uuid'),
      ('commission_posts', 'client_id', 'uuid'),
      ('commission_posts', 'status', 'string'),
      ('commission_post_applications', 'artist_id', 'uuid'),
      ('commission_post_applications', 'status', 'string')
    ) as required(table_name, column_name, expected_type)
  loop
    select format_type(attribute.atttypid, attribute.atttypmod)
      into v_actual_type
    from pg_attribute as attribute
    where attribute.attrelid = format('public.%I', v_dependency.table_name)::regclass
      and attribute.attname = v_dependency.column_name
      and not attribute.attisdropped;

    if v_dependency.expected_type = 'uuid' and v_actual_type <> 'uuid'
      or v_dependency.expected_type = 'timestamptz' and v_actual_type <> 'timestamp with time zone'
      or v_dependency.expected_type = 'string'
        and v_actual_type <> 'text'
        and v_actual_type not like 'character varying%' then
      raise exception 'Staff and account deletion RPC correction requires public.%.% to have a compatible % type (found %)',
        v_dependency.table_name,
        v_dependency.column_name,
        v_dependency.expected_type,
        v_actual_type;
    end if;
  end loop;

  select format_type(attribute.atttypid, attribute.atttypmod)
    into v_actual_type
  from pg_attribute as attribute
  where attribute.attrelid = 'auth.users'::regclass
    and attribute.attname = 'id'
    and not attribute.attisdropped;
  if v_actual_type <> 'uuid' then
    raise exception 'Staff and account deletion RPC correction requires auth.users.id to be uuid';
  end if;

  select format_type(attribute.atttypid, attribute.atttypmod)
    into v_actual_type
  from pg_attribute as attribute
  where attribute.attrelid = 'auth.users'::regclass
    and attribute.attname = 'email'
    and not attribute.attisdropped;
  if v_actual_type <> 'text' and v_actual_type not like 'character varying%' then
    raise exception 'Staff and account deletion RPC correction requires auth.users.email to be text-compatible';
  end if;

  if not exists (select 1 from pg_roles where rolname = 'postgres')
    or not exists (select 1 from pg_roles where rolname = 'anon')
    or not exists (select 1 from pg_roles where rolname = 'authenticated')
    or not exists (select 1 from pg_roles where rolname = 'service_role') then
    raise exception 'Staff and account deletion RPC correction requires postgres, anon, authenticated, and service_role roles';
  end if;

  if current_user <> 'postgres'
    and not exists (select 1 from pg_roles where rolname = current_user and rolsuper)
    and not pg_has_role(current_user, 'postgres', 'SET') then
    raise exception 'Migration role cannot assign function ownership to postgres';
  end if;

  select proc.proowner, proc.prosecdef, proc.proconfig, proc.prorettype
    into v_dependency
  from pg_proc as proc
  where proc.oid = to_regprocedure('public.is_current_user_platform_owner()');
  v_helper_definition := lower(regexp_replace(
    pg_get_functiondef(to_regprocedure('public.is_current_user_platform_owner()')),
    '\s+',
    ' ',
    'g'
  ));
  if pg_get_userbyid(v_dependency.proowner) <> 'postgres'
    or v_dependency.prosecdef is not true
    or v_dependency.prorettype <> 'boolean'::regtype::oid
    or not ('search_path=pg_catalog, public, auth, pg_temp' = any(v_dependency.proconfig))
    or position('membership.user_id = auth.uid()' in v_helper_definition) = 0
    or position('membership.role = ''owner''' in v_helper_definition) = 0
    or position('membership.status = ''active''' in v_helper_definition) = 0 then
    raise exception 'The active platform Owner helper is missing its expected owner, SECURITY DEFINER, search_path, return type, or active-membership check';
  end if;

  for v_dependency in
    select required.table_name
    from (values
      ('platform_staff_memberships'),
      ('platform_staff_audit'),
      ('account_lifecycle'),
      ('account_deletion_requests'),
      ('account_deletion_request_reviews')
    ) as required(table_name)
  loop
    if not exists (
      select 1
      from pg_class as relation
      where relation.oid = format('public.%I', v_dependency.table_name)::regclass
        and relation.relrowsecurity is true
    ) then
      raise exception 'Staff and account deletion RPC correction requires RLS enabled on public.%', v_dependency.table_name;
    end if;
  end loop;

  if not exists (
    select 1
    from pg_policy as policy
    where policy.polrelid = 'public.account_deletion_requests'::regclass
      and policy.polcmd = 'r'
      and policy.polroles = array['authenticated'::regrole::oid]
      and lower(regexp_replace(
        regexp_replace(coalesce(pg_get_expr(policy.polqual, policy.polrelid), ''), '^\((.*)\)$', '\1'),
        '\s+',
        '',
        'g'
      )) = 'user_id=auth.uid()'
  ) then
    raise exception 'Account deletion requests require the existing authenticated own-request SELECT policy';
  end if;

  if exists (
    select 1
    from pg_policy as policy
    where policy.polrelid = 'public.account_deletion_requests'::regclass
      and policy.polcmd in ('r', '*')
      and ('authenticated'::regrole::oid = any(policy.polroles) or 0::oid = any(policy.polroles))
      and not (
        policy.polcmd = 'r'
        and policy.polroles = array['authenticated'::regrole::oid]
        and lower(regexp_replace(
          regexp_replace(coalesce(pg_get_expr(policy.polqual, policy.polrelid), ''), '^\((.*)\)$', '\1'),
          '\s+',
          '',
          'g'
        )) = 'user_id=auth.uid()'
      )
  ) then
    raise exception 'Account deletion requests cannot have a broader SELECT policy for authenticated users';
  end if;

  foreach v_table_name in array array['platform_staff_memberships', 'platform_staff_audit']
  loop
    foreach v_privilege in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']
    loop
      if has_table_privilege('anon', format('public.%I', v_table_name), v_privilege)
        or has_table_privilege('authenticated', format('public.%I', v_table_name), v_privilege)
        or has_table_privilege('service_role', format('public.%I', v_table_name), v_privilege) then
        raise exception 'Direct % access to public.% must remain revoked from anon, authenticated, and service_role',
          v_privilege, v_table_name;
      end if;
    end loop;
  end loop;

  foreach v_table_name in array array['account_lifecycle', 'account_deletion_requests', 'account_deletion_request_reviews']
  loop
    foreach v_privilege in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']
    loop
      if has_table_privilege('anon', format('public.%I', v_table_name), v_privilege)
        or has_table_privilege('authenticated', format('public.%I', v_table_name), v_privilege) then
        raise exception 'Direct % access to public.% must remain revoked from anon and authenticated',
          v_privilege, v_table_name;
      end if;
    end loop;
  end loop;

  foreach v_column_name in array array['status', 'requested_at', 'reviewed_at', 'completed_at']
  loop
    if not has_column_privilege(
      'authenticated',
      'public.account_deletion_requests',
      v_column_name,
      'SELECT'
    ) then
      raise exception 'Authenticated must retain the existing SELECT grant on public.account_deletion_requests.%', v_column_name;
    end if;
  end loop;

  if exists (
    select 1
    from pg_attribute as attribute,
         unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) as privilege(name)
    where attribute.attrelid in (
      'public.account_lifecycle'::regclass,
      'public.account_deletion_requests'::regclass
    )
      and attribute.attnum > 0
      and (
        has_column_privilege('anon', attribute.attrelid, attribute.attname, privilege.name)
        or (
          attribute.attrelid = 'public.account_lifecycle'::regclass
          and has_column_privilege('authenticated', attribute.attrelid, attribute.attname, privilege.name)
        )
        or (
          attribute.attrelid = 'public.account_deletion_requests'::regclass
          and has_column_privilege('authenticated', attribute.attrelid, attribute.attname, privilege.name)
          and (
            privilege.name <> 'SELECT'
            or attribute.attname not in ('status', 'requested_at', 'reviewed_at', 'completed_at')
          )
        )
      )
  ) then
    raise exception 'Sensitive account lifecycle column privileges are incompatible with the verified Original grants';
  end if;

  if exists (
    select 1
    from pg_proc as proc
    where proc.pronamespace = 'public'::regnamespace
      and proc.proname in (
        'list_account_deletion_requests_for_admin',
        'get_account_deletion_request_review',
        'review_account_deletion_request'
      )
      and not (
        (proc.proname = 'list_account_deletion_requests_for_admin'
          and pg_get_function_identity_arguments(proc.oid) = '')
        or (proc.proname = 'get_account_deletion_request_review'
          and pg_get_function_identity_arguments(proc.oid) = 'p_request_id uuid')
        or (proc.proname = 'review_account_deletion_request'
          and pg_get_function_identity_arguments(proc.oid) = 'p_request_id uuid, p_action text, p_reason text')
      )
  ) then
    raise exception 'Unexpected overload of an account deletion review RPC exists';
  end if;

  select to_regprocedure('public.list_platform_staff()')::oid
    into v_function;
  if v_function is null then
    raise exception 'Expected existing public.list_platform_staff() function is missing';
  end if;
  select proc.proargnames, proc.proargmodes, proc.proallargtypes, proc.prorettype
    into v_argument_names, v_argument_modes, v_argument_types, v_return_type
  from pg_proc as proc
  where proc.oid = v_function;
  if v_argument_names is distinct from array[
      'staff_user_id', 'email', 'username', 'display_name', 'staff_role', 'status',
      'appointed_at', 'appointed_by', 'appointed_by_email', 'appointed_by_username',
      'revoked_at', 'revoked_by', 'revoked_by_email', 'revoked_by_username',
      'revocation_reason'
    ]::text[]
    or v_argument_modes is distinct from array[
      't'::"char", 't'::"char", 't'::"char", 't'::"char", 't'::"char",
      't'::"char", 't'::"char", 't'::"char", 't'::"char", 't'::"char",
      't'::"char", 't'::"char", 't'::"char", 't'::"char", 't'::"char"
    ]::"char"[]
    or v_argument_types is distinct from array[
      'uuid'::regtype::oid, 'text'::regtype::oid, 'text'::regtype::oid,
      'text'::regtype::oid, 'text'::regtype::oid, 'text'::regtype::oid,
      'timestamptz'::regtype::oid, 'uuid'::regtype::oid, 'text'::regtype::oid,
      'text'::regtype::oid, 'timestamptz'::regtype::oid, 'uuid'::regtype::oid,
      'text'::regtype::oid, 'text'::regtype::oid, 'text'::regtype::oid
    ]::oid[]
    or v_return_type <> 'record'::regtype::oid then
    raise exception 'Existing public.list_platform_staff() return contract does not match the deployed contract';
  end if;

  select to_regprocedure('public.list_platform_staff_audit(uuid)')::oid
    into v_function;
  if v_function is null then
    raise exception 'Expected existing public.list_platform_staff_audit(uuid) function is missing';
  end if;
  select proc.proargnames, proc.proargmodes, proc.proallargtypes, proc.prorettype
    into v_argument_names, v_argument_modes, v_argument_types, v_return_type
  from pg_proc as proc
  where proc.oid = v_function;
  if v_argument_names is distinct from array[
      'p_target_user_id', 'event_id', 'actor_id', 'actor_email', 'actor_username',
      'target_user_id', 'target_email', 'target_username', 'action', 'staff_role',
      'reason', 'created_at'
    ]::text[]
    or v_argument_modes is distinct from array[
      'i'::"char", 't'::"char", 't'::"char", 't'::"char", 't'::"char",
      't'::"char", 't'::"char", 't'::"char", 't'::"char", 't'::"char",
      't'::"char", 't'::"char"
    ]::"char"[]
    or v_argument_types is distinct from array[
      'uuid'::regtype::oid, 'uuid'::regtype::oid, 'uuid'::regtype::oid,
      'text'::regtype::oid, 'text'::regtype::oid, 'uuid'::regtype::oid,
      'text'::regtype::oid, 'text'::regtype::oid, 'text'::regtype::oid,
      'text'::regtype::oid, 'text'::regtype::oid, 'timestamptz'::regtype::oid
    ]::oid[]
    or v_return_type <> 'record'::regtype::oid then
    raise exception 'Existing public.list_platform_staff_audit(uuid) return contract does not match the deployed contract';
  end if;

  select to_regprocedure('public.list_account_deletion_requests_for_admin()')::oid
    into v_function;
  if v_function is not null then
    select proc.proargnames, proc.proargmodes, proc.proallargtypes, proc.prorettype
      into v_argument_names, v_argument_modes, v_argument_types, v_return_type
    from pg_proc as proc
    where proc.oid = v_function;
    if v_argument_names is distinct from array[
        'request_id', 'requester_name', 'requester_username', 'requester_role',
        'status', 'requested_at'
      ]::text[]
      or v_argument_modes is distinct from array[
        't'::"char", 't'::"char", 't'::"char", 't'::"char", 't'::"char", 't'::"char"
      ]::"char"[]
      or v_argument_types is distinct from array[
        'uuid'::regtype::oid, 'text'::regtype::oid, 'text'::regtype::oid,
        'text'::regtype::oid, 'text'::regtype::oid, 'timestamptz'::regtype::oid
      ]::oid[]
      or v_return_type <> 'record'::regtype::oid then
      raise exception 'Existing public.list_account_deletion_requests_for_admin() return contract does not match the expected contract';
    end if;
  end if;

  select to_regprocedure('public.get_account_deletion_request_review(uuid)')::oid
    into v_function;
  if v_function is not null then
    select proc.proargnames, proc.proargmodes, proc.proargtypes::oid[],
           proc.prorettype, proc.pronargdefaults, pg_get_function_arguments(proc.oid)
      into v_argument_names, v_argument_modes, v_argument_types,
           v_return_type, v_default_argument_count, v_function_arguments
    from pg_proc as proc
    where proc.oid = v_function;
    if v_argument_names is distinct from array['p_request_id']::text[]
      or v_argument_modes is not null
      or cardinality(v_argument_types) <> 1
      or v_argument_types[0] <> 'uuid'::regtype::oid
      or v_return_type <> 'jsonb'::regtype::oid
      or v_default_argument_count <> 0
      or v_function_arguments <> 'p_request_id uuid' then
      raise exception 'Existing public.get_account_deletion_request_review(uuid) contract does not match the expected contract';
    end if;
  end if;

  select to_regprocedure('public.review_account_deletion_request(uuid, text, text)')::oid
    into v_function;
  if v_function is not null then
    select proc.proargnames, proc.proargmodes, proc.proargtypes::oid[],
           proc.prorettype, proc.pronargdefaults, pg_get_function_arguments(proc.oid)
      into v_argument_names, v_argument_modes, v_argument_types,
           v_return_type, v_default_argument_count, v_function_arguments
    from pg_proc as proc
    where proc.oid = v_function;
    if v_argument_names is distinct from array['p_request_id', 'p_action', 'p_reason']::text[]
      or v_argument_modes is not null
      or cardinality(v_argument_types) <> 3
      or v_argument_types[0] <> 'uuid'::regtype::oid
      or v_argument_types[1] <> 'text'::regtype::oid
      or v_argument_types[2] <> 'text'::regtype::oid
      or v_return_type <> 'jsonb'::regtype::oid
      or v_default_argument_count <> 1
      or v_function_arguments <> 'p_request_id uuid, p_action text, p_reason text DEFAULT NULL::text' then
      raise exception 'Existing public.review_account_deletion_request(uuid, text, text) contract does not match the expected contract';
    end if;
  end if;
end;
$$;

create or replace function public.list_platform_staff()
returns table (
  staff_user_id uuid,
  email text,
  username text,
  display_name text,
  staff_role text,
  status text,
  appointed_at timestamptz,
  appointed_by uuid,
  appointed_by_email text,
  appointed_by_username text,
  revoked_at timestamptz,
  revoked_by uuid,
  revoked_by_email text,
  revoked_by_username text,
  revocation_reason text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
begin
  if auth.uid() is null or not public.is_current_user_platform_owner() then
    raise exception using errcode = '42501', message = 'Founder access required';
  end if;

  return query
  select membership.user_id,
         target_user.email::text,
         target_profile.username,
         target_profile.name,
         membership.role,
         membership.status,
         membership.appointed_at,
         membership.appointed_by,
         appointing_user.email::text,
         appointing_profile.username,
         membership.revoked_at,
         membership.revoked_by,
         revoking_user.email::text,
         revoking_profile.username,
         membership.revocation_reason
  from public.platform_staff_memberships as membership
  join auth.users as target_user on target_user.id = membership.user_id
  left join public.profiles as target_profile on target_profile.id = membership.user_id
  join auth.users as appointing_user on appointing_user.id = membership.appointed_by
  left join public.profiles as appointing_profile on appointing_profile.id = membership.appointed_by
  left join auth.users as revoking_user on revoking_user.id = membership.revoked_by
  left join public.profiles as revoking_profile on revoking_profile.id = membership.revoked_by
  order by case membership.role when 'owner' then 0 when 'admin' then 1 else 2 end,
           membership.appointed_at,
           target_user.email;
end;
$$;

create or replace function public.list_platform_staff_audit(p_target_user_id uuid default null)
returns table (
  event_id uuid,
  actor_id uuid,
  actor_email text,
  actor_username text,
  target_user_id uuid,
  target_email text,
  target_username text,
  action text,
  staff_role text,
  reason text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
begin
  if auth.uid() is null or not public.is_current_user_platform_owner() then
    raise exception using errcode = '42501', message = 'Founder access required';
  end if;

  return query
  select audit.event_id,
         audit.actor_id,
         actor_user.email::text,
         actor_profile.username,
         audit.target_user_id,
         target_user.email::text,
         target_profile.username,
         audit.action,
         audit.staff_role,
         audit.reason,
         audit.created_at
  from public.platform_staff_audit as audit
  join auth.users as actor_user on actor_user.id = audit.actor_id
  left join public.profiles as actor_profile on actor_profile.id = audit.actor_id
  join auth.users as target_user on target_user.id = audit.target_user_id
  left join public.profiles as target_profile on target_profile.id = audit.target_user_id
  where p_target_user_id is null or audit.target_user_id = p_target_user_id
  order by audit.created_at desc, audit.event_id desc;
end;
$$;

create or replace function public.list_account_deletion_requests_for_admin()
returns table (
  request_id uuid,
  requester_name text,
  requester_username text,
  requester_role text,
  status text,
  requested_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
begin
  if auth.uid() is null or not public.is_current_user_platform_owner() then
    raise exception using errcode = '42501', message = 'Founder access required';
  end if;

  return query
  select
    request.id,
    coalesce(nullif(profile.name, ''), profile.username, 'Unavailable'),
    profile.username,
    profile.role::text,
    request.status,
    request.requested_at
  from public.account_deletion_requests as request
  left join public.profiles as profile on profile.id = request.user_id
  order by
    case when request.status in ('PENDING', 'IN_REVIEW') then 0 else 1 end,
    request.requested_at desc;
end;
$$;

create or replace function public.get_account_deletion_request_review(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_result jsonb;
begin
  if auth.uid() is null or not public.is_current_user_platform_owner() then
    raise exception using errcode = '42501', message = 'Founder access required';
  end if;

  select jsonb_build_object(
    'request_id', request.id,
    'status', request.status,
    'requested_at', request.requested_at,
    'reviewed_at', request.reviewed_at,
    'requester', jsonb_build_object(
      'name', coalesce(nullif(profile.name, ''), profile.username, 'Unavailable'),
      'username', profile.username,
      'role', profile.role
    ),
    'account_state', jsonb_build_object(
      'lifecycle_status', coalesce(lifecycle.status, 'UNKNOWN'),
      'active_commissions', (
        select count(*)
        from public.commissions as commission
        where (commission.client_id = request.user_id or commission.artist_id = request.user_id)
          and commission.status in ('REQUESTED', 'ACCEPTED', 'IN_PROGRESS', 'REVISION_REQUESTED')
      ),
      'pending_payments', (
        select count(*)
        from public.commission_payments as payment
        where (payment.payer_id = request.user_id or payment.payee_id = request.user_id)
          and payment.status = 'PENDING'
      ),
      'open_commission_posts', (
        select count(*)
        from public.commission_posts as post
        where post.client_id = request.user_id
          and post.status in ('OPEN', 'SELECTED')
      ),
      'pending_applications', (
        select count(*)
        from public.commission_post_applications as application
        where application.artist_id = request.user_id
          and application.status = 'PENDING'
      )
    ),
    'review_history', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'action', review.action,
          'reviewer_name', coalesce(nullif(reviewer.name, ''), reviewer.username, 'Unavailable'),
          'reviewed_at', review.created_at,
          'reason', review.reason
        )
        order by review.created_at, review.id
      )
      from public.account_deletion_request_reviews as review
      left join public.profiles as reviewer on reviewer.id = review.reviewer_id
      where review.request_id = request.id
    ), '[]'::jsonb)
  )
    into v_result
  from public.account_deletion_requests as request
  left join public.profiles as profile on profile.id = request.user_id
  left join public.account_lifecycle as lifecycle on lifecycle.user_id = request.user_id
  where request.id = p_request_id;

  if v_result is null then
    raise exception 'Account deletion request not found';
  end if;

  return v_result;
end;
$$;

create or replace function public.review_account_deletion_request(
  p_request_id uuid,
  p_action text,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_admin_id uuid := auth.uid();
  v_requester_id uuid;
  v_locked_requester_id uuid;
  v_lifecycle_status text;
  v_status text;
  v_reason text := nullif(btrim(p_reason), '');
  v_reviewed_at timestamptz := clock_timestamp();
begin
  if v_admin_id is null or not public.is_current_user_platform_owner() then
    raise exception using errcode = '42501', message = 'Founder access required';
  end if;

  if p_action is null or p_action not in ('IN_REVIEW', 'APPROVED', 'REJECTED') then
    raise exception using errcode = '22023', message = 'Invalid account deletion review action';
  end if;

  if p_action in ('APPROVED', 'REJECTED') and v_reason is null then
    raise exception using errcode = '22023', message = 'A reason is required to approve or reject a request';
  end if;

  if v_reason is not null and char_length(v_reason) > 2000 then
    raise exception using errcode = '22023', message = 'Review reason must be 2000 characters or fewer';
  end if;

  select request.user_id
    into v_requester_id
  from public.account_deletion_requests as request
  where request.id = p_request_id;

  if not found then
    raise exception 'Account deletion request not found';
  end if;

  -- Match the account-write guards' lifecycle-row lock before checking work.
  select lifecycle.status
    into v_lifecycle_status
  from public.account_lifecycle as lifecycle
  where lifecycle.user_id = v_requester_id
  for update;

  if not found then
    raise exception 'Account lifecycle record not found';
  end if;
  if v_lifecycle_status is distinct from 'ACTIVE' then
    raise exception 'Account is not eligible for deletion approval';
  end if;

  select request.user_id, request.status
    into v_locked_requester_id, v_status
  from public.account_deletion_requests as request
  where request.id = p_request_id
  for update;

  if not found then
    raise exception 'Account deletion request not found';
  end if;

  if v_locked_requester_id is distinct from v_requester_id then
    raise exception 'Account deletion request owner changed while reviewing';
  end if;

  if p_action = 'IN_REVIEW' and v_status <> 'PENDING' then
    raise exception 'Only pending requests can be moved into review';
  end if;

  if p_action in ('APPROVED', 'REJECTED') and v_status <> 'IN_REVIEW' then
    raise exception 'Only requests under review can be approved or rejected';
  end if;

  if p_action = 'APPROVED' then
    perform public.assert_account_has_no_active_work(v_requester_id);
  end if;

  update public.account_deletion_requests
  set status = p_action,
      reviewed_at = v_reviewed_at
  where id = p_request_id;

  insert into public.account_deletion_request_reviews (
    request_id,
    reviewer_id,
    action,
    reason,
    created_at
  )
  values (
    p_request_id,
    v_admin_id,
    p_action,
    v_reason,
    v_reviewed_at
  );

  return jsonb_build_object(
    'request_id', p_request_id,
    'status', p_action,
    'reviewed_at', v_reviewed_at
  );
end;
$$;

alter function public.list_platform_staff() owner to postgres;
alter function public.list_platform_staff_audit(uuid) owner to postgres;
alter function public.list_account_deletion_requests_for_admin() owner to postgres;
alter function public.get_account_deletion_request_review(uuid) owner to postgres;
alter function public.review_account_deletion_request(uuid, text, text) owner to postgres;

revoke all on function public.list_platform_staff() from public, anon, authenticated, service_role;
revoke all on function public.list_platform_staff_audit(uuid) from public, anon, authenticated, service_role;
revoke all on function public.list_account_deletion_requests_for_admin() from public, anon, authenticated, service_role;
revoke all on function public.get_account_deletion_request_review(uuid) from public, anon, authenticated, service_role;
revoke all on function public.review_account_deletion_request(uuid, text, text) from public, anon, authenticated, service_role;

grant execute on function public.list_platform_staff() to authenticated;
grant execute on function public.list_platform_staff_audit(uuid) to authenticated;
grant execute on function public.list_account_deletion_requests_for_admin() to authenticated;
grant execute on function public.get_account_deletion_request_review(uuid) to authenticated;
grant execute on function public.review_account_deletion_request(uuid, text, text) to authenticated;

do $$
declare
  v_function record;
begin
  for v_function in
    select proc.oid, proc.proowner, proc.prosecdef, proc.proconfig
    from pg_proc as proc
    where proc.oid in (
      'public.list_platform_staff()'::regprocedure,
      'public.list_platform_staff_audit(uuid)'::regprocedure,
      'public.list_account_deletion_requests_for_admin()'::regprocedure,
      'public.get_account_deletion_request_review(uuid)'::regprocedure,
      'public.review_account_deletion_request(uuid, text, text)'::regprocedure
    )
  loop
    if pg_get_userbyid(v_function.proowner) <> 'postgres'
      or v_function.prosecdef is not true
      or not ('search_path=pg_catalog, public, auth, pg_temp' = any(v_function.proconfig)) then
      raise exception 'Privileged RPC owner, SECURITY DEFINER, or search_path verification failed';
    end if;

    if has_function_privilege('anon', v_function.oid, 'EXECUTE')
      or has_function_privilege('service_role', v_function.oid, 'EXECUTE')
      or not has_function_privilege('authenticated', v_function.oid, 'EXECUTE')
      or exists (
        select 1
        from aclexplode(coalesce(
          (select proc.proacl from pg_proc as proc where proc.oid = v_function.oid),
          acldefault('f', v_function.proowner)
        )) as acl
        where acl.grantee = 0
          and acl.privilege_type = 'EXECUTE'
      ) then
      raise exception 'Privileged RPC EXECUTE ACL verification failed';
    end if;
  end loop;
end;
$$;

commit;
