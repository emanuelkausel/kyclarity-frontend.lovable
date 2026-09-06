import { describe, expect, it } from "vitest";
import type { Database } from "./types";

type Assert<Value extends true> = Value;
type Equal<Left, Right> = (<Value>() => Value extends Left ? 1 : 2) extends
  (<Value>() => Value extends Right ? 1 : 2)
  ? (<Value>() => Value extends Left ? 1 : 2) extends
    (<Value>() => Value extends Right ? 1 : 2) ? true : false
  : false;

type Functions = Database["public"]["Functions"];
type JobRow = Database["public"]["Tables"]["extract_jobs"]["Row"];

type _ReserveStartSignature = Assert<
  Equal<
    Functions["reserve_extract_job_start"],
    {
      Args: {
        p_client_request_id: string;
        p_file_count: number;
        p_intent_digest: string;
        p_job_id: string;
        p_user_id: string;
      };
      Returns: Array<{
        admitted: boolean;
        created: boolean;
        intent_matches: boolean;
        job_id: string | null;
        retry_after_seconds: number | null;
        upload_completed: boolean;
        upload_lease_token: string | null;
      }>;
    }
  >
>;
type _CompleteUploadSignature = Assert<
  Equal<
    Functions["complete_extract_job_upload"],
    {
      Args: {
        p_client_request_id: string;
        p_intent_digest: string;
        p_job_id: string;
        p_upload_lease_token: string;
        p_user_id: string;
      };
      Returns: boolean;
    }
  >
>;
type _ExpireStartSignature = Assert<
  Equal<
    Functions["expire_stale_extract_job_starts"],
    { Args: { p_limit?: number }; Returns: number }
  >
>;
type _IdempotencyFieldsAreNullableTechnicalMetadata = Assert<
  Equal<
    Pick<
      JobRow,
      | "client_request_id"
      | "intent_digest"
      | "next_reconcile_at"
      | "upload_completed_at"
      | "start_dispatch_claimed_at"
      | "upload_lease_token"
      | "upload_lease_expires_at"
    >,
    {
      client_request_id: string | null;
      intent_digest: string | null;
      next_reconcile_at: string | null;
      upload_completed_at: string | null;
      start_dispatch_claimed_at: string | null;
      upload_lease_token: string | null;
      upload_lease_expires_at: string | null;
    }
  >
>;

describe("generated Supabase start-idempotency contract", () => {
  it("keeps RPCs and non-sensitive job metadata explicitly typed", () => {
    const fields = [
      "client_request_id",
      "intent_digest",
      "next_reconcile_at",
      "upload_completed_at",
      "start_dispatch_claimed_at",
      "upload_lease_token",
      "upload_lease_expires_at",
    ] satisfies Array<keyof JobRow>;
    const functions = [
      "reserve_extract_job_start",
      "complete_extract_job_upload",
      "expire_stale_extract_job_starts",
    ] satisfies Array<keyof Functions>;
    expect(fields).toHaveLength(7);
    expect(functions).toHaveLength(3);
  });
});
