# Quitter Clock

The admin directory links to `/manager/quitter-clock`. Bookmarks to `/manager/call2-duration` redirect permanently and retain their filters. The manager allowlist protects the layout and the data reader. Reps and FAQ-only admins receive no tracker navigation or results. The page reads saved results. Filtering and viewing source links make no model requests.

## Live tracking

The production workflow `.github/workflows/call2-tracker.yml` runs twice hourly on main. It reads new source-matched official coaching outcomes, verifies the underlying attended second call and Zoom attendance, and runs one GPT-6 Luna request using the frozen first-clear-blocker definition. A single shared-attendance measurement contributes one observation to that rep. The rep view shows “Building sample” below ten measured calls. Counts include calls without a mark, while the median includes only measured objections. Zero seconds is a measurement. The team view and rep views calculate their statistics across the entire selection, with 40 detail cards per page.

The job uses its own OpenAI project key, a limited database login, and three header-authenticated n8n source readers (Airtable history and the two Zoom accounts). Existing coaching workflows run independently. Its repository secrets are CALL2_DATABASE_URL, CALL2_READERS and CALL2_DURATION_OPENAI_API_KEY. The job emits aggregate counts and exception classes. Keep provider receipts and source data private. Install `psycopg[binary]==3.2.13` for the live worker. Apply `migrations/20261125_call2_tracker.sql` before enabling it. The launch timestamp persists through redeployments.

Intake matches an exact source record and transcript link, checks an identified cast speaker and overlapping rep and cast sessions, and rejects evidence of a previous second call. Incomplete or ambiguous sources cannot create dashboard marks. Source failures retry up to eight times after the first attempt. Uncertain provider submissions require receipt reconciliation. Saved receipts allow publication to resume without a second paid request. Pilot rows and manual corrections are insert-protected by occurrence. Operations can inspect `call2_tracker_intake` for status and retry time and `call2_tracker_requests` for provider receipts. Historical sources are accepted only through an explicitly populated backfill queue and require an exact prior attended Call 1 with the same rep and cast. Disable the Quitter Clock Actions workflow to pause future processing while keeping all published results visible.

## Reading a call

Call length spans the Zoom meeting. Where Zoom supplies only the complete participant report, use the first recorded join through the last departure. Time the rep stayed after the objection counts the seconds when both the verified rep and cast were present from the effective saved mark onward. Overlapping devices count once, reconnect gaps and time alone do not count. The timestamp uses the meeting clock. Calls without an objection show total call length only.

## Reproducing a bounded review

1. Read processed Zoom Closer Calls labelled Call 2+. Verify actual attendance and an explicit second-call exchange or a matching prior attended Call 1. The history check requires a complete exact-identity result and a single distinct prior occurrence. Review uncertain identities manually. Exclude later follow-ups and no-shows.
2. Read the occurrence, its paginated participant report, the exact Airtable transcript file and a playable MP4 with matching bounds. Use the owning workspace's Zoom credential. The reference Code node in `scripts/call2-duration/zoom-read.js` performs only Zoom GETs after authentication. Its temporary launcher accepts a meeting UUID and transcript file ID. Keep participant data, recordings, transcripts and receipts private.
3. Assemble the reviewed input through `normalize.py`. Verify the cast speaker and participant identity separately. Partial recordings, split files and badly aligned clocks require source review before spending. Read the observed outcome from the existing official report matched by exact source record and transcript link. Include it as `officialOutcome`. The model only selects the cue. The worker copies the words and computes the time.
4. Run `python3 scripts/call2-duration/review.py PRIVATE_INPUT.json PRIVATE_STATE_DIR` with only `CALL2_DURATION_OPENAI_API_KEY` for this project. Keep the private ledger on persistent local storage. It claims each occurrence before dispatch, retains usage and reuses terminal receipts. Resolve uncertain requests before retrying. A confirmed output-token-limit finish allows one bounded continuation. Never reset the ledger to retry a timeout. This is a bounded pilot worker, not a scheduled production queue.
5. Apply `migrations/20261124_call2_duration.sql` in the intended dashboard database. Run `node scripts/call2-duration/publish.mjs PRIVATE_RESULT_FILES...` with that database connection. It validates and inserts the selected cohort in a transaction, then checks the saved fields. Duplicate imports preserve human corrections. The initial pilot adds one review table and does not write to coaching, Zoom, Airtable or sales records.
6. Run `python3 -m unittest discover -s scripts/call2-duration` and the tracker and admin access/navigation Vitest suites. Test the signed-in target, the anonymous redirect, the source links and the rep filter.

