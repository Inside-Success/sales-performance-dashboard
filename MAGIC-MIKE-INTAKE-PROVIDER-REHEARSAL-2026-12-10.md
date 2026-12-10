# Magic Mike intake provider rehearsal and Sonnet comparison

December 10, 2026 Pakistan time. The production Zoom intake stayed on the same published workflow and Sonnet 4.6. All writes went to an isolated Airtable table and a disposable Google Drive folder. The provider workflow ran in a loopback n8n instance with PostgreSQL. It reused the published input normalization, classification mapping, and Airtable field preparation. The Zoom inventory and classifier response were fixtures in this integration. Model calls were evaluated separately. The Slack sink remained local.

## External receipts

The first provider run completed the two ingress races and wrote four synthetic records before the accelerated test timed out during the two-account batch. The fixture was changed to let one real timer execution consume each armed inventory batch. A complete second run used fresh synthetic keys. A post-run Airtable read returned nine unique final records linked to nine distinct documents. Independent Drive listing matched all nine IDs, and Docs readback verified the synthetic transcript in all nine. Five designated n8n runs had successful native execution receipts in webhook and trigger modes. The complete second run observed 14 distinct ingress executions.

- Webhook first and scheduled discovery first each emitted one final Airtable write and one Google Doc.
- Identical recording and file identifiers in separate Zoom workspaces remained scoped to their respective accounts.
- A pending Airtable record was updated in place and kept its original record ID.
- After simulated loss of the acknowledgement for a real successful Airtable mutation, the duplicate delivery independently read the existing row. The candidate settled the durable database claim using the exact file, row ID, and matching document ID. It sent no second Airtable write.
- PostgreSQL tests also covered the accepted-but-unacknowledged pending-row create, and 32 competing deliveries of one recording. An unconfirmed read remains held rather than retried as a new write. The isolated suite passed 35 checks.

The provider adapter called Airtable directly and Google Drive and Docs through the work connector. The provider test did not use live-workflow credentials or import the production workflow. The user-supplied Airtable base has a separate QA table. The first run's synthetic artifacts were retained along with the second run's artifacts.

## Model results

The main benchmark tested Sonnet 5 and 5.5 at low and medium with the current intake contract on 18 retained exception-heavy recordings, 18 previously held-out recordings, and eight synthetic controls. Real contact email values were omitted. A new 15-call set was labeled before replay, with seven later-stage conversations, two exclusions, and six sparse cases. This new set by itself does not measure Call 1 accuracy.

| Model | Eligibility match with retained Sonnet 4.6 / 18 | Attendance match / 18 | Earlier held-out route / 18 | Synthetic routes / 8 | Synthetic email / 5 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Sonnet 5 low | 17 | 15 | 18 | 7 | 4 |
| Sonnet 5 medium | 16 | 15 | 18 | 7 | 4 |
| Sonnet 5.5 low | 17 | 16 | 18 | 7 | 4 |
| Sonnet 5.5 medium | 17 | 16 | 18 | 7 | 4 |
| Sol 6.2 low | 18 | 16 | 18 | 5 | 5 |

On the new 15 calls, the guarded production Sonnet 4.6 outputs, a direct 4.6 replay, Sonnet 5 low, Sonnet 5.5 low, and Sol 6.2 low each scored 14. The raw production labels matched nine. Both Sonnet 5.5 and Sol incorrectly excluded one single-utterance recording that needed review. The draft source guard sends a single-cue rejection to review while preserving the recorded intake decision. On this same set, that change moved both models to 15/15. Its added rule was developed after inspection, so this is a replay of the fix rather than independent validation. The new Sonnet models also missed a contact-isolation control that Sol passed.

The 15 matched replay input/output estimates were $27.59 per thousand for Sonnet 4.6, $23.58 for Sonnet 5.5 low, and $16.19 for Sol 6.2 low. Costs depend on actual transcript size and caching. The ledger has $19.50 settled spend, up $5.20 this round, with $0.07 conservatively reserved for a rejected 5.5 thinking-disabled request with no reported usage. The total is below $40. [Anthropic rates](https://platform.claude.com/docs/en/models/overview) · [OpenAI rates](https://developers.openai.com/api/docs/pricing)

## Release recommendation

Approve reconciliation separately. The provider-backed test verifies the duplicate-write mechanism and receipt recovery. For release, wire the durable claim boundary to every writer in the existing production workflow, including pending updates and recovery. Keep both Zoom webhooks and the existing hourly trigger. Gate rollout to a bounded window, keep the existing Sonnet 4.6 configuration, and check the production receipts and workflow baseline before expanding. No production changes were authorized or made in this rehearsal.

Keep Sonnet 5.5 low and Sol 6.2 low as shadow candidates. Do not use transcript-only attendance to send a manager alert. Without authoritative booking ownership and room linkage, record a review outcome. Historical no-show replay and exact Call 2 consumers remain separate from this resilience release.
