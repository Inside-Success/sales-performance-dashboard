import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { after, before, test } from 'node:test';
import { IntakeEffects } from './effects.mjs';
import { runHourlyWorkspace } from './hourly.mjs';
import { runManagerAlert, runPendingRecording, runRecording, sourceIdentity } from './isolated-intake.mjs';
import { recordingKeys } from './recording-plan.mjs';

const dependencyRoot = process.env.MAGIC_MIKE_TEST_DEPS;
if (!dependencyRoot) throw new Error('Set MAGIC_MIKE_TEST_DEPS to the isolated dependency directory');
const require = createRequire(join(dependencyRoot, 'package.json'));
const { default: EmbeddedPostgres } = await import(pathToFileURL(require.resolve('embedded-postgres')));
const { Pool } = require('pg');
let server, dir, pools, effects;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'intake-pg-'));
  const tcp = createServer();
  await new Promise(resolve => tcp.listen(0, '127.0.0.1', resolve));
  const { port } = tcp.address();
  await new Promise(resolve => tcp.close(resolve));
  const connection = { port, host: '127.0.0.1', user: 'postgres', password: randomUUID() };
  server = new EmbeddedPostgres({ ...connection, databaseDir: join(dir, 'db'), onLog() {} });
  await server.initialise();
  await server.start();
  pools = [new Pool(connection), new Pool(connection)];
  await pools[0].query(await readFile(new URL('./effects.sql', import.meta.url), 'utf8'));
  effects = pools.map(pool => new IntakeEffects(pool));
});
after(async () => {
  await Promise.all(pools?.map(pool => pool.end()) ?? []);
  if (server) await server.stop();
  if (dir) await rm(dir, { recursive: true, force: true });
});

const at = minute => new Date(Date.UTC(2026, 11, 10, 12, minute)).toISOString();
const recording = (uuid, extras = {}) => ({
  account: 'zoom-a', uuid, file: 'vtt-1', ready: true, closer: true, onlyReadyFile: true, startsAt: at(0), ...extras,
});
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
function sinks(overrides = {}) {
  const rows = new Map();
  const calls = { classify: 0, document: 0, write: 0, pending: 0, send: 0 };
  const receipt = (id, r) => ({ id, source: sourceIdentity(r) });
  const io = {
    findRows: async keys => [keys.primary, keys.legacy, keys.pending].flatMap(k => rows.has(k) ? [rows.get(k)] : []),
    findOccurrenceRows: async r => [...rows.values()].filter(row => row.account === r.account && row['Zoom Meeting UUID'] === r.uuid),
    inputVersion: async () => 'sonnet-v1-transcript-fingerprint',
    classifyWithSonnet: async r => {
      calls.classify++;
      return { ...receipt('sonnet-out', r), applied: { isSalesCall: true } };
    },
    getOrCreateDocument: async r => {
      calls.document++;
      return receipt('doc', r);
    },
    writeFinal: async (r, plan) => {
      calls.write++;
      const existing = plan.pendingMatch && rows.get(recordingKeys(r).pending);
      if (plan.pendingMatch) assert.equal(existing?.id, plan.row.id);
      if (existing) rows.delete(recordingKeys(r).pending);
      rows.set(plan.writeKey, {
        account: r.account, id: existing?.id ?? 'new-row',
        'Automation Key': plan.writeKey, 'Zoom Meeting UUID': r.uuid, 'Recording File ID': r.file,
        'Processing Status': 'Processed', 'Meeting Transcript Link': 'doc',
      });
      return receipt(existing?.id ?? 'new-row', r);
    },
    writePending: async r => {
      calls.pending++;
      const key = recordingKeys(r).pending;
      rows.set(key, { account: r.account, id: 'pending-row', 'Automation Key': key, 'Zoom Meeting UUID': r.uuid });
      return { id: 'pending-row', source: [r.account, r.uuid] };
    },
    sendAlert: async (branch, decision) => {
      calls.send++;
      return { id: 'message', bookingId: decision.bookingId, branch };
    },
    noteRecovery: async () => {},
    ...overrides,
  };
  return { io, rows, calls };
}

