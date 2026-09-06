# Edge tooling gates

The production Edge scope is `supabase/functions`, including the tests stored
below that directory. Use Deno 2.9.6, pinned in the repository's
`.tool-versions` file.

Run the release format gate with:

```sh
npm run fmt:edge:check
```

The root `deno.json` limits Deno formatting to the production Edge scope. A
repository-wide format run outside that scope is not a release gate and must
not be used to reformat unrelated frontend files.

Verify every production Edge entrypoint without network access with:

```sh
npm run check:edge:offline
```

The offline check requires the locked dependencies to be present in the local
Deno cache and refuses lockfile updates. Run it in a network-blocked gate
environment; a missing cache is a gate failure and must never be repaired by a
download during that run.
