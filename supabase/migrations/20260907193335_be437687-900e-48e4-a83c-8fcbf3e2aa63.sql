CREATE OR REPLACE FUNCTION public.claim_extract_job_cleanup(
  p_worker_id UUID,
  p_preferred_job_id UUID DEFAULT NULL,
  p_limit INTEGER DEFAULT 6
)
RETURNS TABLE (
  job_id UUID,
  lease_token UUID,
  job_updated_at TIMESTAMPTZ,
  attempt_count INTEGER,
  ownerless BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  sweep_now TIMESTAMPTZ := clock_timestamp();
  bounded_limit INTEGER;
BEGIN
  IF p_worker_id IS NULL THEN
    RAISE EXCEPTION 'worker id is required';
  END IF;
  bounded_limit := LEAST(GREATEST(COALESCE(p_limit, 6), 1), 16);

  WITH expired_lease_candidates AS (
    SELECT expired.job_id
    FROM public.extract_job_cleanup_queue AS expired
    WHERE expired.storage_state = 'leased'
      AND expired.storage_lease_expires_at <= sweep_now
    ORDER BY expired.storage_lease_expires_at, expired.job_id
    FOR UPDATE OF expired SKIP LOCKED
    LIMIT bounded_limit * 2
  )
  UPDATE public.extract_job_cleanup_queue AS expired
  SET
    storage_state = 'retry',
    storage_next_attempt_at = sweep_now,
    storage_lease_owner = NULL,
    storage_lease_token = NULL,
    storage_lease_expires_at = NULL,
    storage_last_error_code = 'lease_expired',
    storage_completed_at = NULL,
    storage_job_updated_at = NULL
  FROM expired_lease_candidates
  WHERE expired.job_id = expired_lease_candidates.job_id
    AND expired.storage_state = 'leased'
    AND expired.storage_lease_expires_at <= sweep_now;

  WITH completed_orphan_candidates AS (
    SELECT queued.job_id
    FROM public.extract_job_cleanup_queue AS queued
    LEFT JOIN public.extract_jobs AS jobs ON jobs.id = queued.job_id
    WHERE queued.storage_state = 'complete'
      AND jobs.id IS NULL
    ORDER BY queued.updated_at, queued.job_id
    FOR UPDATE OF queued SKIP LOCKED
    LIMIT bounded_limit * 2
  )
  DELETE FROM public.extract_job_cleanup_queue AS queued
  USING completed_orphan_candidates
  WHERE queued.job_id = completed_orphan_candidates.job_id
    AND queued.storage_state = 'complete';

  INSERT INTO public.extract_job_cleanup_queue (
    job_id,
    reason,
    storage_next_attempt_at,
    purge_after,
    tombstone_purge_after
  )
  SELECT
    candidate.id,
    CASE WHEN candidate.user_id IS NULL THEN 'ownerless' ELSE 'terminal' END,
    sweep_now,
    CASE
      WHEN candidate.user_id IS NULL THEN sweep_now
      WHEN candidate.status = 'completed'
        THEN COALESCE(candidate.backend_terminal_at, candidate.updated_at) + INTERVAL '15 minutes'
      ELSE COALESCE(candidate.backend_terminal_at, candidate.failed_at, candidate.updated_at) + INTERVAL '5 minutes'
    END,
    CASE
      WHEN candidate.user_id IS NULL THEN sweep_now
      ELSE COALESCE(
        candidate.backend_terminal_at,
        candidate.failed_at,
        candidate.updated_at
      ) + INTERVAL '2 hours'
    END
  FROM public.extract_jobs AS candidate
  LEFT JOIN public.extract_job_cleanup_queue AS queued
    ON queued.job_id = candidate.id
  WHERE queued.job_id IS NULL
    AND candidate.status IN ('completed', 'failed', 'timed_out', 'interrupted')
  ORDER BY candidate.updated_at, candidate.id
  LIMIT bounded_limit * 8
  ON CONFLICT ON CONSTRAINT extract_job_cleanup_queue_pkey DO NOTHING;

  RETURN QUERY
  WITH candidates AS (
    SELECT
      queued.job_id,
      COALESCE(jobs.updated_at, queued.created_at) AS job_updated_at,
      queued.reason = 'ownerless' AS ownerless
    FROM public.extract_job_cleanup_queue AS queued
    LEFT JOIN public.extract_jobs AS jobs ON jobs.id = queued.job_id
    WHERE queued.storage_state IN ('pending', 'retry')
      AND queued.storage_next_attempt_at <= sweep_now
      AND (
        jobs.id IS NULL OR
        jobs.status IN ('completed', 'failed', 'timed_out', 'interrupted')
      )
    ORDER BY
      CASE WHEN queued.job_id = p_preferred_job_id THEN 0 ELSE 1 END,
      queued.storage_next_attempt_at,
      queued.created_at,
      queued.job_id
    FOR UPDATE OF queued SKIP LOCKED
    LIMIT bounded_limit
  ), leased AS (
    UPDATE public.extract_job_cleanup_queue AS queued
    SET
      storage_state = 'leased',
      storage_attempt_count = LEAST(queued.storage_attempt_count + 1, 1000000),
      storage_lease_owner = p_worker_id,
      storage_lease_token = gen_random_uuid(),
      storage_lease_expires_at = sweep_now + INTERVAL '2 minutes',
      storage_last_error_code = NULL,
      storage_completed_at = NULL,
      storage_job_updated_at = NULL
    FROM candidates
    WHERE queued.job_id = candidates.job_id
    RETURNING
      queued.job_id,
      queued.storage_lease_token,
      candidates.job_updated_at,
      queued.storage_attempt_count,
      candidates.ownerless
  )
  SELECT
    leased.job_id,
    leased.storage_lease_token,
    leased.job_updated_at,
    leased.storage_attempt_count,
    leased.ownerless
  FROM leased;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_extract_job_storage_cleanup(
  p_job_id UUID,
  p_lease_token UUID,
  p_job_updated_at TIMESTAMPTZ
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  completed_job UUID;
  completed_orphan UUID;
  stale_job UUID;
BEGIN
  UPDATE public.extract_job_cleanup_queue AS queued
  SET
    storage_state = 'complete',
    storage_lease_owner = NULL,
    storage_lease_token = NULL,
    storage_lease_expires_at = NULL,
    storage_last_error_code = NULL,
    storage_completed_at = clock_timestamp(),
    storage_job_updated_at = jobs.updated_at
  FROM public.extract_jobs AS jobs
  WHERE queued.job_id = p_job_id
    AND queued.storage_state = 'leased'
    AND queued.storage_lease_token = p_lease_token
    AND jobs.id = queued.job_id
    AND jobs.status IN ('completed', 'failed', 'timed_out', 'interrupted')
    AND jobs.updated_at = p_job_updated_at
  RETURNING queued.job_id INTO completed_job;

  IF completed_job IS NOT NULL THEN
    RETURN 'completed';
  END IF;

  DELETE FROM public.extract_job_cleanup_queue AS queued
  WHERE queued.job_id = p_job_id
    AND queued.storage_state = 'leased'
    AND queued.storage_lease_token = p_lease_token
    AND NOT EXISTS (
      SELECT 1
      FROM public.extract_jobs AS jobs
      WHERE jobs.id = queued.job_id
    )
  RETURNING queued.job_id INTO completed_orphan;

  IF completed_orphan IS NOT NULL THEN
    RETURN 'completed';
  END IF;

  UPDATE public.extract_job_cleanup_queue AS queued
  SET
    storage_state = 'retry',
    storage_next_attempt_at = clock_timestamp(),
    storage_lease_owner = NULL,
    storage_lease_token = NULL,
    storage_lease_expires_at = NULL,
    storage_last_error_code = 'stale_job',
    storage_completed_at = NULL,
    storage_job_updated_at = NULL
  WHERE queued.job_id = p_job_id
    AND queued.storage_state = 'leased'
    AND queued.storage_lease_token = p_lease_token
  RETURNING queued.job_id INTO stale_job;

  RETURN CASE WHEN stale_job IS NULL THEN 'lost' ELSE 'stale' END;
END;
$$;

CREATE OR REPLACE FUNCTION public.fail_extract_job_storage_cleanup(
  p_job_id UUID,
  p_lease_token UUID,
  p_error_code TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  attempt_count INTEGER;
  retry_seconds INTEGER;
BEGIN
  IF p_error_code IS NULL OR NOT p_error_code = ANY (ARRAY[
    'storage_list_failed',
    'storage_delete_failed',
    'storage_verify_failed',
    'storage_entry_invalid',
    'completion_write_failed'
  ]::TEXT[]) THEN
    RETURN FALSE;
  END IF;

  SELECT queued.storage_attempt_count
    INTO attempt_count
  FROM public.extract_job_cleanup_queue AS queued
  WHERE queued.job_id = p_job_id
    AND queued.storage_state = 'leased'
    AND queued.storage_lease_token = p_lease_token
  FOR UPDATE;

  IF attempt_count IS NULL THEN
    RETURN FALSE;
  END IF;

  retry_seconds := LEAST(3600, 30 * (1 << LEAST(GREATEST(attempt_count - 1, 0), 7)));
  UPDATE public.extract_job_cleanup_queue AS queued
  SET
    storage_state = 'retry',
    storage_next_attempt_at = clock_timestamp() + make_interval(secs => retry_seconds),
    storage_lease_owner = NULL,
    storage_lease_token = NULL,
    storage_lease_expires_at = NULL,
    storage_last_error_code = p_error_code,
    storage_completed_at = NULL,
    storage_job_updated_at = NULL
  WHERE queued.job_id = p_job_id
    AND queued.storage_state = 'leased'
    AND queued.storage_lease_token = p_lease_token;

  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_extract_jobs_for_reconciliation(
  p_limit INTEGER DEFAULT 3
)
RETURNS TABLE (
  id UUID,
  status TEXT,
  result JSONB,
  error_message TEXT,
  error_code TEXT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  retry_count INTEGER,
  user_id UUID,
  client_request_id UUID,
  intent_digest TEXT,
  upload_completed_at TIMESTAMPTZ,
  payload_scrubbed_at TIMESTAMPTZ,
  backend_job_id TEXT,
  backend_dispatched_at TIMESTAMPTZ,
  backend_last_checked_at TIMESTAMPTZ,
  backend_terminal_at TIMESTAMPTZ,
  next_reconcile_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  sweep_now TIMESTAMPTZ := clock_timestamp();
  bounded_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 3), 1), 3);
BEGIN
  RETURN QUERY
  WITH ranked AS MATERIALIZED (
    SELECT
      jobs.id,
      ROW_NUMBER() OVER (
        PARTITION BY jobs.user_id
        ORDER BY
      COALESCE(
        jobs.next_reconcile_at,
        jobs.backend_dispatched_at,
        jobs.created_at
      ),
          jobs.backend_last_checked_at NULLS FIRST,
          jobs.backend_dispatched_at,
          jobs.id
      ) AS owner_rank,
      COALESCE(
        jobs.next_reconcile_at,
        jobs.backend_dispatched_at,
        jobs.created_at
      ) AS due_at
    FROM public.extract_jobs AS jobs
    WHERE jobs.status IN ('queued', 'processing')
      AND jobs.user_id IS NOT NULL
      AND jobs.upload_completed_at IS NOT NULL
      AND jobs.payload_scrubbed_at IS NULL
      AND jobs.backend_job_id IS NOT NULL
      AND (
        jobs.next_reconcile_at IS NULL OR
        jobs.next_reconcile_at <= sweep_now
      )
  ), candidates AS MATERIALIZED (
    SELECT jobs.id
    FROM public.extract_jobs AS jobs
    JOIN ranked ON ranked.id = jobs.id
    ORDER BY ranked.owner_rank, ranked.due_at, jobs.user_id, jobs.id
    FOR UPDATE OF jobs SKIP LOCKED
    LIMIT bounded_limit
  ), claimed AS (
    UPDATE public.extract_jobs AS jobs
    SET next_reconcile_at = sweep_now + INTERVAL '1 minute'
    FROM candidates
    WHERE jobs.id = candidates.id
      AND jobs.status IN ('queued', 'processing')
      AND jobs.user_id IS NOT NULL
      AND jobs.upload_completed_at IS NOT NULL
      AND jobs.payload_scrubbed_at IS NULL
      AND jobs.backend_job_id IS NOT NULL
      AND (
        jobs.next_reconcile_at IS NULL OR
        jobs.next_reconcile_at <= sweep_now
      )
    RETURNING
      jobs.id,
      jobs.status,
      jobs.result,
      jobs.error_message,
      jobs.error_code,
      jobs.created_at,
      jobs.updated_at,
      jobs.retry_count,
      jobs.user_id,
      jobs.client_request_id,
      jobs.intent_digest,
      jobs.upload_completed_at,
      jobs.payload_scrubbed_at,
      jobs.backend_job_id,
      jobs.backend_dispatched_at,
      jobs.backend_last_checked_at,
      jobs.backend_terminal_at,
      jobs.next_reconcile_at
  )
  SELECT claimed.* FROM claimed;
END;
$$;

CREATE OR REPLACE FUNCTION public.purge_retained_extract_jobs(
  p_limit INTEGER DEFAULT 16
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  purge_now TIMESTAMPTZ := clock_timestamp();
  bounded_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 16), 1), 64);
  deleted_count INTEGER := 0;
