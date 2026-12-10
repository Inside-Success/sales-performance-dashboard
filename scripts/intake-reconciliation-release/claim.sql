-- Additive. Apply before routing any production n8n nodes to the endpoint.
CREATE TABLE IF NOT EXISTS zoom_airtable_write_effects (
  account_id text NOT NULL,
  occurrence_id text NOT NULL,
  effect_key text NOT NULL,
  owner text NOT NULL,
  record_id text,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (account_id, occurrence_id, effect_key)
);

CREATE UNIQUE INDEX IF NOT EXISTS zoom_airtable_one_unsettled_occurrence
  ON zoom_airtable_write_effects (account_id, occurrence_id)
  WHERE completed_at IS NULL;

CREATE OR REPLACE FUNCTION zoom_airtable_reserve(
  p_account text, p_occurrence text, p_effect text, p_owner text
) RETURNS jsonb LANGUAGE plpgsql AS $function$
DECLARE
  existing zoom_airtable_write_effects%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(p_account, p_occurrence)::text, 92837));
  SELECT * INTO existing FROM zoom_airtable_write_effects
    WHERE account_id = p_account AND occurrence_id = p_occurrence AND effect_key = p_effect;
  IF FOUND THEN
    IF existing.completed_at IS NULL THEN
      RETURN jsonb_build_object('status', 'held');
    END IF;
    RETURN jsonb_build_object('status', 'settled', 'recordId', existing.record_id);
  END IF;
  IF p_effect = '["pending",null]' AND EXISTS (SELECT 1 FROM zoom_airtable_write_effects
    WHERE account_id = p_account AND occurrence_id = p_occurrence AND completed_at IS NOT NULL
      AND effect_key::jsonb ->> 0 IN ('ignored', 'final')) THEN
    RETURN jsonb_build_object('status', 'superseded');
  END IF;
  IF EXISTS (SELECT 1 FROM zoom_airtable_write_effects
    WHERE account_id = p_account AND occurrence_id = p_occurrence AND completed_at IS NULL) THEN
    RETURN jsonb_build_object('status', 'held');
  END IF;
  INSERT INTO zoom_airtable_write_effects (account_id, occurrence_id, effect_key, owner)
    VALUES (p_account, p_occurrence, p_effect, p_owner);
  RETURN jsonb_build_object('status', 'write');
END;
$function$;

CREATE OR REPLACE FUNCTION zoom_airtable_settle(
  p_account text, p_occurrence text, p_effect text, p_owner text, p_record text
) RETURNS boolean LANGUAGE sql AS $function$
  WITH confirmed AS (
    UPDATE zoom_airtable_write_effects
      SET record_id = p_record, completed_at = COALESCE(completed_at, clock_timestamp())
      WHERE account_id = p_account AND occurrence_id = p_occurrence AND effect_key = p_effect
        AND owner = p_owner AND (record_id IS NULL OR record_id = p_record)
      RETURNING 1
  )
  SELECT EXISTS(SELECT 1 FROM confirmed);
$function$;
