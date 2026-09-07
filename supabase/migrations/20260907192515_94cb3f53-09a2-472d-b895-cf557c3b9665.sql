CREATE OR REPLACE FUNCTION public.reserve_extract_job_start(
  p_job_id UUID,
  p_user_id UUID,
  p_client_request_id UUID,
  p_intent_digest TEXT,
  p_file_count INTEGER
)
RETURNS TABLE (
  job_id UUID,
  created BOOLEAN,
  intent_matches BOOLEAN,
  upload_completed BOOLEAN,
  upload_lease_token UUID,
  admitted BOOLEAN,
  retry_after_seconds INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  inserted_job_id UUID;
  inserted_lease_token UUID;
  new_lease_token UUID;
  sweep_now TIMESTAMPTZ := clock_timestamp();
  existing_job public.extract_jobs%ROWTYPE;
  global_occupied_slots INTEGER;
  user_occupied_slots INTEGER;
  global_admission_limit CONSTANT INTEGER := 18;
  user_admission_limit CONSTANT INTEGER := 6;
  retry_after CONSTANT INTEGER := 60;
BEGIN
  IF p_job_id IS NULL OR
     p_job_id::TEXT !~
       '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' OR
     p_user_id IS NULL OR p_client_request_id IS NULL OR
     p_client_request_id::TEXT !~
       '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' OR
     p_intent_digest IS NULL OR
     p_intent_digest !~ '^[0-9a-f]{64}$' OR
     p_file_count IS NULL OR
     p_file_count NOT BETWEEN 1 AND 10
  THEN
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(4939897049215517::BIGINT);

  SELECT jobs.*
    INTO existing_job
  FROM public.extract_jobs AS jobs
  WHERE jobs.user_id = p_user_id
    AND jobs.client_request_id = p_client_request_id
  FOR UPDATE;

  IF FOUND THEN
    IF existing_job.intent_digest = p_intent_digest AND
       existing_job.file_count = p_file_count AND
       existing_job.status = 'queued' AND
       existing_job.upload_completed_at IS NULL AND
       existing_job.start_dispatch_claimed_at IS NULL AND
       existing_job.backend_job_id IS NULL AND
       existing_job.retry_count = 0 AND
       existing_job.payload_scrubbed_at IS NULL AND
       (
         existing_job.upload_lease_token IS NULL OR
         existing_job.upload_lease_expires_at <= sweep_now
       )
    THEN
      new_lease_token := gen_random_uuid();
      UPDATE public.extract_jobs AS jobs
      SET
        upload_lease_token = new_lease_token,
        upload_lease_expires_at = sweep_now + interval '3 minutes'
      WHERE jobs.id = existing_job.id
      RETURNING jobs.* INTO existing_job;
    END IF;

    RETURN QUERY SELECT
      existing_job.id,
      FALSE,
      existing_job.intent_digest = p_intent_digest AND
        existing_job.file_count = p_file_count,
      existing_job.upload_completed_at IS NOT NULL OR
        existing_job.payload_scrubbed_at IS NOT NULL,
      new_lease_token,
      TRUE,
      NULL::INTEGER;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.extract_job_cleanup_queue AS queued
    WHERE queued.job_id = p_job_id
  ) THEN
    RETURN;
  END IF;

  WITH occupied_slots AS (
    SELECT jobs.id AS job_id, jobs.user_id
    FROM public.extract_jobs AS jobs
    WHERE jobs.status IN ('queued', 'processing')
      AND jobs.user_id IS NOT NULL
      AND jobs.payload_scrubbed_at IS NULL
    UNION
    SELECT queued.job_id, jobs.user_id
    FROM public.extract_job_cleanup_queue AS queued
    LEFT JOIN public.extract_jobs AS jobs ON jobs.id = queued.job_id
    WHERE queued.storage_state <> 'complete'
  )
  SELECT
    count(*)::INTEGER,
    count(*) FILTER (WHERE occupied_slots.user_id = p_user_id)::INTEGER
  INTO global_occupied_slots, user_occupied_slots
  FROM occupied_slots;

  IF global_occupied_slots >= global_admission_limit OR
     user_occupied_slots >= user_admission_limit
  THEN
    RETURN QUERY SELECT
      NULL::UUID,
      FALSE,
      TRUE,
      FALSE,
      NULL::UUID,
      FALSE,
      retry_after;
    RETURN;
  END IF;

  INSERT INTO public.extract_jobs AS jobs (
    id,
    status,
    file_count,
    user_id,
    client_request_id,
    intent_digest,
    upload_lease_token,
    upload_lease_expires_at
  )
  VALUES (
    p_job_id,
    'queued',
    p_file_count,
    p_user_id,
    p_client_request_id,
    p_intent_digest,
    gen_random_uuid(),
    sweep_now + interval '3 minutes'
  )
  ON CONFLICT DO NOTHING
  RETURNING jobs.id, jobs.upload_lease_token
    INTO inserted_job_id, inserted_lease_token;

  IF inserted_job_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY SELECT
    inserted_job_id,
    TRUE,
    TRUE,
    FALSE,
    inserted_lease_token,
    TRUE,
    NULL::INTEGER;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_extract_job_upload(
  p_job_id UUID,
  p_user_id UUID,
  p_client_request_id UUID,
  p_intent_digest TEXT,
  p_upload_lease_token UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  completed_job_id UUID;
  completed_at TIMESTAMPTZ := clock_timestamp();
BEGIN
  UPDATE public.extract_jobs AS jobs
  SET
    upload_completed_at = completed_at,
    start_dispatch_claimed_at = completed_at,
    upload_lease_token = NULL,
    upload_lease_expires_at = NULL
  WHERE jobs.id = p_job_id
    AND jobs.user_id = p_user_id
    AND jobs.client_request_id = p_client_request_id
    AND jobs.intent_digest = p_intent_digest
    AND jobs.status = 'queued'
    AND jobs.retry_count = 0
    AND jobs.backend_job_id IS NULL
    AND jobs.payload_scrubbed_at IS NULL
    AND jobs.upload_completed_at IS NULL
    AND jobs.start_dispatch_claimed_at IS NULL
    AND jobs.upload_lease_token = p_upload_lease_token
    AND jobs.upload_lease_expires_at > completed_at
  RETURNING jobs.id INTO completed_job_id;

  RETURN completed_job_id IS NOT NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.expire_stale_extract_job_starts(
  p_limit INTEGER DEFAULT 8
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  bounded_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 8), 1), 32);
  sweep_now TIMESTAMPTZ := clock_timestamp();
  updated_count INTEGER;