BEGIN
  WITH scrub_candidates AS (
    SELECT jobs.id
    FROM public.extract_jobs AS jobs
    JOIN public.extract_job_cleanup_queue AS queued ON queued.job_id = jobs.id
    WHERE queued.purge_after <= purge_now
      AND jobs.status IN ('completed', 'failed', 'timed_out', 'interrupted')
      AND (
        jobs.payload_scrubbed_at IS NULL OR
        jobs.result IS NOT NULL OR
        jobs.error_code IS NOT NULL OR
        jobs.error_message IS NOT NULL OR
        jobs.last_error IS NOT NULL OR
        jobs.failed_at IS NOT NULL
      )
    ORDER BY queued.purge_after, jobs.id
    FOR UPDATE OF jobs SKIP LOCKED
    LIMIT bounded_limit
  )
  UPDATE public.extract_jobs AS jobs
  SET
    result = NULL,
    error_code = NULL,
    error_message = NULL,
    last_error = NULL,
    failed_at = NULL,
    upload_lease_token = NULL,
    upload_lease_expires_at = NULL,
    upload_completed_at = NULL,
    start_dispatch_claimed_at = NULL,
    backend_job_id = NULL,
    backend_dispatched_at = NULL,
    backend_last_checked_at = NULL,
    next_reconcile_at = NULL,
    retry_count = 0,
    payload_scrubbed_at = COALESCE(jobs.payload_scrubbed_at, purge_now)
  FROM scrub_candidates
  WHERE jobs.id = scrub_candidates.id;

  WITH stale_completion_candidates AS (
    SELECT queued.job_id
    FROM public.extract_job_cleanup_queue AS queued
    JOIN public.extract_jobs AS jobs ON jobs.id = queued.job_id
    WHERE queued.storage_state = 'complete'
      AND jobs.updated_at IS DISTINCT FROM queued.storage_job_updated_at
    ORDER BY queued.updated_at, queued.job_id
    FOR UPDATE OF queued SKIP LOCKED
    LIMIT bounded_limit
  )
  UPDATE public.extract_job_cleanup_queue AS queued
  SET
    storage_state = 'retry',
    storage_next_attempt_at = purge_now,
    storage_last_error_code = 'stale_job',
    storage_completed_at = NULL,
    storage_job_updated_at = NULL
  FROM public.extract_jobs AS jobs, stale_completion_candidates
  WHERE queued.job_id = stale_completion_candidates.job_id
    AND queued.job_id = jobs.id
    AND queued.storage_state = 'complete'
    AND jobs.updated_at IS DISTINCT FROM queued.storage_job_updated_at;

  WITH purge_candidates AS (
    SELECT jobs.id
    FROM public.extract_jobs AS jobs
    JOIN public.extract_job_cleanup_queue AS queued ON queued.job_id = jobs.id
    WHERE queued.tombstone_purge_after <= purge_now
      AND jobs.status IN ('completed', 'failed', 'timed_out', 'interrupted')
    ORDER BY queued.tombstone_purge_after, jobs.id
    FOR UPDATE OF jobs SKIP LOCKED
    LIMIT bounded_limit
  ), deleted_jobs AS (
    DELETE FROM public.extract_jobs AS jobs
    USING purge_candidates
    WHERE jobs.id = purge_candidates.id
    RETURNING jobs.id
  ), retired_complete_queue AS (
    DELETE FROM public.extract_job_cleanup_queue AS queued
    USING deleted_jobs
    WHERE queued.job_id = deleted_jobs.id
      AND queued.storage_state = 'complete'
    RETURNING queued.job_id
  )
  SELECT count(*)::INTEGER INTO deleted_count FROM deleted_jobs;

  RETURN deleted_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.is_extract_job_payload_retained(
  p_job_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.extract_jobs AS jobs
    JOIN public.extract_job_cleanup_queue AS queued ON queued.job_id = jobs.id
    WHERE jobs.id = p_job_id
      AND jobs.status IN ('completed', 'failed', 'timed_out', 'interrupted')
      AND jobs.payload_scrubbed_at IS NULL
      AND queued.purge_after > clock_timestamp()
  );