No automatic intake or backfill is enabled. User review of the earliest reasonable moment is the decision point before widening coverage. To withdraw the pilot, revert the tracker page and directory link; retain the isolated rows and private receipts for reconciliation.

## November 24 pilot evidence

Read 100 recent processed Call 2+ candidates and their same-identity call history. Selected 20 attended second calls with matched source audio transcripts, aligned video files, verified cast sessions and source-matched official outcomes. Both Zoom accounts are represented. This is a curated pilot, so its completion rate cannot establish company-wide coverage.

The final run marked 18 calls and returned no pullback on two. A development pass incorrectly marked buying logistics and ordinary questions. The final worker uses a constrained list of cast cues and a stronger model, GPT-5.4 mini. Three final requests reached the initial output limit; each resumed once after a terminal receipt. All 20 finished. Usage at published token rates was about $0.34 for the final pass and $0.47 including model comparison and retries. Review and replay use saved results. The earliest cue remains a judgment, particularly where a cast statement crosses several transcript lines. The pilot has no target signal rate.

The isolated Zoom readers and candidate lookup were switched off after collection. The dashboard does not require a provider key, Zoom token or workflow to render. The private pilot ledger holds the usage and request receipts. No transcripts or participant lists are checked into Git.


## Admin view and source links

The overview follows the rep filter and shows median rep time with the cast after an objection and the number of marked calls. Each call shows the saved cast quote, the rep’s next reply where attributable, and the official outcome. Existing marks and prior corrections remain available to the reader. The page has no feedback form or embedded media.

For reply context apply `migrations/20261124_call2_duration_replies.sql` and run `scripts/call2-duration/publish-replies.mjs` with the private pilot directory. The importer verifies the 20 results against the database and copies the immediately following rep turn for each eligible cue. Shared playback and other speakers are excluded.

Apply `migrations/20261124_call2_duration_sources.sql` for optional external links. Match the transcript to the official report and confirm its text against the saved call. Verify the occurrence’s Zoom recording actually plays before storing its URL. Publish verified fields keyed by occurrence and digest and check the rows after writing. Store document IDs and media links only in the private pilot database. Empty fields produce no link. Existing upstream sharing settings apply. The previous embedded playback endpoint and review action were retired. No audio deletion or new collection accompanies this change.

## Three-call selection check

The v4 worker labels shared-media cues and flags cast speech between shared-media cues. It asks the model to classify plausible decision points in context as engaged, unclear or pullback. The worker selects the earliest source-matched pullback, or none. The model receives role-labeled transcript text without the previous mark, reviewer judgment or official outcome. Use a separate receipt directory for a deliberately authorized new model run. Reusing that directory replays the saved decisions.

The first frozen v4 run was limited to three previously reviewed calls. It independently reproduced all three reference decisions, including a deferred evaluation, a later request to pause contract review, and a payment logistics exchange with no pullback. These are known cases. They establish regression coverage but do not estimate accuracy on unseen calls. The original pilot files are retained for comparison. To reconstruct the published cohort, overlay the three v4 result files on the original twenty by occurrence. The other seventeen use their original results. Automatic intake remains off.

## Remaining seventeen pilot calls

The same frozen v4 worker ran on the seventeen other existing occurrences. Seventeen final receipts completed without a continuation. Nine model marks matched v3. Eight changed. A transcript and recording-excerpt audit accepted five changed timestamps and identified an earlier supported cue on three. For those three, the database retains the raw v4 selection in `summary.signal` and the source-reviewed selection in `review.signal`. The dashboard uses the reviewed selection and its matching reply. The nine stable marks were not independently re-audited in this pass.

All twenty pilot rows now have v4 results. To reconstruct the raw result set, combine the three-call and seventeen-call v4 private receipt directories by occurrence. Apply the separate recorded review decisions to reproduce the displayed results. Automatic intake and the next cohort remain on hold.

