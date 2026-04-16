-- Enum for consent types
CREATE TYPE public.consent_type AS ENUM (
  'signup_terms_privacy',
  'upload_data_responsibility',
  'upload_ai_acknowledgement'
);

CREATE TABLE public.user_consents (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL,
  consent_type public.consent_type NOT NULL,
  version TEXT NOT NULL,
  accepted BOOLEAN NOT NULL DEFAULT true,
  accepted_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  user_agent TEXT,
  context JSONB
);

CREATE INDEX idx_user_consents_user_type_time
  ON public.user_consents (user_id, consent_type, accepted_at DESC);

ALTER TABLE public.user_consents ENABLE ROW LEVEL SECURITY;

-- Users can view their own consents; admins can view all
CREATE POLICY "Users view own consents"
  ON public.user_consents
  FOR SELECT
  USING (auth.uid() = user_id OR public.has_role(auth.uid(), 'admin'));

-- Users can insert their own consents only
CREATE POLICY "Users insert own consents"
  ON public.user_consents
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- No update or delete policies => immutable audit trail