$$;

CREATE OR REPLACE FUNCTION public.invoke_extract_maintenance(
  p_action TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  function_url TEXT;
  internal_secret TEXT;
  function_url_count INTEGER;
  internal_secret_count INTEGER;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('reconcile', 'cleanup') THEN
    RETURN FALSE;
  END IF;

  SELECT
    count(*) FILTER (
      WHERE secrets.name = 'kyclarity_extract_process_url'
    )::INTEGER,
    max(secrets.decrypted_secret) FILTER (
      WHERE secrets.name = 'kyclarity_extract_process_url'
    ),
    count(*) FILTER (
      WHERE secrets.name = 'kyclarity_extract_internal_secret'
    )::INTEGER,
    max(secrets.decrypted_secret) FILTER (
      WHERE secrets.name = 'kyclarity_extract_internal_secret'
    )
  INTO
    function_url_count,
    function_url,
    internal_secret_count,
    internal_secret
  FROM vault.decrypted_secrets AS secrets
  WHERE secrets.name IN (
    'kyclarity_extract_process_url',
    'kyclarity_extract_internal_secret'
  );

  IF function_url_count <> 1 OR internal_secret_count <> 1 OR
     function_url IS NULL OR internal_secret IS NULL OR
     octet_length(function_url) > 2048 OR
     function_url !~ '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?/functions/v1/extract-process$' OR
     octet_length(internal_secret) NOT BETWEEN 32 AND 512 OR
     internal_secret !~ '^[A-Za-z0-9._~-]+$'
  THEN
    RETURN FALSE;
  END IF;

  PERFORM net.http_post(
    url := function_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Internal-Secret', internal_secret
    ),
    body := jsonb_build_object('action', p_action),
    timeout_milliseconds := 125000
  );
  RETURN TRUE;
