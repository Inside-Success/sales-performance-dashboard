// Game show letters on the rep page (Standard and VIP).
//
// These letters are a fixed template: no AI, no transcript, no review step. A separate n8n workflow
// ("Green Light - Game Show Letters") copies a private master Google Doc, fills in the name, and
// saves the copy in the rep's folder. The rep page makes one letter at a time; batches are only on
// the editors' dashboard.
//
// The workflow tags every letter with the request it came from, so asking again for the same
// request returns the letter that already exists. The one thing that must never happen is two
// requests for the same letter running at the same moment. So when an answer is lost, this code
// does not simply ask again: it asks the workflow whether the letter exists ("verify", read only).

export const GAME_SHOW_PACKAGES = [
  { value: "standard", label: "Standard" },
  { value: "vip", label: "VIP" },
] as const;

export type GameShowPackage = (typeof GAME_SHOW_PACKAGES)[number]["value"];
export const GAME_SHOW_PACKAGE_VALUES = GAME_SHOW_PACKAGES.map((item) => item.value) as [GameShowPackage, ...GameShowPackage[]];

/** `show_type` used in the trace log and the activity log, so game show rows are easy to tell apart. */
export function gameShowShowType(pkg: GameShowPackage) {
  return `gameshow_${pkg}`;
}

export function gameShowLabel(showType: string) {
  if (showType === "gameshow_vip") return "Game Show (VIP)";
  if (showType === "gameshow_standard") return "Game Show (Standard)";
  return "";
}

export type GameShowResult =
  | { ok: true; document_url: string; pdf_url: string; doc_title: string; folder: string; reused: boolean }
  | {
      ok: false;
      // invalid: the name or type was refused, nothing was made. failed: the workflow answered and no letter was made.
      // off: the workflow is switched off. unknown: no answer, so a letter may still appear; ask again later.
      code: "invalid" | "failed" | "off" | "unknown";
      error: string;
      retry_after_seconds?: number;
    };

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; cache: "no-store"; signal: AbortSignal }) => Promise<{ status: number; text: () => Promise<string> }>;

export type GameShowDeps = {
  fetchImpl: FetchLike;
  wait: (ms: number) => Promise<unknown>;
  now: () => number;
};

// The route may run for 180 seconds and the workflow stops itself after 180 seconds. A create that
// has not answered after CREATE_TIMEOUT_MS is treated as lost; from then on only read-only checks
// are made, for as long as one more check still fits inside ROUTE_BUDGET_MS.
export const CREATE_TIMEOUT_MS = 100 * 1000;
export const VERIFY_TIMEOUT_MS = 20 * 1000;
export const POLL_EVERY_MS = 8 * 1000;
export const WAIT_AFTER_BUSY_MS = 15 * 1000;
export const ROUTE_BUDGET_MS = 165 * 1000; // the route itself is cut off at 180 seconds
export const MIN_CREATE_WINDOW_MS = 60 * 1000; // a second try is only started with this much time left
export const WORKFLOW_CAN_RUN_MS = 190 * 1000;
export const MAX_CREATE_CALLS = 3;

type Answer =
  | { kind: "reply"; status: number; payload: Record<string, unknown> }
  | { kind: "refused"; status: number }
  | { kind: "ended" }
  | { kind: "lost" };

async function post(url: string, body: unknown, timeoutMs: number, deps: GameShowDeps): Promise<Answer> {
  try {
    const response = await deps.fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let payload: unknown = null;
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
    const isObject = Boolean(payload) && typeof payload === "object" && !Array.isArray(payload);
    if (isObject && typeof (payload as Record<string, unknown>).ok === "boolean") {
      return { kind: "reply", status: response.status, payload: payload as Record<string, unknown> };
    }
    // n8n itself turned the request down before the workflow ran (for example the workflow is off).
    if (isObject && [400, 404, 405, 413, 422].includes(response.status)) return { kind: "refused", status: response.status };
    // The workflow started and crashed: it is no longer running.
    if (isObject && response.status === 500) return { kind: "ended" };
    return { kind: "lost" };
  } catch {
    return { kind: "lost" };
  }
}

type Row = Record<string, unknown>;
const firstRow = (payload: Record<string, unknown>): Row | null => {
  const rows = payload.rows;
  return Array.isArray(rows) && rows[0] && typeof rows[0] === "object" ? (rows[0] as Row) : null;
};
const text = (value: unknown) => (typeof value === "string" ? value : "");