BEGIN
  WITH stale_candidates AS (
    SELECT jobs.id
    FROM public.extract_jobs AS jobs
    WHERE jobs.status = 'queued'
      AND jobs.user_id IS NOT NULL
      AND jobs.client_request_id IS NOT NULL
      AND jobs.intent_digest IS NOT NULL
      AND jobs.upload_completed_at IS NULL
      AND jobs.start_dispatch_claimed_at IS NULL
      AND (
        jobs.upload_lease_expires_at IS NULL OR
        jobs.upload_lease_expires_at <= sweep_now
      )
      AND jobs.backend_job_id IS NULL
      AND jobs.retry_count = 0
      AND jobs.payload_scrubbed_at IS NULL
      AND jobs.updated_at <= sweep_now - interval '4 minutes'
    ORDER BY jobs.updated_at, jobs.id
    FOR UPDATE OF jobs SKIP LOCKED
    LIMIT bounded_limit
  ), expired AS (
    UPDATE public.extract_jobs AS jobs
    SET
      status = 'failed',
      result = NULL,
      error_code = 'upload_failed',
      error_message = 'Der Upload ist fehlgeschlagen. Bitte erneut versuchen.',
      last_error = 'upload_failed',
      failed_at = sweep_now,
      backend_terminal_at = sweep_now,
      upload_lease_token = NULL,
      upload_lease_expires_at = NULL
    FROM stale_candidates
    WHERE jobs.id = stale_candidates.id
      AND jobs.status = 'queued'
      AND jobs.upload_completed_at IS NULL
      AND jobs.start_dispatch_claimed_at IS NULL
      AND (
        jobs.upload_lease_expires_at IS NULL OR
        jobs.upload_lease_expires_at <= sweep_now
      )
      AND jobs.backend_job_id IS NULL
      AND jobs.retry_count = 0
    RETURNING jobs.id
  )
  SELECT count(*)::INTEGER INTO updated_count FROM expired;

  RETURN updated_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.touch_extract_job_cleanup_queue()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  NEW.updated_at = clock_timestamp();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS touch_extract_job_cleanup_queue
  ON public.extract_job_cleanup_queue;
CREATE TRIGGER touch_extract_job_cleanup_queue
BEFORE UPDATE ON public.extract_job_cleanup_queue
FOR EACH ROW
EXECUTE FUNCTION public.touch_extract_job_cleanup_queue();

