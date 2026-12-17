import { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The real game show route and the real trace SQL, run against an in-process Postgres. Only the
// sign-in, the n8n game show workflow (fetch) and Next's "after the response" hook are stand-ins.
const state = vi.hoisted(() => ({
  db: null as PGlite | null,
  auth: vi.fn(),
  pending: [] as Promise<unknown>[],
}));

vi.mock("@/auth", () => ({ auth: state.auth }));
vi.mock("@/lib/database-connection", () => ({ databaseUrl: () => "isolated-test-only" }));
vi.mock("@neondatabase/serverless", () => ({
  neon: () => (parts: TemplateStringsArray, ...values: unknown[]) => {
    const text = parts.reduce((sum, part, index) => sum + part + (index < values.length ? `$${index + 1}` : ""), "");
    return state.db!.query(text, values).then((result) => result.rows);
  },
}));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (task: () => unknown) => {
    state.pending.push(Promise.resolve().then(task));
  },
}));

import { NextRequest } from "next/server";
import { POST as gameShow } from "@/app/api/green-light/game-show/route";
import { GET as trace } from "@/app/api/green-light/trace/route";

const REP = { user: { email: "regular.rep@insidesuccess.com", name: "Regular Rep" } };
const OTHER_REP = { user: { email: "other.rep@insidesuccess.com", name: "Other Rep" } };
const ADMIN = { user: { email: "rudymawerllc@gmail.com", name: "Rudy" } };
const DOC = "https://docs.google.com/document/d/1AbCdEf_gh-123/edit";
const PDF = "https://docs.google.com/document/d/1AbCdEf_gh-123/export?format=pdf";
const GAME_SHOW_URL = "https://insidesuccess.app.n8n.cloud/webhook/green-light-game-show-letters";

const flush = async () => {
  await Promise.all(state.pending.splice(0));
};
const rows = async () => (await state.db!.query("select * from green_light_letter_trace order by id")).rows as Record<string, unknown>[];
const post = (body: unknown) => new NextRequest("https://example.com/api/green-light/game-show", { method: "POST", body: JSON.stringify(body) });
const REQUEST = { prospect_name: "  Jordan Example ", package: "vip", request_id: "gs-abc123-0011223344556677" };

function workflow(answer: { status?: number; body: unknown }) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url !== GAME_SHOW_URL) throw new Error(`unexpected request to ${url}`);
    return new Response(JSON.stringify(answer.body), { status: answer.status || 200, headers: { "content-type": "application/json" } });
  });
}
const sentTo = (calls: ReturnType<typeof workflow>, index = 0) => JSON.parse(String(calls.mock.calls[index][1]?.body)) as Record<string, unknown>;
const MADE = { body: { ok: true, action: "create", rows: [{ row_id: "r001", ok: true, status: "created", title: "Game Show VIP x Jordan Example", doc_url: DOC, pdf_url: PDF }] } };

beforeAll(async () => {
  state.db = await PGlite.create();
}, 30_000);
afterAll(async () => {
  await state.db?.close();
});
beforeEach(async () => {
  state.auth.mockResolvedValue(REP);
  delete process.env.GREEN_LIGHT_LOG_WEBHOOK_URL;
  await state.db!.exec("do $$ begin if to_regclass('green_light_letter_trace') is not null then truncate green_light_letter_trace restart identity; end if; end $$");
});
afterEach(async () => {
  await flush();
  vi.restoreAllMocks();
});