test('webhook and hourly overlap on the same file in independent database pools', async () => {
  for (const firstIngress of ['webhook', 'hourly']) {
    const r = recording(firstIngress);
    const { io, calls, rows } = sinks();
    const entered = deferred();
    const finish = deferred();
    const classify = io.classifyWithSonnet;
    io.classifyWithSonnet = async item => {
      entered.resolve();
      await finish.promise;
      return classify(item);
    };
    const webhook = db => runRecording({ recording: r, io, effects: db });
    const hourly = db => runHourlyWorkspace({ account: r.account, recordings: [r, r], complete: true, limit: 20, io, effects: db });
    const first = (firstIngress === 'webhook' ? webhook : hourly)(effects[0]);
    await entered.promise;
    try {
      const other = await (firstIngress === 'webhook' ? hourly : webhook)(effects[1]);
      assert.equal(other.action ?? Object.keys(other.counts)[0], firstIngress === 'webhook' ? 'unsettled_effect' : 'hold');
    } finally {
      finish.resolve();
    }
    assert.ok(await first);
    assert.deepEqual(calls, { classify: 1, document: 1, write: 1, pending: 0, send: 0 });
    assert.equal(rows.size, 1);
    assert.equal((await webhook(effects[1])).action, 'skip_processed');
  }
});

test('independent workers cannot create the same document or write Airtable after reusing cached outputs', async () => {
  const r = recording('cached');
  const { io, calls, rows } = sinks();
  const source = sourceIdentity(r);
  await effects[0].run('classify', source, await io.inputVersion(r), () => io.classifyWithSonnet(r));
  const docEntered = deferred();
  const docFinish = deferred();
  const document = io.getOrCreateDocument;
  io.getOrCreateDocument = async item => {
    docEntered.resolve();
    await docFinish.promise;
    return document(item);
  };
  const writing = deferred();
  const writeFinish = deferred();
  const write = io.writeFinal;
  io.writeFinal = async (...args) => {
    writing.resolve();
    await writeFinish.promise;
    return write(...args);
  };
  const first = runRecording({ recording: r, io, effects: effects[0] });
  await docEntered.promise;
  try {
    assert.equal((await runRecording({ recording: r, io, effects: effects[1] })).stage, 'document');
  } finally {
    docFinish.resolve();
  }
  await writing.promise;
  try {
    assert.equal((await runRecording({ recording: r, io, effects: effects[1] })).reason, 'airtable_occurrence_busy');
  } finally {
    writeFinish.resolve();
  }
  assert.equal((await first).action, 'processed');
  assert.equal(rows.size, 1);
  assert.equal(calls.document, 1);
  assert.equal(calls.write, 1);
});

test('pending and ready paths serialize, preserve row ID and reject a late pending write', async () => {
  const r = recording('pending');
  const { io, calls, rows } = sinks();
  const barrier = deferred();
  const allow = deferred();
  const pendingWrite = io.writePending;
  io.writePending = async item => {
    barrier.resolve();
    await allow.promise;
    return pendingWrite(item);
  };
  const pending = () => runPendingRecording({ recording: { ...r, ready: false }, io, effects: effects[0] });
  const ready = () => runRecording({ recording: r, io, effects: effects[1] });
  const first = pending();
  await barrier.promise;
  try {
    assert.equal((await ready()).reason, 'airtable_occurrence_busy');
  } finally {
    allow.resolve();
  }
  await first;
  assert.equal((await ready()).row.id, 'pending-row');
  assert.equal((await pending()).action, 'skip_existing_occurrence');
  assert.equal(rows.size, 1);
  assert.deepEqual([calls.classify, calls.document, calls.write, calls.pending], [1, 1, 1, 1]);
});

