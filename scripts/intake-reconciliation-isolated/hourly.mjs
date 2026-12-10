import { recordingKeys, planRecording } from './recording-plan.mjs';
import { runRecording, settleExistingAirtableRow, sourceIdentity } from './isolated-intake.mjs';

// Listing adapters must exhaust each configured Closer host's Zoom pages and
// report partial visibility explicitly, including failed group/recording pages.
export async function runHourlyWorkspace({ account, recordings, complete, limit, io, effects }) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new TypeError('A positive batch limit is required');
  if (!account || recordings.some(recording => recording.account !== account)) {
    throw new Error('Reconciliation mixed Zoom accounts');
  }
  const ordered = [...recordings].sort((left, right) => Date.parse(left.startsAt) - Date.parse(right.startsAt));
  const seen = new Set();
  const counts = {};
  const count = action => { counts[action] = (counts[action] ?? 0) + 1; };
  let attempted = 0;
  let incomplete = complete !== true;
  for (const recording of ordered) {
    if (recording.ready !== true) continue;
    const identity = JSON.stringify(sourceIdentity(recording));
    if (seen.has(identity)) continue;
    seen.add(identity);

    try {
      const rows = await io.findRows(recordingKeys(recording));
      const plan = planRecording(recording, () => rows, new Set());
      if (plan.action !== 'process') {
        await settleExistingAirtableRow(effects, recording, plan);
        count(plan.reason ?? plan.action);
        if (plan.action === 'hold' && plan.reason !== 'prior_rejection_without_file_receipt') incomplete = true;
        continue;
      }
      if (await effects.completedExclusion(sourceIdentity(recording))) {
        count('skip_classified_exclusion');
        continue;
      }
      // An unsettled older write must not consume every subsequent batch slot.
      if (await effects.recordingInFlight(sourceIdentity(recording)) ||
          (!plan.pendingMatch && await effects.pendingState(sourceIdentity(recording).slice(0, 2)) === 'in_flight')) {
        incomplete = true;
        count('unsettled_effect');
        continue;
      }
      if (attempted === limit) {
        incomplete = true;
        count('deferred_by_limit');
        continue;
      }
      attempted++;
      const result = await runRecording({ recording, io, effects });
      count(result.action);
      if (result.action === 'hold') incomplete = true;
    } catch (error) {
      incomplete = true;
      count('requires_recovery');
      // No source contents or provider error strings in the ops summary.
      await io.noteRecovery(recording, error.name);
    }
  }
  return { account, attempted, counts, mayAdvanceWatermark: !incomplete };
}
