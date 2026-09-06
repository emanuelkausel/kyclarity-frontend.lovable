import {
  createOpsReadinessHandler,
  type OpsReadinessDependencies,
} from "./handler.ts";

function assertEquals(actual: unknown, expected: unknown): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    );
  }
}

function safeSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    protocol_version: "v2",
    predeploy_ready: true,
    operational_ready: true,
    cron_configured: true,
    cron_active: true,
    vault_configured: true,
    reconcile_last_status: "success",
    reconcile_last_success_age_seconds: 30,
    cleanup_last_status: "success",
    cleanup_last_success_age_seconds: 40,
    cleanup_backlog_count: 2,
    cleanup_backlog_bucket: "within_batch",
    ...overrides,
  };
}

function harness(options: {
  authenticated?: boolean;
  admin?: boolean;
  snapshot?: unknown;
  delayAfterRead?: number;
} = {}) {
  let now = Date.now();
  const calls = { auth: 0, admin: 0, rpc: 0 };
  const dependencies: OpsReadinessDependencies = {
    clock: { now: () => now, monotonicNow: () => now },
    setTimer: () => 1,
    clearTimer: () => undefined,
    authenticate: async () => {
      calls.auth += 1;
      return options.authenticated === false ? null : "synthetic-admin";
    },
    authorizeAdmin: async () => {
      calls.admin += 1;
      return options.admin !== false;
    },
    readReadiness: async () => {
      calls.rpc += 1;
      now += options.delayAfterRead ?? 0;
      return options.snapshot ?? safeSnapshot();
    },
  };
  return {
    calls,
    invoke: async (authorization = "Bearer synthetic-token") => {
      const response = await createOpsReadinessHandler(dependencies)(
        new Request("http://localhost/readiness", {
          headers: { Authorization: authorization },
        }),
      );
      return { response, body: await response.json() };
    },
  };
}

Deno.test("ops readiness handler returns one closed safe v2 aggregate", async () => {
  const test = harness();
  const { response, body } = await test.invoke();
  assertEquals(response.status, 200);
  assertEquals(body, safeSnapshot());
  assertEquals(test.calls, { auth: 1, admin: 1, rpc: 1 });
});

Deno.test("ops readiness handler authenticates and authorizes before service RPC", async () => {
  const unauthenticated = harness({ authenticated: false });
  assertEquals((await unauthenticated.invoke()).response.status, 401);
  assertEquals(unauthenticated.calls, { auth: 1, admin: 0, rpc: 0 });

  const forbidden = harness({ admin: false });
  assertEquals((await forbidden.invoke()).response.status, 403);
  assertEquals(forbidden.calls, { auth: 1, admin: 1, rpc: 0 });
});

Deno.test("missing Cron and Vault remain an explicit safe predeploy state", async () => {
  const snapshot = safeSnapshot({
    predeploy_ready: false,
    operational_ready: false,
    cron_configured: false,
    cron_active: false,
    vault_configured: false,
    reconcile_last_status: "never",
    reconcile_last_success_age_seconds: null,
    cleanup_last_status: "never",
    cleanup_last_success_age_seconds: null,
    cleanup_backlog_count: 19,
    cleanup_backlog_bucket: "critical",
  });
  const { response, body } = await harness({ snapshot }).invoke();
  assertEquals(response.status, 200);
  assertEquals(body, snapshot);
  assertEquals(Object.keys(body).length, 12);
});

Deno.test("ops readiness handler rejects extra fields, inconsistent flags and secrets", async () => {
  for (
    const snapshot of [
      safeSnapshot({ secret: "SYNTHETIC_SECRET_CANARY" }),
      safeSnapshot({ protocol_version: "job-v2" }),
      safeSnapshot({ operational_ready: false }),
      safeSnapshot({
        cleanup_last_status: "worker_error",
        operational_ready: true,
      }),
      safeSnapshot({ cleanup_backlog_bucket: "empty" }),
    ]
  ) {
    const { response, body } = await harness({ snapshot }).invoke();
    assertEquals(response.status, 503);
    assertEquals(body, { error: { code: "readiness_unavailable" } });
    assertEquals(
      JSON.stringify(body).includes("SYNTHETIC_SECRET_CANARY"),
      false,
    );
  }
});

Deno.test("ops readiness handler cannot succeed after its absolute deadline", async () => {
  const test = harness({ delayAfterRead: 10_001 });
  const { response, body } = await test.invoke();
  assertEquals(response.status, 503);
  assertEquals(body, { error: { code: "readiness_unavailable" } });
});
