CREATE OR REPLACE FUNCTION public.sync_extract_maintenance_vault(p_url text, p_secret text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  existing_url_id UUID;
  existing_secret_id UUID;
BEGIN
  IF p_url IS NULL OR p_secret IS NULL OR
     octet_length(p_url) > 2048 OR
     p_url !~ '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?/functions/v1/extract-process$' OR
     NOT (octet_length(p_secret) BETWEEN 32 AND 512) OR
     p_secret !~ '^[A-Za-z0-9._~-]+$'
  THEN
    RETURN FALSE;
  END IF;

  SELECT id INTO existing_url_id FROM vault.secrets
   WHERE name = 'kyclarity_extract_process_url';
  SELECT id INTO existing_secret_id FROM vault.secrets
   WHERE name = 'kyclarity_extract_internal_secret';

  IF existing_url_id IS NULL THEN
    PERFORM vault.create_secret(p_url, 'kyclarity_extract_process_url',
      'extract-process maintenance endpoint');
  ELSE
    PERFORM vault.update_secret(existing_url_id, p_url,
      'kyclarity_extract_process_url',
      'extract-process maintenance endpoint');
  END IF;

  IF existing_secret_id IS NULL THEN
    PERFORM vault.create_secret(p_secret, 'kyclarity_extract_internal_secret',
      'extract-process internal maintenance secret');
  ELSE
    PERFORM vault.update_secret(existing_secret_id, p_secret,
      'kyclarity_extract_internal_secret',
      'extract-process internal maintenance secret');
  END IF;

  RETURN TRUE;
END;
$function$;

REVOKE ALL ON FUNCTION public.sync_extract_maintenance_vault(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sync_extract_maintenance_vault(text, text) FROM anon;
REVOKE ALL ON FUNCTION public.sync_extract_maintenance_vault(text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.sync_extract_maintenance_vault(text, text) TO service_role;