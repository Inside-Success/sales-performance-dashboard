const cue = /^\[(?:\d+:)?\d+:\d+(?:\.\d+)?\]\s+\S/u;
const excluded = new Set(['internal_team_meeting', 'training_or_roleplay', 'admin_or_ops', 'not_sales']);
const stages = new Map([['Call 1', 'call_1'], ['Call 2+', 'call_2_plus']]);

// A shadow coaching proposal. Keep the original intake classification,
// contact metadata, and independent attendance and exact-ordinal decisions.
export function proposeCoachingRoute(applied, transcript) {
  if (!applied || typeof transcript !== 'string') return 'review';
  const cues = transcript.split(/\r?\n/u).filter(line => cue.test(line));
  if (applied.isSalesCall === false && excluded.has(applied.decisionCategory)) {
    // One isolated utterance cannot establish that an external appointment
    // was unrelated. Keep it visible to review instead of discarding it.
    return cues.length > 1 ? 'excluded' : 'review';
  }
  if (applied.isSalesCall !== true || applied.decisionCategory !== 'valid_sales_call' ||
      applied.attendanceStatus !== 'normal' || cues.length < 2) return 'review';
  return stages.get(applied.callNumber) ?? 'review';
}
