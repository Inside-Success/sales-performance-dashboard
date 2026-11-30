-- Only expose second-appointment evidence, scoped to the official source claim.
CREATE OR REPLACE VIEW call2_tracker_sequence_proofs AS
SELECT DISTINCT c.source_id AS source, split_part(c.identity, ':', 3) AS occurrence,
       split_part(c.identity, ':', 4) AS file_id
FROM coaching_source_claims c
JOIN rep_intro.checkpoints p ON p.payload->>'source' =
  left(encode(sha256(convert_to(split_part(c.identity, ':', 3),'UTF8')),'hex'),24)
WHERE c.identity ~ '^zoom:[^:]+:[^:]+:[^:]+$'
  AND p.name=left(encode(sha256(convert_to('sale-and-opening-v2:' || (p.payload->>'source'),'UTF8')),'hex'),24) || '.published.json' AND p.payload->>'revision'='2'
  AND length(p.payload->'sequenceProof'->>'method')>0
  AND (p.payload->'sequenceProof'->>'file' IS NULL OR
       p.payload->'sequenceProof'->>'file'=split_part(c.identity, ':', 4));
GRANT SELECT ON call2_tracker_sequence_proofs TO call2_tracker_writer;
ALTER TABLE call2_tracker_intake ADD COLUMN IF NOT EXISTS sequence_checked boolean NOT NULL DEFAULT false;
