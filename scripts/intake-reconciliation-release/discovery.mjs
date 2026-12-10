// Builds bounded, forward-only Zoom discovery candidates for the existing
// scheduled intake. The caller supplies the existing account credentials.
const HOUR = 3600_000;

export function discoveryWindow({ releaseAt, now, overlapHours = 48 }) {
  const floor = Date.parse(releaseAt);
  const end = Date.parse(now);
  if (!Number.isFinite(floor) || !Number.isFinite(end) || end < floor ||
      !Number.isInteger(overlapHours) || overlapHours < 1 || overlapHours > 72) {
    throw new Error('Invalid forward-only discovery window');
  }
  const start = Math.max(floor, end - overlapHours * HOUR);
  return {from: new Date(start).toISOString(), until: new Date(end).toISOString()};
}

export function makeReadyIntakeItem({ baseline, recording, token }) {
  const {account, uuid, file, meeting, transcriptFile} = recording;
  if (account !== baseline.zoomAccountId || !uuid || !file || !token) {
    throw new Error('Zoom discovery item does not match account context');
  }
  const canonical = baseline.accountQualified ? `zoom:${account}:${uuid}:${file}` : `zoom:${uuid}:${file}`;
  const transcriptDownloadUrl = transcriptFile.download_url || transcriptFile.file_url || transcriptFile.url;
  if (!transcriptDownloadUrl) throw new Error('Ready Zoom recording has no transcript download URL');
  return {
    intakeType: 'reconciliation_candidate',
    source: 'reconciliation',
    eventType: 'reconciliation.transcript_ready',
    zoomAccountId: account,
    zoomWorkspaceName: baseline.zoomWorkspaceName,
    zoomSalesGroupId: baseline.zoomSalesGroupId,
    zoomSalesGroupName: baseline.zoomSalesGroupName,
    airtableBaseId: baseline.airtableBaseId,
    airtableTableId: baseline.airtableTableId,
    googleDriveFolderId: baseline.googleDriveFolderId,
    zoomAccessToken: token,
    meetingId: String(meeting.id || ''),
    meetingUuid: uuid,
    meetingTitle: meeting.topic || 'Untitled Zoom Meeting',
    meetingStartDate: recording.startsAt,
    timezone: meeting.timezone || '',
    durationMinutes: meeting.duration ?? null,
    meetingLink: meeting.share_url || meeting.join_url || '',
    hostId: meeting.host_id || recording.closerId,
    hostEmail: meeting.host_email || recording.closerEmail || '',
    recordingFiles: meeting.recording_files,
    recordingFileId: file,
    transcriptFile,
    transcriptDownloadUrl,
    automationKey: canonical,
    lastSeenInZoomAt: baseline.windowEndAt,
  };
}
