import "server-only";
import { getRevampKnowledge, REVAMP_KNOWLEDGE_VERSION } from "./knowledge";
import type { Evidence } from "./types";
import { callFaqWorker } from "./private-worker";

export async function privateDashboardKnowledge() {
  const overlay = await callFaqWorker({op:"overlay"}) as {baseVersion:string;version:string;reviewDate:string;records:Evidence[]};
  if (overlay.baseVersion !== REVAMP_KNOWLEDGE_VERSION || !/^[0-9a-f]{24}$/.test(overlay.version) || !Array.isArray(overlay.records)) {
    throw new Error("FAQ knowledge versions differ");
  }
  return {evidence:[...getRevampKnowledge(), ...overlay.records], knowledgeVersion:overlay.version, reviewDate:overlay.reviewDate};
}
