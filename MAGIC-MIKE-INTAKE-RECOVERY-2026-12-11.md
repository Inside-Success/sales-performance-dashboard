# Magic Mike intake recovery on December 11

## Incident

n8n automatically unpublished the single intake at about 12:53 a.m. Pakistan time after three crashed webhook executions. The crashes hit three different stages, and a separate appointment workflow crashed within the same second. n8n marked two intake runs as possible out-of-memory failures. The accessible logs could not identify the process or allocation responsible. The Cloud console's owner-only memory history and host logs were unavailable. The production Airtable write ledger contained 30 settled final writes and 52 settled pending writes immediately after the incident. No crash left an unsettled Airtable claim.

The three failed deliveries represented two Legacy Makers occurrences. The first had started classification and its ten-minute claim expired without an output. The second already had a pending Airtable row and Zoom had yet to supply a transcript. Neither failure created a Drive document or left a pending Airtable write claim.

## Service restoration

At 2:42 a.m. Pakistan time the existing intake `qMQYNQtQbRZWjtG2` was republished as `746287a2-d575-480f-a4b2-92889bfaa587`. The only graph change removed the two new forward-discovery connections from the existing hourly trigger. Both Zoom webhooks and the original hourly pending sweep retained their IDs and settings. Sonnet 4.6, its prompt, the shared Airtable write guard, the bounded repair workflow, and manager no-show logic were preserved. The instance API returned healthy and the latest 100 instance executions before restoration showed no additional crashes.

[Crash inspection](https://insidesuccess.app.n8n.cloud/workflow/qMQYNQtQbRZWjtG2/executions/2287264)

## Memory mitigation

The workflow carried a second copy of the original webhook through downstream nodes, forwarded the full Zoom Closer roster, and stored raw, plain, merged and parsed representations of each transcript. The compaction script removes the redundant webhook copy from the normalized item, projects the roster to fields used by existing identity checks, and carries one transcript representation with the existing fallback order. The original n8n trigger data still contains the inbound event. Cached intake recovery continues to capture the same completed document input.

The isolated replay used 18 production-shaped execution inputs and found a 74 percent reduction in the parser's serialized output bytes. Effective classifier and transcript hash inputs were unchanged. The 15 cases with document inputs generated identical titles and bodies. This is a payload-size measure. It does not measure the n8n process heap or prove the original memory trigger. Graph validation found zero invalid connections.

## Recovery method

Inventory paginated all 114 Legacy Makers and 25 Inside Success Closer hosts. The audit begins at 12:51 a.m. and ends at the 2:42 a.m. restoration on December 11. It also checked recently ended meetings for delayed transcript availability. No host inventory calls failed in the two-workspace snapshot. Recovery matched the workspace, Zoom occurrence UUID and recording file ID against the write and classification receipts. The production Airtable view was searched by occurrence UUID before allowing a replay. Terminal non-sales classifications, already-settled rows and ambiguous identities were excluded. Each confirmed missing recording was submitted through its original workspace entry point, with a receipt required before the next replay. Existing Airtable claims and exact record checks remained the final write authority.

Keep the new forward scan paused until a full-workflow load replay and Cloud memory headroom check support restoring it. Changing the two-per-hour cap would not address the crash. Keep durable recovery checkpoints until any execution-data changes have passed the crash and lost-acknowledgement replays.

## Production verification

The first restored [hourly run](https://insidesuccess.app.n8n.cloud/workflow/qMQYNQtQbRZWjtG2/executions/2288463) checked both workspaces and upgraded one Inside Success pending row in place. The new scan did not run. The compacted workflow went live as `bd949eac-ab06-4523-acfa-589cb71e28ae` at 3:05 a.m. Pakistan time, with the same settings and trigger connections. A [live Inside Success execution](https://insidesuccess.app.n8n.cloud/workflow/qMQYNQtQbRZWjtG2/executions/2288543) used the compact parser, reused the existing document, received a settled claim, and made zero Airtable writes.

All 57 approved outage replays finished. Twenty-six Legacy Makers recordings were processed with transcript documents. Twenty-nine recordings received pending rows because Zoom had not made their transcripts available, including four Inside Success and 25 Legacy Makers. Two replays matched already-settled rows and made no writes. Production returned 55 write receipts with 55 distinct Airtable row IDs. Every receipt matched the settled database ledger, with zero unresolved claims and zero occurrences tied to multiple record IDs. Drive metadata independently confirmed a recovered Legacy Makers transcript. A follow-up Zoom inventory matched all 33 transcript-ready occurrences to 32 settled final records and one terminal non-sales classification.

At 3:11 a.m. the intake was active with 79 successful webhook executions and one successful hourly execution since restoration. The coaching and no-show workflow and the bounded repair workflow retained their prior active versions.
