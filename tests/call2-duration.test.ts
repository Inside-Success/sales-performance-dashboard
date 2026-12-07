import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), query: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/rep-scoring/access", () => ({
  requireRepScoringAdmin: mocks.auth,
}));
vi.mock("@neondatabase/serverless", () => ({ neon: () => mocks.query }));
import Page from "@/app/manager/quitter-clock/page";
import { calls } from "@/app/manager/quitter-clock/data";

const db = new PGlite();
const cue = { id: 2, at: 180, playback: 170, text: "I want to think it over." };
const sample = {
  signal: cue,
  outcome: "A follow-up was agreed.",
  total: 420,
  attendance: 403,
  cast: "Cast member",
  rep: "Rep A",
  show: "Sample",
  date: "2026-11-23T00:00:00Z",
  recording: "https://us06web.zoom.us/rec/play/example",
  recordingStart: 1000000,
};
beforeAll(async () => {
  await db.exec(readFileSync("migrations/20261124_call2_duration.sql", "utf8"));
  await db.exec(
    readFileSync("migrations/20261124_call2_duration_sources.sql", "utf8"),
  );
  await db.exec(
    readFileSync("migrations/20261124_call2_duration_replies.sql", "utf8"),
  );
  await db.exec(readFileSync("migrations/20261125_call2_shared_presence.sql", "utf8"));
  await db.exec(readFileSync("migrations/20261201_call2_exclusions.sql", "utf8"));
  await db.query(
    "insert into call2_duration_pilot values ($1,$2,now(),$3,$4,null,null)",
    ["sample", "digest", JSON.stringify(sample), JSON.stringify([cue])],
  );
  await db.exec('update call2_duration_pilot set shared_intervals = \'[[10,200],[225,375]]\'');
  await db.query("update call2_duration_pilot set rep_replies = $1", [
    JSON.stringify({ 2: "What would you like to think through?" }),
  ]);
});
beforeEach(() => {
  mocks.query.mockImplementation(
    async (parts: TemplateStringsArray, ...values: unknown[]) => {
      const statement = parts.reduce(
        (s, p, i) => s + (i ? "$" + i : "") + p,
        "",
      );
      return (await db.query(statement, values)).rows;
    },
  );
});
afterAll(() => db.close());
it("checks admin access before reading source links", async () => {
  mocks.auth.mockRejectedValueOnce(Error("forbidden"));
  const count = mocks.query.mock.calls.length;
  await expect(calls()).rejects.toThrow("forbidden");
  expect(mocks.query).toHaveBeenCalledTimes(count);
});
it("renders saved timing and source links without review or playback controls", async () => {
  mocks.auth.mockResolvedValue({ user: { email: "tester@example.com" } });
  await db.query("update call2_duration_pilot set transcript_doc_id = $1", [
    "sample-doc",
  ]);
  const html = renderToStaticMarkup(
    await Page({ searchParams: Promise.resolve({}) }),
  );
  for (const item of [
    "7:00",
    "2:50",
    cue.text,
    "Open transcript",
    "Rep’s next reply",
    "What would you like to think through?",
    "Call outcome",
    "1 measured call",
    "All-time median",
  ])
    expect(html).toContain(item);
  for (const removed of [
    "4:00",
    "Cast present",
    "Listen to exchange",
    "<audio",
    "Right moment",
    "Choose a different transcript line",
    "Watch Zoom recording",
    sample.recording,
  ])
    expect(html).not.toContain(removed);
  expect(html).not.toContain("<details");
  expect(html).toContain("https://docs.google.com/document/d/sample-doc/edit");
  expect(html.indexOf("Daily averages")).toBeLessThan(
    html.indexOf("Cast member"),
  );
});

it("shows only a verified recording and respects a saved no-pullback decision", async () => {
  await db.query(
    "update call2_duration_pilot set verified_recording_url = $1, transcript_doc_id = null, review = $2",
    [sample.recording, JSON.stringify({ signal: null })],
  );
  const html = renderToStaticMarkup(
    await Page({ searchParams: Promise.resolve({ rep: sample.rep }) }),
  );
  expect(html).toContain("Watch Zoom recording");
  expect(html).toContain(sample.recording);
  expect(html).toContain("0 measured calls");
  expect(html).not.toContain("Open transcript");
});