## Pilot reply excerpts

The card displays short replies in full. Longer turns show a verbatim preview of up to 180 characters and expand inline. A verified playback handoff followed by the recorded welcome ends the live quote, including when Zoom gives both speakers the same name. The full transcript remains available through the existing link. This display change reads the existing replies without modifying stored cues, timestamps, review decisions or sources. All 20 effective pilot cards were checked against the saved transcripts.

## Rep attendance correction

The same 20 meeting occurrences were matched to complete Zoom participant reports. Match the assigned rep and cast to their Zoom sessions, using a source-verified exact email alias for a different rep display name. Apply `migrations/20261125_call2_shared_presence.sql` and run `node scripts/call2-duration/publish-presence.mjs INPUTS REPORTS_JSON REP_EMAIL_ALIASES_JSON` to validate. Add `--publish` to save the disjoint shared intervals in the pilot table. The timestamps are seconds from meeting start. A missing report is unverified. Do not substitute the meeting end. The active reviewed cue takes precedence over the raw model selection.

The 20-call check found 19 effective marks and one call without an objection. An independent second-by-second attendance check gave a median of 10:50 across the marked calls. Shared time includes video playback while both people are present. Use the cast’s words, the rep’s reply and outcome to judge the exchange. Elapsed time alone does not establish whether the rep gave up.

## Transcript review and frozen Luna comparison

Apply the rep filter above the overview. Each call can open a transcript drawer. The admin-only endpoint resolves the saved Google Doc for that occurrence, verifies the source meeting UUID and returns the transcript body on demand. Highlighting requires unique matching quote text and recording-relative time. The card continues to show meeting time.

The offline GPT-6 Luna comparison used the same 20 transcripts and v4 prompt, schema, reasoning effort and selection logic. Each payload reproduced the original request digest after restoring the baseline model name. Neither model saw marks or outcomes. Compare raw selections, before human overrides. Twelve cues matched. Of eight disagreements, transcript review favored 5.4 mini on five, Luna on two and neither on one. The 20 Luna receipts cost approximately $0.042 at standard token prices, versus $0.328 for the saved baseline receipts. This is one pass on a previously calibrated cohort. No model switch, mark publication or new intake accompanies this comparison.

## November 25 fresh comparison and pilot expansion

Twenty previously unscored, attended second calls from November 22–24 (UTC) were selected from recent processed Call 2+ records. Eligibility required second-call evidence, attributable speakers, complete aligned recording and transcript, rep and cast attendance, and an exact source-matched official outcome. This selects for usable evidence. The three models received identical role-labeled transcripts, cue identifiers, v4 prompt, output schema and medium reasoning effort. Per-call request hashes matched after removing model identity. Each model finished all 20 in one request per call.

A single reviewer checked the transcript context with model identities hidden. The primary score accepts the first objection exchange, including adjacent fragments of the same statement, or a correct finding of no objection. The stricter score uses one preferred cue per call. Costs use provider receipt tokens at standard prices.

| Model | First exchange | Preferred cue | Estimated cost for 20 |
| --- | ---: | ---: | ---: |
| GPT-6 Luna | 17 | 15 | $0.04534 |
| GPT-5.4 mini | 16 | 13 | $0.33988 |
| GPT-6.1 Terra | 14 | 10 | $0.40456 |

Luna's three misses were early. It selected exploration before a request to discuss a business expense, a signing-deadline question before a bank restriction, and confirmation of the deadline before a request to defer payment. Both calls without a supported objection were identified correctly by all three. The earlier calibration cohort favored 5.4 mini. The fresh result supports Luna for this pilot but the one-call margin is small.

The dashboard now contains 40 calls. The new 20 display Luna's raw selection, including its three misses. The original 20 retain their saved selections and reviews. All new rows include verified transcript documents, playable Zoom recordings, outcome and shared attendance intervals. The bounded worker now defaults to Luna. Use a separate private state directory for a new model comparison. Historical receipts remain under their original model. Automatic intake is off.

## Independent Luna check on the same fresh 20

