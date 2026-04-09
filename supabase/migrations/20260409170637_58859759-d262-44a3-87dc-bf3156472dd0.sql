-- Drop all existing overly permissive policies on storage.objects for extract-uploads
DROP POLICY IF EXISTS "Anyone can read from extract-uploads" ON storage.objects;
DROP POLICY IF EXISTS "Anyone can delete from extract-uploads" ON storage.objects;
DROP POLICY IF EXISTS "Anyone can upload to extract-uploads" ON storage.objects;
DROP POLICY IF EXISTS "Allow public uploads to extract-uploads" ON storage.objects;

-- No client-side policies needed: extract-start and extract-process use service_role_key
-- which bypasses RLS entirely. Locking down all public access.