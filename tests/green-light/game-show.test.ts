import { describe, expect, it } from "vitest";
import {
  CREATE_TIMEOUT_MS,
  type GameShowDeps,
  gameShowLabel,
  gameShowShowType,
  makeGameShowLetter,
  ROUTE_BUDGET_MS,
  WORKFLOW_CAN_RUN_MS,
} from "@/lib/green-light/game-show";

// A stand-in for the n8n game show workflow, with a clock that only moves when the code waits or a
// request takes time. Each step says what the workflow does with the next request of that kind.
type Step = { after?: number; status?: number; body?: unknown; raw?: string; lost?: boolean };
type Call = { at: number; action: string; body: Record<string, unknown>; timeoutMs: number };

const DOC = "https://docs.google.com/document/d/1AbCdEf_gh-123/edit";
const PDF = "https://docs.google.com/document/d/1AbCdEf_gh-123/export?format=pdf";
const madeRow = (status = "created") => ({ row_id: "r001", ok: true, status, title: "Game Show VIP x Jordan Example", doc_url: DOC, pdf_url: PDF });
const created = (status = "created") => ({ status: 200, body: { ok: true, action: "create", rows: [madeRow(status)] } });
const verify = (status: string) => ({
  status: 200,
  body: { ok: true, action: "verify", rows: [{ row_id: "r001", status, title: "Game Show VIP x Jordan Example", found_title: status === "missing" ? "" : "Game Show VIP x Jordan Example", doc_url: status === "ok" ? DOC : "", pdf_url: status === "ok" ? PDF : "" }] },
});

function workflow(plan: { create: Step[]; verify?: Step[] }) {
  let clock = 1_800_000_000_000;
  const begun = clock;
  const calls: Call[] = [];
  const queues = { create: [...plan.create], verify: [...(plan.verify || [])] };
  const deps: GameShowDeps = {
    now: () => clock,
    wait: async (ms) => {
      clock += ms;
    },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body) as Record<string, unknown>;
      const action = String(body.action) as "create" | "verify";
      // AbortSignal.timeout(ms) carries no readable number, so the test reads the time the code asked for from the call order.
      const step: Step = queues[action].shift() || (action === "verify" ? verify("missing") : { lost: true });
      const timeoutMs = action === "create" ? Math.max(1000, Math.min(CREATE_TIMEOUT_MS, ROUTE_BUDGET_MS - (clock - begun))) : 20_000;
      calls.push({ at: clock - begun, action, body, timeoutMs });
      if (step.lost) {
        clock += step.after ?? timeoutMs;
        throw new Error("timeout");
      }
      clock += step.after ?? 1000;
      return { status: step.status ?? 200, text: async () => step.raw ?? JSON.stringify(step.body) };
    },
  };
  const run = () => makeGameShowLetter({ url: "https://n8n.test/webhook/game-show", repName: "Jordan Rep", batchId: "rep-abc12345", castName: "Jordan Example", pkg: "vip", deps });
  return { run, calls, elapsed: () => clock - begun };
}

const creates = (calls: Call[]) => calls.filter((call) => call.action === "create");