A separate offline worker, `scripts/call2-duration/check_exchange.py`, read the same 20 transcripts with GPT-6 Luna at medium reasoning effort. It received speaker roles, cue IDs and transcript text. It had no access to the first marks, reviewed answers or outcomes. Its question asked for the earliest concrete obstacle to proceeding and an exact excerpt. The first pass was replayed from saved results. The comparison used the previous review as its fixed reference. These are known cases and a single run.

The rule accepted two no-objection decisions or two marks in one uninterrupted cast turn. A different turn, disagreement about whether an objection occurred, or an invalid quote required review. The simulation kept the first mark on accepted calls. It neither replaced marks nor submitted dashboard writes.

| First-pass result against reference | Accepted | Sent to review |
| --- | ---: | ---: |
| Correct exchange or correct no-objection decision | 8 | 9 |
| Early mark | 1 | 2 |

Of the three early marks, the two checks disagreed on Susan and Lawrence. The second selection was also too early on both. Both checks agreed on Amalia's early exploration remark, overstating rep time by 26 minutes. Both correct first-pass no-objection calls would have gone to review. Two replies failed verbatim quote validation. One selected a different, unsupported cue and the other selected the correct cue but stitched its excerpt together. Neither request was retried.

The 20 new receipts used 328,080 input tokens, zero cached tokens and 8,025 output tokens. At standard rates the second check cost $0.0368205. Including the saved first pass, the two passes cost $0.082162 for the 20 calls. The second check remains an offline experiment. The 55% review rate and the largest shared error do not support enabling this gate for automatic tracking.

## Proposed timestamp reviewer experiment

The offline worker `scripts/call2-duration/audit_mark.py` tests a different second-stage job. Given the first Luna result and its source transcript, it audits the proposed cast turn against the preceding 20 and following five source cues. It asks what obstacle the rep could recognize at that point, tests the ordinary-conversation interpretation, and returns keep or hold with a source cue ID. It cannot pick a replacement timestamp. Calls without a proposed clock bypass the reviewer, so the experiment cannot discover missing objections. Neither the official outcome nor the frozen reference enters the request.

On the same 20 calls, one frozen run kept all 15 supported marks. The two correct no-objection decisions bypassed it. It held Lawrence's deadline confirmation but kept Susan's signing-window question and Amalia's show preference. Those two retained errors overstated time by 1:54 and 26:00 respectively. This would route 1 of 20 to review and let 2 of 3 known early marks through. The previous independent scan routed 11 of 20 and let 1 of 3 through. Neither protected against the largest error. These are reused cases and cannot estimate accuracy on future calls.

The 18 new API receipts contain 30,326 input tokens, zero cached tokens and 5,524 output tokens. At standard Luna rates the reviewer cost $0.0057946. With the measured first pass the cohort cost $0.0511361. No dashboard marks or intake settings changed. Keep this reviewer experimental.

## November 25 frozen first-clear-blocker trial

The live pilot contains 40 calls. Three reviewed overrides now use the first clear blocker. Amalia's blocker is at 46:10 with 4:39 of shared time afterward, Susan's at 65:55 with 5:24, and Lawrence's at 33:08 with 2:21. All three were checked against the source transcript and authenticated dashboard. The original model outputs remain available for audit. The other 37 records matched their pre-update values.

Commit `9fb89f2` froze the single-pass Luna definition before sampling. Start the clock when the cast first gives a concrete obstacle to taking the proposed next step, declines it or makes it conditional. A question or personal preference alone is insufficient. Twenty previously unused, confirmed second calls from November 21 (18) and November 24 (2) had usable transcripts and matched Zoom attendance. These were recent historical calls, selected independently of model predictions. No previous marks, reference answers or outcomes entered the prompt. Review used the source transcripts and accepted the start of the same continuous blocker statement. Scoring used one reviewer's judgment.

Seventeen of 20 matched the prespecified acceptable cues, including the one no-blocker call. On checking disagreements, Nancy's selected cue explicitly contained the same budget condition 20 seconds before the reference, giving 18 supported decisions. Scott was 8:21 late, understating shared time as 12:48 instead of 21:09. Andrea was ambiguous. She said she felt unready to tell her story while answering whether she had shared it before. The first explicit decision deferral came 21:01 later. Using the earlier point gives 32:44 together instead of 11:43. This trial does not support using unreviewed individual durations for coaching.

