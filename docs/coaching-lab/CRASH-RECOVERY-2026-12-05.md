# Coaching crash recovery, December 5

The official crash scanner found all six terminal parent executions but recorded them as scanned without finding their calls. n8n retained the names of executed nodes while redacting their item bodies. The exact source identifiers remained in the dashboard's ownership table.

The production scanner now reads the durable claims for the exact failed execution. It excludes existing dashboard reports and reads delivery receipts only for sources in that execution. An execution that reached an Airtable create can have external effects even when its recorded output is empty. Such a source goes to reconciliation. A clean replay still passes the production source, artifact and owner checks. The read-only lookup uses the existing authenticated internal endpoint.

The core routes the stage status and provider request through its decision node. The complete coaching transition remains on the paired progress item and in the durable checkpoint. The writer, source evidence, objection list and independent safety gate remain available when advancing or publishing. The measured transition sizes on sampled incident records were 582 to 1,313 KiB. These are serialized data sizes. n8n Cloud did not expose worker heap or restart telemetry.

The reviewer can retry a malformed evidence selection once from the intact draft. The field shortening repair can retry an out-of-field word selection once. Both routes retain the existing source and content validators. A further failure stays held.

Rebuild from fresh live exports using the owner scanner builder, reviewer recovery core builder and compact progress transformer. Verify fresh baseline versions, publish only the changed workflow and read back its active version. Roll back the scanner and core independently to their pre-change versions. Preserve all claims and delivery receipts during rollback.

The three crashed provider HTTP attempts had no terminal response in n8n. Original provider charges cannot be inferred from those executions. Recovery uses a separate ten-dollar provider budget. Reconcile completed provider receipts separately from outstanding reservations.

The underlying incident also affected unrelated workflows. Shared resource exhaustion remains a working diagnosis pending n8n Cloud telemetry for December 4 23:46 UTC and December 5 01:58 and 03:51 UTC.