test('Airtable timeout after acceptance stays fenced across independent connections and supports receipt readback', async () => {
  const r = recording('unknown-final');
  const { io, calls, rows } = sinks();
  const write = io.writeFinal;
  io.writeFinal = async (...args) => {
    await write(...args);
    throw new Error('Airtable acknowledgement lost');
  };
  await assert.rejects(runRecording({ recording:r, io, effects:effects[0] }), /acknowledgement lost/);
  const laggingRead = { ...io, findRows: async () => [], findOccurrenceRows: async () => [] };
  assert.equal((await runRecording({ recording:r, io:laggingRead, effects:effects[1] })).reason, 'in_flight');
  assert.equal((await runPendingRecording({ recording: {...r,ready:false}, io:laggingRead, effects:effects[1] })).reason, 'unsettled_final_write');
  const existing = [...rows.values()][0];
  await assert.rejects(effects[1].recoverConfirmed('airtable_final',sourceIdentity(r),'doc',
    {id:existing.id,source:sourceIdentity(recording('other-recording'))}), /exact provider receipt/);
  assert.equal(await effects[1].recoverConfirmed('airtable_final',sourceIdentity(r),'doc',{id:existing.id,source:sourceIdentity(r)}), true);
  assert.equal((await runRecording({ recording:r, io:laggingRead, effects:effects[1] })).row.id, existing.id);
  assert.deepEqual([calls.write, calls.pending], [1, 0]);
});

test('an uncertain pending create fences promotion until exact receipt is recovered', async () => {
  const r = recording('unknown-pending');
  const { io, calls } = sinks();
  const write = io.writePending;
  io.writePending = async item => { await write(item); throw new Error('pending response lost'); };
  await assert.rejects(runPendingRecording({ recording:{...r,ready:false}, io, effects:effects[0] }), /response lost/);
  assert.equal((await runRecording({ recording:r, io, effects:effects[1] })).reason, 'unsettled_pending_write');
  assert.equal(await effects[1].recoverConfirmed('airtable_pending',[r.account,r.uuid],'v1',{id:'pending-row',source:[r.account,r.uuid]}), true);
  assert.equal((await runRecording({ recording:r, io, effects:effects[1] })).row.id, 'pending-row');
  assert.deepEqual([calls.write, calls.pending], [1, 1]);
});

test('different ingress never buys a second result for changed input and an abandoned owner is fenced', async () => {
  const r = recording('fingerprint-change');
  const { io, calls } = sinks();
  const identity = sourceIdentity(r);
  const reserved = await effects[0].reserve('classify', identity, 'original');
  assert.equal((await runRecording({ recording:r, io, effects:effects[1] })).reason, 'input_conflict');
  assert.equal(calls.classify, 0);
  assert.equal(await effects[0].releaseUndispatched('classify', identity, reserved.owner), true);
  const replacement = await effects[1].reserve('classify', identity, 'corrected');
  assert.equal(await effects[0].complete('classify', identity, reserved.owner, { id:'stale' }), false);
  assert.equal(await effects[1].complete('classify', identity, replacement.owner, { id:'correct' }), true);
});

function attendance(id) {
  const booking = {
    id, verifiedSalesAppointment:true, assignmentHistoryComplete:true, status:'active', startsAt:at(0), endsAt:at(20),
    assignmentHistory:[{bookingId:id, effectiveAt:at(-10), verified:true, repKey:'rep', rep:{email:'rep@example.com'}}],
    prospect:{email:'guest@example.com'}, roomHistoryComplete:true,
    rooms:[{bookingId:id, accountId:'zoom-a', occurrenceUuid:'room-1', verified:true}],
  };
  const report = {
    accountId:'zoom-a', occurrenceUuid:'room-1', complete:true, final:true, retrievedAt:at(30),
    attendees:[{email:'guest@example.com',joinedAt:at(1),leftAt:at(7)}],
  };
  return {
    applied:{zoomAccountId:'zoom-a',meetingUuid:'room-1',callNumber:'Call 1',attendanceStatus:'rep_no_show'},
    booking, reports:[report], priorAlert:'clear',
  };
}

