import { timingSafeEqual } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { z } from "zod";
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
  const pending = `zoom-pending:${x.account}:${x.occurrence}`;
  const final = x.account === "nTC8wAG7SsijjSRAP3IOng"
    ? `zoom:${x.occurrence}:${x.file}`
    : `zoom:${x.account}:${x.occurrence}:${x.file}`;
  return { pending, final, exact: x.kind === "final" ? final : pending };
}

async function readAirtableRows(formula: string): Promise<AirtableRecord[] | undefined> {
  const token = process.env.AIRTABLE_API_KEY || process.env.AIRTABLE_ACCESS_TOKEN || process.env.AIRTABLE_TOKEN;
  if (!token) return undefined;
  const query = new URLSearchParams({ maxRecords: "3", filterByFormula: formula });
  const response = await fetch(`https://api.airtable.com/v0/appNIvRt5uouRrcZ6/tblD1VHKC49agh9QZ?${query}`, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000), cache: "no-store",
  });
  if (!response.ok) return undefined;
  const { records, offset } = await response.json();
  return Array.isArray(records) && !offset ? records : undefined;
}

function isExactKey(key: string) {
  return `{Automation Key} = ${JSON.stringify(key)}`;
}

async function verifyCurrentTarget(x: LookupInput) {
  const {pending, final} = keys(x);
  const formula = x.kind === "final"
    ? `OR(${isExactKey(pending)},${isExactKey(final)})`
    : `{Zoom Meeting UUID} = ${JSON.stringify(x.occurrence)}`;
  const matches = await readAirtableRows(formula);
  if (!matches || matches.length > 1) return false;
  const [current] = matches;
  if (!x.expectedRecordId) return !current;
  if (!current || current.id !== x.expectedRecordId || current.fields["Zoom Meeting UUID"] !== x.occurrence) return false;
  const storedKey = current.fields["Automation Key"];
  if (storedKey === pending) {
    return !current.fields["Recording File ID"] && !current.fields["Meeting Transcript Link"] &&
      current.fields["Processing Status"] === "Needs Review";
  }
  return x.kind === "final" && storedKey === final && current.fields["Recording File ID"] === x.file &&
    (!current.fields["Transcript Google Doc ID"] || current.fields["Transcript Google Doc ID"] === x.expectedDocumentId);
}

async function findConfirmedRecord(x: LookupInput) {
  if (x.kind === "final" && !x.expectedDocumentId) return null;
  const { exact } = keys(x);
  const records = await readAirtableRows(isExactKey(exact));
  if (records?.length !== 1) return null;
  const { id, fields } = records[0];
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
      (result.data.kind === "final") !== Boolean(result.data.file))) {
    return Response.json({ error: "Invalid Airtable effect identity" }, { status: 400 });
  }
  const x = result.data;
  if (!["nTC8wAG7SsijjSRAP3IOng", "ELrPkucySZ2nxcs4fpyAaA"].includes(x.account)) {
    return Response.json({ error: "Unrecognized Zoom workspace" }, { status: 400 });
  }
  const url = process.env.VERCEL_ENV === "preview" ? undefined : databaseUrl();
  if (!url) return Response.json({ error: "Claim store unavailable" }, { status: 503 });

  const sql = neon(url);
  if (x.action === "discovery") {
    const requested = [...new Set(x.candidates.map(c => x.account === "nTC8wAG7SsijjSRAP3IOng"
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
  if (x.action === "reserve") {
    const [row] = await sql`SELECT zoom_airtable_reserve(${x.account}, ${x.occurrence}, ${key}, ${x.owner}) AS result`;
    if (row.result?.status === "write") {
      const valid = await verifyCurrentTarget(x).catch(() => false);
      if (valid) return Response.json(row.result);
      // The writer has not received permission. Release only this exact
      // reservation and require a fresh read before any later attempt.
      await sql`DELETE FROM zoom_airtable_write_effects WHERE account_id = ${x.account}
        AND occurrence_id = ${x.occurrence} AND effect_key = ${key} AND owner = ${x.owner}
        AND completed_at IS NULL`;
      return Response.json({ status: "retry_preflight" });
    }
    if (row.result?.status !== "held") return Response.json(row.result);
  }
  if (x.action === "reconcile" || x.action === "reserve") {
    const recordId = await findConfirmedRecord(x);
    if (!recordId) return Response.json({ status: "held" });
    const updated = await sql`UPDATE zoom_airtable_write_effects
      SET record_id = ${recordId}, completed_at = COALESCE(completed_at, clock_timestamp())
      WHERE account_id = ${x.account} AND occurrence_id = ${x.occurrence} AND effect_key = ${key}
        AND (record_id IS NULL OR record_id = ${recordId}) RETURNING record_id`;
    return Response.json(updated.length ? { status: "settled", recordId } : { status: "held" });
  }
  const [row] = await sql`SELECT zoom_airtable_settle(${x.account}, ${x.occurrence}, ${key}, ${x.owner}, ${x.recordId}) AS ok`;
  return row.ok
    ? Response.json({ status: "settled", recordId: x.recordId })
    : Response.json({ error: "Airtable claim owner or receipt conflict" }, { status: 409 });
}