describe("game show letter on the rep page", () => {
  it("names the letter types for the logs", () => {
    expect(gameShowShowType("vip")).toBe("gameshow_vip");
    expect(gameShowShowType("standard")).toBe("gameshow_standard");
    expect(gameShowLabel("gameshow_vip")).toBe("Game Show (VIP)");
    expect(gameShowLabel("gameshow_standard")).toBe("Game Show (Standard)");
    expect(gameShowLabel("mansion")).toBe("");
  });

  it("asks for one letter in the rep's own folder and returns its links", async () => {
    const sim = workflow({ create: [created()] });
    const result = await sim.run();
    expect(result).toEqual({ ok: true, document_url: DOC, pdf_url: PDF, doc_title: "Game Show VIP x Jordan Example", folder: "Jordan Rep", reused: false });
    expect(sim.calls).toHaveLength(1);
    expect(sim.calls[0].body).toMatchObject({
      action: "create",
      folder_group: "reps",
      mode: "single",
      editor_name: "Jordan Rep",
      batch_id: "rep-abc12345",
      rows: [{ row_id: "r001", cast_name: "Jordan Example", package: "vip" }],
    });
  });

  it("returns the first letter when the same request is sent again", async () => {
    const sim = workflow({ create: [created("already_made")] });
    const result = await sim.run();
    expect(result).toMatchObject({ ok: true, document_url: DOC, reused: true });
  });

  it("passes on the reason when the name is refused, and makes nothing", async () => {
    const reason = "The name is too long to fit on one line of the letter.";
    const sim = workflow({ create: [{ status: 400, body: { ok: false, error: "Some rows cannot be used.", row_errors: [{ row_id: "r001", position: 1, error: reason }] } }] });
    expect(await sim.run()).toEqual({ ok: false, code: "invalid", error: reason });
    expect(sim.calls).toHaveLength(1);
  });

  it("says so when the workflow is switched off", async () => {
    const sim = workflow({ create: [{ status: 404, body: { code: 404, message: "The requested webhook is not registered." } }] });
    const result = await sim.run();
    expect(result).toMatchObject({ ok: false, code: "off" });
    expect(sim.calls).toHaveLength(1);
  });

  it("tries again by itself when Google was busy, and never starts a second request before the first has answered", async () => {
    const busy = { status: 200, body: { ok: true, rows: [{ row_id: "r001", ok: false, status: "failed", error: "Google was busy.", retry: true }] } };
    const sim = workflow({ create: [{ ...busy, after: 30_000 }, created()] });
    const result = await sim.run();
    expect(result).toMatchObject({ ok: true, document_url: DOC });
    const made = creates(sim.calls);
    expect(made).toHaveLength(2);
    // The second request starts only after the first one answered (30 s) plus the pause.
    expect(made[1].at).toBeGreaterThanOrEqual(30_000 + 15_000);
    expect(made[1].body.batch_id).toBe(made[0].body.batch_id);
  });

  it("tries again after the workflow could not reach the folder or crashed", async () => {
    const sim = workflow({
      create: [{ status: 500, body: { ok: false, error: "Google Drive did not answer.", retry_safe: true } }, { status: 500, body: { message: "Error in workflow" } }, created()],
    });
    expect(await sim.run()).toMatchObject({ ok: true, document_url: DOC });
    expect(creates(sim.calls)).toHaveLength(3);
  });

  it("does not try again when the letter can never be made", async () => {
    const sim = workflow({ create: [{ status: 200, body: { ok: true, rows: [{ row_id: "r001", ok: false, status: "failed", error: "The master letter has no name placeholder.", retry: false }] } }] });
    expect(await sim.run()).toEqual({ ok: false, code: "failed", error: "The master letter has no name placeholder." });
    expect(sim.calls).toHaveLength(1);
  });

  it("gives up after three tries and says a letter is never made twice", async () => {
    const busy = { status: 200, body: { ok: true, rows: [{ row_id: "r001", ok: false, status: "failed", error: "Google was busy.", retry: true }] } };
    const sim = workflow({ create: [busy, busy, busy, created()] });
    const result = await sim.run();
    expect(result).toMatchObject({ ok: false, code: "failed" });
    expect(result.ok === false && result.error).toContain("Google was busy.");
    expect(creates(sim.calls)).toHaveLength(3);
  });

  it("after a lost answer it only looks for the letter, and returns it once it exists", async () => {
    const sim = workflow({ create: [{ lost: true }], verify: [verify("missing"), verify("incomplete"), verify("ok")] });
    const result = await sim.run();
    expect(result).toMatchObject({ ok: true, document_url: DOC, pdf_url: PDF, reused: true });
    expect(creates(sim.calls)).toHaveLength(1);
    expect(sim.calls.filter((call) => call.action === "verify")).toHaveLength(3);
    for (const call of sim.calls.filter((item) => item.action === "verify")) {
      expect(call.body).toMatchObject({ action: "verify", folder_group: "reps", mode: "single", editor_name: "Jordan Rep", batch_id: "rep-abc12345" });
    }
  });

  it("after a lost answer and no letter, it never sends the request again and says when asking again is safe", async () => {
    const sim = workflow({ create: [{ lost: true }] });
    const result = await sim.run();
    expect(result).toMatchObject({ ok: false, code: "unknown" });
    expect(creates(sim.calls)).toHaveLength(1);
    // The whole thing ends inside the time the server route is allowed to run.
    expect(sim.elapsed()).toBeLessThanOrEqual(ROUTE_BUDGET_MS);
    // By the time the page lets the rep press again, the first request can no longer be running.
    const retryAt = sim.elapsed() + (result.ok === false ? result.retry_after_seconds || 0 : 0) * 1000;
    expect(retryAt).toBeGreaterThanOrEqual(WORKFLOW_CAN_RUN_MS);
  });

  it("a connection that drops at once is treated the same way: look, do not ask twice", async () => {
    const sim = workflow({ create: [{ lost: true, after: 200 }], verify: [verify("missing"), verify("ok")] });
    expect(await sim.run()).toMatchObject({ ok: true, reused: true });
    expect(creates(sim.calls)).toHaveLength(1);
  });

  it("an answer that is not from the workflow (a gateway page) counts as lost, not as a failure", async () => {
    const sim = workflow({ create: [{ status: 502, raw: "<html>Bad gateway</html>" }], verify: [verify("ok")] });
    expect(await sim.run()).toMatchObject({ ok: true, reused: true });
    expect(creates(sim.calls)).toHaveLength(1);
  });

  it("a lost answer on a second try still leaves enough waiting time before a third", async () => {
    const busy = { status: 200, body: { ok: true, rows: [{ row_id: "r001", ok: false, status: "failed", error: "Google was busy.", retry: true }] } };
    const sim = workflow({ create: [{ ...busy, after: 40_000 }, { lost: true }] });
    const result = await sim.run();
    expect(result).toMatchObject({ ok: false, code: "unknown" });
    const made = creates(sim.calls);
    expect(made).toHaveLength(2);
    expect(sim.elapsed()).toBeLessThanOrEqual(ROUTE_BUDGET_MS + 1000);
    const retryAt = sim.elapsed() + (result.ok === false ? result.retry_after_seconds || 0 : 0) * 1000;
    expect(retryAt - made[1].at).toBeGreaterThanOrEqual(WORKFLOW_CAN_RUN_MS);
  });
});