describe("game show letter route", () => {
  it("makes one letter in the signed-in rep's folder and keeps a trace row", async () => {
    const calls = workflow(MADE);
    const response = await gameShow(post(REQUEST));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, document_url: DOC, pdf_url: PDF, doc_title: "Game Show VIP x Jordan Example", folder: "Regular Rep" });

    // Only the game show workflow is called, once, and never the AI letter workflow.
    expect(calls).toHaveBeenCalledTimes(1);
    const sent = sentTo(calls);
    expect(sent).toMatchObject({
      action: "create",
      folder_group: "reps",
      mode: "single",
      editor_name: "Regular Rep",
      rows: [{ row_id: "r001", cast_name: "Jordan Example", package: "vip" }],
    });
    expect(String(sent.batch_id)).toMatch(/^rep-[0-9a-f]{40}$/);

    await flush();
    const [row] = await rows();
    expect(row).toMatchObject({
      event: "save",
      job_id: "",
      rep_email: "regular.rep@insidesuccess.com",
      rep_name: "Regular Rep",
      prospect_name: "Jordan Example",
      show_type: "gameshow_vip",
      input_type: "game_show",
      document_url: DOC,
      doc_title: "Game Show VIP x Jordan Example",
      letter_text: null,
    });
    expect(row.detail).toMatchObject({ package: "vip", request: sent.batch_id, reused: false });

    // The admin trace page lists it and opens it without a letter id.
    state.auth.mockResolvedValue(ADMIN);
    const list = await (await trace(new NextRequest("https://example.com/api/green-light/trace?prospect=jordan"))).text();
    expect(list).toContain("gameshow_vip");
    expect(list).toContain(`doc:  ${DOC}`);
    expect(list).toContain("/api/green-light/trace?id=1");
    const one = await (await trace(new NextRequest("https://example.com/api/green-light/trace?id=1"))).text();
    expect(one).toContain("Prospect: Jordan Example");
    expect(one).toContain("Show: gameshow_vip");
  });

  it("uses the same request for a repeat click, and a different one for another rep", async () => {
    const calls = workflow(MADE);
    await gameShow(post(REQUEST));
    await gameShow(post(REQUEST));
    state.auth.mockResolvedValue(OTHER_REP);
    await gameShow(post(REQUEST));
    const [first, again, other] = [sentTo(calls, 0), sentTo(calls, 1), sentTo(calls, 2)];
    expect(again.batch_id).toBe(first.batch_id);
    expect(other.batch_id).not.toBe(first.batch_id);
    expect(other.editor_name).toBe("Other Rep");
  });

  it("takes the folder from the sign-in, whatever the browser sends", async () => {
    const calls = workflow(MADE);
    await gameShow(post({ ...REQUEST, editor_name: "Someone Else", folder_group: "editors", mode: "batch", rep_name: "Someone Else" }));
    expect(sentTo(calls)).toMatchObject({ editor_name: "Regular Rep", folder_group: "reps", mode: "single" });
  });

  it("refuses a request that is signed out, incomplete or of an unknown type, without calling the workflow", async () => {
    const calls = workflow(MADE);
    for (const body of [{ ...REQUEST, package: "gold" }, { ...REQUEST, prospect_name: " " }, { ...REQUEST, request_id: "short" }, { ...REQUEST, request_id: "has spaces in it" }, { prospect_name: "Jordan Example" }]) {
      const response = await gameShow(post(body));
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ ok: false, code: "invalid" });
    }
    state.auth.mockResolvedValue(null);
    const signedOut = await gameShow(post(REQUEST));
    expect(signedOut.status).toBe(401);
    expect(calls).not.toHaveBeenCalled();
    await flush();
    expect(await rows().catch(() => [])).toHaveLength(0);
  });

  it("passes on why a name was refused and records it", async () => {
    const reason = "The name is too long to fit on one line of the letter.";
    workflow({ status: 400, body: { ok: false, error: "Some rows cannot be used.", row_errors: [{ row_id: "r001", position: 1, error: reason }] } });
    const response = await gameShow(post({ ...REQUEST, prospect_name: "W".repeat(40) }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ ok: false, code: "invalid", error: reason });
    await flush();
    const [row] = await rows();
    expect(row).toMatchObject({ event: "save_failed", show_type: "gameshow_vip", error: reason, document_url: null });
  });

  it("says the letters are switched off when the workflow is off", async () => {
    workflow({ status: 404, body: { code: 404, message: "The requested webhook is not registered." } });
    const response = await gameShow(post({ ...REQUEST, package: "standard" }));
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ ok: false, code: "off" });
    await flush();
    expect((await rows())[0]).toMatchObject({ event: "save_failed", show_type: "gameshow_standard" });
  });
});
