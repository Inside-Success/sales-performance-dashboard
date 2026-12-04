"use client";

import { ChevronDown, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

export type TrainingPick = {
  id: string; report?: string; rep: string; show: string; topic: string; moment: string[];
  date: string; duration: string; range: string;
};

const batchSize = 20;

export default function ClipTable({ picks, rep, initialClip, reportDate, period, page }: {
  picks: TrainingPick[]; rep?: string; initialClip?: string; reportDate?: string; period?: string; page?: number;
}) {
  const [selected, setSelected] = useState(initialClip);
  const [limit, setLimit] = useState(Math.max(batchSize, 1 + picks.findIndex(p => p.id === initialClip)));
  const player = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (initialClip) document.getElementById(initialClip)?.scrollIntoView?.({ block: "start" });
  }, [initialClip]);

  return <>
    <ul className="divide-y overflow-hidden rounded-xl border bg-card shadow-sm">
      {picks.slice(0, limit).map(p => {
        const open = selected === p.id;
        const query = new URLSearchParams();
        const pinnedReport = reportDate ?? p.report;
        if (pinnedReport) query.set("report", pinnedReport);
        if (!reportDate && period) query.set("period", period);
        if (!reportDate && page && page > 1) query.set("page", String(page));
        if (rep) query.set("rep", rep);
        query.set("clip", p.id);
        const notes = open || p.moment.length < 3 ? p.moment : [p.moment[0], p.moment[p.moment.length - 1]];
        return <li id={p.id} key={p.id} className={'scroll-mt-20 p-4 md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:gap-8 ' + (open ? "bg-secondary/50" : "")}>
          <div>
            <a href={'?' + query + '#' + p.id} aria-expanded={open} aria-label={(open ? "Close video: " : "Play video: ") + p.topic}
              className="group flex gap-3 rounded-sm focus-visible:outline-2"
              onClick={e => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                const url = new URL(e.currentTarget.href);
                if (open) { url.searchParams.delete("clip"); url.hash = ""; }
                if (open && !reportDate && initialClip === p.id && picks.length === 1) { window.location.assign(url); return; }
                flushSync(() => setSelected(open ? undefined : p.id));
                window.history.replaceState(window.history.state, "", url);
                // Start within the click gesture. Native controls remain available if the browser blocks playback.
                if (!open) void player.current?.play().catch(() => {});
              }}>
              {!open && <span className="relative aspect-video w-28 shrink-0 self-start overflow-hidden rounded-md bg-slate-900 md:w-40">
                {/* Private signed-in route; a shared image optimizer cannot fetch this asset. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img alt="" loading="lazy" width="320" height="180" src={'/api/training-clips/' + p.id + '/poster'} className="size-full object-cover" />
                <span className="absolute inset-0 grid place-items-center"><Play aria-hidden="true" className="size-8 rounded-full bg-black/70 fill-white p-2 text-white" /></span>
                <span className="absolute right-1 bottom-1 rounded bg-black/80 px-1 text-xs font-semibold tabular-nums text-white">{p.duration}</span>
              </span>}
              <span className="min-w-0">
                <span className="block font-semibold leading-snug text-foreground group-hover:underline">{p.topic}</span>
                <span className="mt-1 block text-sm text-muted-foreground">{p.rep} · {p.show}</span>
                <span className="block text-xs leading-relaxed tabular-nums text-muted-foreground">{p.date} · {p.range}{open && ' · ' + p.duration}</span>
                {open && <span className="text-xs underline">Close video</span>}
              </span>
            </a>
            {open && <video ref={player} controls playsInline preload="metadata" aria-label={p.topic}
              className="mt-3 aspect-video w-full rounded-md bg-black" src={'/api/training-clips/' + p.id} />}
          </div>
          <ul aria-label="Training moment" className="mt-3 list-disc space-y-1 pl-4 text-sm leading-relaxed md:mt-0">
            {notes.map((note,i) => <li key={i}>{note}</li>)}
          </ul>
        </li>;
      })}
    </ul>
    {limit < picks.length && <button className="mx-auto flex min-h-11 items-center gap-3 rounded-full border bg-card px-5 text-sm font-semibold shadow-sm transition-colors hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2" onClick={() => {
      const firstNewId = picks[limit]?.id;
      flushSync(() => setLimit(n => n + batchSize));
      document.getElementById(firstNewId)?.querySelector("a")?.focus();
    }}>Show more clips<span aria-hidden="true" className="text-xs font-normal tabular-nums text-muted-foreground">+{Math.min(batchSize, picks.length - limit)}</span><ChevronDown aria-hidden="true" className="size-4" /></button>}
  </>;
}
