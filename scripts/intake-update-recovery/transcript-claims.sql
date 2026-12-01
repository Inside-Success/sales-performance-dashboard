CREATE TABLE IF NOT EXISTS zoom_transcript_documents (
  automation_key text PRIMARY KEY,
  transcript_hash text NOT NULL,
  creator_execution text NOT NULL,
  document_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
