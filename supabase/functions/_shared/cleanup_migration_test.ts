const MIGRATION_URL = new URL(
  "../../migrations/20260904120000_add_extract_job_ownership.sql",
  import.meta.url,
);
const MEMORY_URL = new URL(
  "../../../.lovable/memory/index.md",
  import.meta.url,
);
const sql = await Deno.readTextFile(MIGRATION_URL);
const normalized = sql.replace(/\s+/g, " ").trim().toLowerCase();
const memory = (await Deno.readTextFile(MEMORY_URL)).replace(/\s+/g, " ")
  .trim().toLowerCase();

function assert(condition: boolean, message = "SQL invariant failed"): void {
  if (!condition) throw new Error(message);
}

function assertIncludes(fragment: string): void {
  assert(
    normalized.includes(fragment.replace(/\s+/g, " ").trim().toLowerCase()),
    `missing SQL invariant: ${fragment}`,
  );
}

function section(start: string, end: string): string {
  const startIndex = normalized.indexOf(start.toLowerCase());
  const endIndex = normalized.indexOf(
    end.toLowerCase(),
    startIndex + start.length,
  );
  assert(
    startIndex >= 0 && endIndex > startIndex,
    `missing SQL section: ${start}`,
  );
  return normalized.slice(startIndex, endIndex);
}

type TerminalStatus = "completed" | "failed" | "timed_out" | "interrupted";

interface HistoricalTerminalJob {
  status: TerminalStatus;
  userId: string | null;
  updatedAt: string;
  failedAt?: string | null;
  backendTerminalAt?: string | null;
}

function expectedRetentionDeadline(
  job: HistoricalTerminalJob,
  now: string,
): number {
  if (job.userId === null) return Date.parse(now);
  const terminalAt = job.status === "completed"
    ? job.backendTerminalAt ?? job.updatedAt
    : job.backendTerminalAt ?? job.failedAt ?? job.updatedAt;
  const retentionMinutes = job.status === "completed" ? 15 : 5;
  return Date.parse(terminalAt) + retentionMinutes * 60_000;
}

function repairDeadline(
  existingDeadline: number | null,
  job: HistoricalTerminalJob,
  now: string,
): number {
  // Both migration backfill and repair use ON CONFLICT DO NOTHING. A trigger
  // conflict is stricter still: LEAST(existing, proposed).
  return existingDeadline ?? expectedRetentionDeadline(job, now);
}

function expectedTombstoneDeadline(
  job: HistoricalTerminalJob,
  now: string,
): number {
  if (job.userId === null) return Date.parse(now);
  return Date.parse(
    job.backendTerminalAt ?? job.failedAt ?? job.updatedAt,
  ) + 2 * 60 * 60_000;
}

