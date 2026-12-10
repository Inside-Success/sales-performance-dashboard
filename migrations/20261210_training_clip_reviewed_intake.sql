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
 FROM call2_duration_pilot WHERE exclusion_reason IS NULL
 UNION ALL
 SELECT payload->>'source',
        'reviewed:' || (payload->'sequenceProof'->>'file') || ':' || (payload->'sequenceProof'->>'document')
 FROM rep_intro.checkpoints
 WHERE name LIKE '%.published.json' AND payload->>'revision'='2'
   AND payload->'sequenceProof'->>'method'='recording and appointment history reviewed'
   AND payload->'sequenceProof'->>'file' ~ '^[0-9a-fA-F-]{36}$'
   AND payload->'sequenceProof'->>'document' ~ '^[A-Za-z0-9_-]{15,120}$';
