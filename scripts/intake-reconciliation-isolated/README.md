# Isolated intake rehearsal

See [the intake reconciliation and rep no-show report](../../MAGIC-MIKE-INTAKE-RECONCILIATION-ISOLATED-2026-12-10.md) for the baseline, evidence, costs and remaining n8n integration checks. These scripts have no dashboard entry point and use injected adapters.

```sh
test_deps="$(mktemp -d)"
npm install --prefix "$test_deps" --no-audit --no-fund embedded-postgres@17.12.0-beta.19
MAGIC_MIKE_TEST_DEPS="$test_deps" node --test --test-timeout=35000 \
  scripts/intake-reconciliation-isolated/isolated-intake.pg.mjs \
  scripts/intake-reconciliation-isolated/*.test.mjs \
  scripts/intake-reconciliation-isolated/attendance/*.test.mjs
```

Set `MAGIC_MIKE_SAVED_COVERAGE` to the private coverage replay path to include the two-account historical cohort. All model, Docs, Airtable and Slack operations use local doubles. `effects.sql` is loaded only into the disposable test database by the harness.

Adapters must identify the exact record or alert receipt. Classifier receipts must contain only the minimum durable output of the existing Sonnet contract, without transcript bodies or file download links. Before an Airtable mutation, verify the exact key, expected UUID, file ID and guarded record ID using the production matcher. Treat account scopes as disjoint even where legacy automation key formats differ. Supply authoritative booking and Zoom evidence for the manager gate. Preserve an unresolved result if the source cannot confirm a prior external effect.

## Run one local n8n instance

Run from the repository root with n8n 1.115.3 available on PATH. Use an approved private snapshot of the published workflow. The script imports a generated loopback-only workflow into a temporary user folder and verifies the n8n execution receipts. It never imports the production workflow or credentials into the local instance. A private optional third argument can supply the pre-joined historical booking and room fixture.

```sh
node scripts/intake-reconciliation-isolated/n8n-rehearsal.mjs \
  "$private_snapshot" "$test_deps" "$private_booking_fixture"
```

See [the integration results](../../MAGIC-MIKE-INTAKE-N8N-INTEGRATION-2026-12-10.md).
