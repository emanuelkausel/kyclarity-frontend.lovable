-- Deny all direct client access to extract-uploads storage bucket
-- Access is only via edge functions using service_role key

CREATE POLICY "Deny all direct SELECT on extract-uploads"
ON storage.objects FOR SELECT
TO public, authenticated
USING (bucket_id != 'extract-uploads');

CREATE POLICY "Deny all direct INSERT on extract-uploads"
ON storage.objects FOR INSERT
TO public, authenticated
WITH CHECK (bucket_id != 'extract-uploads');

CREATE POLICY "Deny all direct UPDATE on extract-uploads"
ON storage.objects FOR UPDATE
TO public, authenticated
USING (bucket_id != 'extract-uploads');

CREATE POLICY "Deny all direct DELETE on extract-uploads"
ON storage.objects FOR DELETE
TO public, authenticated
USING (bucket_id != 'extract-uploads');