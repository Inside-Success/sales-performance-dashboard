const processed = row => row?.['Processing Status'] === 'Processed' && Boolean(row['Meeting Transcript Link']);
const exactRejection = row => row?.['Processing Status'] === 'Needs Review' &&
  /^Not processed: ignored\/rejected by AI as not a sales call \((?:admin_or_ops|internal_team_meeting|not_sales|training_or_roleplay)\)\.$/i
    .test(row['Error Message'] ?? '');

export function recordingKeys({ account, uuid, file }) {
  return { legacy: `zoom:${account}:${uuid}:${file}`, primary: `zoom:${uuid}:${file}`,
    pending: `zoom-pending:${account}:${uuid}` };
}

export function planRecording(recording, findRows, claims) {
  if (!recording.account || !recording.uuid || !recording.file) return { action: 'hold', reason: 'missing_exact_source' };
  if (recording.closer !== true) return { action: 'hold', reason: 'closer_membership_unverified' };
  if (recording.ready !== true) return { action: 'pending_transcript' };

  const keys = recordingKeys(recording);
  const searched = findRows(keys);
  const allowed = [keys.primary, keys.legacy, keys.pending];
  // The unqualified key belongs to the primary workspace. Secondary work
  // can ignore another account's unqualified row and use its qualified key.
  if (searched.some(row => !allowed.includes(row['Automation Key']) ||
      (row.account && row.account !== recording.account &&
       !(recording.legacyWriteKey && row['Automation Key'] === keys.primary)))) {
    return { action: 'hold', reason: 'airtable_source_conflict' };
  }
  const matches = searched.filter(row => row['Automation Key'] !== keys.primary ||
    !recording.legacyWriteKey || row.account === recording.account);
  const finals = matches.filter(row => [keys.primary, keys.legacy].includes(row['Automation Key']));
  if (finals.length === 1 && finals[0]['Zoom Meeting UUID'] === recording.uuid &&
      finals[0]['Recording File ID'] === recording.file && processed(finals[0])) return { action: 'skip_processed', row: finals[0] };
  if (matches.length > 1) return { action: 'hold', reason: 'conflicting_airtable_rows' };
  const row = matches[0];
  const pendingMatch = row?.['Automation Key'] === keys.pending && !row['Recording File ID'];
  if (row && (row['Zoom Meeting UUID'] !== recording.uuid ||
      (!pendingMatch && row['Recording File ID'] !== recording.file))) {
    return { action: 'hold', reason: 'airtable_source_conflict' };
  }
  if (pendingMatch && recording.onlyReadyFile !== true) return { action: 'hold', reason: 'pending_file_identity_unresolved' };
  if (processed(row)) return { action: 'skip_processed', row };
  if (!pendingMatch && exactRejection(row)) return { action: 'skip_terminal' };
  if (pendingMatch && exactRejection(row)) return { action: 'hold', reason: 'prior_rejection_without_file_receipt' };
  const claim = keys.legacy;
  if (claims.has(claim)) return { action: 'skip_claimed' };
  claims.add(claim);
  return { action: 'process', claim, row, pendingMatch,
    writeKey: (pendingMatch ? null : row?.['Automation Key']) || (recording.legacyWriteKey ? keys.legacy : keys.primary) };
}
