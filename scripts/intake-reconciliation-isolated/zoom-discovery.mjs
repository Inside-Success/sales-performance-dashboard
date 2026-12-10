function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function readyTranscripts(files) {
  return files.filter(file => {
    const type = text(file.file_type).toUpperCase();
    const kind = text(file.recording_type).toLowerCase();
    const state = text(file.status).toUpperCase();
    return (type === 'TRANSCRIPT' || kind === 'audio_transcript') &&
      type !== 'CC' && kind !== 'closed_caption' &&
      (!state || ['COMPLETED', 'AVAILABLE', 'READY'].includes(state));
  });
}

async function pages(get, path, params, field) {
  const rows = [];
  const seen = new Set();
  let cursor = '';
  do {
    const page = await get(path, { ...params, page_size: 300, next_page_token: cursor });
    if (!Array.isArray(page?.[field])) throw new Error('Zoom response missing expected rows');
    if (field === 'meetings' && ((page.from && page.from > params.from) ||
        (page.to && page.to < params.to))) {
      throw new Error('Zoom returned a narrower date range');
    }
    rows.push(...page[field]);
    cursor = text(page.next_page_token);
    if (cursor && seen.has(cursor)) throw new Error('Zoom repeated a page token');
    seen.add(cursor);
  } while (cursor);
  return rows;
}

// get is the workspace's authenticated GET-only adapter. The caller chooses
// the approved date window and schedules it in the existing hourly execution.
export async function discoverReadyRecordings({ account, groupId, get, from, until, legacyWriteKey }) {
  const start = Date.parse(from);
  const end = Date.parse(until);
  if (!text(account) || !text(groupId) || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    throw new TypeError('An exact Zoom workspace, Closer group and reconciliation window are required');
  }

  const result = { account, complete: true, recordings: [], faults: {} };
  const fault = reason => {
    result.complete = false;
    result.faults[reason] = (result.faults[reason] ?? 0) + 1;
  };
  let members;
  try {
    members = await pages(get, `/groups/${encodeURIComponent(groupId)}/members`, {}, 'members');
  } catch {
    fault('closer_group_listing_failed');
    return result;
  }
  if (!members.length) fault('closer_group_empty');
  const hosts = new Map();
  for (const member of members) {
    const email = text(member.email).toLowerCase();
    const id = text(member.id);
    const key = id || email;
    if (key) hosts.set(key, { id, email });
    else fault('closer_identity_missing');
  }

  async function discoverHost([host, member]) {
    const ready = [];
    let meetings;
    try {
      meetings = await pages(get, `/users/${encodeURIComponent(host)}/recordings`, {
        from: new Date(start).toISOString().slice(0, 10),
        to: new Date(end).toISOString().slice(0, 10),
      }, 'meetings');
    } catch {
      fault('closer_recording_listing_failed');
      return ready;
    }
    for (const meeting of meetings) {
      const startsAt = meeting.start_time || meeting.recording_start;
      const when = Date.parse(startsAt);
      if (!Number.isFinite(when)) { fault('meeting_timestamp_missing'); continue; }
      if (when < start || when >= end) continue;
      const hostId = text(meeting.host_id);
      const hostEmail = text(meeting.host_email).toLowerCase();
      if ((member.id && hostId && hostId !== member.id) ||
          (!hostId && member.email && hostEmail && hostEmail !== member.email)) {
        fault('unexpected_recording_host');
        continue;
      }
      if (!Array.isArray(meeting.recording_files)) { fault('meeting_files_missing'); continue; }
      const files = readyTranscripts(meeting.recording_files);
      const uniqueFiles = new Set(files.map(file => text(file.id || file.file_id || file.uuid)));
      for (const transcriptFile of files) {
        const file = text(transcriptFile.id || transcriptFile.file_id || transcriptFile.uuid);
        const uuid = text(meeting.uuid);
        const downloadUrl = text(transcriptFile.download_url || transcriptFile.file_url || transcriptFile.url);
        if (!file || !uuid || !downloadUrl) { fault('incomplete_ready_transcript'); continue; }
        ready.push({
          account, uuid, file, ready: true, closer: true, onlyReadyFile: uniqueFiles.size === 1,
          startsAt, legacyWriteKey, meeting, transcriptFile,
        });
      }
    }
    return ready;
  }
  const scheduledHosts = [...hosts];
  // Bound concurrent Zoom calls so the larger workspace can finish within
  // one Code node task without issuing one burst for the whole roster.
  const parallelHosts = 6;
  for (let offset = 0; offset < scheduledHosts.length; offset += parallelHosts) {
    const groups = await Promise.all(scheduledHosts.slice(offset, offset + parallelHosts).map(discoverHost));
    result.recordings.push(...groups.flat());
  }
  return result;
}
