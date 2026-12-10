import { evaluateBookedAttendance } from './booking.mjs';
import { inspectRetainedBookingEvents } from './booking-lifecycle.mjs';

export function resolveManagerAttendance({ applied, booking, reports, retainedBookingEvents = [] }) {
  const lifecycle = inspectRetainedBookingEvents(booking, retainedBookingEvents);
  const account = applied.zoomAccountId || applied.accountId;
  const hasBookingLink = account && applied.meetingUuid && Array.isArray(booking?.rooms) && booking.rooms.some(room => room.bookingId === booking.id &&
    room.verified === true && room.accountId === account && room.occurrenceUuid === applied.meetingUuid);
  let attendance;
  if (!hasBookingLink) attendance = { status: 'review', managerAlert: false, reason: 'source_occurrence_not_linked_to_booking' };
  else if (lifecycle.status === 'canceled' || lifecycle.status === 'conflict') attendance = {
    managerAlert: false,
    status: lifecycle.status === 'canceled' ? 'no_alert' : 'review',
    reason: lifecycle.reason,
  };
  else attendance = evaluateBookedAttendance(booking, reports);
  return { attendance, lifecycle };
}