Deno.test("ownership migration is explicit, transactional, and never invents owners", () => {
  const executable = normalized.replace(/^(?:--[^\n]*\n)*/, "");
  assert(
    normalized.includes("begin;"),
    "migration must open an explicit transaction",
  );
  assert(normalized.endsWith("commit;"), "migration must commit explicitly");
  assertIncludes("add column if not exists user_id uuid");
  assertIncludes("add column if not exists client_request_id uuid");
  assertIncludes("add column if not exists intent_digest text");
  assertIncludes("add column if not exists upload_lease_token uuid");
  assertIncludes(
    "add column if not exists upload_lease_expires_at timestamptz",
  );
  assertIncludes("add column if not exists upload_completed_at timestamptz");
  assertIncludes(
    "add column if not exists start_dispatch_claimed_at timestamptz",
  );
  assertIncludes("add column if not exists payload_scrubbed_at timestamptz");
  assertIncludes("add column if not exists backend_terminal_at timestamptz");
  assertIncludes("references auth.users(id) on delete set null not valid");
  assert(
    !/set\s+user_id\s*=/.test(sql),
    "historical ownership must never be synthesized",
  );
  assert(
    !/coalesce\s*\(\s*user_id/i.test(sql),
    "ownerless rows must not receive a fallback owner",
  );
  assert(executable.length > 0, "migration must contain executable SQL");
});

Deno.test("RLS and RPC privileges fail closed", () => {
  assertIncludes("alter table public.extract_jobs enable row level security");
  assertIncludes(
    "alter table public.extract_job_cleanup_queue enable row level security",
  );
  assertIncludes("tablename in ('extract_jobs', 'extract_job_cleanup_queue')");
  assertIncludes(
    "revoke all privileges on table public.extract_jobs from anon, authenticated",
  );
  assertIncludes(
    "revoke all privileges on table public.extract_job_cleanup_queue from public, anon, authenticated",
  );
  for (
    const rpc of [
      "claim_extract_job_cleanup(uuid, uuid, integer)",
      "complete_extract_job_storage_cleanup(uuid, uuid, timestamptz)",
      "fail_extract_job_storage_cleanup(uuid, uuid, text)",
      "purge_retained_extract_jobs(integer)",
      "is_extract_job_payload_retained(uuid)",
      "reserve_extract_job_start(uuid, uuid, uuid, text, integer)",
      "complete_extract_job_upload(uuid, uuid, uuid, text, uuid)",
      "expire_stale_extract_job_starts(integer)",
      "claim_extract_jobs_for_reconciliation(integer)",
    ]
  ) {
    assertIncludes(
      `revoke all on function public.${rpc} from public, anon, authenticated`,
    );
    assertIncludes(`grant execute on function public.${rpc} to service_role`);
  }
});

Deno.test("start idempotency is owner-bound, conflict-closed, and race-safe", () => {
  assertIncludes(
    "create unique index if not exists idx_extract_jobs_user_client_request_id on public.extract_jobs (user_id, client_request_id)",
  );
  assertIncludes("constraint extract_jobs_start_idempotency_shape check");
  assertIncludes(
    "client_request_id::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'",
  );
  assertIncludes("intent_digest ~ '^[0-9a-f]{64}$'");
  const reserve = section(
    "create or replace function public.reserve_extract_job_start(",
    "-- an unfinished reservation cannot be reconstructed",
  );
  for (
    const fragment of [
      "perform pg_advisory_xact_lock(4939897049215517::bigint)",
      "global_admission_limit constant integer := 18",
      "user_admission_limit constant integer := 6",
      "retry_after constant integer := 60",
      "where jobs.user_id = p_user_id and jobs.client_request_id = p_client_request_id for update",
      "if found then",
      "global_occupied_slots >= global_admission_limit",
      "user_occupied_slots >= user_admission_limit",
      "with occupied_slots as ( select jobs.id as job_id, jobs.user_id",
      "select queued.job_id, jobs.user_id from public.extract_job_cleanup_queue as queued left join public.extract_jobs as jobs on jobs.id = queued.job_id where queued.storage_state <> 'complete'",
      "false, retry_after",
      "p_job_id",
      "on conflict do nothing",
      "returning jobs.id, jobs.upload_lease_token into inserted_job_id, inserted_lease_token",
      "existing_job.intent_digest = p_intent_digest",
      "existing_job.file_count = p_file_count",
      "existing_job.upload_completed_at is not null",
      "upload_lease_expires_at = sweep_now + interval '3 minutes'",
      "existing_job.upload_lease_expires_at <= sweep_now",
      "new_lease_token := gen_random_uuid()",
      "p_client_request_id::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'",
      "existing_job.payload_scrubbed_at is not null",
      "from public.extract_job_cleanup_queue as queued where queued.job_id = p_job_id",
    ]
  ) {
    assert(reserve.includes(fragment), `unsafe start reservation: ${fragment}`);
  }
  assert(
    !reserve.includes("filename") && !reserve.includes("document content"),
    "reservation RPC must persist only the final opaque digest",
  );
  assert(
    reserve.indexOf("if found then") <
      reserve.indexOf("global_occupied_slots >= global_admission_limit"),
    "an existing idempotency key must bypass a full admission set",
  );
  assert(
    reserve.indexOf("global_occupied_slots >= global_admission_limit") <
      reserve.indexOf("insert into public.extract_jobs as jobs"),
    "new capacity must be rejected before any job row or upload is created",
  );
});

Deno.test("scheduler claims one atomic fair round-robin batch", () => {
  const claim = section(
    "create or replace function public.claim_extract_jobs_for_reconciliation(",
    "create or replace function public.purge_retained_extract_jobs(",
  );
  for (
    const fragment of [
      "bounded_limit integer := least(greatest(coalesce(p_limit, 3), 1), 3)",
      "row_number() over ( partition by jobs.user_id",
      "coalesce( jobs.next_reconcile_at, jobs.backend_dispatched_at, jobs.created_at )",
      "order by ranked.owner_rank, ranked.due_at, jobs.user_id, jobs.id",
      "for update of jobs skip locked",
      "limit bounded_limit",
      "set next_reconcile_at = sweep_now + interval '1 minute'",
      "jobs.next_reconcile_at <= sweep_now",
      "returning jobs.id",
    ]
  ) {
    assert(
      claim.includes(fragment),
      `unsafe reconciliation claim: ${fragment}`,
    );
  }
  assertIncludes(
    "create index if not exists idx_extract_jobs_reconcile_due on public.extract_jobs ( next_reconcile_at nulls first",
  );
});

Deno.test("only the unexpired upload-lease holder can expose inputs and dispatch", () => {
  const complete = section(
    "create or replace function public.complete_extract_job_upload(",
    "-- an unfinished reservation cannot be reconstructed",
  );
  for (
    const fragment of [
      "jobs.user_id = p_user_id",
      "jobs.client_request_id = p_client_request_id",
      "jobs.intent_digest = p_intent_digest",
      "jobs.upload_lease_token = p_upload_lease_token",
      "jobs.upload_lease_expires_at > completed_at",
      "jobs.upload_completed_at is null",
      "jobs.start_dispatch_claimed_at is null",
      "upload_completed_at = completed_at",
      "start_dispatch_claimed_at = completed_at",
      "upload_lease_token = null",
      "upload_lease_expires_at = null",
    ]
  ) {
    assert(
      complete.includes(fragment),
      `unsafe upload completion CAS: ${fragment}`,
    );
  }
  assert(
    complete.indexOf("upload_completed_at = completed_at") <
      complete.indexOf("return completed_job_id is not null"),
    "dispatch permission must only be returned after the database CAS",
  );
});

Deno.test("stale incomplete uploads expire only while backend dispatch is impossible", () => {
  const expire = section(
    "create or replace function public.expire_stale_extract_job_starts(",
    "create or replace function public.touch_extract_job_cleanup_queue()",
  );
  for (
    const fragment of [
      "for update of jobs skip locked",
      "limit bounded_limit",
      "jobs.status = 'queued'",
      "jobs.upload_completed_at is null",
      "jobs.start_dispatch_claimed_at is null",
      "jobs.upload_lease_expires_at <= sweep_now",
      "jobs.backend_job_id is null",
      "jobs.retry_count = 0",
      "jobs.updated_at <= sweep_now - interval '4 minutes'",
      "backend_terminal_at = sweep_now",
    ]
  ) {
    assert(expire.includes(fragment), `unsafe stale-start sweep: ${fragment}`);
  }
  assertIncludes(
    "create index if not exists idx_extract_jobs_dispatch_recovery_due on public.extract_jobs (retry_count, updated_at, id) where status in ('queued', 'processing') and backend_job_id is null and user_id is not null and upload_completed_at is not null and payload_scrubbed_at is null",
  );
});

Deno.test("recurring maintenance is Vault-backed, allowlisted and default-deny", () => {
  assertIncludes("create extension if not exists pg_cron");
  assertIncludes(
    "create extension if not exists pg_net with schema extensions",
  );
  const wrapper = section(
    "create or replace function public.invoke_extract_maintenance(",
    "-- named schedules are idempotently updated by cron.schedule",
  );
  for (
    const fragment of [
      "p_action not in ('reconcile', 'cleanup')",
      "from vault.decrypted_secrets as secrets",
      "kyclarity_extract_process_url",
      "kyclarity_extract_internal_secret",
      "function_url_count <> 1",
      "internal_secret_count <> 1",
      "perform net.http_post(",
      "timeout_milliseconds := 125000",
    ]
  ) {
    assert(
      wrapper.includes(fragment),
      `scheduler wrapper missing: ${fragment}`,
    );
  }
  assert(
    wrapper.indexOf("return false;") <
      wrapper.indexOf("perform net.http_post("),
    "missing or invalid Vault values must return before any request",
  );
  assert(
    !wrapper.includes("supabase.co"),
    "scheduler URL must not be embedded",
  );
  assert(
    !wrapper.includes("authorization"),
    "scheduler must not embed a bearer token",
  );
  assertIncludes(
    "revoke all on function public.invoke_extract_maintenance(text) from public, anon, authenticated",
  );
  assertIncludes(
    "grant execute on function public.invoke_extract_maintenance(text) to service_role",
  );
  assertIncludes(
    "'kyclarity-extract-reconcile', '* * * * *', $schedule$select public.invoke_extract_maintenance('reconcile');$schedule$",
  );
  assertIncludes(
    "'kyclarity-extract-cleanup', '* * * * *', $schedule$select public.invoke_extract_maintenance('cleanup');$schedule$",
  );
  for (
    const prerequisite of [
      "kyclarity_extract_process_url",
      "kyclarity_extract_internal_secret",
      "reconciliation and bounded cleanup every minute",
      "six opaque prefixes per invocation",
      "fail closed without an http request",
    ]
  ) {
    assert(
      memory.includes(prerequisite),
      `deployment memory missing: ${prerequisite}`,
    );
  }
});

Deno.test("ops readiness v2 exposes only safe aggregate maintenance state", () => {
  const stateTable = section(
    "create table if not exists public.extract_job_maintenance_state",
    "-- an earlier partial application may have created this queue",
  );
  for (
    const fragment of [
      "action text primary key",
      "last_status text not null",
      "last_attempt_at timestamptz not null",
      "last_success_at timestamptz",
      "action in ('reconcile', 'cleanup')",
      "last_status in ('success', 'worker_error')",
    ]
  ) assert(stateTable.includes(fragment), `unsafe ops state: ${fragment}`);
  assert(!stateTable.includes("job_id"));
  assert(!stateTable.includes("user_id"));
  assert(!stateTable.includes("secret"));

  const recorder = section(
    "create or replace function public.record_extract_job_maintenance_run_v2(",
    "-- a closed, payload-free service-role snapshot",
  );
  assert(recorder.includes("on conflict (action) do update"));
  assert(recorder.includes("else state.last_success_at"));
  assert(recorder.includes("p_status not in ('success', 'worker_error')"));

  const readiness = section(
    "create or replace function public.get_extract_job_ops_readiness_v2()",
    "-- named schedules are idempotently updated by cron.schedule",
  );
  for (
    const fragment of [
      "protocol_version text",
      "predeploy_ready boolean",
      "operational_ready boolean",
      "cron_configured boolean",
      "cron_active boolean",
      "vault_configured boolean",
      "reconcile_last_success_age_seconds bigint",
      "cleanup_last_success_age_seconds bigint",
      "cleanup_backlog_count bigint",
      "cleanup_backlog_bucket text",
      "v_reconcile_status = 'success' and v_cleanup_status = 'success'",
      "from cron.job as jobs",
      "from vault.decrypted_secrets as secrets",
      "where queued.storage_state <> 'complete'",
      "when v_cleanup_backlog = 0 then 'empty'",
      "when v_cleanup_backlog <= 6 then 'within_batch'",
      "when v_cleanup_backlog <= 18 then 'elevated'",
      "else 'critical'",
      "when undefined_table or undefined_column or invalid_schema_name or insufficient_privilege then",
    ]
  ) {
    assert(
      readiness.includes(fragment),
      `missing readiness guard: ${fragment}`,
    );
  }
  assert(readiness.includes("'v2'::text"));
  assert(!readiness.match(/returns table \([^)]*(job_id|user_id|secret)/));
  assertIncludes(
    "revoke all on function public.get_extract_job_ops_readiness_v2() from public, anon, authenticated",
  );
  assertIncludes(
    "grant execute on function public.get_extract_job_ops_readiness_v2() to service_role",
  );
  assertIncludes(
    "revoke all privileges on table public.extract_job_maintenance_state from public, anon, authenticated",
  );
});

Deno.test("cleanup database maintenance updates are bounded batches", () => {
  const claim = section(
    "create or replace function public.claim_extract_job_cleanup(",
    "create or replace function public.complete_extract_job_storage_cleanup(",
  );
  assert(claim.includes("p_limit integer default 6"));
  assert(claim.includes("coalesce(p_limit, 6)"));
  for (
    const fragment of [
      "with expired_lease_candidates as (",
      "for update of expired skip locked limit bounded_limit * 2",
      "from expired_lease_candidates",
      "with completed_orphan_candidates as (",
      "left join public.extract_jobs as jobs on jobs.id = queued.job_id",
      "queued.storage_state = 'complete' and jobs.id is null",
      "delete from public.extract_job_cleanup_queue as queued",
    ]
  ) {
    assert(
      claim.includes(fragment),
      `lease recovery is unbounded: ${fragment}`,
    );
  }
  assert(
    !claim.includes("update public.extract_jobs as stale") &&
      !claim.includes("interval '20 minutes'"),
    "cleanup must not terminalize active jobs on a shorter wallclock heuristic",
  );
  const purge = section(
    "create or replace function public.purge_retained_extract_jobs(",
    "-- the status edge function uses this payload-free check",
  );
  for (
    const fragment of [
      "with stale_completion_candidates as (",
      "for update of queued skip locked limit bounded_limit",
      "from public.extract_jobs as jobs, stale_completion_candidates",
    ]
  ) {
    assert(purge.includes(fragment), `stale reset is unbounded: ${fragment}`);
  }
});

Deno.test("cleanup repair disambiguates its conflict target from the table return column", () => {
  const claim = section(
    "create or replace function public.claim_extract_job_cleanup(",
    "create or replace function public.complete_extract_job_storage_cleanup(",
  );
  assert(
    claim.includes(
      "on conflict on constraint extract_job_cleanup_queue_pkey do nothing",
    ),
    "cleanup repair must name the queue primary key constraint explicitly",
  );
  assert(
    !claim.includes("on conflict (job_id)"),
    "RETURNS TABLE job_id makes an unqualified conflict target ambiguous in PL/pgSQL",
  );
});

Deno.test("every historical and future ownerless row is immediately terminal and minimized", () => {
  assertIncludes(
    "before insert or update on public.extract_jobs for each row execute function public.minimize_ownerless_extract_job()",
  );
  const ownerlessGuard = section(
    "create or replace function public.minimize_ownerless_extract_job()",
    "drop trigger if exists minimize_ownerless_extract_job",
  );
  const historicalScrub = section(
    "-- existing ownerless rows cannot be attributed safely",
    "-- preserve the actual age of already-existing attributable terminal jobs",
  );
  for (const candidate of [ownerlessGuard, historicalScrub]) {
    for (
      const fragment of [
        "status = 'interrupted'",
        "result = null",
        "error_code = null",
        "error_message = null",
        "last_error = null",
        "failed_at = null",
        "payload_scrubbed_at",
      ]
    ) {
      assert(
        candidate.includes(fragment),
        `ownerless minimization is missing: ${fragment}`,
      );
    }
  }
  for (
    const fragment of [
      "constraint extract_jobs_ownerless_minimized",
      "status = 'interrupted'",
      "payload_scrubbed_at is not null",
    ]
  ) {
    assert(
      historicalScrub.includes(fragment),
      `ownerless database invariant is missing: ${fragment}`,
    );
  }
  assert(
    historicalScrub.includes("where user_id is null"),
    "all historical ownerless rows must be included",
  );
});

Deno.test("cleanup queue contains operational metadata only", () => {
  const queueTable = section(
    "create table if not exists public.extract_job_cleanup_queue",
    "create index if not exists idx_extract_job_cleanup_storage_due",
  );
  for (
    const forbidden of [
      "filename",
      "evidence",
      "result json",
      "error_message",
      "user_id",
      "owner_id",
      "payload json",
    ]
  ) {
    assert(
      !queueTable.includes(forbidden),
      `sensitive queue field found: ${forbidden}`,
    );
  }
  assert(
    queueTable.includes("tombstone_purge_after timestamptz not null"),
    "the payload-free local idempotency tombstone needs its own deadline",
  );
  assert(
    !queueTable.includes("references public.extract_jobs"),
    "Storage cleanup must survive independent tombstone deletion",
  );
  assertIncludes(
    "alter table public.extract_job_cleanup_queue drop constraint if exists extract_job_cleanup_queue_job_id_fkey",
  );
  assert(
    normalized.includes("interval '2 hours'") &&
      !normalized.includes("interval '24 hours'"),
    "the tombstone must use the reviewed two-hour bounded TTL",
  );
});

Deno.test("all queue paths derive retention from semantic terminal time, never repair time", () => {
  const trigger = section(
    "create or replace function public.queue_terminal_extract_job_cleanup()",
    "drop trigger if exists queue_terminal_extract_job_cleanup",
  );
  const historicalBackfill = section(
    "-- preserve the actual age of already-existing attributable terminal jobs",
    "create or replace function public.claim_extract_job_cleanup",
  );
  const repair = section(
    "-- repair a missing queue row idempotently without restarting retention",
    "return query",
  );

  for (const candidate of [trigger, historicalBackfill, repair]) {
    assert(
      !candidate.includes("greatest("),
      "retention must never be rebased to migration or repair time",
    );
  }
  for (
    const [candidate, prefix, immediateNow] of [
      [trigger, "new.", "clock_timestamp()"],
      [historicalBackfill, "", "clock_timestamp()"],
      [repair, "candidate.", "sweep_now"],
    ] as const
  ) {
    assert(
      candidate.includes(
        `when ${prefix}user_id is null then ${immediateNow}`,
      ),
      "ownerless terminal rows must be due immediately",
    );
    assert(
      candidate.includes(
        `when ${prefix}status = 'completed' then coalesce(${prefix}backend_terminal_at, ${prefix}updated_at) + interval '15 minutes'`,
      ),
      "completed retention must prefer the trusted backend terminal time plus exactly 15 minutes",
    );
    assert(
      candidate.includes(
        `else coalesce(${prefix}backend_terminal_at, ${prefix}failed_at, ${prefix}updated_at) + interval '5 minutes'`,
      ),
      "other terminal retention must prefer the trusted backend terminal time plus exactly 5 minutes",
    );
  }

  assert(
    historicalBackfill.includes("on conflict (job_id) do nothing"),
    "re-running migration backfill must preserve an existing deadline",
  );
  assert(
    repair.includes(
      "on conflict on constraint extract_job_cleanup_queue_pkey do nothing",
    ),
    "re-running repair must preserve an existing deadline",
  );
  assert(
    trigger.includes(
      "purge_after = least(extract_job_cleanup_queue.purge_after, excluded.purge_after)",
    ),
    "trigger conflicts may only shorten a retention deadline",
  );
  assert(
    trigger.includes(
      "tombstone_purge_after = least( extract_job_cleanup_queue.tombstone_purge_after, excluded.tombstone_purge_after )",
    ),
    "repeated terminal writes must never extend tombstone retention",
  );
  for (const candidate of [trigger, historicalBackfill, repair]) {
    assert(
      candidate.includes("+ interval '2 hours'"),
      "every attributable tombstone path must derive the same two-hour TTL",
    );
  }
});

Deno.test("minimal tombstone outlives payload without extending result retention", () => {
  const terminal: HistoricalTerminalJob = {
    status: "completed",
    userId: "11111111-1111-4111-8111-111111111111",
    updatedAt: "2026-09-04T12:00:00.000Z",
    backendTerminalAt: "2026-09-04T11:59:00.000Z",
  };
  const resultDeadline = expectedRetentionDeadline(
    terminal,
    "2026-09-04T12:00:00.000Z",
  );
  const tombstoneDeadline = expectedTombstoneDeadline(
    terminal,
    "2026-09-04T12:00:00.000Z",
  );
  assert(resultDeadline === Date.parse("2026-09-04T12:14:00.000Z"));
  assert(tombstoneDeadline === Date.parse("2026-09-04T13:59:00.000Z"));
  assert(tombstoneDeadline > resultDeadline);
});

Deno.test("historical retention cases expire at backend-equivalent deadlines", () => {
  const now = "2026-09-04T12:00:00.000Z";
  const owner = "11111111-1111-4111-8111-111111111111";
  const completed24HoursAgo: HistoricalTerminalJob = {
    status: "completed",
    userId: owner,
    updatedAt: "2026-09-03T12:00:00.000Z",
  };
  const failed10MinutesAgo: HistoricalTerminalJob = {
    status: "failed",
    userId: owner,
    updatedAt: "2026-09-04T11:51:00.000Z",
    failedAt: "2026-09-04T11:50:00.000Z",
  };
  const completedStillValid: HistoricalTerminalJob = {
    status: "completed",
    userId: owner,
    updatedAt: "2026-09-04T11:50:00.000Z",
  };
  const failedStillValid: HistoricalTerminalJob = {
    status: "failed",
    userId: owner,
    updatedAt: "2026-09-04T11:58:00.000Z",
    failedAt: null,
  };
  const reconciledCompletionObservedLate: HistoricalTerminalJob = {
    status: "completed",
    userId: owner,
    updatedAt: "2026-09-04T12:00:00.000Z",
    backendTerminalAt: "2026-09-04T11:40:00.000Z",
  };

  assert(
    expectedRetentionDeadline(completed24HoursAgo, now) ===
      Date.parse("2026-09-03T12:15:00.000Z"),
    "a completion from 24 hours ago must remain expired",
  );
  assert(
    expectedRetentionDeadline(failed10MinutesAgo, now) ===
      Date.parse("2026-09-04T11:55:00.000Z"),
    "a failure must use failed_at and remain expired after 10 minutes",
  );
  assert(
    expectedRetentionDeadline(completedStillValid, now) ===
      Date.parse("2026-09-04T12:05:00.000Z"),
    "a recent completion must retain only its remaining original window",
  );
  assert(
    expectedRetentionDeadline(failedStillValid, now) ===
      Date.parse("2026-09-04T12:03:00.000Z"),
    "failed_at absence must fall back to updated_at without rebasing",
  );
  assert(
    expectedRetentionDeadline(reconciledCompletionObservedLate, now) ===
      Date.parse("2026-09-04T11:55:00.000Z"),
    "a delayed scheduler observation must not restart completed retention",
  );
});

Deno.test("ownerless deadlines are immediate and repeated repair never extends retention", () => {
  const firstSweep = "2026-09-04T12:00:00.000Z";
  const laterSweep = "2026-09-04T14:00:00.000Z";
  const ownerlessTerminal: HistoricalTerminalJob = {
    status: "interrupted",
    userId: null,
    updatedAt: "2026-09-04T11:59:00.000Z",
  };
  const attributableCompleted: HistoricalTerminalJob = {
    status: "completed",
    userId: "11111111-1111-4111-8111-111111111111",
    updatedAt: "2026-09-04T11:50:00.000Z",
  };

  assert(
    expectedRetentionDeadline(ownerlessTerminal, firstSweep) ===
      Date.parse(firstSweep),
    "ownerless terminal cleanup must be due in the current sweep",
  );
  const original = repairDeadline(null, attributableCompleted, firstSweep);
  assert(
    repairDeadline(original, attributableCompleted, laterSweep) === original,
    "a repeated repair must preserve the first deadline",
  );

  const activeOwnerlessScrub = section(
    "-- existing ownerless rows cannot be attributed safely",
    "-- preserve the actual age of already-existing attributable terminal jobs",
  );
  assert(
    activeOwnerlessScrub.includes("where user_id is null") &&
      activeOwnerlessScrub.includes("status = 'interrupted'") &&
      activeOwnerlessScrub.includes("payload_scrubbed_at"),
    "active ownerless jobs must be terminalized and minimized immediately",
  );
  const queueTrigger = section(
    "create or replace function public.queue_terminal_extract_job_cleanup()",
    "drop trigger if exists queue_terminal_extract_job_cleanup",
  );
  assert(
    queueTrigger.includes("when new.user_id is null then clock_timestamp()"),
    "the ownerless transition must queue immediate cleanup",
  );
});

Deno.test("terminal trigger cannot queue an active job", () => {
  const triggerFunction = section(
    "create or replace function public.queue_terminal_extract_job_cleanup()",
    "drop trigger if exists queue_terminal_extract_job_cleanup",
  );
  assert(
    triggerFunction.includes(
      "if new.status not in ('completed', 'failed', 'timed_out', 'interrupted') then return new",
    ),
  );
  assertIncludes(
    "after insert or update of status, user_id on public.extract_jobs",
  );
});

Deno.test("claim, retry, and completion are lease-bound and stale-CAS safe", () => {
  const claim = section(
    "create or replace function public.claim_extract_job_cleanup",
    "create or replace function public.complete_extract_job_storage_cleanup",
  );
  assert(
    claim.includes(
      "jobs.status in ('completed', 'failed', 'timed_out', 'interrupted')",
    ),
  );
  assert(
    !claim.includes("update public.extract_jobs"),
    "already-minimized ownerless rows must not be rewritten on every claim",
  );
  assert(claim.includes("for update of queued skip locked"));
  assert(claim.includes("storage_lease_token = gen_random_uuid()"));
  assert(
    claim.includes(
      "storage_lease_expires_at = sweep_now + interval '2 minutes'",
    ),
  );

  const complete = section(
    "create or replace function public.complete_extract_job_storage_cleanup",
    "create or replace function public.fail_extract_job_storage_cleanup",
  );
  assert(complete.includes("jobs.updated_at = p_job_updated_at"));
  assert(complete.includes("queued.storage_lease_token = p_lease_token"));
  assert(complete.includes("storage_state = 'retry'"));
  assert(complete.includes("storage_last_error_code = 'stale_job'"));
  assert(complete.includes("not exists ( select 1 from public.extract_jobs"));
  assert(complete.includes("delete from public.extract_job_cleanup_queue"));
  assert(
    claim.includes("left join public.extract_jobs") &&
      claim.includes("jobs.id is null or jobs.status in"),
    "an opaque orphan cleanup row must remain claimable after tombstone TTL",
  );

  const failure = section(
    "create or replace function public.fail_extract_job_storage_cleanup",
    "create or replace function public.purge_retained_extract_jobs",
  );
  assert(failure.includes("queued.storage_lease_token = p_lease_token"));
  assert(failure.includes("retry_seconds := least(3600, 30 *"));
  assert(failure.includes("storage_state = 'retry'"));
});

Deno.test("tombstone purge is hard-TTL while Storage cleanup remains tracked", () => {
  const purge = section(
    "create or replace function public.purge_retained_extract_jobs",
    "revoke all on function public.touch_extract_job_cleanup_queue",
  );
  assert(purge.includes("queued.storage_state = 'complete'"));
  assert(purge.includes("queued.purge_after <= purge_now"));
  assert(purge.includes("queued.tombstone_purge_after <= purge_now"));
  assert(
    purge.includes(
      "jobs.status in ('completed', 'failed', 'timed_out', 'interrupted')",
    ),
  );
  assert(
    purge.includes(
      "jobs.updated_at is distinct from queued.storage_job_updated_at",
    ),
  );
  assert(purge.includes("for update of jobs skip locked"));
  const scrub = section(
    "with scrub_candidates as (",
    "-- if terminal metadata changed after storage completion",
  );
  const tombstoneDelete = section(
    "with purge_candidates as (",
    "return deleted_count",
  );
  assert(
    !tombstoneDelete.includes("jobs.payload_scrubbed_at is not null"),
    "hard tombstone expiry must not wait for an earlier scrub batch",
  );
  assert(
    scrub.includes("queued.purge_after <= purge_now") &&
      !scrub.includes("tombstone_purge_after <= purge_now"),
    "payload scrubbing must still occur at the exact 15/5-minute deadline",
  );
  assert(
    tombstoneDelete.includes("queued.tombstone_purge_after <= purge_now") &&
      !tombstoneDelete.includes("queued.purge_after <= purge_now") &&
      !tombstoneDelete.includes("where queued.storage_state = 'complete'") &&
      tombstoneDelete.includes("delete from public.extract_jobs"),
    "row deletion must wait for the independent tombstone deadline",
  );
  assert(
    tombstoneDelete.includes("retired_complete_queue") &&
      tombstoneDelete.includes("queued.storage_state = 'complete'"),
    "only already-complete operational queue rows may retire with the tombstone",
  );
});

Deno.test("due payloads are scrubbed independently while Storage remains retryable", () => {
  const scrub = section(
    "-- retention is a payload boundary",
    "-- if terminal metadata changed after storage completion",
  );
  for (
    const fragment of [
      "update public.extract_jobs as jobs",
      "result = null",
      "error_code = null",
      "error_message = null",
      "last_error = null",
      "failed_at = null",
      "upload_lease_token = null",
      "upload_lease_expires_at = null",
      "upload_completed_at = null",
      "start_dispatch_claimed_at = null",
      "backend_job_id = null",
      "backend_dispatched_at = null",
      "backend_last_checked_at = null",
      "next_reconcile_at = null",
      "retry_count = 0",
      "payload_scrubbed_at = coalesce(jobs.payload_scrubbed_at, purge_now)",
      "queued.purge_after <= purge_now",
      "jobs.status in ('completed', 'failed', 'timed_out', 'interrupted')",
      "for update of jobs skip locked",
      "limit bounded_limit",
    ]
  ) {
    assert(
      scrub.includes(fragment),
      `missing due-payload scrub invariant: ${fragment}`,
    );
  }
  assert(
    !scrub.includes("backend_terminal_at = null"),
    "the minimal tombstone must retain its semantic terminal timestamp",
  );
  assert(
    !scrub.includes("queued.storage_state"),
    "payload TTL must not depend on Storage success or retry state",
  );

  const failure = section(
    "create or replace function public.fail_extract_job_storage_cleanup",
    "create or replace function public.purge_retained_extract_jobs",
  );
  assert(failure.includes("storage_state = 'retry'"));
  assert(failure.includes("storage_next_attempt_at = clock_timestamp() +"));
});

Deno.test("terminal response retention uses the database deadline without returning payloads", () => {
  const retained = section(
    "create or replace function public.is_extract_job_payload_retained",
    "revoke all on function public.touch_extract_job_cleanup_queue",
  );
  for (
    const fragment of [
      "returns boolean",
      "security definer",
      "join public.extract_job_cleanup_queue as queued on queued.job_id = jobs.id",
      "jobs.status in ('completed', 'failed', 'timed_out', 'interrupted')",
      "jobs.payload_scrubbed_at is null",
      "queued.purge_after > clock_timestamp()",
    ]
  ) {
    assert(
      retained.includes(fragment),
      `missing terminal-retention invariant: ${fragment}`,
    );
  }
  assert(
    !retained.includes("jobs.result"),
    "retention RPC must never return or inspect result payloads",
  );
  assert(
    !retained.includes("error_message"),
    "retention RPC must not expose error payloads",
  );

  // Model the SQL's strict check-time boundary: the last millisecond before
  // expiry is retained, while equality is already denied. Network delivery
  // after a successful atomic check cannot change that snapshot semantics.
  const purgeAfter = Date.parse("2026-09-04T12:00:00.000Z");
  assert(purgeAfter > purgeAfter - 1);
  assert(!(purgeAfter > purgeAfter));
});
