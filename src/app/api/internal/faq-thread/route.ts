import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { runSelectedAskSalesFaq, selectedAskSalesFaqRuntimeVersion } from "@/lib/ask-sales-faq/runtime-selector";
import { dashboardReviewEnabled } from "@/lib/ask-sales-faq/revamp/private-worker";
import { reviewDashboardAnswer } from "@/lib/ask-sales-faq/revamp/dashboard-review";
import { sanitizeV4SensitiveText } from "@/lib/ask-sales-faq/v4/privacy";

export const maxDuration = 450;
const message = z.string().trim().min(1).max(4000);
const schema = z.object({
  question: message,
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: message })).max(12),
});

export async function POST(request: Request) {
  const secret = process.env.FAQ_THREAD_SECRET;
  const timestamp = request.headers.get("x-faq-time") ?? "";
  const signature = request.headers.get("x-faq-signature") ?? "";
  if (!secret || !/^\d{10}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 60 ||
      !/^[a-f0-9]{64}$/.test(signature)) return new Response(null, { status: 403 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 65536) return new Response(null, { status: 413 });
  const expected = createHmac("sha256", secret).update("thread-v1:" + timestamp + ":" + raw).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, "hex"))) return new Response(null, { status: 403 });
  try {
    const input = schema.parse(JSON.parse(raw));
    if (!dashboardReviewEnabled() || selectedAskSalesFaqRuntimeVersion() !== "revamp") {
      return new Response(null, { status: 503 });
    }
    const history = input.history.map(m => ({...m, content: sanitizeV4SensitiveText(m.content, 4000).text}));
    const base = await runSelectedAskSalesFaq(sanitizeV4SensitiveText(input.question, 4000).text, history);
    const result = await reviewDashboardAnswer(base, history);
    if (result.errorClass || !result.runtimeMetadata?.dashboardReview) return new Response(null, { status: 503 });
    return Response.json({ answer: result.answer, knowledgeVersion: result.runtimeMetadata.knowledgeVersion },
      { headers: { "Cache-Control": "no-store" } });
  } catch {
    return new Response(null, { status: 503 });
  }
}
