import React from "react";
import { clock } from "./data";

type Day = { day: string; seconds: number; count: number };

function shortDate(day: string) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(day + "T12:00:00Z"));
}

export function DailyChart({ daily, days, rep, page }: { daily: Day[]; days: number; rep: string; page: number }) {
  const count = daily.reduce((n, d) => n + d.count, 0);
  const seconds = daily.reduce((n, d) => n + d.seconds, 0);
  const building = Boolean(rep) && count < 10;
  const peak = Math.max(60, ...daily.map(d => d.count ? d.seconds / d.count : 0));
  const ceiling = Math.ceil(peak / 60) * 60;

  return <section aria-label="Daily averages" className="magic-card space-y-4 p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-xl font-bold">Average time reps stayed after an objection</h2>
      <nav aria-label="Chart range" className="flex gap-1">
        {[7, 30, 90].map(n => <a key={n} aria-current={days === n ? "true" : undefined}
          href={"?" + new URLSearchParams({ days: String(n), rep, page: String(page) })}
          className={"rounded-md px-3 py-2 text-sm font-semibold " + (days === n ? "bg-red-700 text-white" : "bg-slate-100 hover:bg-slate-200")}>{n} days</a>)}
      </nav>
    </div>
    <div><strong className="text-2xl tabular-nums">{building ? "Building sample" : count ? clock(Math.round(seconds / count)) : "—"}</strong>
      <span className="ml-3 text-sm text-slate-600">{count} measured {count === 1 ? "call" : "calls"} · Last {days} days</span></div>
    {building ? <p>10 measured calls in this period are needed to show this rep’s average.</p>
      : !count ? <p>No measured calls in this period.</p>
      : <figure>
        <div className="flex gap-2">
          <div className="flex flex-col justify-between text-xs text-slate-600"><span>{clock(ceiling)}</span><span>0:00</span></div>
          <div className="flex h-28 flex-1 items-end gap-px border-y border-slate-300">
            {daily.map(d => {
              const average = d.count ? d.seconds / d.count : 0;
              const label = d.day + " · " + (d.count ? clock(Math.round(average)) + " · " + d.count + " measured calls" : "No measured calls");
              return <div key={d.day} className="flex h-full min-w-0 flex-1 items-end justify-center" title={label} aria-label={label} role="img">
                {d.count > 0 && <span className="w-full max-w-8 rounded-t-sm bg-red-700" style={{ height: (100 * average / ceiling) + "%", minHeight: 2 }} />}
              </div>;
            })}
          </div>
        </div>
        <figcaption className="mt-1 flex justify-between pl-10 text-xs text-slate-600"><span>{shortDate(daily[0].day)}</span><span>Daily average · Miami time</span><span>{shortDate(daily[daily.length - 1].day)}</span></figcaption>
      </figure>}
  </section>;
}
