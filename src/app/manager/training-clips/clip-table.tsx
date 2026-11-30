"use client";

import { Fragment, useEffect, useState } from "react";

export type TrainingPick = {
  id: string;
  rep: string;
  show: string;
  topic: string;
  moment: string[];
  date: string;
  duration: string;
  range: string;
};

const headings = ["Rep", "Show", "Topic", "Training moment", "Call date / clip"];

export default function ClipTable({ picks, rep, initialClip }: {
  picks: TrainingPick[];
  rep?: string;
  initialClip?: string;
}) {
  const [selected, setSelected] = useState(initialClip);
  useEffect(() => {
    // Authentication redirects can preserve the query while losing the fragment.
    if (initialClip) document.getElementById(initialClip)?.scrollIntoView?.({ block: "start" });
  }, [initialClip]);

  return <table className="block w-full border-separate border-spacing-0 text-left text-sm md:table md:table-fixed">
    <caption className="sr-only">Call 2 training clips</caption>
    <thead className="sr-only md:not-sr-only md:table-header-group">
      <tr>{headings.map((heading, i) =>
        <th key={heading} scope="col" className={'sticky top-0 z-10 border-y bg-muted px-3 py-3 font-semibold text-foreground ' +
          ["w-[12%]", "w-[12%]", "w-[25%]", "w-[35%]", "w-[16%]"][i]}>{heading}</th>
      )}</tr>
    </thead>
    <tbody className="block md:table-row-group">
      {picks.map(p => {
        const open = selected === p.id;
        const query = new URLSearchParams();
        if (rep) query.set("rep", rep);
        query.set("clip", p.id);
        return <Fragment key={p.id}>
          <tr id={p.id} className={'grid scroll-mt-16 grid-cols-2 gap-x-3 gap-y-1 border-t px-2 py-3 align-top md:table-row md:[&>td]:border-t md:[&>td]:px-3 md:[&>td]:py-3 ' +
            (open ? "bg-accent" : "bg-card")}>
            <td className="font-semibold">{p.rep}</td>
            <td className="text-right text-muted-foreground md:text-left">{p.show}</td>
            <td className="col-span-2"><a href={'?' + query + '#' + p.id}
              aria-expanded={open} className="inline-flex min-h-11 items-center font-medium text-primary underline decoration-current/40 underline-offset-4 focus-visible:outline-2"
              onClick={event => {
                if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.button !== 0) return;
                event.preventDefault();
                setSelected(open ? undefined : p.id);
                const url = new URL(event.currentTarget.href);
                if (open) { url.searchParams.delete("clip"); url.hash = ""; }
                window.history.replaceState(window.history.state, "", url);
              }}>{p.topic}</a></td>
            <td className="col-span-2 leading-relaxed">{p.moment[0]}</td>
            <td className="col-span-2 mt-1 text-xs leading-relaxed text-muted-foreground tabular-nums md:mt-0">
              <time dateTime={p.date}>{p.date}</time>
              <div><strong className="text-sm text-foreground">{p.duration}</strong> · {p.range}</div>
            </td>
          </tr>
          {open && <tr className="block bg-accent md:table-row"><td colSpan={5} className="block px-3 pb-4 md:table-cell">
            <div className="grid gap-4 border-t border-border pt-3 lg:grid-cols-[3fr_2fr]">
              <video key={p.id} controls playsInline preload="metadata" className="aspect-video w-full rounded bg-black"
                aria-label={p.topic} src={'/api/training-clips/' + p.id} />
              {p.moment.length > 1 && <ul className="list-disc space-y-2 pl-5 leading-relaxed">{p.moment.slice(1).map((s,i) => <li key={i}>{s}</li>)}</ul>}
            </div>
          </td></tr>}
        </Fragment>;
      })}
    </tbody>
  </table>;
}
