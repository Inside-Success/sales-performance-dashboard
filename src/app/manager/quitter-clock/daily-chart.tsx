"use client";

import React, { useState } from "react";
import { clock } from "./clock";

type Day = { day: string; seconds: number; count: number };

function shortDate(day: string) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(day + "T12:00:00Z"));
}

export function DailyChart({ daily, days, rep, page, medianLabel }: { daily: Day[]; days: number; rep: string; page: number; medianLabel: string }) {
  const [selectedDate, setSelectedDate] = useState(() => daily.slice().reverse().find(d => d.count)?.day);
  const selected = daily.find(d => d.day === selectedDate);
  const count = daily.reduce((n, d) => n + d.count, 0);
  const seconds = daily.reduce((n, d) => n + d.seconds, 0);
  const building = Boolean(rep) && count < 10;
  const peak = Math.max(60, ...daily.map(d => d.count ? d.seconds / d.count : 0));
  const ceiling = Math.ceil(peak / 60) * 60;

  return <section aria-label="Daily averages" className="magic-card space-y-5 p-5 sm:p-7">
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
    <p className="text-sm text-slate-600">All-time median · <strong>{medianLabel}</strong></p>
    {building ? <p>10 measured calls in this period are needed to show this rep’s average.</p>
      : !count ? <p>No measured calls in this period.</p>
      : <figure>
        <div className="flex gap-2">
          <div className="flex flex-col justify-between text-xs text-slate-600"><span>{clock(ceiling)}</span><span>0:00</span></div>
          <div className="flex h-36 sm:h-40 flex-1 items-end gap-px border-y border-slate-300">
            {daily.map(d => {
              const average = d.count ? d.seconds / d.count : 0;
              const label = d.day + " · " + (d.count ? clock(Math.round(average)) + " · " + d.count + " measured calls" : "No measured calls");
              return <button key={d.day} type="button" tabIndex={-1} title={label} aria-label={label}
                aria-pressed={selectedDate === d.day} onClick={() => setSelectedDate(d.day)}
                className="flex h-full min-w-0 flex-1 cursor-pointer items-end justify-center rounded-t-sm hover:bg-red-50 aria-pressed:bg-red-100">
                {d.count > 0 && <span className="w-full max-w-8 rounded-t-sm bg-red-700" style={{ height: (100 * average / ceiling) + "%", minHeight: 2 }} />}
              </button>;
            })}
          </div>
        </div>
        <figcaption className="mt-1 flex justify-between pl-10 text-xs text-slate-600"><span>{shortDate(daily[0].day)}</span><span>Daily average · Miami time</span><span>{shortDate(daily[daily.length - 1].day)}</span></figcaption>
        {selected && <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
          <select aria-label="Selected day" className="min-h-10 cursor-pointer rounded-md border bg-white px-2 text-sm font-semibold"
            value={selected.day} onChange={event => setSelectedDate(event.target.value)}>
            {daily.map(d => <option key={d.day} value={d.day}>{shortDate(d.day)}</option>)}
          </select>
          <p aria-live="polite" className="text-sm tabular-nums text-slate-700">{selected.count
            ? <><strong>{clock(Math.round(selected.seconds / selected.count))}</strong> average · {selected.count} {selected.count === 1 ? "call" : "calls"}</>
            : "No measured calls"}</p>
        </div>}
      </figure>}
    <p className="text-sm text-slate-600">Time counts while the rep and guest are both connected after the first clear objection.</p>
  </section>;
}
