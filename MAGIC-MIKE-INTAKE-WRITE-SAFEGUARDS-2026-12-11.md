# Magic Mike intake write safeguards

Scope approved December 11, 2026 Pakistan time. This release changes the existing Airtable write guard and the transcript document reservation. It uses the published workflow's existing response statuses, so the live intake and repair workflows need no republish. The single intake, both Zoom webhooks, the existing hourly pending sweep, Sonnet 4.6 and manager no-show alerts keep their published configuration. The paused forward scan, its queue and its workflow changes are outside this release.

## Write rules

- The Zoom workspace and exact occurrence UUID identify the call. Once a final transcript has settled, a different file cannot reserve another Airtable write or a second Google Doc for the occurrence. Existing account-specific keys stay valid.
- The guard verifies all exact-UUID Airtable matches before granting a write. A final row outside the write ledger can still prevent a duplicate. A pending row retains its record ID when it becomes final. Ambiguous rows and incomplete reads stop before the provider mutation.
- The reservation keeps the intended record and document identity. A lost acknowledgement can settle only when Airtable readback confirms the original occurrence, file, row and document. If the provider cannot confirm the result, the reservation stays held. Older unresolved final writes without a stored document identity require explicit receipt reconciliation.

## Release order and rollback

1. Check for ambiguous existing ledger rows and unresolved writes. Apply `occurrence-fence.sql` and `transcript-occurrence.sql` after the existing claim tables, with bounded lock and statement timeouts. The migration adds columns, functions and an index. It does not rewrite call rows. The older functions remain callable during deployment or rollback.
2. Deploy the two protected API routes using the normal GitHub to Vercel release. Verify the production alias resolves to the merged commit. Verify published intake, repair and no-show workflow versions and the two existing hourly pending routes before and after.
3. Verify post-deploy executions from both workspaces against exact settled Airtable receipts, and check that no occurrence has more than one finalized effect or more than one Airtable record ID. Confirm duplicate/alternate claims cannot acquire a write. Keep the forward scan disconnected.
4. If the API release regresses live intake, roll back to the prior known-good Vercel deployment. Leave the additive schema intact to preserve any recorded intents. There is no n8n workflow change to undo.
