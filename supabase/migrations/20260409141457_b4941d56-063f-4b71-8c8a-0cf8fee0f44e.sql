ALTER TABLE public.extract_jobs
  ADD COLUMN IF NOT EXISTS last_error TEXT,
  ADD COLUMN IF NOT EXISTS failed_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS retry_count INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_extract_jobs_status_created_at
  ON public.extract_jobs (status, created_at DESC);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgname = 'update_extract_jobs_updated_at'
      AND tgrelid = 'public.extract_jobs'::regclass
  ) THEN
    CREATE TRIGGER update_extract_jobs_updated_at
    BEFORE UPDATE ON public.extract_jobs
    FOR EACH ROW
    EXECUTE FUNCTION public.update_extract_job_timestamp();
  END IF;
END
$$;