-- Isolated candidate. Install only after approval in the target environment.
CREATE TABLE IF NOT EXISTS zoom_intake_effects (
    scope text NOT NULL CHECK (scope IN (
        'classify', 'transcript_document', 'airtable_final', 'airtable_pending',
        'manager_no_show'
    )),
    identity jsonb NOT NULL CHECK (jsonb_typeof(identity) = 'array'),
    input_version text NOT NULL,
    owner uuid NOT NULL,
    status text NOT NULL CHECK (status IN ('in_flight', 'complete')),
    result jsonb,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (scope, identity),
    CHECK ((status = 'complete') = (result IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS zoom_intake_unsettled_final_occurrence
    ON zoom_intake_effects ((identity -> 0), (identity -> 1))
    WHERE scope = 'airtable_final' AND status = 'in_flight';
