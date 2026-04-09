CREATE POLICY "No direct public read access to extract jobs"
ON public.extract_jobs
FOR SELECT
TO public
USING (false);

CREATE POLICY "No direct public create access to extract jobs"
ON public.extract_jobs
FOR INSERT
TO public
WITH CHECK (false);

CREATE POLICY "No direct public update access to extract jobs"
ON public.extract_jobs
FOR UPDATE
TO public
USING (false)
WITH CHECK (false);

CREATE POLICY "No direct public delete access to extract jobs"
ON public.extract_jobs
FOR DELETE
TO public
USING (false);