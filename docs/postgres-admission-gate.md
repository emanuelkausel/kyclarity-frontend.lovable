# PostgreSQL admission pre-deployment gate

The `reserve_extract_job_start` migration must be exercised against a
disposable, fully migrated PostgreSQL/Supabase database before deployment. The
gate performs real concurrent transactions for the final global slot, the
final per-user slot, replay while capacity is full, separate users, and
advisory-lock rollback.

The test creates and deletes synthetic auth users and extraction jobs. Never
point it at production or a shared staging database. It does not apply
migrations.

```sh
TEST_DATABASE_URL='postgresql://…/disposable_test_database' \
TEST_DATABASE_CONFIRM_ISOLATED=1 \
npm run test:postgres-admission
```

The command exits with status `2` and prints `NOT RUN` when either safeguard is
missing. That outcome is not a release pass. A successful run against the
exact migrated deployment candidate is a mandatory pre-deployment gate.
