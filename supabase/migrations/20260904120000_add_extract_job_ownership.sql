-- Authenticated ownership and bounded retention for extraction jobs.
--
-- This migration deliberately does not backfill an owner: there is no
-- trustworthy historical mapping. Ownerless rows remain inaccessible and are
-- moved through the same observable, retryable storage-cleanup queue as new
-- jobs. The Edge worker claims only opaque job UUID prefixes; no filenames,
-- result JSON or error text is copied into the queue.

BEGIN;

-- Recurring browser-independent maintenance. pg_net is installed by the base
-- extraction migration; pg_cron is declared here so a fresh environment has
-- the complete scheduling contract in version control.
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

ALTER TABLE public.extract_jobs
  ADD COLUMN IF NOT EXISTS user_id UUID,
  ADD COLUMN IF NOT EXISTS client_request_id UUID,
  ADD COLUMN IF NOT EXISTS intent_digest TEXT,
  ADD COLUMN IF NOT EXISTS upload_lease_token UUID,
  ADD COLUMN IF NOT EXISTS upload_lease_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS upload_completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS start_dispatch_claimed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS payload_scrubbed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS backend_job_id TEXT,
  ADD COLUMN IF NOT EXISTS backend_dispatched_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS backend_last_checked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS backend_terminal_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS next_reconcile_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.extract_jobs'::regclass
      AND conname = 'extract_jobs_backend_dispatch_shape'
  ) THEN
    ALTER TABLE public.extract_jobs
      ADD CONSTRAINT extract_jobs_backend_dispatch_shape CHECK (
        (backend_job_id IS NULL) = (backend_dispatched_at IS NULL) AND
        (backend_last_checked_at IS NULL OR backend_job_id IS NOT NULL) AND
        (
          backend_terminal_at IS NULL OR
          status IN ('completed', 'failed', 'timed_out', 'interrupted')
        ) AND
        (
          backend_job_id IS NULL OR
          backend_job_id ~
            '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        )
      );
  END IF;
END
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.extract_jobs'::regclass
      AND conname = 'extract_jobs_start_idempotency_shape'
  ) THEN
    ALTER TABLE public.extract_jobs
      ADD CONSTRAINT extract_jobs_start_idempotency_shape CHECK (
        (client_request_id IS NULL) = (intent_digest IS NULL) AND
        (
          client_request_id IS NULL OR
          client_request_id::TEXT ~
            '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        ) AND
        (
          intent_digest IS NULL OR
          intent_digest ~ '^[0-9a-f]{64}$'
        ) AND
        (
          (upload_lease_token IS NULL) =
          (upload_lease_expires_at IS NULL)
        ) AND
        (
          upload_lease_token IS NULL OR
          (
            client_request_id IS NOT NULL AND
            upload_completed_at IS NULL AND
            start_dispatch_claimed_at IS NULL
          )
        ) AND
        (
          upload_completed_at IS NULL OR
          client_request_id IS NOT NULL
        ) AND
        (
          (upload_completed_at IS NULL) =
          (start_dispatch_claimed_at IS NULL)
        )
      ) NOT VALID;
  END IF;
END
$$;

ALTER TABLE public.extract_jobs
  VALIDATE CONSTRAINT extract_jobs_start_idempotency_shape;

-- A deleted auth account must become an ownerless cleanup candidate. CASCADE
-- would delete the job before its private Storage prefix could be cleaned.
DO $$
DECLARE
  existing_delete_action "char";
  existing_target OID;
BEGIN
  SELECT confdeltype, confrelid
    INTO existing_delete_action, existing_target
  FROM pg_constraint
  WHERE conrelid = 'public.extract_jobs'::regclass
    AND conname = 'extract_jobs_user_id_fkey';

  IF FOUND AND (
    existing_delete_action <> 'n' OR
    existing_target <> 'auth.users'::regclass
  ) THEN
    ALTER TABLE public.extract_jobs
      DROP CONSTRAINT extract_jobs_user_id_fkey;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.extract_jobs'::regclass
      AND conname = 'extract_jobs_user_id_fkey'
  ) THEN
    ALTER TABLE public.extract_jobs
      ADD CONSTRAINT extract_jobs_user_id_fkey
      FOREIGN KEY (user_id)
      REFERENCES auth.users(id)
      ON DELETE SET NULL
      NOT VALID;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_extract_jobs_user_id_created_at
  ON public.extract_jobs (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_extract_jobs_admission_active
  ON public.extract_jobs (user_id, id)
  WHERE status IN ('queued', 'processing')
    AND user_id IS NOT NULL
    AND payload_scrubbed_at IS NULL;

-- A UUID is scoped to its authenticated owner. Replays for the same pair can
-- therefore only observe the original row; another account cannot take it
-- over or use it to enumerate the first account's job.
CREATE UNIQUE INDEX IF NOT EXISTS idx_extract_jobs_user_client_request_id
  ON public.extract_jobs (user_id, client_request_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_extract_jobs_backend_job_id
  ON public.extract_jobs (backend_job_id)
  WHERE backend_job_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_extract_jobs_reconcile_due
  ON public.extract_jobs (
    next_reconcile_at NULLS FIRST,
    backend_last_checked_at NULLS FIRST,
    backend_dispatched_at,
    id
  )
  WHERE status IN ('queued', 'processing')
    AND backend_job_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_extract_jobs_dispatch_recovery_due
  ON public.extract_jobs (retry_count, updated_at, id)
  WHERE status IN ('queued', 'processing')
    AND backend_job_id IS NULL
    AND user_id IS NOT NULL
    AND upload_completed_at IS NOT NULL
    AND payload_scrubbed_at IS NULL;

CREATE TABLE IF NOT EXISTS public.extract_job_cleanup_queue (
  -- Deliberately no FK to extract_jobs: after the two-hour idempotency TTL the
  -- owner-bound job tombstone must be removable even if object Storage is
  -- unavailable. This opaque operational row may then continue retrying the
  -- UUID-scoped Storage prefix and is retired once absence is verified.
  job_id UUID PRIMARY KEY,
  reason TEXT NOT NULL
    CHECK (reason IN ('terminal', 'ownerless')),
  storage_state TEXT NOT NULL DEFAULT 'pending'
    CHECK (storage_state IN ('pending', 'leased', 'retry', 'complete')),
  storage_attempt_count INTEGER NOT NULL DEFAULT 0
    CHECK (storage_attempt_count >= 0),
  storage_next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  storage_lease_owner UUID,
  storage_lease_token UUID,
  storage_lease_expires_at TIMESTAMPTZ,
  storage_last_error_code TEXT
    CHECK (
      storage_last_error_code IS NULL OR storage_last_error_code IN (
        'storage_list_failed',
        'storage_delete_failed',
        'storage_verify_failed',
        'storage_entry_invalid',
        'completion_write_failed',
        'lease_expired',
        'stale_job'
      )
    ),
  storage_completed_at TIMESTAMPTZ,
  storage_job_updated_at TIMESTAMPTZ,
  purge_after TIMESTAMPTZ NOT NULL,
  tombstone_purge_after TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT extract_job_cleanup_lease_shape CHECK (
    (
      storage_state = 'leased' AND
      storage_lease_owner IS NOT NULL AND
      storage_lease_token IS NOT NULL AND
      storage_lease_expires_at IS NOT NULL
    ) OR (
      storage_state <> 'leased' AND
      storage_lease_owner IS NULL AND
      storage_lease_token IS NULL AND
      storage_lease_expires_at IS NULL
    )
  ),
  CONSTRAINT extract_job_cleanup_completion_shape CHECK (
    (storage_state = 'complete') =
      (storage_completed_at IS NOT NULL AND storage_job_updated_at IS NOT NULL)
  )
);

-- Payload-free operational heartbeat written only after the real Edge
-- maintenance handler finishes. Cron queueing alone is not treated as a
-- successful cleanup/reconciliation run because Vault or HTTP may fail later.
CREATE TABLE IF NOT EXISTS public.extract_job_maintenance_state (
  action TEXT PRIMARY KEY CHECK (action IN ('reconcile', 'cleanup')),
  last_status TEXT NOT NULL CHECK (last_status IN ('success', 'worker_error')),
  last_attempt_at TIMESTAMPTZ NOT NULL,
  last_success_at TIMESTAMPTZ,
  CONSTRAINT extract_job_maintenance_success_shape CHECK (
    last_success_at IS NULL OR last_success_at <= last_attempt_at
  )
);

-- An earlier partial application may have created this queue with a cascading
-- FK. The queue must survive deletion of the two-hour owner-bound tombstone so
-- an unavailable Storage prefix remains retryable without retaining user data.
ALTER TABLE public.extract_job_cleanup_queue
  DROP CONSTRAINT IF EXISTS extract_job_cleanup_queue_job_id_fkey;

CREATE INDEX IF NOT EXISTS idx_extract_job_cleanup_storage_due
  ON public.extract_job_cleanup_queue (storage_next_attempt_at, created_at)
  WHERE storage_state IN ('pending', 'retry');

CREATE INDEX IF NOT EXISTS idx_extract_job_cleanup_purge_due
  ON public.extract_job_cleanup_queue (purge_after)
  WHERE storage_state = 'complete';

CREATE INDEX IF NOT EXISTS idx_extract_job_cleanup_tombstone_purge_due
  ON public.extract_job_cleanup_queue (tombstone_purge_after);

ALTER TABLE public.extract_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.extract_job_cleanup_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.extract_job_maintenance_state ENABLE ROW LEVEL SECURITY;

-- extract_jobs and its maintenance queue are service-role-only. Remove every
-- direct policy, including deployment-specific legacy policies, so RLS stays
-- default-deny for anonymous and authenticated clients.
DO $$
DECLARE
  policy_record RECORD;
BEGIN
  FOR policy_record IN
    SELECT tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('extract_jobs', 'extract_job_cleanup_queue')
  LOOP
    EXECUTE format(
      'DROP POLICY IF EXISTS %I ON public.%I',
      policy_record.policyname,
      policy_record.tablename
    );
  END LOOP;
END
$$;

REVOKE ALL PRIVILEGES ON TABLE public.extract_jobs FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public.extract_job_cleanup_queue FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public.extract_job_maintenance_state FROM PUBLIC, anon, authenticated;

-- Historical policies named "Deny" were permissive policies whose predicate
-- granted access to every other bucket. Removing them restores default-deny
-- without introducing any client Storage policy.
DROP POLICY IF EXISTS "Anyone can view extract jobs" ON public.extract_jobs;
DROP POLICY IF EXISTS "Anyone can create extract jobs" ON public.extract_jobs;
DROP POLICY IF EXISTS "Deny all direct SELECT on extract-uploads" ON storage.objects;
DROP POLICY IF EXISTS "Deny all direct INSERT on extract-uploads" ON storage.objects;
DROP POLICY IF EXISTS "Deny all direct UPDATE on extract-uploads" ON storage.objects;
DROP POLICY IF EXISTS "Deny all direct DELETE on extract-uploads" ON storage.objects;

-- Atomically reserve one public job for an authenticated upload intent. The
-- transaction-scoped advisory lock serializes the owner/key lookup, capacity
-- decision and insert, so a later contender observes the committed winner.
-- ON CONFLICT is the final fail-closed guard for unrelated UUID collisions.
-- Only the final digest is stored; source names and document bytes never enter
-- this table or the RPC result.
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
  -- Three concurrent observations per minute fit inside the 20-second
  -- external-I/O window (10-second bounded GETs plus a 5-second persistence
  -- reserve). In 15 minutes there are 15 nominal batches. Reserve one whole
  -- missed scheduler cycle, one failed observation/retry sweep and two final
  -- persistence/clock-boundary cycles. Two complete six-cycle sweeps of 18
  -- jobs still fit, so every job gets a second observation opportunity before
  -- completed-result expiry. The per-user limit is two batches, preventing one
  -- account from consuming more than one third of the global observable set.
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

  -- Serialize the count-and-insert decision across every worker. The lock is
  -- transaction-scoped, contains no user-derived material and is acquired
  -- before both global and per-user counts, closing parallel over-admission.
  PERFORM pg_advisory_xact_lock(4939897049215517::BIGINT);

  -- Replays are resolved before capacity is consulted. A full system must
  -- therefore never strand an already-reserved idempotency key.
  SELECT jobs.*
    INTO existing_job
  FROM public.extract_jobs AS jobs
  WHERE jobs.user_id = p_user_id
    AND jobs.client_request_id = p_client_request_id
  FOR UPDATE;

  IF FOUND THEN
    -- Only an expired/absent lease may be taken over. A three-minute lease
    -- spans the full 120-second handler plus the platform reserve, so an
    -- aborted Storage request cannot overlap a replacement writer.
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

  -- The owner-bound tombstone may already be gone while an opaque Storage
  -- cleanup row is still retrying. Reusing that UUID would share a prefix
  -- with the old lease and let it delete a new upload, so fail closed until
  -- the old prefix has been verified absent and its queue row retired.
  IF EXISTS (
    SELECT 1
    FROM public.extract_job_cleanup_queue AS queued
    WHERE queued.job_id = p_job_id
  ) THEN
    RETURN;
  END IF;

  -- A slot remains occupied from admission until its terminal upload prefix
  -- has been verified absent. This prevents direct browser/process terminal
  -- writes from bypassing the scheduler-rate calculation and growing an
  -- unbounded cleanup backlog. UNION makes an unexpected overlap conservative
  -- without double counting it; an orphaned opaque queue row remains global.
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

  -- A caller-selected UUID collision outside this idempotency scope fails
  -- closed. It cannot be disclosed or attached to this authenticated caller.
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

-- The lease holder is the only request allowed to make the upload visible to
-- extract-process and to claim the sole initial dispatch. The database clock
-- closes the lease-expiry race; an ambiguous RPC response remains recoverable
-- because either this CAS committed or the row is still pre-POST.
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

-- An unfinished reservation cannot be reconstructed after its browser drops
-- the source files. Since process/recovery require upload_completed_at, this
-- state proves no backend POST was issued and is safe to terminalize. The
-- four-minute cutoff exceeds both the complete handler and upload lease.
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

-- Ownership loss is itself a hard privacy boundary. Apply the same
-- minimization to historical rows, auth-user deletion and any late write from
-- a pre-migration worker. This BEFORE trigger means an ownerless row can never
-- regain a result/error payload or an active state between cleanup sweeps.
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
    -- New reconciled rows retain the backend's trusted terminal timestamp.
    -- Historical rows predate backend_terminal_at, so completed rows use their
    -- semantic status-transition updated_at and other terminal rows use the
    -- existing failed_at (with updated_at only as the historical fallback).
    WHEN NEW.status = 'completed'
      THEN COALESCE(NEW.backend_terminal_at, NEW.updated_at) + INTERVAL '15 minutes'
    ELSE COALESCE(NEW.backend_terminal_at, NEW.failed_at, NEW.updated_at) + INTERVAL '5 minutes'
  END;
  -- The payload deadline remains exactly 15/5 minutes. Only the minimal
  -- owner-bound idempotency row survives for two hours, comfortably beyond
  -- the 54m37s browser/dispatch window plus operational reserve.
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

-- Existing ownerless rows cannot be attributed safely, including rows that
-- were active at migration time. Terminalize and minimize all of them now.
-- The status update invokes the queue trigger, whose ownerless deadline is
-- immediate; no invented owner, terminal time or grace period is introduced.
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

-- Preserve the actual age of already-existing attributable terminal jobs.
-- Historical rows have no backend_terminal_at value, so updated_at is the
-- semantic completion timestamp. Non-completed terminal rows use failed_at,
-- as the backend does, with updated_at only as the historical fallback. Never
-- anchor retention to migration time: an already expired job must remain
-- expired.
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

  -- Active-job terminalization belongs exclusively to the reconciliation
  -- contract. Cleanup must not apply a shorter wallclock heuristic: a valid
  -- backend job can spend 30 minutes queued and 15 minutes processing, while
  -- an undispatched job may still be awaiting its fair recovery cycles.

  -- Recover abandoned leases without deleting the queue entry or hiding the
  -- prior attempt count. Bound the repair statement itself: an Edge abort
  -- must never leave a server-side UPDATE sweeping an unbounded queue.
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

  -- Defensive bounded repair for a completion/purge race or an older partial
  -- deployment: a complete orphan has already had its prefix verified absent
  -- and contains no idempotency/user metadata, so it can be retired directly.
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

  -- Repair a missing queue row idempotently without restarting retention.
  -- As in the migration backfill, use the persisted semantic terminal time;
  -- sweep_now is only the immediate deadline for ownerless rows.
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

  -- Once the owner-bound tombstone has reached its hard TTL, only this opaque
  -- queue row remains. A successful absent-prefix verification can retire it
  -- directly because no mutable job snapshot exists anymore.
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

  -- The storage operation may already have succeeded, but a changed job must
  -- never be purged using the old snapshot. Re-list it under a fresh lease.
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

-- Atomically lease a fair reconciliation batch. Ranking first by each owner's
-- ordinal interleaves accounts; the due timestamp then rotates every claimed
-- row across invocations. SKIP LOCKED and next_reconcile_at prevent concurrent
-- schedulers from spending the same bounded observation capacity twice.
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
  -- Retention is a payload boundary, not a best-effort consequence of Storage
  -- availability. Once the backend-equivalent TTL is due, remove every
  -- sensitive database payload even while Storage remains pending, leased or
  -- retrying. Keep only the operational row and queue metadata needed to retry
  -- deletion. payload_scrubbed_at makes this idempotent and lets the status
  -- endpoint distinguish a retained, owner-bound result-expired tombstone
  -- from an identifier that was never created.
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

  -- If terminal metadata changed after Storage completion, force a fresh
  -- already-absent verification and snapshot before any row deletion. This
  -- repair is also a bounded batch so the database cannot outlive the Edge
  -- request with an unbounded server-side UPDATE.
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

  -- Idempotency retention is a hard TTL independent of object-Storage health.
  -- The cleanup queue has no owner/request/digest fields and can safely keep
  -- retrying an opaque UUID prefix after this owner-bound row is deleted.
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

-- The status Edge function uses this payload-free check immediately before it
-- returns a terminal job. The database clock and queue deadline are
-- authoritative, closing the race where an asynchronous scrub is due but has
-- not yet updated payload_scrubbed_at in an earlier in-memory row projection.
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

-- Resolve scheduler configuration only from Vault at invocation time. The URL
-- is the full deployed extract-process Function URL; neither an environment
-- URL nor an internal credential is embedded in migration history.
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

  -- Missing, duplicated or malformed Vault values fail closed before pg_net.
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

-- A closed, payload-free service-role snapshot for authenticated Admin/Edge
-- callers. It never returns Vault values, cron commands, job/user IDs, queue
-- rows, or error text.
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
    v_cron_configured AND v_cron_active AND v_vault_configured,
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

-- Named schedules are idempotently updated by cron.schedule. Reconciliation
-- and cleanup both run every minute. Cleanup claims six prefixes, twice the
-- maximum reconciliation terminalization rate, so the next successful run
-- drains both current arrivals and one entirely missed cleanup cycle.
SELECT cron.schedule(
  'kyclarity-extract-reconcile',
  '* * * * *',
  $schedule$SELECT public.invoke_extract_maintenance('reconcile');$schedule$
);
SELECT cron.schedule(
  'kyclarity-extract-cleanup',
  '* * * * *',
  $schedule$SELECT public.invoke_extract_maintenance('cleanup');$schedule$
);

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

COMMIT;
