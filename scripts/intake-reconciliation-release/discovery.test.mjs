import assert from 'node:assert/strict';
import test from 'node:test';
import { discoveryWindow, makeReadyIntakeItem } from './discovery.mjs';

test('the scheduled overlap never reaches before the approved cutover time', () => {
  const releaseAt = '2026-12-10T14:04:00.000Z';
  assert.equal(discoveryWindow({releaseAt,now:'2026-12-10T15:00:00.000Z'}).from,releaseAt);
  assert.equal(discoveryWindow({releaseAt,now:'2026-12-14T15:00:00.000Z'}).from,'2026-12-12T15:00:00.000Z');
  assert.throws(()=>discoveryWindow({releaseAt,now:'2026-12-10T14:00:00.000Z'}));
});

test('ready items use the original stable automation key format in both Zoom workspaces', () => {
  const recording={account:'account-b',uuid:'meeting-uuid',file:'vtt',meeting:{id:1,host_id:'host'},
    transcriptFile:{download_url:'https://example.test/transcript'}};
  const baseline={zoomAccountId:'account-b'};
  assert.equal(makeReadyIntakeItem({baseline,recording,token:'mock'}).automationKey,'zoom:meeting-uuid:vtt');
  assert.equal(makeReadyIntakeItem({baseline:{...baseline,accountQualified:true},recording,token:'mock'}).automationKey,
    'zoom:account-b:meeting-uuid:vtt');
  assert.throws(()=>makeReadyIntakeItem({baseline:{zoomAccountId:'account-a'},recording,token:'mock'}));
});
