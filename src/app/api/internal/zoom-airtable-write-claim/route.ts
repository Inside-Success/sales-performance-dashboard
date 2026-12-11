import { timingSafeEqual } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { z } from "zod";
import { hasProcessedTranscript, inspectOccurrence, legacyZoomAccount, occurrenceKeys, primaryZoomAccount } from "@/lib/zoom-intake-occurrence";
import { databaseUrl } from "@/lib/database-connection";

const source = {
  account: z.string().min(1).max(128),
  occurrence: z.string().min(1).max(128),
  kind: z.enum(["pending", "final", "ignored"]),
  file: z.string().min(1).max(128).optional(),
  owner: z.string().regex(/^\d+:[A-Za-z0-9_-]{1,80}:\d+$/),
};
const candidate = z.object({
  occurrence: z.string().min(1).max(128).regex(/^[^:]+$/),
  file: z.string().min(1).max(128).regex(/^[^:]+$/),
});
const terminalCategories = new Set(["internal_team_meeting", "training_or_roleplay", "admin_or_ops", "not_sales"]);
const requestSchema = z.discriminatedUnion("action", [
  z.object({action:z.literal("discovery"),account:source.account,candidates:z.array(candidate).max(100)}),
  z.object({
    ...source, action: z.literal("reserve"),
    expectedRecordId: z.string().regex(/^rec[A-Za-z0-9]+$/).optional(),
    expectedDocumentId: z.string().regex(/^[\w-]{15,200}$/).optional(),
  }),
  z.object({
    ...source, action: z.literal("reconcile"),
    expectedRecordId: z.string().regex(/^rec[A-Za-z0-9]+$/).optional(),
    expectedDocumentId: z.string().regex(/^[\w-]{15,200}$/).optional(),
  }),
  z.object({ ...source, action: z.literal("settle"), recordId: z.string().regex(/^rec[A-Za-z0-9]+$/) }),
]);

type LookupInput = Extract<z.infer<typeof requestSchema>, { action: "reconcile" | "reserve" }>;
type AirtableRecord = { id: string; fields: Record<string, unknown> };

function keys(x: LookupInput) {
  const prefixes = occurrenceKeys(x);
  const pending = prefixes.pending;
  const final = prefixes.final + x.file;
  return { pending, final, exact: x.kind === "final" ? final : pending };
}

async function readAirtableRows(formula: string): Promise<AirtableRecord[] | undefined> {
  const token = process.env.AIRTABLE_API_KEY || process.env.AIRTABLE_ACCESS_TOKEN || process.env.AIRTABLE_TOKEN;
  if (!token) return undefined;
  const query = new URLSearchParams({ pageSize: "75", filterByFormula: formula });
  const response = await fetch(`https://api.airtable.com/v0/appNIvRt5uouRrcZ6/tblD1VHKC49agh9QZ?${query}`, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000), cache: "no-store",
  });
  if (!response.ok) return undefined;
  const { records, offset } = await response.json();
  return Array.isArray(records) && !offset ? records : undefined;
}

async function verifyCurrentTarget(x: LookupInput) {
  const {pending, final} = keys(x);
  const result = inspectOccurrence(x, await readAirtableRows(`{Zoom Meeting UUID} = ${JSON.stringify(x.occurrence)}`));
  if (result.status !== "ok") return "retry_preflight";
  const current = result.row;
  if (!current) return x.expectedRecordId ? "retry_preflight" : "write";
  const storedKey = current.fields["Automation Key"];
  if (storedKey !== pending && hasProcessedTranscript(current.fields)) {
    if (x.expectedRecordId && x.expectedRecordId !== current.id) return "retry_preflight";
    return storedKey === final && current.fields["Transcript Google Doc ID"] !== x.expectedDocumentId
      ? "retry_preflight" : "superseded";
  }
  if (current.id !== x.expectedRecordId) return "retry_preflight";
  if (storedKey === pending) {
    return !current.fields["Recording File ID"] && !current.fields["Meeting Transcript Link"] &&
      current.fields["Processing Status"] === "Needs Review" ? "write" : "retry_preflight";
  }
  return x.kind === "final" && storedKey === final && current.fields["Recording File ID"] === x.file &&
    (!current.fields["Transcript Google Doc ID"] || current.fields["Transcript Google Doc ID"] === x.expectedDocumentId)
    ? "write" : "retry_preflight";
}

async function findConfirmedRecord(x: LookupInput) {
  if (x.kind === "final" && !x.expectedDocumentId) return null;
  const { exact } = keys(x);
  const result = inspectOccurrence(x, await readAirtableRows(`{Zoom Meeting UUID} = ${JSON.stringify(x.occurrence)}`));
  if (result.status !== "ok" || !result.row) return null;
  const { id, fields } = result.row;
  if (!/^rec[A-Za-z0-9]+$/.test(id) || (x.expectedRecordId && x.expectedRecordId !== id) ||
      fields?.["Automation Key"] !== exact || fields["Zoom Meeting UUID"] !== x.occurrence) return null;
  if (x.kind === "final") {
    return fields["Processing Status"] === "Processed" && fields["Recording File ID"] === x.file &&
      fields["Transcript Google Doc ID"] === x.expectedDocumentId &&
      fields["Meeting Transcript Link"] === `https://docs.google.com/document/d/${x.expectedDocumentId}/edit` ? id : null;
  }
  if (fields["Processing Status"] !== "Needs Review" || fields["Recording File ID"] || fields["Meeting Transcript Link"]) return null;
  const message = String(fields["Error Message"] ?? "");
  return (x.kind === "ignored" ? message.startsWith("Not processed: ignored/rejected by AI") :
    message.startsWith("Waiting for Zoom transcript")) ? id : null;
}

