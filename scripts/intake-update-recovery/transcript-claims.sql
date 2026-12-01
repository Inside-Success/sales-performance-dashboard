CREATE TABLE IF NOT EXISTS zoom_transcript_documents (
  automation_key text PRIMARY KEY,
  transcript_hash text NOT NULL,
  creator_execution text NOT NULL,
  document_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS zoom_intake_classifications (
  automation_key text NOT NULL,
  request_hash text NOT NULL,
  owner_execution text NOT NULL,
  lease_until timestamptz NOT NULL,
  output jsonb,
  PRIMARY KEY (automation_key, request_hash)
);
