#!/usr/bin/env node

import { runPostgresAdmissionIntegration } from
  "../tests/postgres_admission_integration.mjs";

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();
const isolatedConfirmation = process.env.TEST_DATABASE_CONFIRM_ISOLATED === "1";

if (!databaseUrl || !isolatedConfirmation) {
  process.stderr.write(
    "NOT RUN: PostgreSQL admission gate requires TEST_DATABASE_URL and " +
      "TEST_DATABASE_CONFIRM_ISOLATED=1 for a disposable migrated database.\n",
  );
  process.exitCode = 2;
} else {
  try {
    await runPostgresAdmissionIntegration(databaseUrl);
    process.stdout.write("PASS PostgreSQL admission integration gate\n");
  } catch (error) {
    const message = error instanceof Error && error.name === "AssertionError"
      ? error.message
      : `database operation failed (${String(error?.code ?? error?.name ?? "unknown")})`;
    process.stderr.write(`FAIL PostgreSQL admission integration gate: ${message}\n`);
    process.exitCode = 1;
  }
}
