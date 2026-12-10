import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planRecording, recordingKeys } from './recording-plan.mjs';

test('unknown and mispaired Airtable search results cannot create a fresh row', () => {
  const recording = {account:'legacy',uuid:'meeting',file:'file',closer:true,ready:true,legacyWriteKey:true};
  const keys=recordingKeys(recording);
  const plan=rows=>planRecording(recording,()=>rows,new Set());
  const proven = {'Automation Key':keys.primary,'Zoom Meeting UUID':'meeting','Recording File ID':'file',
    'Processing Status':'Processed','Meeting Transcript Link':'doc'};
  assert.equal(plan([{...proven,account:'main'}]).writeKey,keys.legacy);
  assert.equal(plan([proven]).writeKey,keys.legacy);
  assert.equal(plan([{...proven,account:'legacy'}]).action,'skip_processed');
  assert.equal(plan([{...proven,'Automation Key':'other-recording'}]).reason,'airtable_source_conflict');
  assert.equal(plan([{...proven,account:'main','Automation Key':keys.legacy}]).reason,'airtable_source_conflict');
});
