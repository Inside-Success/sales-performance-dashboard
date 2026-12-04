import { neon } from "@neondatabase/serverless";
import { auth } from "@/auth";
import { isMagicMikeAdmin } from "@/lib/admin-access-policy";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
  const user = (await auth())?.user;
  if (!isMagicMikeAdmin(user?.email)) return new Response(null, { status: 403, headers });
  const { id } = await params;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return new Response(null, { status: 404, headers });
  const sql = neon(process.env.DATABASE_URL!);
  const [row] = await sql`SELECT encode(jpeg, 'base64') AS data FROM training_clip_posters
    WHERE media_id = ${id} AND (EXISTS (SELECT 1 FROM training_clip_live WHERE status='published' AND pick->>'id' = ${id}::text) OR EXISTS (SELECT 1 FROM training_clip_reports
    WHERE picks @> jsonb_build_array(jsonb_build_object('id', ${id}::text))))`;
  return row ? new Response(Buffer.from(row.data, "base64"), { headers: { ...headers, "Content-Type": "image/jpeg" } })
    : new Response(null, { status: 404, headers });
}
