import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { CleanupSupabaseClient } from "../../../supabase/functions/_shared/cleanup";
import type { Database } from "./types";

type Assert<Type extends true> = Type;
type Equal<Left, Right> = (<Value>() => Value extends Left ? 1 : 2) extends
  (<Value>() => Value extends Right ? 1 : 2)
  ? (<Value>() => Value extends Right ? 1 : 2) extends
    (<Value>() => Value extends Left ? 1 : 2) ? true : false
  : false;
type _GeneratedClientMatchesCleanupSurface = Assert<
  SupabaseClient<Database> extends CleanupSupabaseClient ? true : false
>;
type Functions = Database["public"]["Functions"];
type _ClaimSignature = Assert<
  Equal<
    Functions["claim_extract_job_cleanup"],
    {
      Args: {
        p_limit?: number;
        p_preferred_job_id?: string | null;
        p_worker_id: string;
      };
      Returns: Array<{
        attempt_count: number;
        job_id: string;
        job_updated_at: string;
        lease_token: string;
        ownerless: boolean;
      }>;
    }
  >
>;
type _CompleteSignature = Assert<
  Equal<
    Functions["complete_extract_job_storage_cleanup"],
    {
      Args: {
        p_job_id: string;
        p_job_updated_at: string;
        p_lease_token: string;
      };
      Returns: string;
    }
  >
>;
type _FailSignature = Assert<
  Equal<
    Functions["fail_extract_job_storage_cleanup"],
    {
      Args: { p_error_code: string; p_job_id: string; p_lease_token: string };
      Returns: boolean;
    }
  >
>;
type _RetainedSignature = Assert<
  Equal<
    Functions["is_extract_job_payload_retained"],
    { Args: { p_job_id: string }; Returns: boolean }
  >
>;
type _InvokeSignature = Assert<
  Equal<
    Functions["invoke_extract_maintenance"],
    { Args: { p_action: string }; Returns: boolean }
  >
>;
type _RecordMaintenanceSignature = Assert<
  Equal<
    Functions["record_extract_job_maintenance_run_v2"],
    {
      Args: { p_action: string; p_status: string };
      Returns: boolean;
    }
  >
>;
type _ReadinessSignature = Assert<
  Equal<
    Functions["get_extract_job_ops_readiness_v2"]["Args"],
    Record<PropertyKey, never>
  >
>;
type _PurgeSignature = Assert<
  Equal<
    Functions["purge_retained_extract_jobs"],
    { Args: { p_limit?: number }; Returns: number }
  >
>;
type _ReconcileClaimSignature = Assert<
  Equal<
    Functions["claim_extract_jobs_for_reconciliation"]["Args"],
    { p_limit?: number }
  >
>;

describe("generated Supabase cleanup client contract", () => {
  it("keeps the generated client structurally compatible with the worker", () => {
    const requiredCleanupFunctions = [
      "claim_extract_job_cleanup",
      "claim_extract_jobs_for_reconciliation",
      "complete_extract_job_storage_cleanup",
      "fail_extract_job_storage_cleanup",
      "is_extract_job_payload_retained",
      "invoke_extract_maintenance",
      "get_extract_job_ops_readiness_v2",
      "purge_retained_extract_jobs",
      "record_extract_job_maintenance_run_v2",
    ] satisfies Array<keyof Database["public"]["Functions"]>;

    expect(requiredCleanupFunctions).toHaveLength(9);
    const requiredJobFields = [
      "backend_job_id",
      "backend_dispatched_at",
      "backend_last_checked_at",
      "backend_terminal_at",
      "next_reconcile_at",
      "payload_scrubbed_at",
    ] satisfies Array<
      keyof Database["public"]["Tables"]["extract_jobs"]["Row"]
    >;
    expect(requiredJobFields).toHaveLength(6);
  });
});