Twenty completed Luna receipts used 332,247 input tokens, zero cached tokens and 7,811 output tokens. Estimated model cost at the standard rates was $0.0371302. One long transcript had 1,334 cast cues and its original schema request received HTTP 400. The successful retry used the identical transcript and prompt with an integer cue field and local cast-ID validation, bypassing the structured-output enum limit. The other 19 results used the frozen request format. No second model pass was used. The trial calls were kept offline and no automatic intake was enabled.

## November 25 production verification

Production launch added 50 previously unused November 19–21 calls. Every backfill occurrence had a distinct earlier attended Call 1 with the same rep and cast, a matching transcript document, and shared Zoom attendance. The production worker published 49 and recognized the previously published canary. Fifty completed single-pass Luna requests cost approximately $0.085851 at standard token rates. Forty original rows matched their saved hashes. The signed-in dashboard showed 84 measured objections across 90 calls and a team median of 10:51. The largest rep sample was eight measured calls out of nine total and displayed “Building sample.” Automated tests exercised the switch from nine to ten measured calls, missing attendance, zero-second durations, rep isolation and full-selection totals during pagination. The admin page redirected an unauthenticated visitor and the transcript endpoint rejected anonymous access.

The backfill checked source identity and receipt consistency for all 50 calls. It was not a new adjudicated accuracy study. Read rep medians as descriptive coaching trends. The ten-call minimum limits small-sample volatility and cannot correct systematic timestamp errors.

## Speaker identity holds

When an eligible call has a transcript and a Zoom participant report but the cast cannot be matched to both, or the rep cannot be identified separately, the worker records `identity_hold` with no retry date. This happens before a model request or dashboard write. The sweep continues processing other calls. Provider, reader, database and receipt failures still fail the GitHub job.

To reconsider a hold, first establish speaker-specific transcript and attendance evidence for the exact occurrence. A greeting or a shared Zoom device label is insufficient. After the source evidence is corrected, an operator can set the held intake row's retry date to now for a single normal recheck. Preserve its receipt and existing publication checks.

### Verified guest channels

When neither transcript nor attendance carries the cast name, the worker can measure the prospect side of a confirmed second call. It requires an identified rep, one distinct guest display label in attendance, and the same channels in the live transcript. Shared presentation audio is excluded. The guest must match the source client email on every guest session or have all three corroborating signals: the scheduled full name in the title, the rep greeting the prospect by first name with a reply on that channel, and the guest introducing themselves or reading named correspondence in the opening exchange. Conflicting accounts, unmatched channels and partial identity matches stay held.

These cards attribute the objection to the guest side. The booking identifies the call, while the transcript and Zoom sessions establish the objection and shared connection time. People sharing the guest microphone cannot be distinguished individually. The existing frozen Luna prompt and the per-rep sample threshold apply.

### Long silent endings

When the last transcript cue ends over two minutes before the recording ends, the production worker verifies the unique M4A from the same Zoom occurrence and recording interval. It checks the playback file ID, decodes all audio channels, requires audible sound before the cutoff, and verifies near-zero audio through the end. It permits a quiet one-second fade and one second of recording-clock rounding. The published summary stores the audio file ID, cutoff, verified duration and measured peak. The model receives the original transcript. The rep clock uses the union of overlapping rep and guest attendance intervals, including confirmed quiet waiting. An objection outside those intervals cannot start a verified-tail clock.

A completed check with possible speech, an incomplete audio interval or insufficient evidence records `tail_review` before publication. The intake timestamp for this status marks when the source was checked. An unchanged report does not requeue it. A later official report for the same source permits another check. For a recording corrected in place without a new report, an operator can set that intake row to `retry` with a due time after confirming the correction. Reader, playback service, decoder, database and model failures follow the existing operational alert path.

## Second-appointment evidence and historical review (December 1)

Apply `migrations/20261201_call2_sequence.sql` and `migrations/20261201_call2_exclusions.sql` before deploying the worker and dashboard.
The tracker can reuse the introduction tracker's verified second-appointment
publication for the exact Zoom occurrence and official source recording claim.
The read-only view exposes source, occurrence and transcript file identifiers.
It reads no sheet rows and confers no write access to the introduction tracker.
An occurrence with multiple transcript segments still requires reconciliation.
The duration tracker independently checks the recording, transcript, speakers,
shared attendance and official outcome, and owns its own Luna result.

