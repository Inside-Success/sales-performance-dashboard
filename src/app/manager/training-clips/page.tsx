import { ArrowUpRight, Sheet } from "lucide-react";
import { neon } from "@neondatabase/serverless";
import { requireRepScoringAdmin } from "@/lib/rep-scoring/access";

import ClipTable, { type TrainingPick } from "./clip-table";

export default async function TrainingClips({ searchParams }: {
  searchParams: Promise<{ rep?: string; clip?: string; report?: string }>;
}) {
  await requireRepScoringAdmin();
  const { rep, clip, report: date } = await searchParams;
  const sql = neon(process.env.DATABASE_URL!);
  const [report] = await sql`SELECT report_date::text, picks, sheet_url FROM training_clip_reports
    WHERE (${date ?? null}::text IS NULL OR report_date::text = ${date ?? null})
    AND (${clip ?? null}::text IS NULL OR picks @> jsonb_build_array(jsonb_build_object('id', ${clip ?? null}::text)))
    ORDER BY CASE WHEN ${clip ?? null}::text IS NOT NULL THEN report_date END ASC, report_date DESC LIMIT 1`;
  const picks: TrainingPick[] = report?.picks ?? [];
  const reps = [...new Set(picks.map(p => p.rep))].sort();
  const filtered = picks.filter(p => !rep || p.rep === rep);
  return <main className="mx-auto max-w-screen-2xl space-y-5 px-4 py-6 sm:px-8">
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div><h1 className="text-2xl font-semibold">Training Clips</h1>
        {report && <p className="text-sm text-muted-foreground">Call 2 · {report.report_date}</p>}</div>
      {report && <a className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-red-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700" href={report.sheet_url}><Sheet aria-hidden="true" className="size-4" />Open companion Sheet<ArrowUpRight aria-hidden="true" className="size-4" /></a>}
    </header>
    <form className="flex flex-wrap items-center gap-3">
      {report && <input type="hidden" name="report" value={report.report_date} />}
      <label htmlFor="rep" className="text-sm font-medium">Rep</label>
      <select className="min-h-11 max-w-full rounded-md border px-3" name="rep" id="rep" defaultValue={rep ?? ""}>
        <option value="">All reps</option>{reps.map(r => <option key={r}>{r}</option>)}
      </select>
      <button className="min-h-11 rounded-md border px-4 text-sm font-medium">Apply</button>
      <span className="ml-auto text-sm text-muted-foreground">{filtered.length} {filtered.length === 1 ? "clip" : "clips"}</span>
    </form>
    {filtered.length ? <ClipTable key={JSON.stringify([rep, clip])} picks={filtered} reportDate={report.report_date} rep={rep} initialClip={clip} />
      : <p>{report ? "No clips for this selection." : clip ? "This clip is unavailable." : "No report published yet."}</p>}
  </main>;
}
