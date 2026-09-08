CREATE OR REPLACE FUNCTION public.expire_stale_extract_job_starts(p_limit integer DEFAULT 8)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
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
$function$;