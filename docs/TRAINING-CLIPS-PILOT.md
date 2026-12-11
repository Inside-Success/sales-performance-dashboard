# TrainingTube

## Live operation

The [manager dashboard](https://magicmike.insidesuccess.ai/manager/trainingtube) opens the last seven New York call dates, newest first. Today, Yesterday, All and the rep selector use the same call date. A page contains up to twenty rows. The Live tab in the [companion workbook](https://docs.google.com/spreadsheets/d/1HzwfdMigbI1fRqPyq-Su6RqxXsOgdrPG-GAFI0BmrCQ/edit#gid=12042603) links each headline to its bounded, manager-only player. Historical pilot tabs and their dated deep links remain available. All and the Live Sheet also include the 28 preserved November pilot cuts, without another model call.

The TrainingTube GitHub Action runs hourly at minute 39 UTC, starting intake with calls on November 30, 2026 at midnight New York time. It reads the classified Call 2+ inventory with pagination and joins the exact Zoom occurrence to The Money Minute’s accepted appointments. The Money Minute owns appointment order. Duration-tracker coverage can identify a candidate for investigation. A duration result alone does not qualify that occurrence for TrainingTube. An explicit appointment withdrawal overrides confirmation. The Money Minute can include its own primary recording in the segment list. Unknown opening adherence and a missing duration metric do not veto a confirmed appointment. Tracker activity and permissions are independent of the TrainingTube job.

Apply `migrations/20261204_training_clips_live.sql` after the pilot migrations. Use the direct, session-affine database endpoint for the advisory lock. Use a dedicated database login with SELECT on the evidence and browse views, SELECT/INSERT/UPDATE on training_clip_live and SELECT/INSERT on the three media tables. The worker reuses CALL2_READERS for Zoom and uses its own database, bridge, and OpenAI secrets. The three fixed n8n integrations are versioned in scripts/training-clips/n8n. Bind the internal header credential, inventory reader and Sheets writer on the Inside Success instance. The workbook Live tab belongs to the automatic writer. Its topic hyperlinks and other values are read back after synchronization. The existing tracker workflows are read-only inputs.

A database lock serializes backfill, manual runs and scheduled runs. One row per Zoom occurrence records the file ID, claim and paid response. A run can resume rendering or Sheet delivery without paying again. A provider request with an uncertain outcome stays held for reconciliation. Media and its poster are staged atomically. New clips appear in the library after the matching Sheet rows have been read back. Technical failures retry after one hour and a repeated failure raises one incident until recovery. No-clip decisions and privacy or name holds stay private. Check the job’s inventory, status and Sheet readback counts on each sweep. Estimate inference cost from retained prompt, cached and completion token counters. Disabling the TrainingTube Action pauses intake while published links continue to work.

## Shared Call 2 eligibility

The December 7 Eastern audit found 11 TrainingTube clips and 10 Money Minute rows. Across the two tools, the same ten calls appeared by rep and exact start instant. The additional clip had a duration assessment while The Money Minute held appointment order. The same discrepancy appeared on December 8. Twenty other December 7 intake recordings were tagged attended Call 2+ and had recorded dispositions in The Money Minute. These included later visits, reschedules and unresolved recording or appointment evidence.

New TrainingTube reviews require an exact, non-withdrawn Money Minute publication receipt. An existing rendered clip without that confirmation moves to an eligibility hold. The worker retains its Luna receipt, clip ID and media, and removes the held clip from the library and generated Live tab. It restores the same clip after confirmation and exact Sheet readback. The dashboard count is published clips for the selected period and rep. The Money Minute counts appointments, including those that yield no usable clip. Compare the same Eastern dates and occurrence identities when auditing delivery.

### Exact reviewed calls with a Call 1 intake label

Apply `migrations/20261210_training_clip_reviewed_intake.sql` and deploy the inventory bridge expression before enabling this worker version. Money Minute’s published exact-source review can qualify a mislabeled Call 1, as in Cristian Turri’s December 9 recording. The worker queries the read-only inventory for only the reviewed recording file IDs absent from ordinary intake. It requires the same Zoom occurrence, transcript file, and transcript document, and checks for withdrawal and processed status before the usual queue and receipt gates. The original intake label stays in Airtable. Ordinary Call 1 records are ineligible.

### Appointment coverage checks

The hourly log includes a deduplicated count and hashed occurrence references for processed recordings with duration proof that still await Money Minute confirmation. Match these references to the Money Minute scan ledger and verify the actual prior appointment and recording before recovery. A verified rep booking and substantive licensing return can justify a dated, exact-source Money Minute review when earlier-room evidence is incomplete. Preserve unresolved paid claims until an exact provider outcome is available.

## Inventory batching

The hourly job reads the ordinary Airtable inventory in one n8n execution. Exact reviewed recording scopes use a second batched request when needed. The bridge keeps the same Airtable filters and walks every offset before returning results. It rejects repeated offsets and incomplete scopes before the worker can queue anything. The worker logs webhook requests and Airtable pages separately. The former one-page response remains available through the same webhook. Set the repository variable `TRAINING_CLIPS_INVENTORY_BATCH` to `0` to restore it on the next run.

The December 12 read-only comparison used the same tracker snapshot with both readers. Results matched across 680 ordinary rows and one exact reviewed row, including all 420 eligible source bindings and the conflict decisions. Both paths read eight Airtable pages. The batch used two n8n executions, down from eight. The six saved executions apply to the measured inventory sweep. Media lookup and Sheet read/write executions are separate.

## Runner media tools

The hourly worker uses Ubuntu 24.04 and checks a small H.264/AAC encode before starting intake. If FFmpeg or ffprobe is missing, installation uses Ubuntu’s own package sources with download retries. This avoids the unrelated package repository failure that stopped the December 10 and 11 runs before any calls were queued.

## Call 2 inventory page recovery

During the [December 5 inventory failure](https://github.com/Inside-Success/sales-performance-dashboard/actions/runs/47485033018), the inventory bridge returned HTTP 502 before the worker queued or reviewed any calls. The [following run](https://github.com/Inside-Success/sales-performance-dashboard/actions/runs/47490410134) found zero due and verified all 227 Sheet links.

The worker retries the exact failed page using its current offset. Earlier pages remain in memory, and processing waits until the last page succeeds. Temporary failures use the same bounded delays and provider cooldown handling as Sheet sync. A permanent error or exhausted budget fails the GitHub refresh job so the existing failure notification can fire. The next scheduled run scans from the beginning using the existing occurrence IDs and paid receipts. To check recovery, compare the next run’s verified inventory, due count and Sheet link count.

## Sheet sync recovery

On December 4 at 17:42 UTC, the [hourly worker](https://github.com/Inside-Success/sales-performance-dashboard/actions/runs/47389522908) received HTTP 502 on its initial Live tab read. Five clips had already finished review and rendering. The [next run](https://github.com/Inside-Success/sales-performance-dashboard/actions/runs/47400435478) verified 208 Sheet links and published all five at 18:45:11 UTC using their original 17:41 UTC Luna receipts. Only three newly due calls entered review on that run. A sixth call from the failed run remained on headline hold.

Transient Sheet gateway, rate-limit and connection failures now have up to three retries within the worker, normally after 5, 20 and 60 seconds. Each retry reads the current tab first. If a write already landed, an exact match completes publication without rewriting. Otherwise the worker checks existing row identities before writing and verifies the entire generated range afterward. Longer provider cooldowns can defer recovery to a later scheduled run. Access errors, unexpected rows and content mismatches still fail visibly. If retries run out, ready clips retain their receipts and media for the next scheduled sync.

## Live launch verification, December 4

The [hosted backfill](https://github.com/Inside-Success/sales-performance-dashboard/actions/runs/47358473256) covered calls starting Monday, November 30. The [second production sweep](https://github.com/Inside-Success/sales-performance-dashboard/actions/runs/47359975580) reconciled the library at 10:25 a.m. New York time. Of 250 distinct classified Call 2+ occurrences examined on that sweep, 176 had current tracker confirmation. Luna had reviewed 177 calls, including one subsequently withdrawn. The library contained 169 new clips and all 28 historical pilot clips. Five reviews yielded no clip. One headline and one exchange were held by the name and privacy checks. The repeat sweep had zero reviews due and retained all 177 original paid responses.

Provider receipts recorded 4,227,542 uncached input tokens, zero cached tokens and 207,895 output tokens. Estimated Luna cost for the backfill was $0.5267017, including the withdrawn call. The 169 new published videos occupied 1,689,680,106 bytes. The AI estimate excludes storage, transfer and runner charges.

All 197 native Sheet topic links matched the ten signed-in dashboard pages in order. Each row had its complete stored video and poster. The newest and oldest live clip boundaries matched independently retrieved Zoom transcript cues. Sample dashboard playback advanced, and the matching Sheet link opened the same video at zero seconds. Signed-out video and poster requests returned 403. The authenticated desktop filters showed Today 2, Yesterday 46, Last 7 days 169 and All 197. Phone layout and rep filtering were also checked. Playback was tested with a management login, without impersonating Rudy or Mike.

## December 4 unedited rerun

The fixed cohort was the 28 original pilot calls from November 18–24. Luna received their complete original transcripts and the same catalog and instructions for every call. No prior picks, human-adjusted boundaries or reference decisions were supplied. The show instruction in the deployed prompt uses approved titles, three family fallbacks and Unconfirmed for insufficient evidence. Its catalog snapshot comes from the [ISTV Offers Sheet](https://docs.google.com/spreadsheets/d/1xIqHh5uAkoKMgYNk1fHox1YfDuBUzGzbn--R7t0_syM/edit) and the FAQ releases, including historical names. Show recognition is independent of current casting availability.

All 28 received a candidate decision. Seventeen had a specific title, ten a family and one was unconfirmed. Five cuts matched the November clip boundaries exactly. This previously selected cohort does not measure false positives across general sales calls. The 28 completed receipts contain 783,187 uncached input tokens, zero cached tokens, and 34,403 completion tokens. At the pilot rates the estimated inference cost is $0.0955202. Judgments and boundaries were retained without hand correction.

Use `prepare-report.py INPUTS RESULTS OUTPUT REPORT_DATE SHEET_URL` for the unedited report and its review ledger. Render its accepted cue pairs, apply both training clip migrations, and publish the private media, posters and report. Use the same manifest for both Sheet tabs. Keep previous dated reports and their links. This was the manually launched pilot.

## Manual pilot

Use the previous seven complete New York dates. Enumerate source rows for those dates and account for them individually. Reconcile duplicate occurrences and confirm an attended second call using source history or explicit transcript evidence. Bind the exact VTT to an MP4 from the same Zoom occurrence with the same recording bounds. Hold ambiguous recordings or missing transcripts before model spend. The neighboring tracker’s result, coaching judgment and sales outcome are unnecessary.

The prompt in `scripts/training-clips/review-prompt.txt` adapts the show instruction from the [product prompt](https://github.com/Inside-Success/magic-mike-sales-ai-coach/blob/main/rudy-call-2-training-picks/prompts/review-call.md). Run `review.py` against private normalized input with the dedicated project key. Pass an existing private receipt directory. Preserve exclusive claims and provider receipts across retries. Each response must bind to labeled source cues. Compare models on the same transcript and response schema. Store no keys, transcripts, recordings, individual picks or receipts in Git.

Render selected exchanges from the opening cue start through the closing cue end. Check the source media identity, the presence of both video and audio, and the output duration. Use the recording file start plus the cue offset for the Sheet’s Zoom startTime in epoch milliseconds. Present whole-second boundaries that include the full exchange. Keep stable identifiers for each occurrence and boundary pair. Write media chunks of 262144 bytes and publish the dated selection in a single transaction. Populate the companion Sheet from that selection, retaining all reviewed decisions in its master tab. Verify both views against that same selection and rerun publication without paid requests.

The database schema is in `migrations/20261125_training_clips.sql` and `migrations/20261204_training_clip_posters.sql`. Both the page and media route check the management policy. Private media supports HTTP byte ranges and uses private, no-store responses. The original pilot was manual. Live intake is described above.

The manual command is `python3 scripts/training-clips/run-review.py INPUTS PRIVATE_STATE --model gpt-6-luna`. Repeat with `gpt-6.1-terra` for a paired comparison. Configure `TRAINING_CLIPS_OPENAI_API_KEY` in the runner environment. Inputs contain the verified call, title and matched video manifest. Publication is a separate operation, so reloading the UI or repairing Sheet formatting cannot trigger another model pass.

## November 25 report and comparison

The report covers November 18–24 inclusive in New York. The bounded source inventory had 520 Call 2+ rows. Confirmation used call history, direct second-call evidence or a unique match to Tyler’s independently reviewed sample. The model input contained the call, without reference decisions or other model outputs. Both models completed the same 193 verified transcripts at medium reasoning effort. The remaining source rows include later calls, unconfirmed call stage/attendance, and ambiguous recording or participant evidence. Treat coverage as verified sources only.

| Paired result | GPT-6 Luna | GPT-6.1 Terra |
| --- | ---: | ---: |
| Suggested candidates | 183 | 185 |
| Candidate/No clip match against 20 reference calls | 15 | 15 |
| Matched the 7 reference No clip decisions | 2 | 2 |
| Overlapped any part of the 13 reference clips | 9 | 9 |
| Intersection at least half of the union of the two time ranges | 6 | 6 |
| Median absolute opening-time difference on the 13 reference positives | 76 s | 49 s |
| Estimated inference cost, 193 calls | $0.523 | $4.810 |

Estimates use provider-reported tokens and the project’s standard per-million uncached/cached/output rates: Luna $0.10/$0.01/$0.50 and Terra $1.00/$0.05/$5.00. An earlier 38 requests per model exposed an ambiguous numeric cue schema and added approximately $1.014. The release schema uses labeled source cue IDs. The published report uses a human-curated shortlist of Luna candidates; the master Sheet retains the decisions for every verified call. Several endpoints were adjusted against the source. Use manager feedback to assess value; a valid cue and a plausible summary alone do not establish meeting usefulness.

For manual playback materialization use `render_clip.py SOURCE FIRST_CUE LAST_CUE PRIVATE_MEDIA`. For publication, run `publish.py MANIFEST PRIVATE_MEDIA` with the target dashboard database; it checks byte hashes and rejects conflicting dated selections. The manifest contains date, sheet URL, and the list of picks with stable media IDs and display fields. Production access must be verified with an actual approved login. No tasks are scheduled by these scripts.

## Refreshing labels on a published pilot

Run `python3 scripts/training-clips/refresh-labels.py INPUTS ORIGINAL_RESULTS PRIVATE_STATE` with the TrainingTube project key. Luna reads the whole transcript and the two original cue IDs. Previous labels and review decisions are excluded from its input. The refresh generates the headline, catalog show and supporting quote. Keep the original media ID, cue interval, training note and Sheet link when publishing. Compare the prior report before updating its labels, and verify the updated Sheet hyperlinks by media ID. The regular selection runner and label refresh both hold a headline containing a known participant name or missing a participant role. The label refresh is manual.

On December 4, both label passes covered the same 28 fixed intervals. The initial pass cost an estimated $0.0823131. Requiring evidence for the show label produced the published pass at $0.0875690. All 28 published headlines use a participant role and passed the known-name check. Luna returned 18 specific shows, nine family labels and one Unconfirmed. The manager and review tabs were reconciled using exact clip IDs or the unique combination of rep, recording title and time range. Reapply each topic cell’s original link after changing its text, then read back all 28 URLs.
