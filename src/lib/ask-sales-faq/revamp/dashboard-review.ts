import "server-only";
import { callFaqWorker } from "./private-worker";
import { z } from "zod";
import { sanitizeV4SensitiveText } from "../v4/privacy";
import type { AskSalesFaqChatMessage } from "../types";

import type { AskSalesFaqRuntimeResult } from "../runtime";

const review = z.object({
  status: z.enum(["full", "partial", "clarify", "unknown"]),
  answer: z.string().trim().min(1),
  calls: z.array(z.object({
    model: z.enum(["6","5.6"]), latencyMs: z.number(), tier: z.string().nullish(),
    usage: z.object({ total_tokens:z.number(), completion_tokens:z.number(), prompt_tokens:z.number(),
      prompt_tokens_details:z.object({cached_tokens:z.number().optional()}).nullish() }),
  })),
});

export async function reviewDashboardAnswer(base: AskSalesFaqRuntimeResult, history: AskSalesFaqChatMessage[]) {
  const revamp = base.runtimeMetadata?.revamp;
  if (!revamp || (base.errorClass && !(base.errorClass === "revamp_invalid_output" && Array.isArray(revamp.candidateIds) && revamp.candidateIds.length))) return base;
  const started = Date.now();
  const checked = review.parse(await callFaqWorker({
    surface: "app",
    question: base.sanitizedQuestion,
    knowledgeVersion: base.runtimeMetadata?.knowledgeVersion,
    baseline: {answer: base.answer, errorClass: base.errorClass, runtimeMetadata: {revamp}},
    history: history.slice(-10).map(m => ({role:m.role,content:sanitizeV4SensitiveText(m.content,12000).text})),
  }, 330000));
  const result: AskSalesFaqRuntimeResult = {...base, answer:checked.answer, errorClass:null, model:"gpt-6-luna", provider:"openai",
    outcome:checked.status === "full" ? "answer_from_evidence" : "low_confidence_route", needsRoute:false,routeReason:null,source:null,
    structuredAnswer:{confidenceBasis:"unscored",confidenceScore:0,confidenceLabel:"Low",summary:checked.answer,sections:[],sourceMode:checked.status==="full"||checked.status==="partial"?"evidence":"conversation"},
    latencyMs:base.latencyMs+Date.now()-started,
    runtimeMetadata:{...base.runtimeMetadata, dashboardReview:{status:checked.status}, providerAttempts:[...(base.runtimeMetadata?.providerAttempts??[]),
      ...checked.calls.map(c=>({provider:"openai" as const,model:"gpt-"+c.model+"-luna",purpose:"dashboard_review",status:"success" as const,
        latencyMs:c.latencyMs,serviceTier:c.tier,completionTokens:c.usage.completion_tokens,totalTokens:c.usage.total_tokens,
        promptCacheHitTokens:c.usage.prompt_tokens_details?.cached_tokens??0,promptCacheMissTokens:c.usage.prompt_tokens-(c.usage.prompt_tokens_details?.cached_tokens??0)}))]}};
  return result;
}
