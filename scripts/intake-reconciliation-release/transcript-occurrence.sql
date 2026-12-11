-- Apply after transcript-claims.sql and occurrence-fence.sql.
CREATE INDEX IF NOT EXISTS zoom_transcript_documents_source_prefix
  ON zoom_transcript_documents (automation_key text_pattern_ops);

CREATE OR REPLACE FUNCTION zoom_transcript_reserve_occurrence(
  p_account text, p_occurrence text, p_file text, p_key text, p_hash text, p_execution text
) RETURNS jsonb LANGUAGE plpgsql AS $function$
DECLARE
  prior zoom_transcript_documents%ROWTYPE;
  key_prefix text := left(p_key, length(p_key) - length(p_file));
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(p_account,p_occurrence)::text, 92837));
  IF EXISTS (
    SELECT 1 FROM zoom_airtable_write_effects
    WHERE account_id = p_account AND occurrence_id = p_occurrence AND completed_at IS NOT NULL
      AND effect_key::jsonb ->> 0 = 'final' AND effect_key::jsonb ->> 1 <> p_file
  ) OR EXISTS (
    SELECT 1 FROM zoom_transcript_documents
    WHERE automation_key LIKE replace(replace(replace(key_prefix, '\', '\\'), '%', '\%'), '_', '\_') || '%'
      AND automation_key <> p_key
  ) THEN
    RETURN jsonb_build_object('status','superseded');
  END IF;

  INSERT INTO zoom_transcript_documents(automation_key,transcript_hash,creator_execution)
    VALUES (p_key,p_hash,p_execution) ON CONFLICT DO NOTHING;
  IF FOUND THEN RETURN jsonb_build_object('status','create'); END IF;

  SELECT * INTO prior FROM zoom_transcript_documents WHERE automation_key = p_key;
  IF NOT FOUND OR prior.transcript_hash <> p_hash THEN
    RETURN jsonb_build_object('error','Recording transcript changed');
  END IF;
  IF prior.document_id IS NOT NULL THEN
    RETURN jsonb_build_object('status','ready','document',prior.document_id);
  END IF;
  IF prior.created_at < now() - interval '10 minutes' THEN
    RETURN jsonb_build_object('error','Unsettled transcript creation requires reconciliation');
  END IF;
  RETURN jsonb_build_object('status','processing');
END;
$function$;
