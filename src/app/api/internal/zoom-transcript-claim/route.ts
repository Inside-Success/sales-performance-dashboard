import { timingSafeEqual } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { z } from "zod";
import { databaseUrl } from "@/lib/database-connection";

const identity = {
  account: z.string().min(1).max(128),
  meeting: z.string().min(1).max(128),
  file: z.string().min(1).max(128),
  key: z.string().min(1).max(450),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  execution: z.string().regex(/^\d+$/),
};
const input = z.discriminatedUnion("action", [
  z.object({ ...identity, action: z.literal("claim") }),
  z.object({ ...identity, action: z.literal("claim_classification") }),
  z.object({ ...identity, action: z.literal("save_classification"), output: z.union([z.string(), z.record(z.string(), z.unknown())]) }),
  z.object({ ...identity, action: z.literal("ready"), document: z.string().regex(/^[\w-]{15,200}$/) }),
]);

export async function POST(request: Request) {
  const expected = Buffer.from(process.env.INGEST_SECRET || "");
  const supplied = Buffer.from(request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "");
  if (!expected.length || expected.length !== supplied.length || !timingSafeEqual(expected, supplied))
    return Response.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid recording identity" }, { status: 400 });
  const x = parsed.data;
  const expectedKey = x.account === "nTC8wAG7SsijjSRAP3IOng"
    ? `zoom:${x.meeting}:${x.file}`
    : `zoom:${x.account}:${x.meeting}:${x.file}`;
  if (x.key !== expectedKey)
    return Response.json({ error: "Recording key mismatch" }, { status: 409 });

  const sql = neon(databaseUrl()!);
  if (x.action === "claim_classification") {
    // Classification has no external write. A stalled worker may be replaced
    // after the lease; its late result cannot overwrite the new owner's answer.
    const rows = await sql`INSERT INTO zoom_intake_classifications
      (automation_key,request_hash,owner_execution,lease_until)
      VALUES (${x.key},${x.hash},${x.execution},now()+interval '10 minutes')
      ON CONFLICT (automation_key, request_hash) DO UPDATE SET
        owner_execution=excluded.owner_execution,lease_until=excluded.lease_until,output=NULL
      WHERE zoom_intake_classifications.lease_until < now()
      RETURNING owner_execution`;
    if (rows.length) return Response.json({ status: "classify" });
    const [old] = await sql`SELECT output FROM zoom_intake_classifications
      WHERE automation_key=${x.key} AND request_hash=${x.hash}`;
    return Response.json(old && old.output !== null ? { status: "cached", output: old.output } : { status: "pending" });
  }
  if (x.action === "save_classification") {
    const rows = await sql`UPDATE zoom_intake_classifications SET
      output=${JSON.stringify(x.output)}::jsonb,lease_until=now()+interval '1 day'
      WHERE automation_key=${x.key} AND request_hash=${x.hash} AND owner_execution=${x.execution}
        AND (output IS NULL OR output=${JSON.stringify(x.output)}::jsonb) RETURNING output`;
    return rows.length ? Response.json({ status: "cached", output: rows[0].output })
      : Response.json({ error: "Classification ownership changed" }, { status: 409 });
  }
  if (x.action === "ready") {
    const rows = await sql`UPDATE zoom_transcript_documents SET document_id=${x.document}
      WHERE automation_key=${x.key} AND transcript_hash=${x.hash} AND creator_execution=${x.execution}
      AND (document_id IS NULL OR document_id=${x.document}) RETURNING document_id`;
    return rows.length ? Response.json({ status: "ready", document: rows[0].document_id })
      : Response.json({ error: "Transcript ownership conflict" }, { status: 409 });
  }
  const inserted = await sql`INSERT INTO zoom_transcript_documents
    (automation_key, transcript_hash, creator_execution) VALUES (${x.key},${x.hash},${x.execution})
    ON CONFLICT DO NOTHING RETURNING creator_execution`;
  if (inserted.length) return Response.json({ status: "create" });

  const [prior] = await sql`SELECT transcript_hash,document_id,created_at FROM zoom_transcript_documents
    WHERE automation_key=${x.key}`;
  if (!prior || prior.transcript_hash !== x.hash)
    return Response.json({ error: "Recording transcript changed" }, { status: 409 });
  if (prior.document_id) return Response.json({ status: "ready", document: prior.document_id });
  // An expired worker may already have created a real document. Reconcile it
  // by exact Drive appProperties before granting another create.
  if (Date.now() - new Date(prior.created_at).getTime() > 600_000)
    return Response.json({ error: "Unsettled transcript creation requires reconciliation" }, { status: 409 });
  return Response.json({ status: "processing" });
}