CREATE OR REPLACE FUNCTION public.minimize_ownerless_extract_job()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.user_id IS NULL THEN
    NEW.status = 'interrupted';
    NEW.client_request_id = NULL;
    NEW.intent_digest = NULL;
    NEW.upload_lease_token = NULL;
    NEW.upload_lease_expires_at = NULL;
    NEW.upload_completed_at = NULL;
    NEW.start_dispatch_claimed_at = NULL;
    NEW.result = NULL;
    NEW.error_code = NULL;
    NEW.error_message = NULL;
    NEW.last_error = NULL;
    NEW.failed_at = NULL;
    NEW.payload_scrubbed_at = COALESCE(
      NEW.payload_scrubbed_at,
      clock_timestamp()
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS minimize_ownerless_extract_job ON public.extract_jobs;
CREATE TRIGGER minimize_ownerless_extract_job
BEFORE INSERT OR UPDATE ON public.extract_jobs
FOR EACH ROW
EXECUTE FUNCTION public.minimize_ownerless_extract_job();

CREATE OR REPLACE FUNCTION public.queue_terminal_extract_job_cleanup()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  queue_reason TEXT;
  retention_deadline TIMESTAMPTZ;
  tombstone_deadline TIMESTAMPTZ;
BEGIN
  IF NEW.status NOT IN ('completed', 'failed', 'timed_out', 'interrupted') THEN
    RETURN NEW;
  END IF;

  queue_reason := CASE WHEN NEW.user_id IS NULL THEN 'ownerless' ELSE 'terminal' END;
  retention_deadline := CASE
    WHEN NEW.user_id IS NULL THEN clock_timestamp()
    WHEN NEW.status = 'completed'
      THEN COALESCE(NEW.backend_terminal_at, NEW.updated_at) + INTERVAL '15 minutes'
    ELSE COALESCE(NEW.backend_terminal_at, NEW.failed_at, NEW.updated_at) + INTERVAL '5 minutes'
  END;
  tombstone_deadline := CASE
    WHEN NEW.user_id IS NULL THEN clock_timestamp()
    ELSE COALESCE(
      NEW.backend_terminal_at,
      NEW.failed_at,
      NEW.updated_at
    ) + INTERVAL '2 hours'
  END;

  INSERT INTO public.extract_job_cleanup_queue (
    job_id,
    reason,
    storage_next_attempt_at,
    purge_after,
    tombstone_purge_after
  ) VALUES (
    NEW.id,
    queue_reason,
    clock_timestamp(),
    retention_deadline,
    tombstone_deadline
  )
  ON CONFLICT (job_id) DO UPDATE
  SET
    reason = CASE
      WHEN EXCLUDED.reason = 'ownerless' THEN 'ownerless'
      ELSE extract_job_cleanup_queue.reason
    END,
    storage_next_attempt_at = CASE
      WHEN extract_job_cleanup_queue.storage_state = 'complete'
        THEN extract_job_cleanup_queue.storage_next_attempt_at
      ELSE LEAST(
        extract_job_cleanup_queue.storage_next_attempt_at,
        EXCLUDED.storage_next_attempt_at
      )
    END,
    purge_after = LEAST(extract_job_cleanup_queue.purge_after, EXCLUDED.purge_after),
    tombstone_purge_after = LEAST(
      extract_job_cleanup_queue.tombstone_purge_after,
      EXCLUDED.tombstone_purge_after
    );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS queue_terminal_extract_job_cleanup ON public.extract_jobs;
CREATE TRIGGER queue_terminal_extract_job_cleanup
AFTER INSERT OR UPDATE OF status, user_id ON public.extract_jobs
FOR EACH ROW
EXECUTE FUNCTION public.queue_terminal_extract_job_cleanup();

UPDATE public.extract_jobs
SET
  status = 'interrupted',
  client_request_id = NULL,
  intent_digest = NULL,
  upload_lease_token = NULL,
  upload_lease_expires_at = NULL,
  upload_completed_at = NULL,
  start_dispatch_claimed_at = NULL,
  result = NULL,
  error_code = NULL,
  error_message = NULL,
  last_error = NULL,
  failed_at = NULL,
  payload_scrubbed_at = COALESCE(payload_scrubbed_at, clock_timestamp())
WHERE user_id IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.extract_jobs'::regclass
      AND conname = 'extract_jobs_ownerless_minimized'
  ) THEN
    ALTER TABLE public.extract_jobs
      ADD CONSTRAINT extract_jobs_ownerless_minimized CHECK (
        user_id IS NOT NULL OR (
          status = 'interrupted' AND
          result IS NULL AND
          error_code IS NULL AND
          error_message IS NULL AND
          last_error IS NULL AND
          failed_at IS NULL AND
          payload_scrubbed_at IS NOT NULL
        )
      ) NOT VALID;
    ALTER TABLE public.extract_jobs
      VALIDATE CONSTRAINT extract_jobs_ownerless_minimized;
  END IF;
END
$$;

INSERT INTO public.extract_job_cleanup_queue (
  job_id,
  reason,
  storage_next_attempt_at,
  purge_after,
  tombstone_purge_after
)
SELECT
  id,
  CASE WHEN user_id IS NULL THEN 'ownerless' ELSE 'terminal' END,
  clock_timestamp(),
  CASE
    WHEN user_id IS NULL THEN clock_timestamp()
    WHEN status = 'completed'
      THEN COALESCE(backend_terminal_at, updated_at) + INTERVAL '15 minutes'
    ELSE COALESCE(backend_terminal_at, failed_at, updated_at) + INTERVAL '5 minutes'
  END,
  CASE
    WHEN user_id IS NULL THEN clock_timestamp()
    ELSE COALESCE(backend_terminal_at, failed_at, updated_at) + INTERVAL '2 hours'
  END
FROM public.extract_jobs
WHERE status IN ('completed', 'failed', 'timed_out', 'interrupted')
ON CONFLICT (job_id) DO NOTHING;