test('both manager branches share one booking claim and cache the actual delivery receipt', async () => {
  const a = attendance('two-branches');
  const { io, calls } = sinks();
  const dispatch = (callNumber, db) => runManagerAlert({ ...a, applied:{...a.applied,callNumber}, io, effects:db });
  const results = await Promise.all([dispatch('Call 1',effects[0]), dispatch('Call 2+',effects[1])]);
  assert.deepEqual(results.map(r => r.branch), ['upstream_call_1', 'post_coaching_call_2_plus']);
  const replay = await dispatch('Call 2+',effects[1]);
  assert.equal(replay.delivery.result.id, 'message');
  assert.equal(calls.send, 1);
});

test('manager alerts hold incomplete, split-room, prior-alert and conflicting-sales evidence', async () => {
  const { io, calls } = sinks();
  const a = attendance('split-room');
  a.booking.rooms.push({bookingId:a.booking.id,accountId:'zoom-a',occurrenceUuid:'room-2',verified:true});
  const second = { ...a.reports[0], occurrenceUuid:'room-2', attendees:[{email:'rep@example.com',joinedAt:at(0),leftAt:at(9)}] };
  const send = options => runManagerAlert({ ...a, ...options, io, effects:effects[0] });
  assert.equal((await send({})).decision.reason, 'missing_or_conflicting_room_attendance');
  assert.equal((await send({reports:[...a.reports,second]})).decision.reason, 'rep_and_prospect_in_different_rooms');
  const switchRoom = {...second, attendees:[...second.attendees,{email:'guest@example.com',joinedAt:at(8),leftAt:at(12)}]};
  assert.equal((await send({reports:[...a.reports,switchRoom]})).decision.status, 'rep_joined');
  const b = attendance('conflicting');
  assert.equal((await send({...b,priorAlert:'unverified'})).reason, 'prior_alert_requires_reconciliation');
  assert.equal((await send({...b,applied:{...b.applied,decisionCategory:'valid_sales_call',attendanceStatus:'normal'}})).reason,
    'normal_sales_transcript_conflicts_with_absence');
  assert.equal(calls.send, 0);
});

test('complete and partial hourly listings keep each account independent and drain bounded batches', async () => {
  const { io, calls } = sinks();
  const one = recording('batch-one'), two = recording('batch-two',{startsAt:at(2)});
  const scan = (recordings, complete, account='zoom-a') => runHourlyWorkspace({recordings,complete,account,io,limit:1,effects:effects[0]});
  assert.equal((await scan([two,one],true)).counts.deferred_by_limit, 1);
  assert.equal((await scan([one,two],false)).mayAdvanceWatermark, false);
  assert.equal((await scan([one,two],true)).mayAdvanceWatermark, true);
  const separate = recording('batch-one',{account:'zoom-b',legacyWriteKey:true});
  const isolated = sinks();
  assert.equal((await runHourlyWorkspace({recordings:[separate],account:'zoom-b',complete:true,io:isolated.io,limit:1,effects:effects[1]})).counts.processed,1);
  await assert.rejects(scan([one,separate],true), /mixed Zoom accounts/);
  assert.equal(calls.classify, 2);
});

const savedCoverage = process.env.MAGIC_MIKE_SAVED_COVERAGE;
test('saved two-account coverage races all recovery candidates through both ingress paths', { skip: !savedCoverage }, async () => {
  const data = JSON.parse(await readFile(savedCoverage, 'utf8'));
  const accounts = new Map([
    ['Legacy Makers TV LLC', 'ELrPkucySZ2nxcs4fpyAaA'],
    ['Inside Success TV', 'nTC8wAG7SsijjSRAP3IOng'],
  ]);
  const totals = { exactFiles:0, processed:0, oldRejection:0, candidates:0, duplicates:0 };
  let executed = 0;
  for (const entry of data.items) {
    for (const file of entry.exact_files) {
      totals.exactFiles++;
      const r = recording(entry.zoom.uuid, {
        file, account:accounts.get(entry.workspace), onlyReadyFile:entry.exact_files.length === 1,
        legacyWriteKey:entry.workspace === 'Legacy Makers TV LLC',
      });
      const { io, calls, rows } = sinks();
      for (const row of entry.airtable) rows.set(row['Automation Key'], row);
      const pair = await Promise.all([
        runRecording({recording:r, io, effects:effects[0]}),
        runHourlyWorkspace({account:r.account,recordings:[r],complete:true,limit:1,io,effects:effects[1]}),
      ]);
      if (pair[0].action === 'skip_processed' && !calls.write && pair[1].counts.skip_processed) {
        totals.processed++;
      } else if (pair[0].reason === 'prior_rejection_without_file_receipt' && !calls.write &&
          pair[1].counts.prior_rejection_without_file_receipt) {
        totals.oldRejection++;
      } else {
        totals.candidates++;
        executed += calls.write;
        assert.deepEqual([calls.classify,calls.document,calls.write],[1,1,1]);
        assert.equal((await runRecording({recording:r,io,effects:effects[1]})).action,'skip_processed');
        totals.duplicates++;
      }
    }
  }
  assert.equal(data.items.length,2023);
  assert.equal(executed,12);
  assert.deepEqual(totals,{exactFiles:1128,processed:1056,oldRejection:60,candidates:12,duplicates:12});
});

