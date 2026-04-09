
-- Enable pg_net for background HTTP calls
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- Create extract_jobs table for async job tracking
CREATE TABLE public.extract_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  status TEXT NOT NULL DEFAULT 'queued',
  result JSONB,
  error_message TEXT,
  error_code TEXT,
  file_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Enable RLS
ALTER TABLE public.extract_jobs ENABLE ROW LEVEL SECURITY;

-- Public access policies (no auth in this app)
CREATE POLICY "Anyone can view extract jobs"
ON public.extract_jobs FOR SELECT USING (true);

CREATE POLICY "Anyone can create extract jobs"
ON public.extract_jobs FOR INSERT WITH CHECK (true);

-- Storage bucket for temporary file uploads
INSERT INTO storage.buckets (id, name, public)
VALUES ('extract-uploads', 'extract-uploads', false)
ON CONFLICT (id) DO NOTHING;

-- Storage policies
CREATE POLICY "Anyone can upload to extract-uploads"
ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'extract-uploads');

CREATE POLICY "Anyone can read from extract-uploads"
ON storage.objects FOR SELECT USING (bucket_id = 'extract-uploads');

CREATE POLICY "Anyone can delete from extract-uploads"
ON storage.objects FOR DELETE USING (bucket_id = 'extract-uploads');

-- Trigger function to kick off processing via pg_net
CREATE OR REPLACE FUNCTION public.trigger_extract_processing()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM net.http_post(
    url := 'https://ghheetmrnzmvbcuuttbh.supabase.co/functions/v1/extract-process',
    headers := '{"Content-Type": "application/json", "Authorization": "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdoaGVldG1ybnptdmJjdXV0dGJoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzI1MzU5OTksImV4cCI6MjA4ODExMTk5OX0.uQfUdm-YwjXNJbR6r4KzRx4uJIemC7aaDqFwMZGXDBY", "apikey": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdoaGVldG1ybnptdmJjdXV0dGJoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzI1MzU5OTksImV4cCI6MjA4ODExMTk5OX0.uQfUdm-YwjXNJbR6r4KzRx4uJIemC7aaDqFwMZGXDBY"}'::jsonb,
    body := jsonb_build_object('job_id', NEW.id::text)
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_extract_job_created
AFTER INSERT ON public.extract_jobs
FOR EACH ROW
EXECUTE FUNCTION public.trigger_extract_processing();

-- Updated_at trigger
CREATE OR REPLACE FUNCTION public.update_extract_job_timestamp()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER update_extract_jobs_timestamp
BEFORE UPDATE ON public.extract_jobs
FOR EACH ROW
EXECUTE FUNCTION public.update_extract_job_timestamp();
