import { resolveManagerAttendance } from './attendance/attendance-evidence.mjs';
import { routeManagerAttendance } from './attendance/downstream.mjs';
import { planRecording, recordingKeys } from './recording-plan.mjs';

export const sourceIdentity = ({ account, uuid, file }) => [account, uuid, file];

function exactReceipt(result, identity) {
  return result?.id && JSON.stringify(result.source) === JSON.stringify(identity);
}

export async function settleExistingAirtableRow(effects, recording, plan) {
  const row = plan.row;
  if (plan.action === 'skip_processed' && row?.id && row['Transcript Google Doc ID']) {
    const source = sourceIdentity(recording);
    // The stored final claim version is the exact document ID. If it does
    // not match this independently observed row, leave the claim untouched.
    await effects.recoverConfirmed('airtable_final', source, row['Transcript Google Doc ID'], { id:row.id, source });
  }
  return plan;
}

async function settlePendingRow(effects, recording, row) {
  const source = [recording.account, recording.uuid];
  if (!row?.id || row['Automation Key'] !== recordingKeys(recording).pending ||
      row['Zoom Meeting UUID'] !== recording.uuid || row['Recording File ID'] ||
      row['Processing Status'] !== 'Needs Review') return false;
  return effects.recoverConfirmed('airtable_pending', source, 'v1', {id:row.id,source});
}

export async function runRecording({ recording, io, effects }) {
  const identity = sourceIdentity(recording);
  if (!identity.every(value => typeof value === 'string' && value.trim())) {
    return { action: 'hold', reason: 'missing_exact_source' };
  }
  const rows = await io.findRows(recordingKeys(recording));
  const plan = planRecording(recording, () => rows, new Set());
  if (plan.action !== 'process') return settleExistingAirtableRow(effects, recording, plan);

  // A changed input can be reviewed without becoming a second paid classifier call.
  // Preserve the published Sonnet request and mapper. The source fingerprint must
  // exclude ingress mode, expiring links and timestamps that change on a replay.
  const classification = await effects.run('classify', identity, await io.inputVersion(recording), async () => {
    const receipt = await io.classifyWithSonnet(recording);
    if (!exactReceipt(receipt, identity) || typeof receipt.applied?.isSalesCall !== 'boolean') {
      throw new Error('Invalid classification receipt');
    }
    return receipt;
  });
  if (classification.state !== 'complete') return { action: 'hold', stage: 'classify', reason: classification.state };
  if (classification.result.applied.isSalesCall !== true) return { action: 'excluded', classification: classification.result };

  const document = await effects.run('transcript_document', identity, classification.result.id, async () => {
    const receipt = await io.getOrCreateDocument(recording, classification.result);
    if (!exactReceipt(receipt, identity)) throw new Error('Invalid transcript document receipt');
    return receipt;
  });
  if (document.state !== 'complete') return { action: 'hold', stage: 'document', reason: document.state };

  return effects.withOccurrence(identity.slice(0, 2), async () => {
    // Re-read after the slower effects and after acquiring the occurrence lock.
    const latestRows = await io.findRows(recordingKeys(recording));
    const latest = planRecording(recording, () => latestRows, new Set());
    if (latest.action !== 'process') return settleExistingAirtableRow(effects, recording, latest);
    if (await effects.pendingState(identity.slice(0, 2)) === 'in_flight' &&
        (!latest.pendingMatch || !await settlePendingRow(effects, recording, latest.row))) {
      return { action: 'hold', reason: 'unsettled_pending_write' };
    }

    const row = await effects.run('airtable_final', identity, document.result.id, async () => {
      const receipt = await io.writeFinal(recording, latest, classification.result, document.result);
      if (!exactReceipt(receipt, identity)) throw new Error('Airtable did not confirm the exact source');
      return receipt;
    });
    if (row.state !== 'complete') return { action: 'hold', stage: 'airtable', reason: row.state };
    return { action: 'processed', row: row.result };
  });
}

export async function runPendingRecording({ recording, io, effects }) {
  const occurrence = [recording.account, recording.uuid];
  if (recording.closer !== true || recording.ready !== false ||
      !occurrence.every(value => typeof value === 'string' && value.trim())) {
    return { action: 'hold', reason: 'not_verified_pending' };
  }
  return effects.withOccurrence(occurrence, async () => {
    // Lookup must enumerate all rows for this account and exact UUID, across
    // both key styles and all files, including the pending placeholder.
    const existing = await io.findOccurrenceRows(recording);
    if (existing.length) {
      if (existing.length === 1) await settlePendingRow(effects, recording, existing[0]);
      return { action: 'skip_existing_occurrence' };
    }
    if (await effects.finalInFlight(occurrence)) return { action: 'hold', reason: 'unsettled_final_write' };
    const pending = await effects.run('airtable_pending', occurrence, 'v1', async () => {
      const receipt = await io.writePending(recording);
      if (!exactReceipt(receipt, occurrence)) throw new Error('Invalid pending Airtable receipt');
      return receipt;
    });
    return { action: pending.state === 'complete' ? 'pending_logged' : 'hold', pending };
  });
}

export async function runManagerAlert({ applied, booking, reports, events, priorAlert, effects, io }) {
  const { attendance: managerAttendance } = resolveManagerAttendance({ applied, booking, reports, retainedBookingEvents: events });
  const route = routeManagerAttendance(applied.callNumber, managerAttendance, new Set());
  if (route.action !== 'would_alert') return route;
  if (applied.decisionCategory === 'valid_sales_call' && applied.attendanceStatus === 'normal') {
    return { ...route, action: 'held', reason: 'normal_sales_transcript_conflicts_with_absence' };
  }
  if (priorAlert !== 'clear') return { ...route, action: 'held', reason: 'prior_alert_requires_reconciliation' };

  // Use one durable booking key across both branches, rooms and recordings.
  const delivery = await effects.run('manager_no_show', [booking.id], 'verified_attendance_v1', async () => {
    const receipt = await io.sendAlert(route.branch, managerAttendance);
    if (receipt?.bookingId !== booking.id || !receipt?.id) throw new Error('Invalid manager alert receipt');
    return receipt;
  });
  return { ...route, action: delivery.state === 'complete' ? 'confirmed_delivery' : 'held', delivery };
}
