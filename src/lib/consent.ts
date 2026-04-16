import { supabase } from "@/integrations/supabase/client";

export const CONSENT_VERSION = "v1.0 April 2026";

export type ConsentType =
  | "signup_terms_privacy"
  | "upload_data_responsibility"
  | "upload_ai_acknowledgement";

/**
 * Persist a consent record. RLS ensures user can only insert their own.
 * Returns true on success.
 */
export async function logConsent(
  userId: string,
  consentType: ConsentType,
  context?: Record<string, unknown>,
): Promise<boolean> {
  const { error } = await supabase.from("user_consents").insert([
    {
      user_id: userId,
      consent_type: consentType,
      version: CONSENT_VERSION,
      accepted: true,
      user_agent:
        typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 500) : null,
      context: (context ?? null) as never,
    },
  ]);
  if (error) {
    console.error("[consent] failed to log", consentType, error.message);
    return false;
  }
  return true;
}
