CREATE TABLE IF NOT EXISTS training_clip_live (
 occurrence text PRIMARY KEY, source_id text NOT NULL, file_id text NOT NULL,
 started_at timestamptz NOT NULL, status text NOT NULL DEFAULT 'queued',
 receipt jsonb, pick jsonb, detail text, attempts integer NOT NULL DEFAULT 0,
 retry_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS training_clip_live_media_id ON training_clip_live ((pick->>'id')) WHERE pick IS NOT NULL;
CREATE INDEX IF NOT EXISTS training_clip_live_calls ON training_clip_live (started_at DESC) WHERE status='published';
CREATE OR REPLACE VIEW training_clip_tracker_evidence AS
 SELECT payload->>'source' AS occurrence_hash, 'intro' AS proof FROM rep_intro.checkpoints
 WHERE name LIKE '%.published.json' AND payload->>'revision'='2'
 UNION ALL
 SELECT split_part(name,'.',1),'withdrawn' FROM rep_intro.checkpoints WHERE name LIKE '%.withdrawn.json'
 UNION ALL
 SELECT split_part(name,'.',1),CASE WHEN payload->>'disposition'='excluded' THEN 'excluded' ELSE 'unclear' END FROM rep_intro.checkpoints WHERE name LIKE '%.order-hold.json'
 UNION ALL
 SELECT left(encode(sha256(convert_to(segment,'UTF8')),'hex'),24),'segment'
 FROM rep_intro.checkpoints CROSS JOIN LATERAL jsonb_array_elements_text(payload->'sequenceProof'->'segments') segment
 WHERE name LIKE '%.published.json' AND payload->>'revision'='2'
 UNION ALL
 SELECT left(encode(sha256(convert_to(occurrence,'UTF8')),'hex'),24),'duration'
 FROM call2_duration_pilot WHERE exclusion_reason IS NULL;

CREATE OR REPLACE VIEW training_clip_browse AS
 SELECT pick, started_at FROM training_clip_live WHERE status='published'
 UNION ALL
 SELECT p || jsonb_build_object('report', r.report_date), ((p->>'date')::date::timestamp AT TIME ZONE 'America/New_York')
 FROM (SELECT picks,report_date FROM training_clip_reports ORDER BY report_date DESC LIMIT 1) r,
 LATERAL jsonb_array_elements(r.picks) p;

ALTER TABLE training_clip_live ADD COLUMN IF NOT EXISTS alerted_at timestamptz;
