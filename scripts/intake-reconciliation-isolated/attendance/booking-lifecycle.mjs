// The existing n8n queue retains OnceHub event types and source times. It omits
// the payload needed to establish assignment history and room coverage.
export function inspectRetainedBookingEvents(booking, rows) {
  if (!booking?.id || booking.verifiedSalesAppointment !== true) return { status: 'unlinked' };
  const start = Date.parse(booking.startsAt);
  if (!Number.isFinite(start)) return { status: 'unlinked' };

  const events = [];
  for (const row of rows) {
    if (row.bookingId !== booking.id || row.source !== 'webhook' || !row.eventType) continue;
    const at = Date.parse(row.sourceAt);
    if (!Number.isFinite(at)) return { status: 'conflict', reason: 'invalid_booking_event_time' };
    events.push({ eventType: row.eventType, at });
  }
  const cancellation = events.filter(e => e.eventType === 'booking.canceled' && e.at <= start)
    .sort((a, b) => b.at - a.at)[0];
  if (cancellation) {
    const conflicting = events.some(e => e.at >= cancellation.at && e.eventType !== 'booking.canceled');
    if (!conflicting) return { status: 'canceled', reason: 'retained_pre_start_cancellation' };
    return { status: 'conflict', reason: 'booking_events_conflict_after_cancellation' };
  }
  if (events.some(e => ['booking.reassigned', 'booking.rescheduled', 'booking.canceled',
    'booking.canceled_reschedule_requested'].includes(e.eventType))) {
    return { status: 'conflict', reason: 'retained_change_needs_current_booking_history' };
  }
  return { status: events.length ? 'corroborated' : 'missing' };
}
