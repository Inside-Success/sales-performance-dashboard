import assert from 'node:assert/strict';
import test from 'node:test';
import {confirmWriteReceipt,writeIntent} from './intent.mjs';

const ready={'Automation Key':'zoom:abc:vtt','Zoom Meeting UUID':'abc','Recording File ID':'vtt',
  'Transcript Google Doc ID':'doc1','Processing Status':'Processed'};
const primary='nTC8wAG7SsijjSRAP3IOng';
const legacy='ELrPkucySZ2nxcs4fpyAaA';
const pending={...ready,'Automation Key':`zoom-pending:${legacy}:abc`,'Recording File ID':'','Processing Status':'Needs Review'};
const decide=(fields,writeKind)=>writeIntent({fields,owner:'1:worker:0',writeKind});
test('ready and pending intent use the published account-specific Airtable keys',()=>{
  assert.equal(decide(ready).account,primary);
  assert.equal(decide({...ready,'Automation Key':`zoom:${legacy}:abc:vtt`}).account,legacy);
  assert.equal(decide(pending).kind,'pending');
  assert.equal(decide(pending,'ignored').kind,'ignored');
  assert.throws(()=>decide({...pending,'Recording File ID':'other'}));
  assert.throws(()=>decide({...ready,'Automation Key':'zoom:other:vtt'}));
});
test('settlement requires the original target record, document and source keys',()=>{
  const intent=decide(ready);
  const proof={id:'recA',fields:ready};
  assert.equal(confirmWriteReceipt(intent,proof,'recA','doc1').recordId,'recA');
  assert.throws(()=>confirmWriteReceipt(intent,proof,'recB','doc1'));
  assert.throws(()=>confirmWriteReceipt(intent,proof,'recA','doc2'));
  assert.throws(()=>confirmWriteReceipt(intent,{...proof,fields:pending},'recA','doc1'));
});
