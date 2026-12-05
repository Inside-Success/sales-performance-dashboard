# Objection Library

The official 7-, 30- and 90-day views exceeded Neon's 64 MiB HTTP response limit. A single query used to retrieve policy text, transcript blocks and reviewed report content for the entire period. The hidden manager route is `/manager/coaching-insights`.

## Read path

1. Authenticate the manager and select eligible reports using the existing rolling time window. Official uses scored calls and the call date with creation time as fallback. Manual uses completed reports and creation time.
2. Build the rep picker from those report headers. Fetch evidence only for the selected rep when a filter is active.
3. Reuse a projection only for the same channel, report ID, source row revision and reader version. A new or edited report goes through the existing source-bound reader before its projection can be saved. Reads use bounded batches. A concurrent source change triggers a fresh selection. An unresolved read failure displays the existing unavailable state.
4. Deduplicate by channel and source, newest first, with a stable ID tie breaker. Count every recorded enhanced objection. Each call counts once in a category. Handling and resolution remain separate. V3 contributes observed objections with coverage unassessed. Legacy theme matching still uses the saved observations and improvements.
5. Enhanced examples page in groups of 20. Counts cover the entire filtered selection. Report links open the original official or manual report.

## Deployment and maintenance

Apply `migrations/20261205_coaching_insight_projection.sql` to the dashboard database before deploying. With the dashboard database configured, run `node_modules/.bin/vite-node --config vitest.config.ts scripts/warm-coaching-insights.ts` to populate or verify the rolling 90 days. Re-running it reuses matching revisions. It writes only derived library data and calls no AI provider. A new report is picked up on the next matching library read. Bump the projection format version and warm again when changing the stored interpretation or its validation rules.

To verify, compare the full-window, single-rep and empty selections with the original reports for both channels. Check distinct report IDs, individual objections, per-category call membership, handling, resolution and legacy evidence. Open the signed-in production route and follow the evidence pagination.

For rollback, revert the dashboard change against current main. The derived table can remain. The previous implementation still exceeds the transport limit on large official selections.