EXCEPTION
  WHEN undefined_table OR undefined_function OR insufficient_privilege THEN
    RETURN FALSE;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_extract_job_maintenance_run_v2(
  p_action TEXT,
  p_status TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  observed_at TIMESTAMPTZ := clock_timestamp();
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('reconcile', 'cleanup') OR
     p_status IS NULL OR p_status NOT IN ('success', 'worker_error')
  THEN
    RETURN FALSE;
  END IF;

  INSERT INTO public.extract_job_maintenance_state AS state (
    action,
    last_status,
    last_attempt_at,
    last_success_at
  ) VALUES (
    p_action,
    p_status,
    observed_at,
    CASE WHEN p_status = 'success' THEN observed_at ELSE NULL END
  )
  ON CONFLICT (action) DO UPDATE SET
    last_status = EXCLUDED.last_status,
    last_attempt_at = EXCLUDED.last_attempt_at,
    last_success_at = CASE
      WHEN EXCLUDED.last_status = 'success' THEN EXCLUDED.last_attempt_at
      ELSE state.last_success_at
    END;
  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_extract_job_ops_readiness_v2()
RETURNS TABLE (
  protocol_version TEXT,
  predeploy_ready BOOLEAN,
  operational_ready BOOLEAN,
  cron_configured BOOLEAN,
  cron_active BOOLEAN,
  vault_configured BOOLEAN,
  reconcile_last_status TEXT,
  reconcile_last_success_age_seconds BIGINT,
  cleanup_last_status TEXT,
  cleanup_last_success_age_seconds BIGINT,
  cleanup_backlog_count BIGINT,
  cleanup_backlog_bucket TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_cron_configured BOOLEAN := FALSE;
  v_cron_active BOOLEAN := FALSE;
  v_vault_configured BOOLEAN := FALSE;
  v_reconcile_status TEXT := 'never';
  v_reconcile_success_at TIMESTAMPTZ;
  v_cleanup_status TEXT := 'never';
  v_cleanup_success_at TIMESTAMPTZ;
  v_cleanup_backlog BIGINT := 0;
  v_function_url TEXT;
  v_internal_secret TEXT;
  v_function_url_count INTEGER := 0;
  v_internal_secret_count INTEGER := 0;
  v_now TIMESTAMPTZ := clock_timestamp();
  v_reconcile_age BIGINT;
  v_cleanup_age BIGINT;
BEGIN
  SELECT count(*)::BIGINT
    INTO v_cleanup_backlog
  FROM public.extract_job_cleanup_queue AS queued
  WHERE queued.storage_state <> 'complete';

  SELECT
    COALESCE(max(state.last_status) FILTER (
      WHERE state.action = 'reconcile'
    ), 'never'),
    max(state.last_success_at) FILTER (WHERE state.action = 'reconcile'),
    COALESCE(max(state.last_status) FILTER (
      WHERE state.action = 'cleanup'
    ), 'never'),
    max(state.last_success_at) FILTER (WHERE state.action = 'cleanup')
  INTO
    v_reconcile_status,
    v_reconcile_success_at,
    v_cleanup_status,
    v_cleanup_success_at
  FROM public.extract_job_maintenance_state AS state;

  BEGIN
    SELECT
      count(*) = 2,
      count(*) FILTER (WHERE jobs.active) = 2
    INTO v_cron_configured, v_cron_active
    FROM cron.job AS jobs
    WHERE (
      jobs.jobname = 'kyclarity-extract-reconcile' AND
      jobs.schedule = '* * * * *' AND
      lower(regexp_replace(jobs.command, '[[:space:]]', '', 'g')) =
        'selectpublic.invoke_extract_maintenance(''reconcile'');'
    ) OR (
      jobs.jobname = 'kyclarity-extract-cleanup' AND
      jobs.schedule = '* * * * *' AND
      lower(regexp_replace(jobs.command, '[[:space:]]', '', 'g')) =
        'selectpublic.invoke_extract_maintenance(''cleanup'');'
    );
  EXCEPTION
    WHEN undefined_table OR undefined_column OR invalid_schema_name OR insufficient_privilege THEN
      v_cron_configured := FALSE;
      v_cron_active := FALSE;
  END;

  BEGIN
    SELECT
      count(*) FILTER (
        WHERE secrets.name = 'kyclarity_extract_process_url'
      )::INTEGER,
      max(secrets.decrypted_secret) FILTER (
        WHERE secrets.name = 'kyclarity_extract_process_url'
      ),
      count(*) FILTER (
        WHERE secrets.name = 'kyclarity_extract_internal_secret'
      )::INTEGER,
      max(secrets.decrypted_secret) FILTER (
        WHERE secrets.name = 'kyclarity_extract_internal_secret'
      )
    INTO
      v_function_url_count,
      v_function_url,
      v_internal_secret_count,
      v_internal_secret
    FROM vault.decrypted_secrets AS secrets
    WHERE secrets.name IN (
      'kyclarity_extract_process_url',
      'kyclarity_extract_internal_secret'
    );
    v_vault_configured :=
      v_function_url_count = 1 AND v_internal_secret_count = 1 AND
      v_function_url IS NOT NULL AND v_internal_secret IS NOT NULL AND
      octet_length(v_function_url) <= 2048 AND
      v_function_url ~ '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?/functions/v1/extract-process$' AND
      octet_length(v_internal_secret) BETWEEN 32 AND 512 AND
      v_internal_secret ~ '^[A-Za-z0-9._~-]+$';
  EXCEPTION
    WHEN undefined_table OR undefined_column OR invalid_schema_name OR insufficient_privilege THEN
      v_vault_configured := FALSE;
  END;

  v_reconcile_age := CASE WHEN v_reconcile_success_at IS NULL THEN NULL
    ELSE greatest(0, floor(extract(epoch FROM
      (v_now - v_reconcile_success_at)))::BIGINT) END;
  v_cleanup_age := CASE WHEN v_cleanup_success_at IS NULL THEN NULL
    ELSE greatest(0, floor(extract(epoch FROM
      (v_now - v_cleanup_success_at)))::BIGINT) END;

  RETURN QUERY SELECT
    'v2'::TEXT,
    v_cron_configured AND v_vault_configured,
    v_cron_configured AND v_cron_active AND v_vault_configured AND
      v_reconcile_status = 'success' AND v_cleanup_status = 'success' AND
      v_reconcile_age IS NOT NULL AND v_reconcile_age <= 180 AND
      v_cleanup_age IS NOT NULL AND v_cleanup_age <= 180 AND
      v_cleanup_backlog <= 18,
    v_cron_configured,
    v_cron_active,
    v_vault_configured,
    v_reconcile_status,
    v_reconcile_age,
    v_cleanup_status,
    v_cleanup_age,
    v_cleanup_backlog,
    CASE
      WHEN v_cleanup_backlog = 0 THEN 'empty'
      WHEN v_cleanup_backlog <= 6 THEN 'within_batch'
      WHEN v_cleanup_backlog <= 18 THEN 'elevated'
      ELSE 'critical'
    END::TEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.touch_extract_job_cleanup_queue() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_extract_job_start(UUID, UUID, UUID, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_extract_job_upload(UUID, UUID, UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.expire_stale_extract_job_starts(INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.minimize_ownerless_extract_job() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.queue_terminal_extract_job_cleanup() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_extract_job_cleanup(UUID, UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_extract_job_storage_cleanup(UUID, UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fail_extract_job_storage_cleanup(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_extract_jobs_for_reconciliation(INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.purge_retained_extract_jobs(INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_extract_job_payload_retained(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.invoke_extract_maintenance(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_extract_job_maintenance_run_v2(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_extract_job_ops_readiness_v2() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.claim_extract_job_cleanup(UUID, UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_extract_job_start(UUID, UUID, UUID, TEXT, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_extract_job_upload(UUID, UUID, UUID, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_stale_extract_job_starts(INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_extract_job_storage_cleanup(UUID, UUID, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.fail_extract_job_storage_cleanup(UUID, UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_extract_jobs_for_reconciliation(INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.purge_retained_extract_jobs(INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.is_extract_job_payload_retained(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.invoke_extract_maintenance(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_extract_job_maintenance_run_v2(TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_extract_job_ops_readiness_v2() TO service_role;