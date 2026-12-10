function time(value) {
  return typeof value === 'string' ? Date.parse(value) : NaN;
}

function email(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function matches(attendee, person) {
  return Boolean(
    (person?.zoomUserId && attendee.zoomUserId === person.zoomUserId) ||
    (email(person?.email) && email(attendee.email) === email(person?.email)) ||
    (attendee.verifiedGuestKey && person?.verifiedGuestKeys?.includes(attendee.verifiedGuestKey))
  );
}

function identified(person) {
  return Boolean(person?.zoomUserId || email(person?.email) || person?.verifiedGuestKeys?.length);
}

export function verifyRepAttendance(appointment, report, lateGraceSeconds = 0) {
  const result = (status, reason, extra) => ({
    status,
    reason,
    managerAlert: status === 'rep_no_show_confirmed',
    ...extra,
  });

  if (!appointment?.verifiedSalesAppointment || !identified(appointment.assignedRep) ||
      !appointment.accountId || !appointment.occurrenceUuid) {
    return result('review', 'unverified_appointment_or_identity');
  }
  if (report?.accountId !== appointment.accountId || report.occurrenceUuid !== appointment.occurrenceUuid) {
    return result('review', 'wrong_zoom_occurrence');
  }
  if (!report.complete || !report.final || !Array.isArray(report.attendees)) {
    return result('review', 'incomplete_zoom_report');
  }

  const start = time(appointment.startsAt);
  const end = time(appointment.endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start ||
      !Number.isFinite(lateGraceSeconds) || lateGraceSeconds < 0) {
    return result('review', 'invalid_appointment_window');
  }
  if (!Number.isFinite(time(report.retrievedAt)) || time(report.retrievedAt) < end) {
    return result('review', 'appointment_window_not_settled');
  }
  if (matches(appointment.assignedRep, appointment.prospect) ||
      appointment.assignedRep.verifiedGuestKeys?.some(key => appointment.prospect?.verifiedGuestKeys?.includes(key))) {
    return result('review', 'same_person_for_both_roles');
  }

  const reps = [];
  const prospects = [];
  let unknownAttendee = false;
  let uncertainRepConnection = false;
  let confirmedSubstitute = false;
  for (const attendee of report.attendees) {
    if (attendee.verifiedBot === true || attendee.waitingRoomOnly === true) continue;
    const joined = time(attendee.joinedAt);
    const left = time(attendee.leftAt);
    if (!Number.isFinite(joined) || !Number.isFinite(left) || left < joined) {
      return result('review', 'invalid_zoom_interval');
    }
    const rep = matches(attendee, appointment.assignedRep);
    const prospect = matches(attendee, appointment.prospect);
    if (rep && prospect) return result('review', 'ambiguous_zoom_identity');
    if (rep && left === joined) uncertainRepConnection = true;
    else if (rep) reps.push({ joined, left, room: attendee.verifiedRoomKey });
    if (left === joined || left <= start || joined >= end) continue;
    if (prospect) prospects.push({ joined, left, room: attendee.verifiedRoomKey });
    else if (attendee.verifiedSubstitute === true) confirmedSubstitute = true;
    else if (!rep && attendee.verifiedOtherPerson !== true) unknownAttendee = true;
  }

  if (reps.length) {
    const overlapping = reps.filter(rep => prospects.some(prospect => rep.room === prospect.room &&
      Math.max(rep.joined, prospect.joined, start) < Math.min(rep.left, prospect.left, end)));
    if (prospects.length && !overlapping.length) {
      const comparable = reps.filter(rep => prospects.some(prospect => rep.room === prospect.room));
      if (!comparable.length) return result('review', 'rep_and_prospect_in_different_rooms');
      if (comparable.every(rep => prospects.filter(prospect => rep.room === prospect.room)
        .every(prospect => rep.joined >= prospect.left))) {
        return result('rep_joined_after_prospect_left', 'assigned_rep_join_recorded');
      }
      if (comparable.every(rep => prospects.filter(prospect => rep.room === prospect.room)
        .every(prospect => rep.left <= prospect.joined))) {
        return result('rep_left_before_prospect', 'assigned_rep_join_recorded_without_overlap');
      }
      return result('review', 'rep_and_prospect_intervals_do_not_overlap');
    }
    const joined = Math.min(...(overlapping.length ? overlapping : reps).map(rep => rep.joined));
    if (joined > start + lateGraceSeconds * 1000) {
      return result('rep_joined_late', 'assigned_rep_join_recorded');
    }
    return result('rep_joined', 'assigned_rep_join_recorded');
  }

  if (uncertainRepConnection) return result('review', 'rep_connection_unclear');
  if (!identified(appointment.prospect) || !prospects.length) return result('review', 'prospect_presence_unverified');
  if (confirmedSubstitute) return result('review', 'covered_by_substitute');
  if (unknownAttendee) return result('review', 'unresolved_attendee_identity');
  return result('rep_no_show_confirmed', 'prospect_present_no_assigned_rep_join');
}