it("expands only the live reply and keeps the video out of both views", async () => {
  const live = "Yes, let me first show you the license video, okay? Because it explains what you can do and what you cannot do. " +
    "There are a few options and I will explain them after you watch. Then I will answer your questions. I'll play the video for you.";
  const narration = "Hello, welcome back. Congratulations on being selected.";
  await db.query("update call2_duration_pilot set review = null, rep_replies = $1", [
    JSON.stringify({ 2: live + " " + narration }),
  ]);
  const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
  expect(html).toContain("Show full reply");
  expect(html).toContain("Show less");
  expect(html).toContain("cannot do.”");
  expect(html).toContain("answer your questions.");
  expect(html).not.toContain(narration);
  expect(html).not.toMatch(/<details[^>]* open/);
  expect(html.indexOf("</details>")).toBeLessThan(html.indexOf("Call outcome"));
});

it("shows a rep median only at ten measured calls, including zero-second measurements", async () => {
  const insert = (n: number, rep: string, intervals: string | null, marked = true) =>
    db.query(`insert into call2_duration_pilot(occurrence,digest,started_at,summary,cast_cues,shared_intervals)
      values($1,'test',now(),$2,'[]',$3)`, [rep + n, JSON.stringify({ ...sample, rep, signal: marked ? cue : null }), intervals]);
  const rep = "Threshold rep";
  for (let i = 0; i < 9; i++) await insert(i, rep, "[[10,180]]");
  await insert(10, rep, null);
  await insert(11, rep, "[[10,180]]", false);
  const render = () => Page({ searchParams: Promise.resolve({ rep }) }).then(renderToStaticMarkup);
  const nine = await render();
  expect(nine).toContain("Building sample");
  expect(nine).toContain("9 measured calls");
  await insert(9, rep, "[[10,180]]");
  const ten = await render();
  expect(ten).not.toContain("Building sample");
  expect(ten).toContain("10 measured calls");
  expect((await calls(rep)).median).toBe(0);
  expect((await calls(rep, 2)).total).toBe(12);
  expect((await calls(rep, 2)).rows).toHaveLength(0);
  await db.query("update call2_duration_pilot set exclusion_reason='Verified later call' where occurrence=$1", [rep + 9]);
  expect((await calls(rep)).measured).toBe(9);
  expect(await render()).toContain("Building sample");
});

it("attributes a shared-device objection to the guest side", async () => {
  mocks.query.mockResolvedValueOnce([{ daily: [], rows: [{ occurrence: "shared", summary: { ...sample, guestChannel: true },
    shared_intervals: [[0, 420]], review: null }], reps: [sample.rep], total: 1, measured: 1, median: 240 }]);
  const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
  expect(html).toContain("First clear objection from the guest side");
  expect(html).not.toContain("Cast member’s first clear objection");
  expect(html).toContain("4:00");
});
it("buckets a call just before Miami midnight by its local day", async () => {
  const rep = "Midnight";
  await db.query(`insert into call2_duration_pilot (occurrence,digest,started_at,summary,cast_cues,shared_intervals)
    values ('midnight','test',(((now() at time zone 'America/New_York')::date - 6)::timestamp
      - interval '1 minute') at time zone 'America/New_York', $1, '[]','[[0,240]]')`,
    [JSON.stringify({ ...sample, rep })]);
  for (const range of [7, 30, 90]) {
    const { daily, measured } = await calls(rep, 1, range);
    expect(measured).toBe(1);
    expect(daily).toHaveLength(range);
    expect(daily.filter(d => d.count)).toHaveLength(range === 7 ? 0 : 1);
    if (range > 7) expect(daily[range - 8]).toMatchObject({ seconds: 60, count: 1 });
  }
});
