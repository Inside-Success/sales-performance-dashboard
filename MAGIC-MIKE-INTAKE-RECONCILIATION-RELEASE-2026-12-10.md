# Magic Mike reconciliation release candidate

## Release status

Validated candidate pending production cutover. At the initial baseline, the production Zoom intake `qMQYNQtQbRZWjtG2` remains on published version `317e1c4c-2b55-4544-a9ee-7ac1feacec1f`. Its two Zoom webhooks, hourly trigger, Sonnet 4.6 node and classification prompt remain live. The results below distinguish rehearsal evidence from production receipts.

The [provider rehearsal](MAGIC-MIKE-INTAKE-PROVIDER-REHEARSAL-2026-12-10.md) independently confirmed nine Airtable rows and nine Google Docs. It exercised a local n8n integration with an isolated provider bridge. This branch adds a separate release candidate wired against the published graph shapes. Compile and PostgreSQL tests on that candidate do not establish that its native n8n node pairing and credentials work against the actual writer and recovery paths.

## Why this is a coordinated change

The existing Airtable create node retries; a successful create with a lost acknowledgement can therefore create twice. The bounded repair workflow patches Airtable separately. Early exact-key searches are necessary but can become stale. A final create selected before a pending-row write completes can still append a second row after that write unless it checks again under the shared claim.

The candidate uses a durable PostgreSQL claim across the existing create, update, ignored-placeholder, and recovery writes. Keep account-qualified scope for both occurrences and files. Preserve original Airtable key formats. After the claim, read Airtable again and verify the target ID, occurrence and source. A newly discovered pending row invalidates a stale create plan. Only release a claim without a receipt when the workflow has not received permission to dispatch. After dispatch, require an exact Airtable result before settlement. A duplicate execution cannot take over an uncertain claim just because time passed.

The forward discovery draft has a cutover floor and a bounded overlap window. Both workspace branches reuse the Closer membership, OAuth credentials and intake precheck. Preserve the existing pending sweep. Do not enable the forward branch until dry scheduling shows admission fairness for rejected recordings without exact Airtable rows, duplicate pages, ready arrivals across both accounts and temporary provider visibility gaps. The draft checks exact recording-level classification receipts before admission so explicit non-sales exclusions do not consume the per-run cap. A malformed or cross-account result fails closed. Validate prolonged backlog behavior in n8n before cutover.

## Gates before publication

1. Run the exact generated intake and recovery graph with the release endpoint backed by disposable PostgreSQL, actual Airtable test records, and an isolated Docs folder. Confirm item pairing and exact receipt shape in n8n rather than inferring from Code-node compilation. Exercise all four writers and both accounts. Confirm the existing recovery scanner can manage a held write after the provider accepts it.
2. Prove decision behavior when the scheduled discovery receives repeat non-sales results, malformed or partial Zoom pages and a capped backlog. Persist or skip terminal exact receipts safely and keep successful recovery of later calls observable. Keep the initial activation forward-only.
3. Validate the full graph before activation. Apply the additive claim schema, confirm endpoint reachability and Airtable readback with the deployed service, and sequence the two existing graph changes with no unguarded writers in flight. Restore the exact previous published versions on failure. Preserve completed external receipts during rollback.
4. Verify the same trigger count and Sonnet settings, then independently confirm the exact Airtable row ID and Docs link on a natural webhook and hourly overlap. A successful n8n run by itself is insufficient.

The no-show implementation and model experiments are outside this release. The release route refuses preview connections to the production database.

## Reproduction

Run `node --test scripts/intake-reconciliation-release/*.test.mjs` and run `node scripts/intake-reconciliation-release/claim.pg.mjs` separately with the isolated dependencies from the provider rehearsal. `MAGIC_MIKE_RELEASE_BASELINES` points to the private snapshots of the intake and repair graphs. The command-line graph builder deliberately uses an invalid endpoint and leaves forward discovery off. Never commit generated snapshots. Run the dashboard unit tests `tests/coaching/intake-airtable-claim.test.ts` and `tests/coaching/intake-update-recovery.test.ts`.

## Native rehearsal passed

The n8n 2.50.9 sandbox ran the exported writer slices, their original Airtable nodes, and the existing repair verification against a dedicated Airtable table. A PostgreSQL instance ran the release SQL and the claim API checked the real sandbox Airtable rows. The final bidirectional race run checked six scenarios across 18 n8n execution receipts. Verified the earlier and later race winner, a pending-row promotion, a lost acknowledgement, a cached repair and replay, and the ignored-placeholder update. The exact Zoom inventory Code node paginated a simulated two-page roster. Model outputs and Zoom recordings used synthetic fixtures. No rep no-show output path was part of this rehearsal.

The rehearsal exposed two live-shape edge cases. The main workspace stores its pending key with the account ID even though its final key omits it. Blank AI confidence is invalid for the ignored-row single select. The candidate derives the correct pending key for repair and maps missing confidence to the existing low value. The final full-graph validators returned zero errors and zero invalid connections.