/**
 * Makes one game show letter in the rep's folder, or returns the letter that this request already made.
 * `batchId` identifies the request: the same id with the same name and type never makes a second letter.
 */
export async function makeGameShowLetter(input: {
  url: string;
  repName: string;
  batchId: string;
  castName: string;
  pkg: GameShowPackage;
  deps: GameShowDeps;
}): Promise<GameShowResult> {
  const { url, repName, batchId, castName, pkg, deps } = input;
  const base = {
    folder_group: "reps",
    mode: "single",
    // The rep's folder comes from the signed-in Google account, never from the browser.
    editor_name: repName,
    batch_id: batchId,
    rows: [{ row_id: "r001", cast_name: castName, package: pkg }],
  };
  const begun = deps.now();
  const elapsed = () => deps.now() - begun;
  let lastCreateAt = begun;
  const made = (row: Row, reused: boolean): GameShowResult => ({
    ok: true,
    document_url: text(row.doc_url),
    pdf_url: text(row.pdf_url),
    doc_title: text(row.found_title) || text(row.title) || "Game show letter",
    folder: repName,
    reused,
  });
  const unknown = (): GameShowResult => ({
    ok: false,
    code: "unknown",
    error: "The letter service did not answer in time. Your letter may still be created. Wait a minute, then press Create letter again: it will not be made twice.",
    retry_after_seconds: Math.max(5, Math.ceil((WORKFLOW_CAN_RUN_MS - (deps.now() - lastCreateAt)) / 1000)),
  });

  let lastError = "";
  for (let call = 1; call <= MAX_CREATE_CALLS; call += 1) {
    lastCreateAt = deps.now();
    const timeoutMs = Math.max(1000, Math.min(CREATE_TIMEOUT_MS, ROUTE_BUDGET_MS - elapsed()));
    const answer = await post(url, { ...base, action: "create", batch_started_at: new Date(begun).toISOString() }, timeoutMs, deps);

    if (answer.kind === "lost") {
      // The create may still be running. Only look, never ask again, until we run out of time.
      while (elapsed() + POLL_EVERY_MS + VERIFY_TIMEOUT_MS <= ROUTE_BUDGET_MS) {
        await deps.wait(POLL_EVERY_MS);
        const check = await post(url, { ...base, action: "verify" }, VERIFY_TIMEOUT_MS, deps);
        if (check.kind !== "reply" || check.payload.ok !== true) continue;
        const row = firstRow(check.payload);
        if (row && text(row.doc_url) && ["ok", "duplicate", "wrong_title"].includes(text(row.status))) return made(row, true);
      }
      return unknown();
    }

    if (answer.kind === "refused") {
      return answer.status === 404
        ? { ok: false, code: "off", error: "Game show letters are switched off right now. No letter was made. Please let Syed know." }
        : { ok: false, code: "failed", error: "The letter service refused the request. No letter was made. Please let Syed know." };
    }

    if (answer.kind === "reply") {
      const payload = answer.payload;
      if (payload.ok === true) {
        const row = firstRow(payload);
        if (row && row.ok === true && text(row.doc_url)) return made(row, text(row.status) === "already_made");
        lastError = text(row?.error) || "The letter was not made.";
        if (row && row.retry === false) return { ok: false, code: "failed", error: lastError };
      } else if (payload.retry_safe === true) {
        lastError = text(payload.error) || "Google Drive did not answer.";
      } else {
        const rowErrors = Array.isArray(payload.row_errors) ? (payload.row_errors as Row[]) : [];
        const reason = text(rowErrors[0]?.error) || text(payload.error) || "The request was not valid.";
        return { ok: false, code: answer.status === 400 ? "invalid" : "failed", error: reason };
      }
    } else {
      lastError = "The letter service stopped before it finished.";
    }

    // The run is over (it answered, or it crashed), so asking again is safe; anything it finished is returned as already made.
    if (call < MAX_CREATE_CALLS && elapsed() + WAIT_AFTER_BUSY_MS + MIN_CREATE_WINDOW_MS <= ROUTE_BUDGET_MS) {
      await deps.wait(WAIT_AFTER_BUSY_MS);
      continue;
    }
    break;
  }
  return { ok: false, code: "failed", error: `${lastError} Try again in a moment: a letter is never made twice.`.trim() };
}
