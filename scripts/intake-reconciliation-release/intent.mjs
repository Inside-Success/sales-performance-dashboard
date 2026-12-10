const primary = 'nTC8wAG7SsijjSRAP3IOng';
const secondary = 'ELrPkucySZ2nxcs4fpyAaA';
const clean = x => typeof x === 'string' ? x.trim() : '';

export function writeIntent({ fields, owner, writeKind }) {
  const key=clean(fields['Automation Key']);
  const occurrence=clean(fields['Zoom Meeting UUID']);
  const file=clean(fields['Recording File ID']);
  if (!occurrence || occurrence.includes(':') || file.includes(':')) throw Error('Missing or malformed Zoom write identity');

  const pendingPrefix = 'zoom-pending:';
  if (key.startsWith(pendingPrefix)) {
    const account=key.slice(pendingPrefix.length).split(':')[0];
    if (![primary,secondary].includes(account) || key!==`${pendingPrefix}${account}:${occurrence}` || file) {
      throw Error('Pending Airtable write does not match its Zoom occurrence');
    }
    const kind=writeKind==='ignored' ? 'ignored' : 'pending';
    return {action:'reserve',account,occurrence,kind,owner};
  }

  const possible=[primary,secondary].filter(account =>
    key===(account===primary?`zoom:${occurrence}:${file}`:`zoom:${account}:${occurrence}:${file}`));
  if (!file || possible.length!==1 || writeKind==='ignored') throw Error('Airtable write does not match its Zoom recording');
  return {action:'reserve',account:possible[0],occurrence,file,kind:'final',owner};
}

export function confirmWriteReceipt(intent, raw, expectedRecordId, expectedDocumentId) {
  const {id,fields={}}=raw ?? {};
  if (!/^rec[A-Za-z0-9]+$/.test(id??'') || (expectedRecordId && expectedRecordId!==id) ||
      fields['Zoom Meeting UUID']!==intent.occurrence) throw Error('Airtable did not confirm the exact intended record');

  const source = intent.kind==='final'
    ? `zoom:${intent.account===primary?'':intent.account+':'}${intent.occurrence}:${intent.file}`
    : `zoom-pending:${intent.account}:${intent.occurrence}`;
  if (fields['Automation Key']!==source) throw Error('Airtable receipt belongs to a different source');
  if (intent.kind==='final' && (!expectedDocumentId || fields['Recording File ID']!==intent.file ||
      fields['Transcript Google Doc ID']!==expectedDocumentId || fields['Processing Status']!=='Processed')) {
    throw Error('Airtable final receipt did not match the recording and document');
  }
  if (intent.kind!=='final' && (fields['Processing Status']!=='Needs Review' || fields['Recording File ID'])) {
    throw Error('Airtable pending receipt does not match the placeholder');
  }
  return {...intent,action:'settle',recordId:id};
}
