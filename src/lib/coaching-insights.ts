import { read as readFoundations } from "@/lib/foundations-record.cjs";
import { readReviewedCoaching } from "@/lib/reviewed-coaching";
import { OBJECTION_CATEGORIES, readObjectionCoaching } from "@/lib/objection-coaching.cjs";
import { groupRecentImprovements } from "@/lib/coaching-dashboard-sections";
import { coachingEvidence } from "@/lib/coaching-presentation";
import { completeCoachingText } from "@/lib/coaching-placeholder.cjs";

export type InsightCall = {
  id: string; rep_name: string; rep_slug: string; client_name: string | null;
  call_date: string | null; one_line_verdict: string | null; what_to_improve: unknown;
  objections_surfaced: unknown; source_payload: unknown; source_id: string | null;
  report_type: "official" | "manual";
  projection?: InsightProjection;
};
const themes = [
  { key: "budget", label: "Budget & cash timing", pattern: /\b(budget|afford|funds|cash|financ\w*|money|paycheck|pay cheque)\b/i },
  { key: "value", label: "Value & expected return", pattern: /\b(roi|return on|worth|value|benefit|leads|revenue)\b/i },
  { key: "trust", label: "Trust & proof", pattern: /\b(trust|scam|legitim\w*|skeptic\w*|proof|references|case studies|credib\w*)\b/i },
  { key: "timing", label: "Timing & availability", pattern: /\b(timing|schedule|busy|availability|travel|filming|time constraint|time to (?:review|decide|think)|not (?:ready|available)|need(?:s|ed)? (?:more )?time)\b/i },
  { key: "decision", label: "Other people involved", pattern: /\b(spouse|husband|wife|partner|advisor|attorney|lawyer|mentor|board|team|marketing department|decision.maker)\b/i },
  { key: "terms", label: "Package & agreement questions", pattern: /\b(review|read|sign|signature|question|clarif\w*|understand\w*|unsure)\b.{0,100}\b(agreement|contract|license|licensing|payment plan|installments?|instalments?|package)\b|\b(agreement|contract|license|licensing|payment plan|installments?|instalments?|package)\b.{0,100}\b(review|terms|conditions?|questions?|details?|clarif\w*|understand\w*|unsure)\b/i },
];
const training = [
  { key: "questions", label: "Answering buyer questions", pattern: /\b(answer|explain|clarif\w*|direct question)\b/i },
  { key: "listen", label: "Listening & handling concerns", pattern: /\b(listen\w*|pressure|interrupt\w*|acknowledge|explore|probe|repeat(?:ed)? (?:the )?(?:pitch|script))\b/i },
  { key: "close", label: "Commitment & next steps", pattern: /\b(close|closing|commit\w*|next step|follow.up|callback|deadline|confirm\w*)\b/i },
  { key: "tailor", label: "Connecting value to the buyer", pattern: /\b(tailor\w*|goal|story|value|benefit|connect\w*)\b/i },
];
function strings(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((x): x is string => typeof x === "string");
  return typeof value === "string" && value.trim() ? [value] : [];
}
export function substantive(value: string) {
  return !/^\s*(?:\d+[.)]\s*)?(?:no (?:supported|specific|substantive|explicit|clear|additional|meaningful|major|further)|none\b|n\/a\b|not applicable|nothing to improve)/i.test(value);
}
// Match an actual concern clause, not an incidental word in a negated summary.
// Resolution is deliberately not inferred: a mention is not an open blocker.
export function concernMatches(value: string, pattern: RegExp) {
  return value.split(/(?<=[.!?;])\s+|\n+/).some(clause => {
    if (!substantive(clause)) return false;
    const cleaned = clause.replace(/\b(?:rather than|not necessarily|not|no)\s+(?:an?\s+)?(?:funding|budget|value|trust|timing)(?:\s+or\s+(?:funding|budget|value|trust|timing))*\s+(?:objection|issue|concern)s?\b/gi, '').replace(/\bno (?:budget|pricing|price|timing|trust|contract|package|financial)(?:-related)? (?:concerns?|objections?|issues?|problems?)\b/gi, '');
    return pattern.test(cleaned);
  });
}
type Concern = {category: string; concern: string; handling: string; resolution: string};
export type InsightProjection =
  | { kind: "enhanced"; evidence_quality: string; objections: Concern[] }
  | { kind: "legacy"; structured: boolean; blockers: string[]; improvements: string[] };

