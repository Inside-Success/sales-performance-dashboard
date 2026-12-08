import { neon } from "@neondatabase/serverless";

if (!process.env.DATABASE_URL) throw Error("The dashboard database URL is required.");
const sql=neon(process.env.DATABASE_URL);
const [open, activity] = await sql.transaction([
  sql`select c.source_id, c.owner, c.status, c.updated_at,
    (select p.id::text from performance_calls p
      where p.source_payload->>'source_airtable_record_id'=c.source_id
      and p.call_status='scored' and nullif(p.google_doc_id, '') is not null
      order by p.id desc limit 1) as dashboard_report,
    (select k.stage from coaching_provider_checkpoints k
      where k.source_id=c.source_id and k.status='running' and k.lease_until<=now()
      order by k.updated_at desc limit 1) as expired_stage
    from coaching_source_claims c
    where c.status='held'
      or (c.status='running' and c.updated_at<now()-interval '30 minutes')
      or (c.status='retryable' and (
        c.updated_at<now()-interval '24 hours' or exists (
          select 1 from coaching_provider_checkpoints k where k.source_id=c.source_id
          and k.status='running' and k.lease_until<=now()
        )
      ))
    order by c.updated_at`,
  sql`select count(*) as scored_24h, max(created_at) as latest_report,
    count(*) filter(where nullif(google_doc_id,'') is null) as missing_document_24h
    from performance_calls where call_status='scored' and created_at>=now()-interval '24 hours'`,
],{readOnly:true});
console.log(JSON.stringify({activity:activity[0],attention:open},null,2));
if (open.length || Number(activity[0].missing_document_24h)) process.exitCode=1;
