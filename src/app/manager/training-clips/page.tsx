import { ArrowUpRight, Sheet } from "lucide-react";
import { neon } from "@neondatabase/serverless";
import { requireRepScoringAdmin } from "@/lib/rep-scoring/access";

import ClipTable, { type TrainingPick } from "./clip-table";

export default async function TrainingClips({ searchParams }: {
  searchParams: Promise<{ rep?: string; clip?: string; report?: string; period?: string; page?: string }>;
}) {
  await requireRepScoringAdmin();
  const { rep: rawRep, clip, report: date, period: rawPeriod, page: rawPage } = await searchParams;
  const rep = typeof rawRep === "string" && rawRep.trim() || undefined;
  const periods = { today: "Today", yesterday: "Yesterday", week: "Last 7 days", all: "All" };
  const period = rawPeriod && Object.hasOwn(periods, rawPeriod) ? rawPeriod as keyof typeof periods : "week";
  const page = Math.min(100000, Math.max(1, Number.parseInt(rawPage ?? "1", 10) || 1));
  const sql = neon(process.env.DATABASE_URL!);
  const liveSheet = "https://docs.google.com/spreadsheets/d/1HzwfdMigbI1fRqPyq-Su6RqxXsOgdrPG-GAFI0BmrCQ/edit#gid=12042603";
  const [report] = date || clip ? await sql`SELECT report_date::text, picks, sheet_url FROM training_clip_reports
    WHERE (${date ?? null}::text IS NULL OR report_date::text = ${date ?? null})
    AND (${clip ?? null}::text IS NULL OR picks @> jsonb_build_array(jsonb_build_object('id', ${clip ?? null}::text)))
    ORDER BY report_date LIMIT 1` : [];
  let picks: TrainingPick[] = report?.picks ?? [];
  let reps: string[];
  let total: number;
  if (report || date) {
    reps = [...new Set(picks.map(p => p.rep))].sort();
    picks = picks.filter(p => !rep || p.rep === rep);
    total = picks.length;
  } else {
    const [data] = await sql`WITH clock AS (SELECT (now() AT TIME ZONE 'America/New_York')::date AS today),
      in_period AS (SELECT pick,started_at FROM training_clip_browse, clock WHERE
        CASE WHEN ${clip ?? null}::text IS NOT NULL THEN pick->>'id' = ${clip ?? null}
        WHEN ${period} = 'all' THEN true WHEN ${period} = 'today' THEN (pick->>'date')::date = today
        WHEN ${period} = 'yesterday' THEN (pick->>'date')::date = today - 1
        ELSE (pick->>'date')::date BETWEEN today - 6 AND today END),
      filtered AS (SELECT * FROM in_period WHERE ${rep ?? null}::text IS NULL OR pick->>'rep' = ${rep ?? null}),
      batch AS (SELECT * FROM filtered ORDER BY started_at DESC,pick->>'id' LIMIT 20 OFFSET ${clip ? 0 : (page-1)*20})
      SELECT (SELECT array_agg(DISTINCT pick->>'rep' ORDER BY pick->>'rep') FROM in_period) AS reps,
        (SELECT count(*)::int FROM filtered) AS total,
        (SELECT jsonb_agg(pick ORDER BY started_at DESC,pick->>'id') FROM batch) AS picks`;
    picks = data?.picks ?? [];
    reps = data?.reps ?? [];
    total = data?.total ?? 0;
  }
  if (rep && !reps.includes(rep)) reps = [...reps, rep].sort();
  const pageLink = (n: number) => "?" + new URLSearchParams({ period, page: String(n), ...(rep ? { rep } : {}) });
  return <main className="mx-auto max-w-screen-2xl space-y-5 px-4 py-6 sm:px-8">
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div><h1 className="text-2xl font-semibold">Training Clips</h1>
        <p className="text-sm text-muted-foreground">{report ? "Call 2 · " + report.report_date : "Call 2"}</p></div>
      <a className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-red-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700" href={report?.sheet_url ?? liveSheet}><Sheet aria-hidden="true" className="size-4" />Open companion Sheet<ArrowUpRight aria-hidden="true" className="size-4" /></a>
    </header>
    <form action="/manager/training-clips" className="grid grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] items-end gap-3 sm:flex sm:flex-wrap sm:items-center">
      <div className="grid min-w-0 gap-1 sm:flex sm:items-center sm:gap-2"><label htmlFor="period" className="text-sm font-medium">Call date</label>
      <select className="min-h-11 rounded-md border bg-card px-3" id="period" name="period" defaultValue={period}>
        {Object.entries(periods).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></div>
      <div className="grid min-w-0 gap-1 sm:flex sm:items-center sm:gap-2"><label htmlFor="rep" className="text-sm font-medium">Rep</label>
      <select className="min-h-11 max-w-full rounded-md border px-3" name="rep" id="rep" defaultValue={rep ?? ""}>
        <option value="">All reps</option>{reps.map(r => <option key={r}>{r}</option>)}
      </select></div>
      <button className="min-h-11 justify-self-start rounded-md border px-4 text-sm font-medium">Apply</button>
      <span className="ml-auto self-center text-sm text-muted-foreground">{total} {total === 1 ? "clip" : "clips"}</span>
    </form>
    {picks.length ? <ClipTable key={JSON.stringify([rep, clip, period, page])} picks={picks} period={period} page={page} reportDate={report?.report_date} rep={rep} initialClip={clip} />
      : <p>{clip ? "This clip is unavailable." : "No clips for this selection."}</p>}
    {!report && !clip && (total > 20 || page > 1) && <nav aria-label="Clip pages" className="flex justify-center gap-4">
      {page > 1 && <a className="rounded-full border bg-card px-5 py-3 text-sm font-medium" href={pageLink(page-1)}>Previous clips</a>}
      {page * 20 < total && <a className="rounded-full border bg-card px-5 py-3 text-sm font-semibold shadow-sm" href={pageLink(page+1)}>More clips ↓</a>}
    </nav>}
  </main>;
}
