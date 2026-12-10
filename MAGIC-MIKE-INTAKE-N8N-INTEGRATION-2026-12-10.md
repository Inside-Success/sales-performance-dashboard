# Magic Mike isolated n8n integration and model replay

December 10, 2026 Pakistan time. Production intake `qMQYNQtQbRZWjtG2` was read only and stayed on `317e1c4c-2b55-4544-a9ee-7ac1feacec1f` with Claude Sonnet 4.6. Coaching also remained active on its existing published version.

## One-workflow integration

The [rehearsal](scripts/intake-reconciliation-isolated/n8n-rehearsal.mjs) created one disposable loopback n8n 1.115.3 instance with two webhook nodes, the published webhook normalization code with isolated identifiers, and an actual schedule node accelerated from one hour to two seconds. The entry points converge on the same worker. The worker executes the candidate with independent PostgreSQL connections and uses the published deterministic Sonnet apply and Airtable preparation code. Zoom inventory, the model call, Docs creation, Airtable, and Slack use isolated doubles. The local database and workflow are removed at shutdown.

- The webhook held at the Airtable boundary while a separate scheduled execution saw the effect in flight. The opposite race held the scheduled execution at classification while the Legacy webhook attempted the same file. Both races produced exactly one simulated classification, document and Airtable write each.
- A second scheduled execution carried two account items with deliberately identical recording and file IDs. Each landed in its own account scope. This fixture exposed an ambiguity in the previous candidate's use of an unqualified Airtable key. The unqualified key belongs to the primary account unless the secondary account has independent provenance. The earlier saved processed rows followed this separation.
- The scheduled run promoted the existing pending row while keeping its record ID. A webhook retry after simulated Airtable acceptance with a lost response read back the completed row and performed no second write.
- Five key runs had native n8n success receipts with webhook and trigger modes, and the rehearsal observed 16 distinct ingress executions. The focused repository suite passed 30 checks, including the real two-account inventory against local effects. Added a guard that holds an account's checkpoint when Zoom returns a narrower recording date range.

Read-only Zoom verification returned 25 members for the configured Inside Success roster and 113 for Legacy Makers. The obsolete alternate Legacy group identifier returned 404. The candidate must read the configured group IDs.

## Booking and no-show evidence

The historical case replayed through the local n8n webhook. The earlier booking's room had a visit outside its appointment window and was held for review. The later room showed the assigned rep and was recorded as a late join. Fresh reads of both Zoom participant APIs agreed with the saved intervals in both rooms. This evidence rules out reporting the later appointment as a rep no-show. It does not determine what happened during the earlier booking's own time window.

Exact read-only n8n booking-queue queries found two rows for each booking in the room-switch case and four for the known rep pass-off. The retained payloads only support lifecycle metadata such as scheduling and completion. They lack the assignee, transfer and room history required to automate the verifier. The local fixture used the separately verified booking details. A missing booking or an unresolved assignment held. The two simulated manager routes shared a single booking-level claim and produced one simulated Slack send for a confirmed absence.

## Model comparison

All experimental requests were separate from n8n and used the same saved recordings within each comparison. The frozen adjudication of 18 held-out calls included 12 substantive and six sparse calls. The separate 18-case retained intake set is rich in exceptions. Matching Sonnet's output measures compatibility. For example, one sparse retained Sonnet no-show was unverified and another rep was confirmed to have joined late.

| Model and prompt | Eligibility matching Sonnet / 18 | Attendance matching Sonnet / 18 | Held-out guarded routing / 18 |
| --- | ---: | ---: | ---: |
| Sol 6.2 low, existing intake contract | 18 | 16 | 18 |
| Sol 6.2 medium, existing intake contract | 18 | 16 | — |
| Sol 6.2 medium, expanded V7 | 13 | 13 | 18 |
| Sol 6.2 low, commercial-boundary addendum | 18 | 12 | 15 |
| Terra Medium, existing intake contract | 17 | 16 | 15 |
| Terra High, expanded V7 | 12 | 12 | 18 |
| Terra Medium, expanded V7 | 11 | 11 | — |

Sol with the existing contract is the strongest candidate for a later provider shadow. Medium matched low on the 18 exception cases with that contract. The expanded schema regressed eligibility, including with medium and high efforts. Both the Sol low existing-contract and Terra High expanded arms routed all 12 substantive calls and held all six sparse ones. Raw live Sonnet chose a stage on all six sparse calls, reinforcing the value of a separate evidence guard. Real contact email extraction was omitted from these replays.

Eight short synthetic controls covered a mislabeled pricing detour, a direct close on the first appointment, an unsigned agreement, a later invoice question, a third-party email, and thin or roleplay transcripts. The existing-contract Sol low matched five of eight pre-set routes. The addendum fixed two controls and still classified an already-signed call about a broken invoice link as administrative. That control was originally labeled broad Call 2+. The addendum explicitly treated pure invoice servicing as administrative, a test assumption rather than an approved production rule change. It also regressed the held-out set from 18 to 15 and the retained attendance match from 16 to 12, so it was not promoted. All four tested legacy variants selected the intended prospect email in all five synthetic identity controls. This does not establish real-world email parity.

On the same 18 calls, uncached list-rate estimates per thousand were $41.48 for retained Sonnet 4.6, $18.86 for Sol 6.2 low with the existing contract, and $13.66 for Terra High with the expanded contract. Prices and measured billable tokens include reasoning output where applicable. This round used 302 settled requests and $4.43 in estimated uncached spend. Cumulative usage was $14.30 against the $40 cap. Sonnet 5 and 5.5 remain untested because no isolated Anthropic API credential was available. [Anthropic model rates](https://platform.claude.com/docs/en/models/overview) · [OpenAI model rates](https://developers.openai.com/api/docs/pricing)

## Release assessment

Keep one intake and Sonnet 4.6 live. Reconciliation passed the local n8n runtime and PostgreSQL race gates. Before live enablement, bind the existing workflow to the durable receipt boundary and exercise the same cutover with credential-isolated actual provider destinations. The rehearsal did not write to external provider sandboxes. The model comparison and booking evidence support keeping provider migration and automatic manager alerts outside that first resilience release. Automatic alerts still require authoritative room and reassignment evidence. The repo updates are local to the isolated checkout. No production data or historical alerts were modified.

## Provider-backed follow-up

The [Airtable and Drive rehearsal](MAGIC-MIKE-INTAKE-PROVIDER-REHEARSAL-2026-12-10.md) exercises external writes and independently reads back the final records. It also benchmarks Sonnet 5 and 5.5, which were unavailable during this earlier round.
