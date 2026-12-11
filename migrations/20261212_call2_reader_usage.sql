-- Nullable for existing intake receipts and rollback to the preceding worker.
ALTER TABLE call2_tracker_intake
  ADD COLUMN IF NOT EXISTS checked_sequence text,
  ADD COLUMN IF NOT EXISTS checked_report_at timestamptz,
  ADD COLUMN IF NOT EXISTS checked_at timestamptz;

-- Baseline prior report timestamps so only genuinely newer reports reopen a
-- previously checked row. Existing proofs get one fresh check.
UPDATE call2_tracker_intake i
SET checked_report_at = r.latest
FROM (
  SELECT source,max(created_at) AS latest
  FROM call2_tracker_reports WHERE outcome IS NOT NULL GROUP BY source
) r
WHERE i.source=r.source AND i.sequence_checked AND i.checked_report_at IS NULL;