Without a publication receipt, complete non-conflicting history can be
supplemented by a live rep referring to what the guest said on their first
appointment and discussing a prospective third appointment. Shared presentation
audio cannot supply these cues. A source rejected for appointment order receives
one historical recheck. Later verified publication evidence reopens it on a
scheduled sweep. Each sweep selects up to 24 such sources alongside ordinary
intake. Existing cards and paid requests are still keyed by recording occurrence.

A reviewed timing correction stores the selected original cast cue and its
corresponding rep reply. The original model result is preserved. The dashboard
computes shared time and the filtered rep median from the effective cue.
When the assigned rep on the prior audition differs, an additional route checks the prior recording directly. It requires one earlier attended first call, the same full guest name and live rep in both transcripts, a next-day return booked by that rep, and a current selection or approval exchange on the promised Eastern calendar date.

A first-name booking can hide a prior appointment from a full-name history
lookup. For this case the worker checks the earlier verified occurrence and
requires both recordings to contain the same full guest and live rep speaker
labels before classifying the return as a later call. A previously displayed
callback can be reversibly excluded with its source evidence. It is omitted
from cards, transcript lookup, counts and medians. Keep its original receipt.

### Guest devices and shared attendance

For a device-only participant, the worker can verify the guest side of a
two-party exchange from the booked full name, the rep's named greeting and a
prompt reciprocal reply followed by further dialogue. This route requires a
single guest session, matching attendance and transcript channels, and no
conflicting account evidence. The card identifies the quote as guest-side.
A device name alone does not identify its owner.

Transcript coverage ends at the last overlap of the rep and guest Zoom sessions,
including rejoins. A later solo rep cue cannot establish coverage through that
overlap. For an unusually long untranscribed ending, more than five seconds of
missing shared coverage requires the aligned audio silence check. That check
decodes through the shared exit and verifies the decoded duration. The full call
length is retained. A selected objection outside shared attendance stays held.
The model and first-clear-blocker prompt are unchanged.

The live worker supplies Luna only transcript rows whose original start lies
inside a verified rep/guest overlap. Original cue IDs and playback times are
preserved across joins and rejoins. A closing cue up to a second beyond the
meeting boundary is ineligible; larger timing discrepancies remain errors.
The model and first-clear-blocker prompt remain frozen.

A recording-level Zoom 404 is checked against the other configured workspace.
If both report that the occurrence is missing, intake stores recording_missing
and checks again after a day without sending repeated failure notifications.
Authentication, network, other HTTP errors and inconsistent receipts retain
their operational failure path. An available recording resumes normal validation.

### Recording coverage and incident notifications (December 2)

For a long transcript gap the worker inspects the actual downloaded container
and its audio stream. If the unique aligned M4A is short or unreadable, it can
read the unique MP4 with the same recording interval and verify its audio.
The same speech control, silence and duration checks apply. Evidence of speech
cannot be overridden by switching files. When all usable files end early and
there is no outstanding read error, intake records tail_review. Attendance
alone cannot establish what happened after the recording stopped.

The serialized production worker uses the existing intake status to group
consecutive retry/reconcile results for a source into one incident. Only newly
unresolved source IDs fail the run for notification. Multiple new sources in
one sweep share a GitHub email and are listed in its run log. Quiet retries
still log the source ID and safe diagnostic. A resolved source can alert again.
Database failures and reader/provider credential failures still fail the job.
For exhausted incidents, inspect call2_tracker_intake where status is retry or
reconcile and retry_at is null. Requeue only after investigating the source.

### Source-reader 502 grace retry (December 4)

The first source-reader HTTP 502 for a call starts a quiet incident. Its intake
row is saved as `retry_502` and is due again in two hours, for both new calls
and backfills. If the next attempt succeeds, ordinary eligibility and publication
rules apply. If it raises another retryable error or needs receipt reconciliation,
the run fails for notification and lists the source. Further retries of that
incident stay quiet. Several calls escalating in one sweep share one Actions
notification. The existing retry limit and exhausted-incident lookup still apply.

