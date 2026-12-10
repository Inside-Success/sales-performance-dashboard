import { verifyRepAttendance } from './attendance.mjs';

function instant(value) {
  return typeof value === 'string' ? Date.parse(value) : NaN;
}

function roomKey(room) {
  return JSON.stringify([room.accountId, room.occurrenceUuid]);
}

function hold(reason) {
  return { status: 'review', reason, managerAlert: false };
}

export function evaluateBookedAttendance(booking, reports = []) {
  if (!booking?.id || booking.verifiedSalesAppointment !== true || booking.assignmentHistoryComplete !== true) {
    return hold('booking_or_assignment_history_unverified');
  }
  if (['canceled', 'superseded', 'duplicate'].includes(booking.status)) {
    return { status: 'no_alert', reason: booking.status, managerAlert: false };
  }
  if (booking.status !== 'active' || booking.openAssignmentConflict) {
    return hold('booking_status_or_ownership_unresolved');
  }

  const start = instant(booking.startsAt);
  if (!Number.isFinite(start) || !Array.isArray(booking.assignmentHistory)) return hold('invalid_booking_history');
  const assignments = booking.assignmentHistory.filter(event => event.bookingId === booking.id);
  if (assignments.some(event => event.verified !== true || !Number.isFinite(instant(event.effectiveAt)))) {
    return hold('unverified_booking_assignment');
  }
  const eligible = assignments.filter(event => instant(event.effectiveAt) <= start)
    .sort((a, b) => instant(b.effectiveAt) - instant(a.effectiveAt));
  const assignment = eligible[0];
  if (!assignment?.repKey || !assignment.rep ||
      eligible.some(event => instant(event.effectiveAt) === instant(assignment.effectiveAt) &&
        (event.repKey !== assignment.repKey || event.rep?.zoomUserId !== assignment.rep.zoomUserId ||
          event.rep?.email?.toLowerCase() !== assignment.rep.email?.toLowerCase()))) {
    return hold('ambiguous_assigned_rep');
  }
  if (assignments.some(event => instant(event.effectiveAt) > start && instant(event.effectiveAt) < instant(booking.endsAt))) {
    return hold('mid_appointment_reassignment');
  }

  if (booking.roomHistoryComplete !== true || !Array.isArray(booking.rooms) || !booking.rooms.length ||
      booking.rooms.some(room => room.bookingId !== booking.id || room.verified !== true || !room.accountId || !room.occurrenceUuid)) {
    return hold('alternate_room_history_unresolved');
  }

  const merged = [];
  const guestKeys = new Set();
  const repKeys = new Set();
  const seen = new Set();
  let retrievedAt = Infinity;
  for (const room of booking.rooms) {
    const key = roomKey(room);
    if (seen.has(key)) return hold('duplicate_room_link');
    seen.add(key);
    const matching = reports.filter(report => roomKey(report) === key);
    const report = matching[0];
    if (matching.length !== 1 || report.complete !== true || report.final !== true || !Array.isArray(report.attendees) ||
        !Number.isFinite(instant(report.retrievedAt))) {
      return hold('missing_or_conflicting_room_attendance');
    }
    retrievedAt = Math.min(retrievedAt, instant(report.retrievedAt));
    for (const guestKey of room.verifiedProspectGuestKeys ?? []) guestKeys.add(JSON.stringify([key, guestKey]));
    for (const guestKey of room.verifiedAssignedRepGuestKeys ?? []) repKeys.add(JSON.stringify([key, guestKey]));
    for (const participant of report.attendees) {
      merged.push({
        ...participant,
        verifiedRoomKey: key,
        verifiedGuestKey: participant.verifiedGuestKey && JSON.stringify([key, participant.verifiedGuestKey]),
      });
    }
  }

  // Once the room reports are verified, combine their intervals for one booked appointment.
  const result = verifyRepAttendance({
    verifiedSalesAppointment: true,
    accountId: 'booking',
    occurrenceUuid: booking.id,
    startsAt: booking.startsAt,
    endsAt: booking.endsAt,
    assignedRep: { ...assignment.rep, verifiedGuestKeys: [...repKeys] },
    prospect: { ...booking.prospect, verifiedGuestKeys: [...guestKeys] },
  }, {
    accountId: 'booking',
    occurrenceUuid: booking.id,
    retrievedAt: new Date(retrievedAt).toISOString(),
    complete: true,
    final: true,
    attendees: merged,
  });
  return {
    ...result,
    bookingId: booking.id,
    assignedRepKey: assignment.repKey,
    idempotencyKey: JSON.stringify(['rep_no_show', booking.id]),
  };
}
