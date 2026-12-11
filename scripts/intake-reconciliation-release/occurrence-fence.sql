-- Apply after claim.sql. Retain the existing four-argument entry point for
-- rollback. The candidate uses only the six-argument writer.
ALTER TABLE zoom_airtable_write_effects
  ADD COLUMN IF NOT EXISTS expected_record_id text,
  ADD COLUMN IF NOT EXISTS expected_document_id text;

CREATE OR REPLACE FUNCTION zoom_airtable_reserve(
  p_account text, p_occurrence text, p_effect text, p_owner text,
  p_expected_record text, p_expected_document text
) RETURNS jsonb LANGUAGE plpgsql AS $function$
DECLARE
  existing zoom_airtable_write_effects%ROWTYPE;
  final_count integer;
  known_count integer;
  known_record text;
  result jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(p_account, p_occurrence)::text, 92837));
  SELECT * INTO existing FROM zoom_airtable_write_effects
    WHERE account_id = p_account AND occurrence_id = p_occurrence AND effect_key = p_effect;
  IF FOUND THEN
    IF existing.completed_at IS NOT NULL THEN
      RETURN jsonb_build_object('status', 'settled', 'recordId', existing.record_id);
    END IF;
    RETURN jsonb_build_object('status', 'held', 'expectedRecordId', existing.expected_record_id,
      'expectedDocumentId', existing.expected_document_id,
      'intentRecorded', existing.expected_document_id IS NOT NULL OR existing.effect_key::jsonb ->> 0 <> 'final');
  END IF;

  SELECT count(DISTINCT record_id), min(record_id),
    count(*) FILTER (WHERE effect_key::jsonb ->> 0 = 'final')
    INTO known_count, known_record, final_count
    FROM zoom_airtable_write_effects
    WHERE account_id = p_account AND occurrence_id = p_occurrence AND completed_at IS NOT NULL;

  IF known_count > 1 OR final_count > 1 THEN
    RETURN jsonb_build_object('status', 'retry_preflight');
  END IF;
  IF final_count = 1 THEN
    RETURN jsonb_build_object('status', 'superseded', 'recordId', known_record);
  END IF;
  IF known_record IS NOT NULL AND p_expected_record IS DISTINCT FROM known_record THEN
    RETURN jsonb_build_object('status', 'retry_preflight');
  END IF;

  result := zoom_airtable_reserve(p_account, p_occurrence, p_effect, p_owner);
  IF result ->> 'status' = 'write' THEN
    UPDATE zoom_airtable_write_effects
      SET expected_record_id = p_expected_record, expected_document_id = p_expected_document
      WHERE account_id = p_account AND occurrence_id = p_occurrence AND effect_key = p_effect AND owner = p_owner;
  END IF;
  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION zoom_airtable_settle_verified(
  p_account text, p_occurrence text, p_effect text, p_owner text, p_record text,
  p_reconcile boolean DEFAULT false
) RETURNS boolean LANGUAGE plpgsql AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(p_account, p_occurrence)::text, 92837));
  IF EXISTS (
    SELECT 1 FROM zoom_airtable_write_effects WHERE account_id = p_account AND occurrence_id = p_occurrence
      AND record_id IS NOT NULL AND record_id <> p_record
  ) THEN RETURN false; END IF;

  UPDATE zoom_airtable_write_effects
    SET record_id = p_record, completed_at = COALESCE(completed_at, clock_timestamp())
    WHERE account_id = p_account AND occurrence_id = p_occurrence AND effect_key = p_effect
      AND (p_reconcile OR owner = p_owner) AND (record_id IS NULL OR record_id = p_record)
      AND (expected_record_id IS NULL OR expected_record_id = p_record);
  RETURN FOUND;
END;
$function$;