This grace period is specific to a 502 returned by the source reader. Database
and credential failures still fail the job immediately, including during a
quiet retry. Other newly unresolved errors keep their existing alert behavior.

### Daily average chart

The chart defaults to 30 Miami calendar days including today. Its 7, 30 and
90 day links preserve the selected rep and card page. Each bar uses the mean
verified shared time after the reviewed objection for calls starting that day.
The headline weights each measured call equally. Zero seconds counts, and days
without measurements are blank. Individual reps need ten measured calls within
the selected range. The overview median and cards cover the entire rep selection.
The chart reads saved results in the existing dashboard query.

Select a daily bar or use the date selector to see the day's average and call
count. The chart initially selects the most recent measured day. Empty dates
show “No measured calls.” Day selection stays in the browser and only changes
the chart detail. The all-time median now appears inside the chart card and
retains the original rep sample requirement. The separate overview was removed.

### Rep display names and apparent handoffs

Match a rep's alternate Zoom label through their exact assigned account email.
Only transcript turns that match a verified rep session can establish a spoken
second-call cue. A conflicting email on the matching display name remains a hold.

When the prior Call 1 lists a different rep, require a single attended prior
occurrence within 24 hours, the exact guest name on both bookings, a live rep
reference to an upcoming third call, and the prior Zoom transcript and
attendance. The same actual rep may appear on both recordings. A true rep
change additionally needs matching guest account details on both source bookings
and the earlier rep's participation in the earlier recording. All normal
recording coverage and shared-attendance checks still apply.

A first-name-only guest label may also pass when the two live channels are
unambiguous, the rep greets that exact first name, the booking matches the
full guest name, and the same rep's single prior Call 1 has that full name in
both Zoom attendance and live speech. Conflicting accounts still block recovery.

### Reader usage and rechecking evidence

Each Actions sweep logs the number of requests it made to the Airtable and Zoom
webhooks. The counts include failed requests and distinguish Zoom account
fallbacks. Add only the four reader request counts to estimate n8n executions.
HTTP errors and fallback counts describe requests already counted there.
The log contains aggregate counts only. Shared n8n reader totals also include
other callers.

Apply `migrations/20261212_call2_reader_usage.sql` before deploying the worker.
An unconfirmed call reopens when its sequence proof appears, changes or
disappears, when a newer report reaches intake, or when an operator clears
`sequence_checked`. Proof-bearing holds are also due weekly to catch upstream
changes that lack a receipt. Ordinary retry deadlines, tail holds and the
30-minute schedule still apply.

`compare_readers.py` is a read-only comparison tool. Use the normal reader
configuration and scoped credentials supplied through
`CALL2_DIRECT_AIRTABLE_TABLE`, `CALL2_DIRECT_AIRTABLE_TOKEN`,
`CALL2_DIRECT_ZOOM_MAIN_TOKEN` and `CALL2_DIRECT_ZOOM_LEGACY_TOKEN`. Use
`--airtable-only` to test Airtable separately. The tool checks source records,
history completeness, recordings, transcripts, disposition, shared intervals
and saved timing where available. It bypasses model calls and writes. The
production schedule uses the existing n8n readers.

### Batched n8n reads

The worker groups at most four due calls. It batches Airtable record reads,
then history for records that pass intake checks, then current Zoom reads
by owning account. Single requests and conditional prior recordings use
the existing readers. Batch responses must cover each request exactly once.
A failed item goes through the ordinary reader and retry path. A failed or
malformed batch switches the rest of that sweep to individual requests.

The batch readers are dedicated workflow copies that use the existing n8n
credentials. They retain no execution payloads and use the same webhook
path as the corresponding individual reader with a `-batch-v1` suffix.

- Airtable `evi3AR2bjPosTxEM`
- Main Zoom `hWZk5XsIfUbTdBGj`
- Legacy Zoom `ad7q9xBwi0JaWmhZ`

Set `CALL2_BATCH_READERS` to `0` in the tracker workflow to resume exclusively
individual reads. Count each `batch_airtable_*` or `batch_zoom_*` request once,
along with the ordinary reader counts. Fallback and HTTP diagnostics do
not count as additional requests.
