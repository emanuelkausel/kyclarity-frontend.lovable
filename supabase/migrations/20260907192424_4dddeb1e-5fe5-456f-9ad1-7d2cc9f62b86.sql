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

CREATE TABLE IF NOT EXISTS public.extract_job_maintenance_state (
  action TEXT PRIMARY KEY CHECK (action IN ('reconcile', 'cleanup')),
  last_status TEXT NOT NULL CHECK (last_status IN ('success', 'worker_error')),
  last_attempt_at TIMESTAMPTZ NOT NULL,
  last_success_at TIMESTAMPTZ,
  CONSTRAINT extract_job_maintenance_success_shape CHECK (
    last_success_at IS NULL OR last_success_at <= last_attempt_at
  )
);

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

GRANT ALL ON public.extract_jobs TO service_role;
GRANT ALL ON public.extract_job_cleanup_queue TO service_role;
GRANT ALL ON public.extract_job_maintenance_state TO service_role;

DROP POLICY IF EXISTS "Anyone can view extract jobs" ON public.extract_jobs;
DROP POLICY IF EXISTS "Anyone can create extract jobs" ON public.extract_jobs;