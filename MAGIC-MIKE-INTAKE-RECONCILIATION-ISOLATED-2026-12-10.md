# Magic Mike intake reconciliation and rep no-show replay

December 10, 2026 Pakistan time. This is an isolated candidate for the existing intake `qMQYNQtQbRZWjtG2`. The read-only baseline was published version `317e1c4c-2b55-4544-a9ee-7ac1feacec1f`. Sonnet 4.6, both Zoom webhooks, the hourly trigger, the existing pending-row path, and both manager alert routes remain live as before.

## Reconciliation and duplicate writes

The published classifier claim uses the automation key and a request hash. The transcript document has its own claim. Two workers that reuse both receipts can still reach separate Airtable search-then-write nodes. A final search alone cannot serialize them. The old unconnected discovery implementation also sets a completion timestamp after an individual Closer recording lookup fails.

The candidate enumerates and paginates the Closer roster and recordings per Zoom account. It resolves an exact account, occurrence UUID and transcript file, keeps the existing primary and legacy Airtable lookup keys, and feeds the hourly and webhook entry points into the same worker. The previous occurrence-level rejection with no file receipt remains a review case. Page failures, malformed ready items, unsettled writes and capped batches prevent a successful watermark. An older unsettled write does not consume every batch slot.

PostgreSQL independently claims the classification, document, and final Airtable effect. The pending writer and ready writer serialize their Airtable re-read and write decisions using the same account and occurrence lock. The effect receipt commits on another connection so losing the lock or session cannot clear an in-flight external write. A second worker can reuse completed receipts. A missing acknowledgement or changed input cannot authorize another external call. Resume an uncertain write only after an independent read of the exact provider receipt. Only a failure proved to have occurred before dispatch permits release without a receipt.

In the saved December 1–7 Eastern cohort, 2,023 occurrences yielded 1,128 ready files. The PostgreSQL replay skipped 1,056 processed rows and held 60 historical rejections. Each of the 12 remaining recovery candidates made one simulated Sonnet request, one simulated Google Docs operation and one simulated Airtable write when both ingress paths raced. The 12 are operational recovery candidates. The previous transcript review established no confirmed missing substantive live sale in this cohort. No historical recovery was requested or run against production.

## Rep no-show decision

Use the exact booked appointment, assignment effective at its start, and final participant intervals for every verified linked Zoom occurrence. A verified rep join can veto an absence. Overlapping clocks in different rooms cannot establish that the participants met. Hold an unknown device, unverified guest, missing room report, open reassignment, conflicting evidence that a substantive sales call took place or unresolved prior Slack delivery. Both existing manager routes use the same booking-level claim, including when triggered by different recordings or routed through different stages. Keep an operational receipt with the reason for reviewing or suppressing a manager alert. Existing alerts and historical flags are left alone.

The replay matched ten saved attendance cases, including three supported no-shows and a late-arriving rep. The two-room historical case also matched. The older booking's out-of-window visit stayed on hold. The later booking had verified rep attendance. Synthetic cases exercised both alert routes, two simultaneous dispatch attempts, different-room overlap, missing room evidence, late joins, substitutes, conflicting assignments and cancellations. The Slack sink was stubbed.

## Cost comparison

Standard uncached list rates per million input and output tokens are $3 and $15 for Sonnet 4.6 and $1 and $5 for Terra Medium. Terra output usage includes billed reasoning tokens. The estimates apply current list prices to retained n8n and OpenAI token counts. Actual invoices may differ because of caching or billing terms. [Anthropic pricing](https://platform.claude.com/docs/en/models/sonnet-4-6/overview) · [OpenAI pricing](https://developers.openai.com/api/docs/models/gpt-6.1-terra)

| Matched recording set | Sonnet 4.6 per 1,000 | Terra Medium per 1,000 | Estimated reduction |
| --- | ---: | ---: | ---: |
| 18 fresh recordings, Terra stage-only V6 | $41.48 | $9.13 | 78% |
| 9 retained full-contract V6 pairs with unambiguous Sonnet usage receipts | $40.93 | $12.31 | 70% |

The stage-only arm does less work than the live Sonnet classifier. The full-contract arm is closer, but preserved attendance on only 11 of the 18 benchmark cases and did not test email parity. Keep Sonnet. There were no new paid model calls in this round. The earlier cumulative uncached estimate remains $9.87.

## Reproduction and release boundary

The [isolated scripts](scripts/intake-reconciliation-isolated) use an actual PostgreSQL 17 instance with two independent connection pools. External sinks are simulated. The repository bundle passed 28 focused checks with the private saved inventory supplied. The original benchmark suite passed 40 checks, with overlapping coverage. The private inputs contain source calls and are kept outside Git.

The candidate is ready for a credential-isolated n8n integration check. It is not deployed or ready to enable automatically in production. Use the same exported workflow with both webhooks and the existing hourly trigger. Run it against isolated destinations and verify n8n item pairing, both account credentials, the exact guarded pending row ID, and the readback of confirmed Google Drive, Airtable and Slack effects. The pending writer and every final Airtable writer, including recovery, must honor the same claim boundary. Existing Drive and model receipts must be bridged or verified before the first use of the new claims. Do not put a session-level lock behind a stateless HTTP database endpoint. Retain the overlap window for late transcripts, store per-account scan state and route stalled claims to the existing operations path.

Before enabling automatic no-show alerts, verify an authoritative way to obtain exact booking links, current assignments including transfers, linked turns across rooms, and final participant reports, and to check prior Slack receipts. Retained event type and contact ownership alone leave gaps. Keep incomplete evidence on review. Stage model migration and historical cleanup are separate decisions. Roll back by restoring the pre-change workflow and leaving settled external effect receipts intact.

## Integration follow-up

The [December 10 n8n rehearsal](MAGIC-MIKE-INTAKE-N8N-INTEGRATION-2026-12-10.md) exercised both races with native webhook and schedule receipts, tested two account items in the same scheduled execution, and confirmed the historical room-switch outcome. It also compares newer model candidates on the existing and expanded classifier contracts.
