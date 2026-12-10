# Magic Mike reconciliation release

## Release status

Live. The protected write-claim endpoint deployed with [PR #574](https://github.com/Inside-Success/sales-performance-dashboard/pull/574) and migration `scripts/intake-reconciliation-release/claim.sql`. Production published the reconciliation graph on December 10, 2026 at 11:20 p.m. Pakistan time.

| Component | Published version |
| --- | --- |
| Zoom intake `qMQYNQtQbRZWjtG2` | `642c979f-9184-48f0-923d-c3536dce9928` |
| Existing bounded repair `4WXlEbkTrja4AjRa` | `86e90a58-80f1-44e8-8a10-b7e1dcfe3c17` |
| Existing coaching and manager alerts `L8Nn7xncA9ZPDdWA` | `8f1979f9-0685-4d4a-b713-2b755b9ec9ea` |

The production API published both saved workflow updates directly. The active graph readback matched the submitted connections. Original workflow settings, webhook IDs, hourly cadence, and Sonnet 4.6 classification configuration matched the baseline. Forward discovery starts at the cutover time and admits at most two new candidates per Zoom workspace each hourly run.

Production webhook `2285950` created one Airtable row. Repeat webhook `2285951` read the same provider record, received the existing settled claim, and ran zero Airtable write nodes. Drive metadata independently verified a transcript document from production webhook `2285970`.

The first [production hourly execution](https://insidesuccess.app.n8n.cloud/workflow/qMQYNQtQbRZWjtG2/executions/2286640) completed at 12:00:41 a.m. Pakistan time on December 11. Both Zoom workspace inventories completed. Each returned one ready recording, and each exact Airtable precheck independently read the same completed row that its production webhook had written. Inside Success matched webhook `2286238` and Legacy Makers matched webhook `2286253`. The hourly execution skipped both recordings and ran zero Airtable writes. The existing repair schedule also completed successfully after cutover. Its actual repair mutation and replay were verified against the isolated Airtable base.

Production confirmed the natural webhook-first overlap. The simultaneous race and timer-first order were forced in the isolated n8n instance.

## Why this is a coordinated change

The existing Airtable create node retries; a successful create with a lost acknowledgement can therefore create twice. The bounded repair workflow patches Airtable separately. Early exact-key searches are necessary but can become stale. A final create selected before a pending-row write completes can still append a second row after that write unless it checks again under the shared claim.

The release uses a durable PostgreSQL claim across the existing create, update, ignored-placeholder, and recovery writes. Keep account-qualified scope for both occurrences and files. Preserve original Airtable key formats. After the claim, read Airtable again and verify the target ID, occurrence and source. A newly discovered pending row invalidates a stale create plan. Only release a claim without a receipt when the workflow has not received permission to dispatch. After dispatch, require an exact Airtable result before settlement. A duplicate execution cannot take over an uncertain claim just because time passed.

Forward discovery reuses Closer group membership, Zoom OAuth, and the existing Airtable precheck in both workspaces. The existing pending sweep still runs. Discovery uses up to 48 hours of overlap with a cutover floor, then admits up to two eligible recordings per workspace on each hourly run, oldest first. Explicit non-sales results with an exact recording-level receipt do not consume the cap. A malformed or cross-account result fails closed. Monitor candidate deferrals and the age of the oldest eligible recording if the cap is reached repeatedly.

## Rollback and monitoring

- Before changing the graph again, capture the active input, intake repair and coaching versions. Use the published node connections and provider receipts as the comparison baseline.
- If activation must be reverted, restore the exact prior intake and repair graphs. The prior published versions were `317e1c4c-2b55-4544-a9ee-7ac1feacec1f` and `2b84d256-6a47-421f-9bc6-f2430e900ba5`. Reapply the saved graph if the API creates a new version on update. Leave settled claim rows in PostgreSQL. A record already committed to Airtable remains authoritative.
- Monitor both Zoom inventories, the number and age of deferred eligible recordings, and Airtable writer receipts on future hourly runs. If settlement is missing, use exact Airtable readback before retrying. An unresolved write stays held when the provider result is ambiguous.
- The no-show alert logic and alternative classification models are outside this release.

## Reproduction

Run `node --test scripts/intake-reconciliation-release/*.test.mjs` and run `node scripts/intake-reconciliation-release/claim.pg.mjs` separately with the isolated dependencies from the provider rehearsal. `MAGIC_MIKE_RELEASE_BASELINES` points to the private snapshots of the intake and repair graphs. The command-line graph builder deliberately uses an invalid endpoint and leaves forward discovery off. Never commit generated snapshots. Run the dashboard unit tests `tests/coaching/intake-airtable-claim.test.ts` and `tests/coaching/intake-update-recovery.test.ts`.

## Native rehearsal passed

The n8n 2.50.9 sandbox ran the exported writer slices, their original Airtable nodes, and the existing repair verification against a dedicated Airtable table. A PostgreSQL instance ran the release SQL and the claim API checked the real sandbox Airtable rows. The final bidirectional race run checked six scenarios across 18 n8n execution receipts. Verified the earlier and later race winner, a pending-row promotion, an Airtable write whose claim settlement failed, a cached repair and replay, and the ignored-placeholder update. The exact Zoom inventory Code node paginated a simulated two-page roster. Model outputs and Zoom recordings used synthetic fixtures. No rep no-show output path was part of this rehearsal.

The rehearsal exposed two live-shape edge cases. The main workspace stores its pending key with the account ID even though its final key omits it. Blank AI confidence is invalid for the ignored-row single select. The candidate derives the correct pending key for repair and maps missing confidence to the existing low value. The final full-graph validators returned zero errors and zero invalid connections.

A follow-up native replay added the real scheduled Airtable search and exact precheck nodes to the existing rehearsal. The pending and forward lanes ran in the same scheduled execution, each skipped its own completed Airtable record, and each wrote its own missing source once. The real Airtable readback confirmed one row per occurrence. Both controlled race orders still passed. This replay covered seven cases across 22 n8n execution receipts.
