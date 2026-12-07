import { afterEach, expect, it, vi } from "vitest";
import { callFaqWorker, dashboardReviewEnabled } from "@/lib/ask-sales-faq/revamp/private-worker";
import { createHmac } from "node:crypto";

afterEach(() => {vi.unstubAllEnvs(); vi.unstubAllGlobals();});
it("sends a timestamped signature to the fixed worker and keeps the secret server-side", async () => {
  vi.stubEnv("FAQ_WORKER_SECRET","unit-only");
  const send = vi.fn<(url:string, request:RequestInit) => Promise<Response>>().mockResolvedValue(Response.json({ok:true}));
  vi.stubGlobal("fetch",send);
  await callFaqWorker({op:"source",id:"example"});
  const [url,request] = send.mock.calls[0];
  expect(url).toBe("https://magic-mike-faq-review.vercel.app/api/review");
  const headers = new Headers(request.headers);
  expect(headers.get("x-faq-signature")).toBe(createHmac("sha256","unit-only")
    .update("faq-review-v1:"+headers.get("x-faq-timestamp")+":"+request.body).digest("hex"));
  expect(request.redirect).toBe("error");
  expect(JSON.stringify(request)).not.toContain("unit-only");
});
it("supports an explicit rollback", () => {
  vi.stubEnv("FAQ_WORKER_SECRET","unit-only"); vi.stubEnv("FAQ_DASHBOARD_REVIEW","off");
  expect(dashboardReviewEnabled()).toBe(false);
});