function isTerminalExclusion(raw: unknown) {
  let parsed = raw;
  if (typeof parsed === "string") {
    try { parsed = JSON.parse(parsed); } catch { return false; }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const output = parsed as Record<string, unknown>;
  return output.is_sales_call === false && typeof output.decision_category === "string" &&
    terminalCategories.has(output.decision_category);
}

export async function POST(request: Request) {
  const secret = Buffer.from(process.env.INGEST_SECRET || "");
  const supplied = Buffer.from(request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "");
  if (!secret.length || secret.length !== supplied.length || !timingSafeEqual(secret, supplied)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = requestSchema.safeParse(await request.json().catch(() => null));
  if (!result.success || (result.data.action !== "discovery" &&
      ((result.data.kind === "final") !== Boolean(result.data.file) ||
       (result.data.action === "reserve" && result.data.kind === "final" && !result.data.expectedDocumentId)))) {
    return Response.json({ error: "Invalid Airtable effect identity" }, { status: 400 });
  }
  const x = result.data;
  if (![primaryZoomAccount, legacyZoomAccount].includes(x.account)) {
    return Response.json({ error: "Unrecognized Zoom workspace" }, { status: 400 });
  }
  const url = process.env.VERCEL_ENV === "preview" ? undefined : databaseUrl();
  if (!url) return Response.json({ error: "Claim store unavailable" }, { status: 503 });

  const sql = neon(url);
  if (x.action === "discovery") {
    const requested = [...new Set(x.candidates.map(c => x.account === primaryZoomAccount
      ? `zoom:${c.occurrence}:${c.file}` : `zoom:${x.account}:${c.occurrence}:${c.file}`))];
    if (!requested.length) return Response.json({ excluded: [] });
    const stored = await sql`SELECT DISTINCT ON (automation_key) automation_key, output
      FROM zoom_intake_classifications
      WHERE automation_key = ANY(${requested}::text[]) AND output IS NOT NULL
      ORDER BY automation_key, lease_until DESC, owner_execution DESC`;
    const excluded = stored.filter(row => isTerminalExclusion(row.output)).map(row => row.automation_key);
    return Response.json({ excluded });
  }
  const key = JSON.stringify([x.kind, x.file ?? null]);
  if (x.action === "reserve" || x.action === "reconcile") {
    const intent = x.action === "reserve"
      ? (await sql`SELECT zoom_airtable_reserve(${x.account}, ${x.occurrence}, ${key}, ${x.owner},
          ${x.expectedRecordId ?? null}, ${x.expectedDocumentId ?? null}) AS result`)[0]?.result
      : (await sql`SELECT 'held' AS status, expected_record_id AS "expectedRecordId",
          expected_document_id AS "expectedDocumentId",
          expected_document_id IS NOT NULL OR effect_key::jsonb ->> 0 <> 'final' AS "intentRecorded"
          FROM zoom_airtable_write_effects WHERE account_id = ${x.account} AND occurrence_id = ${x.occurrence}
          AND effect_key = ${key} AND completed_at IS NULL`)[0];
    if (!intent) return Response.json({ status: "held" });
    if (intent.status === "write") {
      const status = await verifyCurrentTarget(x).catch(() => "retry_preflight");
      if (status === "write") return Response.json(intent);
      // No writer received permission. A retry must perform another preflight.
      await sql`DELETE FROM zoom_airtable_write_effects WHERE account_id = ${x.account}
        AND occurrence_id = ${x.occurrence} AND effect_key = ${key} AND owner = ${x.owner}
        AND completed_at IS NULL`;
      return Response.json({ status });
    }
    if (intent.status !== "held") return Response.json(intent);
    // An uncertain write is matched to the stored original intent. There is no
    // retry permission when the response is absent or the row has drifted.
    if (!intent.intentRecorded) return Response.json({ status: "held" });
    const recordId = await findConfirmedRecord({ ...x, expectedRecordId: intent.expectedRecordId ?? undefined,
      expectedDocumentId: intent.expectedDocumentId ?? undefined }).catch(() => null);
    if (!recordId) return Response.json({ status: "held" });
    const [verified] = await sql`SELECT zoom_airtable_settle_verified(${x.account}, ${x.occurrence},
      ${key}, ${x.owner}, ${recordId}, true) AS ok`;
    return Response.json(verified.ok ? { status: "settled", recordId } : { status: "held" });
  }
  const [row] = await sql`SELECT zoom_airtable_settle_verified(${x.account}, ${x.occurrence}, ${key},
    ${x.owner}, ${x.recordId}) AS ok`;
  return row.ok
    ? Response.json({ status: "settled", recordId: x.recordId })
    : Response.json({ error: "Airtable claim owner or receipt conflict" }, { status: 409 });
}
