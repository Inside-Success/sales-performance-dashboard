// Run with vite-node --config vitest.config.ts after applying the projection migration.
import { neon } from '@neondatabase/serverless';
import { databaseUrl } from '../src/lib/database-connection';
import { getCoachingInsightCalls } from '../src/lib/coaching-insights-data';
import { slugify } from '../src/lib/slug';
const sql = neon(databaseUrl()!);
for (const channel of ['official','manual'] as const) {
  const reps = channel === 'official'
    ? (await sql`select distinct rep_slug from performance_calls where call_status='scored' and coalesce(call_date,created_at)>=now()-interval '90 days'`).map(r=>r.rep_slug as string)
    : [...new Set((await sql`select distinct rep_name from manual_feedback_reports where status='completed' and created_at>=now()-interval '90 days'`).map(r=>slugify(r.rep_name)))];
  let total = 0;
  async function worker() {
    for (let rep = reps.pop(); rep !== undefined; rep = reps.pop()) {
      const {calls} = await getCoachingInsightCalls(90,channel,rep);
      total += calls.length;
    }
  }
  await Promise.all(Array.from({length:4}, worker));
  console.log(channel,total,'eligible rows checked');
}
