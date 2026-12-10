export function simulateManagerAlert(legacyCallNumber, booking, roomReports, postedKeys, evaluateAttendance) {
  return routeManagerAttendance(legacyCallNumber, evaluateAttendance(booking, roomReports), postedKeys);
}

export function routeManagerAttendance(legacyCallNumber, decision, postedKeys) {
  const branch = legacyCallNumber === 'Call 1' ? 'upstream_call_1' : legacyCallNumber === 'Call 2+' ? 'post_coaching_call_2_plus' : 'review';
  if (branch === 'review' || decision.status !== 'rep_no_show_confirmed' || decision.managerAlert !== true ||
      !decision.idempotencyKey) return { branch, action: 'held', decision };
  if (postedKeys.has(decision.idempotencyKey)) return { branch, action: 'duplicate', decision };
  postedKeys.add(decision.idempotencyKey);
  return { branch, action: 'would_alert', decision };
}

export function exactTrackerDecision(classification, confirmedExactSecond) {
  if (classification.route !== 'call_2_plus' || classification.oneCallClose ||
      classification.exactSequence === 'first' || classification.exactSequence === 'later') return 'ineligible';
  if (confirmedExactSecond === true) return 'eligible_after_tracker_checks';
  return 'verify_exact_second';
}

export function projectTrackerHistory(airtableRow, classification) {
  if (!classification?.oneCallClose || classification.exactSequence !== 'first') return airtableRow;
  return { ...airtableRow, 'Call #': 'Call 1' };
}