test('an older uncertain effect and an Airtable read error do not starve healthy recordings', async () => {
  const { io, calls } = sinks();
  const stalled = recording('stalled'), unreadable = recording('unreadable'), healthy = recording('healthy');
  await effects[0].reserve('classify', sourceIdentity(stalled), 'possibly dispatched');
  const find = io.findRows;
  io.findRows = async keys => {
    if (keys.primary.includes('unreadable')) throw new Error('read unavailable');
    return find(keys);
  };
  const run = await runHourlyWorkspace({
    account:healthy.account,recordings:[stalled,unreadable,healthy],complete:true,limit:1,io,effects:effects[1],
  });
  assert.deepEqual(run.counts,{unsettled_effect:1,requires_recovery:1,processed:1});
  assert.equal(run.mayAdvanceWatermark,false);
  assert.equal(calls.write,1);
});

test('exact provider readback settles a lost final acknowledgement without another Airtable write', async () => {
  const r = recording('verified-final-readback');
  const { io, calls, rows } = sinks();
  const write = io.writeFinal;
  io.writeFinal = async (...args) => {
    const result = await write(...args);
    rows.get(recordingKeys(r).primary)['Transcript Google Doc ID'] = 'doc';
    throw new Error('test response interrupted');
  };
  await assert.rejects(runRecording({recording:r,io,effects:effects[0]}), /response interrupted/);
  assert.equal(await effects[1].recordingInFlight(sourceIdentity(r)),true);
  const checked = await runHourlyWorkspace({recordings:[r],account:r.account,complete:true,limit:1,io,effects:effects[1]});
  assert.equal(checked.counts.skip_processed,1);
  assert.equal(await effects[1].recordingInFlight(sourceIdentity(r)),false);
  assert.equal(calls.write,1);
});

test('a verified existing pending receipt can be promoted after the pending create acknowledgement was lost', async () => {
  const r = recording('verified-pending-readback');
  const { io, calls, rows } = sinks();
  const write = io.writePending;
  io.writePending = async item => {
    await write(item);
    rows.get(recordingKeys(r).pending)['Processing Status'] = 'Needs Review';
    throw new Error('pending response interrupted');
  };
  await assert.rejects(runPendingRecording({recording:{...r,ready:false},io,effects:effects[0]}), /pending response interrupted/);
  assert.equal(await effects[1].pendingState([r.account,r.uuid]),'in_flight');
  const promoted = await runRecording({recording:r,io,effects:effects[1]});
  assert.equal(promoted.row.id,'pending-row');
  assert.equal(await effects[1].pendingState([r.account,r.uuid]),'complete');
  assert.deepEqual([calls.pending,calls.write],[1,1]);
});

test('burst delivery of the same recording buys one result and makes one final write', async () => {
  const r=recording('concurrent-delivery-burst');
  const {io,calls}=sinks();
  await Promise.all(Array.from({length:32},(_,index)=>
    runRecording({recording:r,io,effects:effects[index%2]})));
  assert.deepEqual([calls.classify,calls.document,calls.write],[1,1,1]);
  assert.equal((await runRecording({recording:r,io,effects:effects[1]})).action,'skip_processed');
});
