export const primaryZoomAccount = "nTC8wAG7SsijjSRAP3IOng";
export const legacyZoomAccount = "ELrPkucySZ2nxcs4fpyAaA";

type Occurrence = { account: string; occurrence: string };
type Record = { id: string; fields: RecordFields };
type RecordFields = { [field: string]: unknown };

export function hasProcessedTranscript(fields: RecordFields) {
  const doc = fields["Transcript Google Doc ID"];
  return typeof doc === "string" && /^[\w-]{15,200}$/.test(doc) &&
    fields["Processing Status"] === "Processed" &&
    fields["Meeting Transcript Link"] === `https://docs.google.com/document/d/${doc}/edit`;
}

export function occurrenceKeys(x: Occurrence) {
  const final = (account: string) => account === primaryZoomAccount
    ? `zoom:${x.occurrence}:`
    : `zoom:${account}:${x.occurrence}:`;
  const pending = (account: string) => `zoom-pending:${account}:${x.occurrence}`;
  const other = x.account === primaryZoomAccount ? legacyZoomAccount : primaryZoomAccount;
  return { final: final(x.account), pending: pending(x.account), otherFinal: final(other), otherPending: pending(other) };
}

export function inspectOccurrence(x: Occurrence, matches: Record[] | undefined) {
  if (!matches) return { status: "unavailable" } as const;
  const keys = occurrenceKeys(x);
  const local = [];
  for (const row of matches) {
    const fields = row.fields;
    const key = fields["Automation Key"];
    const file = fields["Recording File ID"];
    if (fields["Zoom Meeting UUID"] !== x.occurrence || typeof key !== "string") {
      return { status: "conflict" } as const;
    }
    const validFile = typeof file === "string" && /^[^:]+$/.test(file);
    if (key === keys.otherPending || (validFile && key === keys.otherFinal + file)) continue;
    if (key === keys.pending || (validFile && key === keys.final + file)) {
      local.push(row);
    } else {
      return { status: "conflict" } as const;
    }
  }
  if (local.length > 1) return { status: "conflict" } as const;
  return { status: "ok", row: local[0] } as const;
}
