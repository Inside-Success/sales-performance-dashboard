import "server-only";
import { neon } from "@neondatabase/serverless";
import { databaseUrl } from "@/lib/database-connection";
import { slugify } from "@/lib/slug";
import { projectInsight, type InsightCall, type InsightProjection } from "@/lib/coaching-insights";

type Channel = InsightCall["report_type"];
type Sql = ReturnType<typeof neon<false, false>>;
type Header = Pick<InsightCall, "id" | "rep_name" | "rep_slug" | "client_name" | "call_date"> & { revision: string };
type Cached = { id: string; revision: string; source_id: string | null; insight: InsightProjection };
const version = 1;
const sources = {
  official: {table:"performance_calls", id:"id", date:"coalesce(call_date,created_at)", eligible:"call_status = 'scored'", rep:"rep_slug", source:"source_payload->>'source_airtable_record_id'"},
  manual: {table:"manual_feedback_reports", id:"public_id", date:"created_at", eligible:"status = 'completed'", rep:"null", source:"public_id"},
};
// Compare the exact row version even when a maintenance write preserves updated_at.
const revision = "xmin::text || '/' || extract(epoch from updated_at)::text";
class SourceChanged extends Error {}

// Report sizes vary. Retry only a transport size rejection, splitting the exact
// same set of IDs. Other failures propagate so the page cannot show false zeros.
async function boundedRead<T, R>(items: T[], read: (items: T[]) => Promise<R[]>): Promise<R[]> {
  try { return await read(items); }
  catch (error) {
    if (items.length < 2 || !(error instanceof Error) ||
        !/response (?:is )?too large|response size|maximum response|response.*(?:64 MB|67108864)/i.test(error.message)) throw error;
    const mid = Math.ceil(items.length/2);
    const first = await boundedRead(items.slice(0,mid),read);
    return first.concat(await boundedRead(items.slice(mid),read));
  }
}

async function readMissing(sql: Sql, type: Channel, headers: Header[]): Promise<Cached[]> {
  const s = sources[type];
  const ids = headers.map(h => h.id);
  const rows = await sql.query(`select ${s.id}::text as id, ${revision} as revision, ${s.source} as source_id,
    what_to_improve, objections_surfaced,
    jsonb_build_object('coaching_version', source_payload->'coaching_version',
      'reviewed_coaching_v1',source_payload->'reviewed_coaching_v1',
      'reviewed_coaching_v2',source_payload->'reviewed_coaching_v2',
      'reviewed_coaching_v3',source_payload->'reviewed_coaching_v3') as source_payload
    from ${s.table} where ${s.id} = any($1::${type === "official" ? "bigint" : "text"}[])`, [ids]);
  const rowById = new Map(rows.map(row => [row.id,row]));
  const entries = headers.map(header => {
    const row = rowById.get(header.id);
    if (!row || row.revision !== header.revision) throw new SourceChanged();
    const insight = projectInsight({source_id:row.source_id, source_payload:row.source_payload,
      what_to_improve:row.what_to_improve, objections_surfaced:row.objections_surfaced, report_type:type});
    return {id:header.id, revision:header.revision, source_id:row.source_id, insight};
  });
  await sql.query(`insert into coaching_insight_projections (channel, report_id, source_revision, format_version, projection)
    select $1, e->>'id', e->>'revision', $2, e from jsonb_array_elements($3::jsonb) e
    order by e->>'id'
    on conflict (channel, report_id) do update set source_revision=excluded.source_revision,
      format_version=excluded.format_version, projection=excluded.projection`, [type,version,JSON.stringify(entries)]);
  return entries;
}

async function readSelection(sql: Sql, type: Channel, since: string, rep?: string) {
  const s = sources[type];
  const headers = await sql.query(`select ${s.id}::text as id, ${revision} as revision, rep_name, ${s.rep} as slug,
    client_name, ${s.date}::text as call_date from ${s.table}
    where ${s.eligible} and ${s.date} >= $1::timestamptz order by ${s.date} desc, ${s.id} desc`, [since]);
  const all = headers.map(h => ({...h,rep_slug:type === "manual" ? slugify(h.rep_name) : h.slug}) as Header);
  const reps = [...new Map(all.map(c => [c.rep_slug,c.rep_name])).entries()].sort((a,b)=>a[1].localeCompare(b[1]));
  const selected = rep ? all.filter(h => h.rep_slug === rep) : all;
  const calls: InsightCall[] = [];
  for (let i = 0; i < selected.length; i += 250) {
    const batch = selected.slice(i,i+250);
    const rows = await boundedRead(batch, part => sql.query(`select projection from coaching_insight_projections
      where channel=$1 and format_version=$2 and report_id=any($3::text[])`, [type,version,part.map(h=>h.id)]));
    const cached = new Map(rows.map(row => {const e = row.projection as Cached; return [e.id,e];}));
    const missing = batch.filter(h => cached.get(h.id)?.revision !== h.revision);
    for (let j = 0; j < missing.length; j += 12) {
      for (const e of await boundedRead(missing.slice(j,j+12), part=>readMissing(sql,type,part))) cached.set(e.id,e);
    }
    for (const h of batch) {
      const e = cached.get(h.id)!;
      calls.push({...h,source_id:e.source_id,report_type:type,projection:e.insight,
        source_payload:null,what_to_improve:null,objections_surfaced:null,one_line_verdict:null});
    }
  }
  return {calls,reps};
}

export async function getCoachingInsightCalls(days: number, type: Channel, rep?: string, now = Date.now()) {
  const url = databaseUrl();
  if (!url) throw new Error("Coaching data is unavailable.");
  const sql = neon(url);
  const since = new Date(now-days*86400000).toISOString();
  try { return await readSelection(sql,type,since,rep); }
  catch (e) {
    if (!(e instanceof SourceChanged)) throw e;
    return readSelection(sql,type,since,rep);
  }
}
