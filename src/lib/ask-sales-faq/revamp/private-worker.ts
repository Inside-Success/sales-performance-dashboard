import "server-only";
import { createHmac } from "node:crypto";

export function dashboardReviewEnabled() {
  return Boolean(process.env.FAQ_WORKER_SECRET) && process.env.FAQ_DASHBOARD_REVIEW !== "off";
}

export async function callFaqWorker(payload: object, timeoutMs = 12000): Promise<unknown> {
  const secret = process.env.FAQ_WORKER_SECRET;
  if (!secret) throw new Error("FAQ worker unavailable");
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", secret)
    .update("faq-review-v1:" + timestamp + ":" + body).digest("hex");
  const response = await fetch("https://magic-mike-faq-review.vercel.app/api/review", {
    method: "POST", body, cache: "no-store", redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
    headers: { "content-type": "application/json", "x-faq-timestamp": timestamp, "x-faq-signature": signature },
  });
  if (!response.ok) throw new Error("FAQ worker unavailable");
  return response.json();
}
