import assert from 'node:assert/strict';
import { test } from 'node:test';
import { discoverReadyRecordings } from './zoom-discovery.mjs';

const date = '2026-12-10';
const window = {account:'legacy',groupId:'closers',from:date+'T12:00:00Z',until:date+'T15:00:00Z',legacyWriteKey:true};
const file = (id,extras={}) => ({id,file_type:'TRANSCRIPT',download_url:'https://example.test/transcript',...extras});
const meeting = (uuid,host,files, time='13:00:00') => ({
  uuid,host_id:host,start_time:date+'T'+time+'Z',recording_files:files,
});
test('paginates Closer roster and host recordings, filters exact ready files and preserves account',async () => {
  const get = async (path,{next_page_token}) => {
    if (path.includes('/groups/')) return !next_page_token
      ? {members:[{id:'a'}],next_page_token:'m2'} : {members:[{id:'b'}]};
    if (path.includes('/a/')) return !next_page_token
      ? {meetings:[meeting('first','a',[file('v1'),file('v1'),file('cc',{file_type:'CC',recording_type:'audio_transcript'})])],next_page_token:'a2'}
      : {meetings:[meeting('end','a',[file('v2')],'15:00:00'),meeting('later','a',[file('v3'),file('v4'),file('wait',{status:'processing'})])]};
    return {meetings:[meeting('second','b',[file('v5')])]};
  };
  const result = await discoverReadyRecordings({...window,get});
  assert.equal(result.complete,true);
  assert.deepEqual(result.recordings.map(r=>[r.account,r.uuid,r.file,r.onlyReadyFile,r.legacyWriteKey]),[
    ['legacy','first','v1',true,true],['legacy','first','v1',true,true],['legacy','later','v3',false,true],
    ['legacy','later','v4',false,true],['legacy','second','v5',true,true],
  ]);
});

test('a repeated token, a mis-scoped host and a malformed file hold the watermark without losing healthy results', async () => {
  const get = async path => {
    if (path.includes('/groups/')) return {members:[{id:'a'},{id:'b'}]};
    if (path.includes('/a/')) return {meetings:[],next_page_token:'loop'};
    return {meetings:[meeting('foreign','other',[file('v1')]),meeting('good','b',[file('v2'),file('')])]};
  };
  const result=await discoverReadyRecordings({...window,get});
  assert.equal(result.complete,false);
  assert.deepEqual(result.faults,{closer_recording_listing_failed:1,unexpected_recording_host:1,incomplete_ready_transcript:1});
  assert.deepEqual(result.recordings.map(r=>r.file),['v2']);
  assert.equal(result.recordings[0].onlyReadyFile,false);
});

test('a clipped provider recording date range cannot advance the checkpoint', async () => {
  const get = async path => path.startsWith('/groups/') ? {members:[{id:'a'}]}
    : {meetings:[],from:'2026-12-11',to:'2026-12-11'};
  const result=await discoverReadyRecordings({...window,get});
  assert.equal(result.complete,false);
  assert.deepEqual(result.faults,{closer_recording_listing_failed:1});
});