export function projectInsight(call: Pick<InsightCall, "source_id" | "report_type" | "source_payload" | "objections_surfaced" | "what_to_improve">): InsightProjection {
  const loaded = readFoundations(call.source_payload, call.source_id || "", call.report_type);
  if (loaded) {
    const { objections } = loaded.report as { objections: (Concern & {handling: "sound" | "needs_work" | "uncertain"})[] };
    const labels = { sound: "handled_well", needs_work: "could_be_handled_better", uncertain: "not_enough_evidence" };
    return { kind: "enhanced", evidence_quality: "unassessed",
      objections: objections.map(({ category, concern, handling, resolution }) =>
        ({ category, concern, handling: labels[handling], resolution })) };
  }
  const report = readObjectionCoaching(call.source_payload, call.source_id);
  if (report) return { kind: "enhanced", evidence_quality: report.evidence_quality,
    objections: report.objections.map(({ category, concern, handling, resolution }) =>
      ({ category, concern, handling, resolution })) };
  const reviewed = readReviewedCoaching(call.source_payload, call.source_id);
  return { kind: "legacy", structured: Boolean(reviewed),
    blockers: reviewed ? reviewed.blockers.map(x => x.observation) : strings(call.objections_surfaced).filter(substantive),
    improvements: reviewed ? reviewed.improvements.map(x => x.observation + " " + x.better_action)
      : groupRecentImprovements(call.what_to_improve).filter(substantive).map(text =>
        text.split('\n').filter(line => !/^\s*(?:Possible effect|Why it matters):/i.test(line)).join(' ')) };
}

export function summarizeCoachingInsights(calls: InsightCall[]) {
  const bySource = new Map<string,InsightCall>();
  for(const call of calls){const key=call.report_type+":"+(call.source_id||call.id);if(!bySource.has(key))bySource.set(key,call);}
  const unique = [...bySource.values()].map(call => ({call, report: call.projection ?? projectInsight(call)}));
  const enhanced = unique.flatMap(({call,report}) => report.kind === "enhanced" ? [{call,report}] : []);
  const legacy = unique.flatMap(({call,report}) => report.kind === "legacy" ? [{call,report}] : []);
  const categories=Object.entries(OBJECTION_CATEGORIES).map(([key,label])=>{
    const matching=enhanced.flatMap(({call,report})=>{const objections=report.objections.filter(o=>o.category===key);return objections.length?[{call,evidence:objections.map(o=>o.concern).join(" "),objections}]:[];});
    const objections=matching.flatMap(x=>x.objections);
    return {key,label,calls:matching,objections:objections.length,
      handledWell:objections.filter(o=>o.handling==='handled_well').length,
      needsImprovement:objections.filter(o=>o.handling==='could_be_handled_better').length,
      handlingUnclear:objections.filter(o=>o.handling==='not_enough_evidence').length,
      resolved:objections.filter(o=>o.resolution==='resolved').length,
      partlyResolved:objections.filter(o=>o.resolution==='partly_resolved').length,
      unresolved:objections.filter(o=>o.resolution==='unresolved').length,
      resolutionUnclear:objections.filter(o=>o.resolution==='unclear').length};
  }).filter(x=>x.calls.length).sort((a,b)=>b.calls.length-a.calls.length);
  const topicRows = themes.map(t => ({ key: t.key, label: t.label, calls: [] as { call: InsightCall; evidence: string }[] }));
  const trainingRows = training.map(t => ({ key: t.key, label: t.label, calls: [] as { call: InsightCall; evidence: string }[] }));
  let structured = 0, withImprovements = 0;
  for (const {call, report} of legacy) {
    if (report.structured) structured++;
    const {blockers, improvements} = report;
    if (improvements.length) withImprovements++;
    for (const [definitions, rows, observations] of [[themes, topicRows, blockers], [training, trainingRows, improvements]] as const) {
      definitions.forEach((topic, index) => {
        const match = observations.find(text => concernMatches(text, topic.pattern));
        if (match) rows[index].calls.push({ call, evidence: completeCoachingText(coachingEvidence(match).text) });
      });
    }
  }
  const unmatched = legacy.flatMap(({call, report}) => {
    const observations = report.blockers;
    return observations.length && !themes.some(theme=>observations.some(text=>concernMatches(text,theme.pattern))) ? [{call,evidence:completeCoachingText(coachingEvidence(observations.join(' ')).text)}] : [];
  });
  if(unmatched.length)topicRows.push({key:'other',label:'Other reported concerns',calls:unmatched});
  return { total: legacy.length, structured, withImprovements, unmatchedConcerns:unmatched.length,
    enhanced:{total:enhanced.length,objections:enhanced.reduce((n,x)=>n+x.report.objections.length,0),
      noObjections:enhanced.filter(x=>x.report.evidence_quality==='sufficient'&&!x.report.objections.length).length,
      coverageUnassessed:enhanced.filter(x=>x.report.evidence_quality==='unassessed').length,
      limited:enhanced.filter(x=>x.report.evidence_quality==='limited').length,categories},
    topics: topicRows.filter(x => x.calls.length).sort((a,b) => b.calls.length-a.calls.length),
    training: trainingRows.filter(x => x.calls.length).sort((a,b) => b.calls.length-a.calls.length) };
}
