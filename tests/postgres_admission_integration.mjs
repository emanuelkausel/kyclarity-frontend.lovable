/**
 * Destructive integration test for the deployed reserve_extract_job_start RPC.
 *
 * The caller must provide an isolated PostgreSQL/Supabase database. The test
 * never applies migrations and only creates random synthetic users and jobs,
 * all of which are removed in a finally block.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";

const { Pool } = pg;
const ADMISSION_FUNCTION_NAME = "public.reserve_extract_job_start";
const ADMISSION_FUNCTION_SIGNATURE =
  "public.reserve_extract_job_start(uuid,uuid,uuid,text,integer)";
const GATE_LOCK_ID = "4939897049215599";

function newIdentity() {
  return {
    jobId: randomUUID(),
    requestId: randomUUID(),
    digest: randomUUID().replaceAll("-", "").padEnd(64, "0"),
  };
}

function assertReservation(result, expected, context) {
  assert.equal(result.rows.length, 1, `${context}: RPC returned no closed result`);
  const row = result.rows[0];
  for (const [field, value] of Object.entries(expected)) {
    assert.equal(row[field], value, `${context}: unexpected ${field}`);
  }
  return row;
}

async function reserve(client, userId, identity) {
  return await client.query(
    `SELECT * FROM ${ADMISSION_FUNCTION_NAME}($1::uuid, $2::uuid, $3::uuid, $4::text, $5::integer)`,
    [identity.jobId, userId, identity.requestId, identity.digest, 1],
  );
}

export async function runPostgresAdmissionIntegration(databaseUrl) {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 12,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 15_000,
    application_name: "kyclarity-postgres-admission-gate",
  });
  const coordinator = await pool.connect();
  const trackedJobIds = new Set();
  const trackedUserIds = new Set();

  async function createUser(client = pool) {
    const id = randomUUID();
    trackedUserIds.add(id);
    await client.query(
      `INSERT INTO auth.users
        (id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
       VALUES ($1::uuid, 'authenticated', 'authenticated', $2::text, '', clock_timestamp(), clock_timestamp(), clock_timestamp())`,
      [id, `admission-gate-${id}@invalid.example`],
    );
    return id;
  }

  async function trackedReserve(client, userId, identity = newIdentity()) {
    trackedJobIds.add(identity.jobId);
    return { identity, result: await reserve(client, userId, identity) };
  }

  async function cleanupTracked() {
    const jobIds = [...trackedJobIds];
    const userIds = [...trackedUserIds];
    if (jobIds.length > 0) {
      await coordinator.query(
        "DELETE FROM public.extract_job_cleanup_queue WHERE job_id = ANY($1::uuid[])",
        [jobIds],
      );
      await coordinator.query(
        "DELETE FROM public.extract_jobs WHERE id = ANY($1::uuid[])",
        [jobIds],
      );
    }
    if (userIds.length > 0) {
      await coordinator.query(
        "DELETE FROM auth.users WHERE id = ANY($1::uuid[])",
        [userIds],
      );
    }
    trackedJobIds.clear();
    trackedUserIds.clear();
  }

  async function scenario(name, body) {
    try {
      await body();
      process.stdout.write(`PASS ${name}\n`);
    } finally {
      await cleanupTracked();
    }
  }

  try {
    await coordinator.query("SELECT pg_advisory_lock($1::bigint)", [GATE_LOCK_ID]);
    const preflight = await coordinator.query(
      `SELECT
         to_regprocedure($1::text) IS NOT NULL AS function_present,
         to_regclass('public.extract_jobs') IS NOT NULL AS jobs_present,
         to_regclass('auth.users') IS NOT NULL AS users_present`,
      [ADMISSION_FUNCTION_SIGNATURE],
    );
    assert.deepEqual(
      preflight.rows[0],
      { function_present: true, jobs_present: true, users_present: true },
      "required migrated PostgreSQL objects are unavailable",
    );
    const occupied = await coordinator.query(
      `WITH occupied_slots AS (
         SELECT jobs.id AS job_id
         FROM public.extract_jobs AS jobs
         WHERE jobs.status IN ('queued', 'processing')
           AND jobs.user_id IS NOT NULL
           AND jobs.payload_scrubbed_at IS NULL
         UNION
         SELECT queued.job_id
         FROM public.extract_job_cleanup_queue AS queued
         WHERE queued.storage_state <> 'complete'
       )
       SELECT count(*)::integer AS count FROM occupied_slots`,
    );
    assert.equal(
      occupied.rows[0].count,
      0,
      "TEST_DATABASE_URL is not isolated: active admission rows already exist",
    );

    await scenario("parallel contenders at the last global slot", async () => {
      const fillerUsers = await Promise.all(Array.from({ length: 4 }, () => createUser()));
      const allocations = [5, 4, 4, 4];
      for (let userIndex = 0; userIndex < allocations.length; userIndex += 1) {
        for (let jobIndex = 0; jobIndex < allocations[userIndex]; jobIndex += 1) {
          const { result } = await trackedReserve(pool, fillerUsers[userIndex]);
          assertReservation(result, { created: true, admitted: true }, "global filler");
        }
      }
      const [userA, userB] = await Promise.all([createUser(), createUser()]);
      const identityA = newIdentity();
      const identityB = newIdentity();
      trackedJobIds.add(identityA.jobId);
      trackedJobIds.add(identityB.jobId);
      const [resultA, resultB] = await Promise.all([
        reserve(pool, userA, identityA),
        reserve(pool, userB, identityB),
      ]);
      const rows = [resultA, resultB].map((result, index) =>
        assertReservation(result, {}, `global contender ${index + 1}`)
      );
      assert.equal(rows.filter((row) => row.created && row.admitted).length, 1);
      assert.equal(rows.filter((row) => !row.created && !row.admitted).length, 1);
      assert.equal(rows.find((row) => !row.admitted)?.retry_after_seconds, 60);
    });

    await scenario("parallel contenders at the last per-user slot", async () => {
      const userId = await createUser();
      for (let index = 0; index < 5; index += 1) {
        const { result } = await trackedReserve(pool, userId);
        assertReservation(result, { created: true, admitted: true }, "user filler");
      }
      const identities = [newIdentity(), newIdentity()];
      identities.forEach((identity) => trackedJobIds.add(identity.jobId));
      const results = await Promise.all(identities.map((identity) => reserve(pool, userId, identity)));
      const rows = results.map((result, index) =>
        assertReservation(result, {}, `user contender ${index + 1}`)
      );
      assert.equal(rows.filter((row) => row.created && row.admitted).length, 1);
      assert.equal(rows.filter((row) => !row.created && !row.admitted).length, 1);
    });

    await scenario("idempotent replay bypasses a full admission set", async () => {
      const users = await Promise.all(Array.from({ length: 3 }, () => createUser()));
      let replayIdentity;
      for (const userId of users) {
        for (let index = 0; index < 6; index += 1) {
          const reservation = await trackedReserve(pool, userId);
          replayIdentity ??= reservation.identity;
          assertReservation(reservation.result, { created: true, admitted: true }, "full-set filler");
        }
      }
      const replay = await reserve(pool, users[0], replayIdentity);
      const row = assertReservation(
        replay,
        { created: false, intent_matches: true, admitted: true },
        "full-set replay",
      );
      assert.equal(row.job_id, replayIdentity.jobId);
    });

    await scenario("different users are admitted independently", async () => {
      const [userA, userB] = await Promise.all([createUser(), createUser()]);
      const identities = [newIdentity(), newIdentity()];
      identities.forEach((identity) => trackedJobIds.add(identity.jobId));
      const [resultA, resultB] = await Promise.all([
        reserve(pool, userA, identities[0]),
        reserve(pool, userB, identities[1]),
      ]);
      assertReservation(resultA, { created: true, admitted: true }, "first user");
      assertReservation(resultB, { created: true, admitted: true }, "second user");
    });

    await scenario("transaction rollback releases the advisory lock", async () => {
      const [userA, userB] = await Promise.all([createUser(), createUser()]);
      const identityA = newIdentity();
      const identityB = newIdentity();
      trackedJobIds.add(identityA.jobId);
      trackedJobIds.add(identityB.jobId);
      const first = await pool.connect();
      const second = await pool.connect();
      let firstOpen = false;
      try {
        await first.query("BEGIN");
        firstOpen = true;
        const uncommitted = await reserve(first, userA, identityA);
        assertReservation(uncommitted, { created: true, admitted: true }, "uncommitted reservation");

        let secondSettled = false;
        // A different owner/identity has no unique-index dependency on the
        // first row. It can block only on the function's global xact lock.
        const blocked = reserve(second, userB, identityB).finally(() => {
          secondSettled = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 150));
        assert.equal(secondSettled, false, "second transaction did not wait for the advisory lock");
        await first.query("ROLLBACK");
        firstOpen = false;

        const afterRollback = await blocked;
        assertReservation(
          afterRollback,
          { created: true, admitted: true },
          "reservation after rollback",
        );
        const rolledBack = await second.query(
          "SELECT count(*)::integer AS count FROM public.extract_jobs WHERE id = $1::uuid",
          [identityA.jobId],
        );
        assert.equal(rolledBack.rows[0].count, 0, "rolled-back reservation remained visible");
      } finally {
        if (firstOpen) await first.query("ROLLBACK");
        first.release();
        second.release();
      }
    });
  } finally {
    try {
      await cleanupTracked();
      await coordinator.query("SELECT pg_advisory_unlock($1::bigint)", [GATE_LOCK_ID]);
    } finally {
      coordinator.release();
      await pool.end();
    }
  }
}
