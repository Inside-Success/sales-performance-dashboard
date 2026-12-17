import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { GAME_SHOW_PACKAGE_VALUES, gameShowShowType, makeGameShowLetter } from "@/lib/green-light/game-show";
import { badRequest, logGreenLightEvent, requireGreenLightUser, runAfterResponse } from "@/lib/green-light/server";
import { traceGreenLight } from "@/lib/green-light/trace-store";

export const runtime = "nodejs";
export const maxDuration = 180;

// Game show letters (Standard and VIP) for the rep page: one letter at a time, no AI, no transcript.
// A separate n8n workflow copies the fixed master letter, fills in the name and saves it in the
// rep's folder. The existing green light letter workflow is not involved.
const GAME_SHOW_WEBHOOK_URL =
  process.env.GREEN_LIGHT_GAME_SHOW_WEBHOOK_URL ||
  "https://insidesuccess.app.n8n.cloud/webhook/green-light-game-show-letters";

const requestSchema = z.object({
  prospect_name: z.string().trim().min(2).max(120),
  package: z.enum(GAME_SHOW_PACKAGE_VALUES),
  // Made by the browser once per letter. Pressing the button again for the same letter sends the
  // same id, which is how a retry returns the first letter instead of making a second one.
  request_id: z.string().regex(/^[A-Za-z0-9_-]{8,48}$/),
});

export async function POST(request: NextRequest) {
  const user = await requireGreenLightUser();
  if (user instanceof NextResponse) return user;

  let input;
  try {
    input = requestSchema.parse(await request.json());
  } catch (error) {
    return badRequest(error);
  }

  // The id the workflow sees belongs to this rep: another account can never reuse it.
  const batchId = `rep-${createHash("sha256").update(`${user.email}|${input.request_id}`).digest("hex").slice(0, 40)}`;
  const showType = gameShowShowType(input.package);
  // No job_id in the trace row: the trace viewer keeps that for AI letters. The request id is in the details.
  const sent = {
    rep_email: user.email,
    rep_name: user.name,
    prospect_name: input.prospect_name,
    show_type: showType,
    input_type: "game_show",
    detail: { package: input.package, request: batchId },
  };

  const result = await makeGameShowLetter({
    url: GAME_SHOW_WEBHOOK_URL,
    repName: user.name,
    batchId,
    castName: input.prospect_name,
    pkg: input.package,
    deps: {
      fetchImpl: (url, init) => fetch(url, init),
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      now: () => Date.now(),
    },
  });

  if (!result.ok) {
    traceGreenLight({ ...sent, event: "save_failed", error: result.error, detail: { ...sent.detail, code: result.code } });
    const status = result.code === "invalid" ? 400 : result.code === "unknown" ? 504 : 502;
    return NextResponse.json({ ok: false, code: result.code, error: result.error, retry_after_seconds: result.retry_after_seconds }, { status });
  }

  traceGreenLight({ ...sent, event: "save", document_url: result.document_url, doc_title: result.doc_title, detail: { ...sent.detail, reused: result.reused } });
  runAfterResponse(() =>
    logGreenLightEvent({
      event: "save",
      rep_name: user.name,
      rep_email: user.email,
      prospect_name: input.prospect_name,
      show_type: showType,
      input_type: "game_show",
      job_id: batchId,
      doc_title: result.doc_title,
      document_url: result.document_url,
    }),
  );
  return NextResponse.json({
    ok: true,
    document_url: result.document_url,
    pdf_url: result.pdf_url,
    doc_title: result.doc_title,
    folder: result.folder,
  });
}
