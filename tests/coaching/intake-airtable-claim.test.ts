import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/internal/zoom-airtable-write-claim/route";

const query = vi.hoisted(() => vi.fn());
vi.mock("@neondatabase/serverless", () => ({ neon: () => query }));
vi.mock("@/lib/database-connection", () => ({ databaseUrl: () => "postgres://sandbox" }));

const account = "nTC8wAG7SsijjSRAP3IOng";
const pendingKey = `zoom-pending:${account}:occurrence`;
const base = { action: "reserve", account, occurrence: "occurrence", kind: "final",
  file: "vtt", owner: "1:Create:0", expectedDocumentId: "document-test-id" };
function request(body: Record<string, unknown> = base, secret = "test-token") {
  return new Request("https://example.invalid/", {
    method: "POST", headers: { Authorization: `Bearer ${secret}` }, body: JSON.stringify(body),
  });
}

describe("isolated intake write claim", () => {
  beforeEach(() => {
    query.mockReset();
    vi.stubEnv("INGEST_SECRET", "test-token");
    vi.stubEnv("AIRTABLE_API_KEY", "sandbox-token");
    vi.stubEnv("VERCEL_ENV", "");
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("blocks unauthorized requests before any provider call", async () => {
    expect((await POST(request(base, "no"))).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it("cannot authorize a final Airtable write without a document receipt identity", async () => {
    expect((await POST(request({...base, expectedDocumentId: undefined}))).status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it("releases an undispatched create if a pending row appeared after preflight", async () => {
    query.mockResolvedValueOnce([{ result: { status: "write" } }]).mockResolvedValueOnce([]);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      records: [{ id: "recA", fields: { "Automation Key": pendingKey, "Zoom Meeting UUID": "occurrence" } }],
    })));
    expect(await (await POST(request())).json()).toEqual({ status: "retry_preflight" });
    expect(query).toHaveBeenCalledTimes(2);
    expect(String(query.mock.calls[1][0])).toContain("DELETE FROM zoom_airtable_write_effects");
  });

  it("accepts the exact pending row for promotion, without an extra create", async () => {
    query.mockResolvedValueOnce([{ result: { status: "write" } }]);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      records: [{ id: "recA", fields: { "Automation Key": pendingKey, "Zoom Meeting UUID": "occurrence",
        "Processing Status": "Needs Review" } }],
    })));
    expect(await (await POST(request({ ...base, expectedRecordId: "recA" }))).json()).toEqual({ status: "write" });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("requires the exact document link before settling an uncertain final mutation", async () => {
    query.mockResolvedValueOnce([{ result: { status: "held", intentRecorded: true, expectedDocumentId: "document-test-id" } }]);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      records: [{ id: "recA", fields: { "Automation Key": "zoom:occurrence:vtt", "Zoom Meeting UUID": "occurrence",
        "Processing Status": "Processed", "Recording File ID": "vtt", "Transcript Google Doc ID": "document-test-id",
        "Meeting Transcript Link": "https://example.invalid/other" } }],
    })));
    expect(await (await POST(request())).json()).toEqual({ status: "held" });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("settles a lost confirmation against the original document even if the retry supplies a different one", async () => {
    query.mockResolvedValueOnce([{ result: { status: "held", intentRecorded: true,
      expectedRecordId: "recA", expectedDocumentId: "document-test-id" } }]).mockResolvedValueOnce([{ ok: true }]);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      records: [{ id: "recA", fields: { "Automation Key": "zoom:occurrence:vtt", "Zoom Meeting UUID": "occurrence",
        "Processing Status": "Processed", "Recording File ID": "vtt", "Transcript Google Doc ID": "document-test-id",
        "Meeting Transcript Link": "https://docs.google.com/document/d/document-test-id/edit" } }],
    })));
    expect(await (await POST(request({...base, expectedDocumentId: "retry-document-id"}))).json())
      .toEqual({status: "settled", recordId: "recA"});
    expect(String(query.mock.calls[1][0])).toContain("zoom_airtable_settle_verified");
  });

  it("blocks a different transcript on a historical row outside the ledger", async () => {
    query.mockResolvedValueOnce([{ result: { status: "write" } }]).mockResolvedValueOnce([]);
    const row = { id: "recA", fields: { "Automation Key": "zoom:occurrence:another", "Zoom Meeting UUID": "occurrence",
      "Processing Status": "Processed", "Recording File ID": "another", "Transcript Google Doc ID": "document-test-id",
      "Meeting Transcript Link": "https://docs.google.com/document/d/document-test-id/edit" } };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({records:[row]})));
    expect(await (await POST(request())).json()).toEqual({status: "superseded"});
  });

  it("holds ambiguous legacy source rows and paginated lookups", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({records:[{id:"recA",fields:{"Zoom Meeting UUID":"occurrence"}}]}))
      .mockResolvedValueOnce(Response.json({records:[],offset:"unseen-matches"}));
    vi.stubGlobal("fetch", fetch);
    query.mockResolvedValueOnce([{result:{status:"write"}}]).mockResolvedValueOnce([])
      .mockResolvedValueOnce([{result:{status:"write"}}]).mockResolvedValueOnce([]);
    expect(await (await POST(request())).json()).toEqual({status:"retry_preflight"});
    expect(await (await POST(request())).json()).toEqual({status:"retry_preflight"});
  });

  it("returns only a structured terminal exclusion to forward discovery", async () => {
    query.mockResolvedValueOnce([
      { automation_key: "zoom:kept:vtt", output: { is_sales_call: true } },
      { automation_key: "zoom:excluded:vtt", output: '{"is_sales_call":false,"decision_category":"training_or_roleplay"}' },
      { automation_key: "zoom:ambiguous:vtt", output: { is_sales_call: false } },
    ]);
    const result = await POST(request({ action:"discovery", account, candidates:[
      {occurrence:"kept",file:"vtt"},{occurrence:"excluded",file:"vtt"},{occurrence:"ambiguous",file:"vtt"},
    ] }));
    expect(await result.json()).toEqual({ excluded:["zoom:excluded:vtt"] });
  });

  it("keeps the preview route closed to the production database", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    expect((await POST(request())).status).toBe(503);
    expect(query).not.toHaveBeenCalled();
  });
});
