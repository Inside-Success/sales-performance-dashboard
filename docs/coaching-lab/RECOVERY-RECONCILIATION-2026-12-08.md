# Coaching recovery and health checks, December 8

## Production change

The official workflow kept requeuing failed calls after a reviewer or safety request's lease had expired. The provider checkpoint already prevents acquiring that exact request again. Source recovery now waits for a live lease and holds an expired or invalid lease for receipt reconciliation. It preserves the checkpoint and stage. A known transient error with a terminal failed receipt still follows existing retry policy. The tradeoff is an operator review for ambiguous outcomes and fewer retry attempts that cannot advance a call.

The active official workflow revision is `8f1979f9-0685-4d4a-b713-2b755b9ec9ea`. The scoped builder is `scripts/n8n/build-provider-outcome-hold.mjs`. Export a fresh live baseline before using it, compare the active version before publishing, and confirm the only changed node is MM Queue Unfinished Coaching. The previous revision is `a9b46e62-cbba-421c-9d54-5ba58e19c0e3`. Roll back only that node against a freshly read definition. Retain the recovery and delivery records.

## Cohort and evidence

- Dashboard report **10987** already existed. The exact Airtable row and readable Google Doc matched it. Its claim was closed against the previous execution owner and exact report identity.
- Dashboard report **11045** reused the existing Airtable row and bound safety-reviewed candidate from core execution 2199495. The delivery used the verified rep folder and checked for an existing document by the production name before creating one. The newly linked document was exported and read back. Dashboard and Airtable matched on source, report identity, and Doc. The report retained all 12 objections and the saved safety digest. The delivery receipt was verified and the stale owner claim closed.
- Three cases have expired source-bound provider claims and no terminal response available. One is at reviewer and two are at safety. Keep the accepted upstream results and exact request identifiers. Recover from an independently matched terminal response if available. Any replacement needs its own explicit accounting and review through the remaining normal gates. The older provider charges are unknown. This release made no new paid model requests.
- The original executions reached Slack posting nodes. Their item bodies were redacted. No Slack repost was sent on the delivery-only path.

## Repeatable checks

Run `node scripts/health/check-coaching.mjs` in a trusted environment with a dashboard database connection. It uses a read-only transaction. A nonzero exit means there is a stale claim, a held call, a retryable call with an expired provider request or overdue status, or a recent scored report missing a document ID. Reconcile the exact source and owner before updating status. Corroborate document links and downstream delivery separately.

Run `node scripts/health/check-admin.mjs` with an authorized, short-lived `MAGIC_MIKE_ADMIN_COOKIE` in the local environment. Do not print it or send it to another host. This probe rejects redirects and requires the Admin Insights heading. It discovers the internal destinations from the signed-in directory and checks page content, including the actual objection count line. It reports unknown destinations so coverage cannot silently drift. Run it after dashboard releases and during operational checks. The probe is an operator command, with no new scheduled runner provisioned.

## Follow-up recovery of the three held stages

The follow-up rechecked the exact expired checkpoint keys, n8n history, and the existing report references. None of the original requests had a recoverable terminal receipt. Before replacement, each saved transition passed source and policy digest validation, and re-normalizing its request produced the original provider payload hash. The replacement uses a separate accounting key and retains the original checkpoint and provider request identity. Completed upstream classification, analysis, and writing were reused.

The first temporary replacement workflow used the new key to claim work and the old key to save the response. That was corrected on the temporary provider path. One terminal response survived in execution history. We matched its source, request, stage, payload hash, and checkpoint token, then recorded the response and its usage in one database transaction. The other unreceipted replacement attempts remain an accounting gap. For a future recovery, verify that the claim and completion both use the same new key before calling the model and keep terminal error receipts available during the bounded run.

The standard reviewed-report validator and the ordinary official delivery nodes were used. Delivery required one exact Airtable scorecard, one dashboard report with matching safety and source digests, a readable matching Doc, and one Slack parent with its reply. The recovery workflow refused any new classification, writing, or scorecard-model calls.

| Dashboard report | Recovered work | Objections | Settled model usage |
| --- | --- | ---: | ---: |
| 11046 | Safety only | 6 retained | $0.009377121 |
| 11047 | Safety only | 5 retained | $0.007679403 |
| 11048 | Reviewer, bounded evidence and length repairs, safety, localized safety repair and independent recheck | 4 retained, 4 added from transcript evidence | $0.279220262 |

The cohort closed with eight settled usage receipts totaling $0.296276786. The $5 recovery budget is inactive. Three early replacement attempts have no reconciled usage receipt. Their combined $1.96659608125 reservation remains in the ledger and does not represent a confirmed charge. Charges for the original interrupted requests also remain unknown. The temporary provider and delivery workflows are inactive. The active official workflow and Closer Scorecard were untouched during this follow-up.
