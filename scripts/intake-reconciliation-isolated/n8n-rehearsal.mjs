import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { buildRehearsalWorkflow, rehearsalId } from './n8n-workflow.mjs';
import { IntakeEffects } from './effects.mjs';
import { runHourlyWorkspace } from './hourly.mjs';
import { runRecording, runPendingRecording, runManagerAlert, sourceIdentity } from './isolated-intake.mjs';
import { discoverReadyRecordings } from './zoom-discovery.mjs';
import { providerSandbox } from './provider-sandbox.mjs';
import { recordingKeys } from './recording-plan.mjs';

const [baseline, deps, savedRooms] = process.argv.slice(2);
const provider=process.env.MM_INTAKE_PROVIDER_TABLE ? providerSandbox({
  table:process.env.MM_INTAKE_PROVIDER_TABLE, jobs:process.env.MM_INTAKE_PROVIDER_JOBS,
  airtableScript:process.env.MM_INTAKE_PROVIDER_SCRIPT,
}) : null;
if (provider && savedRooms) throw Error('Provider rehearsals may only use synthetic sources');
if (!baseline || !deps) throw new Error('Supply the private published workflow snapshot and test dependency directory');
const require = createRequire(join(deps,'package.json'));
const { default: EmbeddedPostgres } = await import(pathToFileURL(require.resolve('embedded-postgres')));
const { Pool } = require('pg');
const runPrefix=process.env.MM_INTAKE_RUN_PREFIX??'';
if (provider && !/^[a-z0-9]+-$/.test(runPrefix)) throw Error('Supply a unique synthetic run prefix');
const captured = savedRooms
  ? JSON.parse(await readFile(savedRooms,'utf8'))
  : null;
if (savedRooms && !captured) throw Error('Historical switch fixture missing');
const published = JSON.parse(await readFile(baseline,'utf8'));
const source = published.activeVersion ?? published;
const code = name => source.nodes.find(node=>node.name===name).parameters.jsCode;
const apply = new Function('$input','$',code('Apply AI Sales Call Classification'));
const prepare = new Function('$input','Date',code('Prepare Airtable Write'));
const exec = promisify(execFile);
const dir = await mkdtemp(join(tmpdir(),'intake-n8n-'));
const bind = async server => {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return server.address().port;
};
const port = async () => {
  const socket = createServer();
  const p = await bind(socket);
  await new Promise(resolve=>socket.close(resolve));
  return p;
};
let pg, pools, n8n, service;
const started = [];
const receipt = [];
const trace = [];
const failures = [];
const inventory = new Map();
const rows = new Map();
const faults = new Set();
const clock = '2026-12-10';
const at = hour => clock+'T'+hour+'Z';
const sourceKey = r => JSON.stringify(sourceIdentity(r));
const signals = new Map();
function pause(key, stage) {
  let resolve;
  const release=new Promise(done=>{resolve=done});
  signals.set(key,{stage,release,resolve});
  return resolve;
}
async function step(kind,r,channel) {
  const key = sourceKey(r);
  trace.push({kind,key,channel});
  const signal = signals.get(key);
  if (signal?.stage===kind) await signal.release;
}
const mockFile = (id='vtt-a')=>({id,file_type:'TRANSCRIPT',status:'completed',download_url:'isolated-file'});
const meeting = (uuid, files=[mockFile()])=>({
  uuid:runPrefix+uuid,id:123,host_id:'rep',account_id:'test',topic:'Isolated Call',start_time:at('13:00:00'),recording_files:files,
});
function intakeRecording(account, object, file) {
  return {account,uuid:object.uuid,file:file?.id,ready:!!file,closer:true,onlyReadyFile:object.recording_files.length===1,
    legacyWriteKey:account==='legacy',startsAt:object.start_time};
}
const rowsFor = keys => [keys.primary,keys.legacy,keys.pending].flatMap(key=>rows.has(key)?[rows.get(key)]:[]);
function sinks(channel) {
  const proof = (id,r)=>({id,source:sourceIdentity(r)});
  return {
    findRows:async keys=>provider ? provider.airtable('find',{keys:Object.values(keys)}) : rowsFor(keys),
    findOccurrenceRows:async r=>provider ? provider.airtable('occurrence',{account:r.account,uuid:r.uuid}) : [...rows.values()].filter(row=>row.account===r.account && row['Zoom Meeting UUID']===r.uuid),
    inputVersion:async ()=>'published-sonnet-prompt-and-identical-transcript',
    classifyWithSonnet:async r=>{
      await step('sonnet',r,channel);
      const raw = {is_sales_call:true,decision_category:'valid_sales_call',call_number:'Call 1',
        attendance_status:'normal',confidence:'high',reason:'isolated frozen Sonnet-shaped output'};
      const original={meetingUuid:r.uuid,recordingFileId:r.file,zoomAccountId:r.account,meetingTitle:'Isolated Call',
        hostId:'rep',repName:'Isolated Rep',repEmail:'rep@example.test',clientName:'Isolated Prospect'};
      const [item]=apply({all:()=>[{json:{output:raw}}]},()=>({itemMatching:()=>({json:original})}));
      return {...proof('sonnet-'+r.file,r),applied:item.json};
    },
    getOrCreateDocument:async r=>{
      await step('document',r,channel);
      const doc=provider ? await provider.createDocument(r) : {id:'private-test-document-'+r.file};
      return {...proof(doc.id,r),url:doc.url};
    },
    writePending:async r=>{
      await step('pending',r,channel);
      const key = recordingKeys(r).pending;
      const fields={Name:'Intake QA '+r.uuid,'Zoom Account':r.account,'Automation Key':key,
        'Zoom Meeting UUID':r.uuid,'Processing Status':'Needs Review',Source:channel};
      const written=provider ? await provider.airtable('write',{fields}) : {id:'pending-'+r.uuid,account:r.account,...fields};
      rows.set(key,written);
      return {id:written.id,source:[r.account,r.uuid]};
    },
    writeFinal:async (r,plan,classification,doc)=>{
      await step('airtable',r,channel);
      const pendingKey=recordingKeys(r).pending;
      if (plan.pendingMatch) {
        const candidates=await sinks(channel).findRows(recordingKeys(r));
        const guarded=candidates.filter(row=>row['Automation Key']===pendingKey);
        assert.equal(guarded.length,1);
        assert.equal(guarded[0].id,plan.row.id);
        assert.equal(guarded[0]['Zoom Meeting UUID'],r.uuid);
        assert.ok(!guarded[0]['Recording File ID']);
      }
      const existing = plan.pendingMatch ? null : plan.row;
      const [row] = prepare({all:()=>[{json:{
        ...classification.applied,automationKey:plan.writeKey,existingRecordId:existing?.id,existingFields:existing,
        documentUrl:doc.url??('urn:test:'+doc.id),documentId:doc.id,source:channel,
      }}]},Date);
      assert.equal(row.json['Zoom Meeting UUID'],r.uuid);
      assert.equal(row.json['Recording File ID'],r.file);
      assert.equal(row.json['Automation Key'],plan.writeKey);
      if (plan.pendingMatch) rows.delete(pendingKey);
      const fields={...row.json,Name:'Intake QA '+r.uuid,'Zoom Account':r.account};
      const written=provider ? await provider.airtable('write',{record:plan.row?.id,fields})
        : {...fields,id:plan.row?.id || 'final-'+r.uuid,account:r.account};
      assert.equal(written['Automation Key'],plan.writeKey);
      assert.equal(written['Transcript Google Doc ID'],doc.id);
      rows.set(plan.writeKey,written);
      if (faults.has(r.uuid)) throw new Error('test: Airtable accepted but acknowledgement was lost');
      return proof(written.id,r);
    },
    noteRecovery:async r=>step('recovery',r,channel),
    sendAlert:async (branch,decision)=>{
      trace.push({kind:'slack',key:decision.bookingId,channel,branch});
      return {id:'simulated-message-'+decision.bookingId,bookingId:decision.bookingId};
    },
  };
}
const wait = async (pred,description,ms=provider ? 50000 : 20000) => {
  const end=Date.now()+ms;
  do {
    if (failures.length) throw Error(failures[0]);
    const result=pred();
    if (result) return result;
    await delay(20);
  } while (Date.now()<end);
  throw Error('Timed out waiting for '+description+' '+JSON.stringify(
    receipt.slice(-8).map(x=>({account:x.account,source:x.source,executionId:x.executionId,
      result:x.result.action??x.result.counts}))));
};
function capturedAttendance(side) {
  const source=captured[side];
  assert.equal(source.row['Meeting ID'],source.booking.expectedMeetingId);
  const uuid=source.row['Zoom Meeting UUID'];
  const {id,startsAt,endsAt,assignmentEffectiveAt}=source.booking;
  const room={bookingId:id,accountId:'main',occurrenceUuid:uuid,verified:true,
    verifiedProspectGuestKeys:['known-guest']};
  const email=captured.alternate.row['Rep Email'];
  assert.ok(email);
  const party=source.row['Client Name'].toLowerCase();
  return {
    uuid,
    booking:{id,verifiedSalesAppointment:true,status:'active',assignmentHistoryComplete:true,roomHistoryComplete:true,
      startsAt,endsAt,
      rooms:[room],prospect:{},assignmentHistory:[{
        bookingId:id,repKey:'recorded-rep',rep:{email},verified:true,effectiveAt:assignmentEffectiveAt,
      }]},
    reports:[{...room,complete:true,final:true,retrievedAt:source.booking.retrievedAt,
      attendees:source.past.map(person=>({
        email:person.user_email || person.email,joinedAt:person.join_time,leftAt:person.leave_time,
        verifiedGuestKey:(person.name||person.user_name||'').toLowerCase()===party?'known-guest':undefined,
      }))}],
    priorAlert:'clear',
  };
}
function formattedAttendance(uuid,mode) {
  const id='appointment-'+uuid;
  const room={bookingId:id,accountId:'main',occurrenceUuid:uuid,verified:true};
  const alternate={...room,occurrenceUuid:uuid+'-alternate'};
  const report={...room,complete:true,final:true,retrievedAt:at('14:00:00'),attendees:[
    {email:'cast@example.test',joinedAt:at('13:01:00'),leftAt:at('13:06:00')},
  ]};
  const rep={email:'rep@example.test',joinedAt:at('13:03:00'),leftAt:at('13:20:00')};
  const follows={email:'cast@example.test',joinedAt:at('13:07:00'),leftAt:at('13:20:00')};
  return {
    booking:{id,verifiedSalesAppointment:true,status:'active',assignmentHistoryComplete:mode!=='unknown',
      startsAt:at('13:00:00'),endsAt:at('13:30:00'),roomHistoryComplete:true,rooms:mode==='switch'?[room,alternate]:[room],
      prospect:{email:'cast@example.test'},assignmentHistory:[
        {bookingId:id,repKey:'old-rep',rep:{email:'old-rep@example.test'},verified:true,effectiveAt:at('12:00:00')},
        {bookingId:id,repKey:'new-rep',rep:{email:rep.email},verified:true,effectiveAt:at('12:40:00')},
      ]},
    reports:mode==='switch'?[report,{...report,...alternate,attendees:[rep,follows]}]:[report],
    priorAlert:'clear',
  };
}
try {
  const pgPort=await port();
  const database={port:pgPort,host:'127.0.0.1',user:'rehearsal',password:randomUUID()};
  pg=new EmbeddedPostgres({...database,databaseDir:join(dir,'database'),onLog(){}});
  await pg.initialise();
  await pg.start();
  pools=[new Pool({...database,database:'postgres'}),new Pool({...database,database:'postgres'})];
  await pools[0].query(await readFile(new URL('./effects.sql',import.meta.url),'utf8'));
  const workers=pools.map(pool=>new IntakeEffects(pool));
  service=createServer(async (req,res)=>{
    try {
      let raw='';
      for await (const chunk of req) raw+=chunk;
      if (req.method!=='POST') throw Error('Unexpected local request');
      const body=JSON.parse(raw);
      let result;
      if (req.url==='/discover') {
        const objects=inventory.get(body.account) || [];
        // Each armed fixture batch belongs to one timer execution. A later
        // tick can be armed separately to probe a deliberate retry.
        inventory.delete(body.account);
        const get=async path=>path.startsWith('/groups/')?{members:[{id:'rep'}]}:{meetings:objects};
        const batch=await discoverReadyRecordings({account:body.account,groupId:'test',get,
          from:at('12:00:00'),until:at('15:00:00'),legacyWriteKey:body.account==='legacy'});
        result={...batch,enabled:objects.length>0,source:'hourly',executionId:body.executionId};
      } else if (req.url==='/process' && body.source==='hourly') {
        started.push({source:'hourly',executionId:body.executionId,account:body.account});
        result=await runHourlyWorkspace({...body,limit:5,io:sinks('hourly'),effects:workers[1]});
        receipt.push({source:'hourly',executionId:body.executionId,account:body.account,result});
      } else if (req.url==='/process' && body.source==='webhook') {
        if (!body.isSupportedTranscriptEvent) {
          result={action:'ignore'};
        } else {
          const object=body.rawWebhook.body.payload.object;
          const file=body.recordingFiles.find(item=>item.file_type==='TRANSCRIPT'&&item.status==='completed');
          const recording=intakeRecording(body.zoomAccountId,object,file);
          started.push({source:'webhook',executionId:body.executionId,account:recording.account,uuid:recording.uuid});
          const input={recording,io:sinks('webhook'),effects:workers[0]};
          try {
            result = file ? await runRecording(input) : await runPendingRecording(input);
          } catch (error) {
            if (!faults.has(recording.uuid)) throw error;
            result={action:'unsettled_after_timeout'};
          }
          const test=body.rawWebhook.body.testAttendance;
          if (test) result.alert = await runManagerAlert({
            ...(test.captured ? capturedAttendance(test.mode) : formattedAttendance(recording.uuid,test.mode)),
            applied:{zoomAccountId:recording.account,meetingUuid:recording.uuid,callNumber:test.call,attendanceStatus:'rep_no_show'},
            io:input.io,effects:input.effects,
          });
          receipt.push({source:'webhook',executionId:body.executionId,account:recording.account,uuid:recording.uuid,result});
        }
      } else throw Error('Unknown local route');
      res.writeHead(200,{'content-type':'application/json'});
      res.end(JSON.stringify(result));
    } catch (error) {
      failures.push(error.message);
      res.writeHead(500,{'content-type':'application/json'});
      res.end(JSON.stringify({error:'isolated service failure'}));
    }
  });
  const fixturePort=await bind(service);
  const n8nPort=await port();
  const origin='http://127.0.0.1:'+n8nPort;
  const workflow=buildRehearsalWorkflow({published,origin:'http://127.0.0.1:'+fixturePort});
  const workflowPath=join(dir,'workflow.json');
  await writeFile(workflowPath,JSON.stringify(workflow),{mode:0o600});
  const env={
    PATH:process.env.PATH,N8N_USER_FOLDER:dir,N8N_LISTEN_ADDRESS:'127.0.0.1',N8N_HOST:'127.0.0.1',N8N_PORT:String(n8nPort),
    N8N_PROTOCOL:'http',N8N_SECURE_COOKIE:'false',DB_TYPE:'sqlite',N8N_DIAGNOSTICS_ENABLED:'false',
    N8N_VERSION_NOTIFICATIONS_ENABLED:'false',N8N_TEMPLATES_ENABLED:'false',N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS:'true',
    N8N_PERSONALIZATION_ENABLED:'false',N8N_PUBLIC_API_DISABLED:'true',N8N_RUNNERS_ENABLED:'true',
    N8N_RUNNERS_TASK_BROKER_PORT:String(await port()),N8N_RUNNERS_AUTH_TOKEN:randomUUID(),
  };
  await exec('n8n',['import:workflow','--input='+workflowPath],{env,timeout:45000});
  await exec('n8n',['update:workflow','--id='+rehearsalId,'--active=true'],{env,timeout:45000});
  n8n=spawn('n8n',['start'],{env,stdio:['ignore','pipe','pipe']});
  const logs=[];
  for(const stream of [n8n.stdout,n8n.stderr]) stream.on('data',chunk=>logs.push(String(chunk)));
  try {
    await wait(()=>logs.join('').includes('Activated workflow'),'activation of the isolated workflow');
  } catch (error) {
    throw new Error(error.message+' '+logs.join('').slice(-3000));
  }

  const hook=async (account,object,testAttendance)=>{
    const response=await fetch(origin+'/webhook/magic-mike-intake-'+account,{
      method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({event:'recording.transcript_completed',payload:{object},testAttendance}),
    });
    assert.equal(response.status,200,'n8n acknowledged the local webhook');
  };
  const received=(uuid,f)=>receipt.find(x=>x.uuid===uuid && (!f||f(x)));
  const verify=(object,account)=>{
    const key=sourceKey(intakeRecording(account,object,object.recording_files[0]));
    const effects=trace.filter(event=>event.key===key).map(e=>e.kind);
    assert.equal(effects.filter(kind=>kind==='sonnet').length,1);
    assert.equal(effects.filter(kind=>kind==='document').length,1);
    assert.equal(effects.filter(kind=>kind==='airtable').length,1);
  };
  const a=meeting('webhook-first');
  const releaseA=pause(sourceKey(intakeRecording('main',a,a.recording_files[0])),'airtable');
  await hook('main',a);
  await wait(()=>trace.find(e=>e.kind==='airtable'&&e.channel==='webhook'),'webhook in Airtable write');
  inventory.set('main',[a]);
  const aHourly=await wait(()=>receipt.find(e=>e.source==='hourly'&&e.account==='main'&&e.result.counts.unsettled_effect),'hourly saw webhook in-flight');
  releaseA();
  const aHook=await wait(()=>received(a.uuid),'first webhook completed');
  inventory.delete('main');
  assert.notEqual(aHourly.executionId,aHook.executionId);
  verify(a,'main');

  const b=meeting('hourly-first');
  const releaseB=pause(sourceKey(intakeRecording('legacy',b,b.recording_files[0])),'sonnet');
  inventory.set('legacy',[b]);
  await wait(()=>trace.find(e=>e.kind==='sonnet'&&e.channel==='hourly'&&e.key.includes(b.uuid)),'hourly inside Sonnet');
  await hook('legacy',b);
  const bHook=await wait(()=>received(b.uuid),'legacy webhook duplicate completed');
  assert.equal(bHook.result.reason,'in_flight');
  releaseB();
  const bHourly=await wait(()=>receipt.find(e=>e.source==='hourly'&&e.account==='legacy'&&e.result.counts.processed),'legacy hourly completed');
  inventory.delete('legacy');
  assert.notEqual(bHourly.executionId,bHook.executionId);
  verify(b,'legacy');

  const collision=meeting('identical-source-ids');
  await hook('main',collision);
  await wait(()=>received(collision.uuid,e=>e.account==='main'),'main account exact row');
  inventory.set('main',[collision]);
  inventory.set('legacy',[collision]);
  const legacyPair=await wait(()=>receipt.find(e=>e.source==='hourly'&&e.account==='legacy'&&
    e.result.counts.processed&&receipt.some(x=>x.source==='hourly'&&x.account==='main'&&x.executionId===e.executionId)),
    'batched hourly run preserves both account items');
  assert.equal(receipt.find(e=>e.executionId===legacyPair.executionId&&e.account==='main').result.counts.skip_processed,1);
  inventory.delete('main');
  inventory.delete('legacy');
  verify(collision,'main');
  verify(collision,'legacy');

  const pending=meeting('pending-promotion',[]);
  await hook('main',pending);
  const pendingStart=await wait(()=>received(pending.uuid,e=>e.result.action==='pending_logged'),'pending receipt');
  pending.recording_files=[mockFile()];
  inventory.set('main',[pending]);
  await wait(()=>rows.get('zoom:'+pending.uuid+':vtt-a'),'pending promotion');
  inventory.delete('main');
  assert.equal(rows.get('zoom:'+pending.uuid+':vtt-a').id,pendingStart.result.pending.result.id);
  assert.equal(rows.has('zoom-pending:main:'+pending.uuid),false);
  verify(pending,'main');

  const uncertain=meeting('lost-ack');
  faults.add(uncertain.uuid);
  await hook('main',uncertain);
  await wait(()=>received(uncertain.uuid,e=>e.result.action==='unsettled_after_timeout'),'lost Airtable acknowledgement');
  await hook('main',uncertain);
  await wait(()=>received(uncertain.uuid,e=>e.result.action==='skip_processed'),'verified readback on duplicate');
  const uncertainRecording=intakeRecording('main',uncertain,uncertain.recording_files[0]);
  assert.equal(await workers[0].recordingInFlight(sourceIdentity(uncertainRecording)),false);

  verify(uncertain,'main');

  const noShow=meeting('confirmed-absence');
  await Promise.all(['Call 1','Call 2+'].map(call=>hook('main',noShow,{call,mode:'absence'})));
  await wait(()=>receipt.filter(e=>e.uuid===noShow.uuid).length===2,'both manager routes');
  const attempts=receipt.filter(e=>e.uuid===noShow.uuid).map(e=>e.result.alert);
  assert.deepEqual(new Set(attempts.map(x=>x.branch)), new Set(['upstream_call_1','post_coaching_call_2_plus']));
  assert.ok(attempts.every(x=>x.decision.assignedRepKey==='new-rep'));
  assert.equal(trace.filter(e=>e.kind==='slack'&&e.key==='appointment-'+noShow.uuid).length,1);
  for(const mode of ['switch','unknown']) {
    const visit=meeting('attendance-'+mode);
    await hook('main',visit,{call:'Call 2+',mode});
    const done=await wait(()=>received(visit.uuid),mode+' attendance');
    assert.equal(done.result.alert.action,'held');
  }
  const historical=[];
  if(captured){
    for(const side of ['primary','alternate']){
      const visit=capturedAttendance(side);
      const call=side==='primary'?'Call 2+':'Call 1';
      await hook('main',meeting(visit.uuid),{call,mode:side,captured:true});
      const done=await wait(()=>received(visit.uuid),side+' historical room');
      const outcome=done.result.alert;
      assert.equal(outcome.action,'held');
      assert.equal(outcome.decision.status,side==='primary'?'review':'rep_joined_late');
      historical.push(outcome.decision.status);
    }
  }
  assert.equal(trace.filter(e=>e.kind==='slack').length,1);
  const verifiedExecutionIds = [aHook.executionId,aHourly.executionId,bHook.executionId,bHourly.executionId,legacyPair.executionId];
  assert.ok(verifiedExecutionIds.every(id=>/^\d+$/.test(id)));
  const databaseFile = join(dir,'.n8n','database.sqlite');
  const query = 'SELECT id, mode, status FROM execution_entity WHERE id IN ('+verifiedExecutionIds.join(',')+')';
  const nativeReceipts = JSON.parse((await exec('sqlite3',['-readonly','-json',databaseFile,query])).stdout);
  assert.equal(nativeReceipts.length,verifiedExecutionIds.length);
  assert.ok(nativeReceipts.every(row=>row.status==='success'));
  assert.deepEqual(new Set(nativeReceipts.map(row=>row.mode)),new Set(['webhook','trigger']));
  let providerReceipts;
  if(provider){
    providerReceipts=(await provider.airtable('list')).filter(r=>r['Zoom Meeting UUID']?.startsWith(runPrefix));
    assert.equal(providerReceipts.length,rows.size);
    assert.equal(new Set(providerReceipts.map(r=>r['Automation Key'])).size,rows.size);
    assert.equal(new Set(providerReceipts.map(r=>r['Transcript Google Doc ID'])).size,rows.size);
    for(const r of providerReceipts){
      const expected=rows.get(r['Automation Key']);
      assert.ok(expected);
      assert.equal(r.id,expected.id);
      assert.equal(r['Processing Status'],'Processed');
      assert.equal(r['Meeting Transcript Link'],expected['Meeting Transcript Link']);
    }
  }
  console.log(JSON.stringify({nativeReceipts,providerRows:providerReceipts?.length,
    providerDocIds:providerReceipts?.map(r=>r['Transcript Google Doc ID']),workflowVersion:published.activeVersionId,workflowCount:1,
    webhookFirst:aHook.executionId,hourlyOverlap:aHourly.executionId,hourlyFirst:bHourly.executionId,webhookOverlap:bHook.executionId,
    matchingWrites:6,sameIdentifiersStayInTheirAccounts:true,historicalRoomOutcomes:historical,managerBranches:attempts.length,slackStubWrites:1,unknownBookingHeld:true,roomSwitchHeld:true,
    observedIngressExecutions:new Set(started.map(x=>x.executionId)).size},null,2));
} finally {
  if(n8n && n8n.exitCode===null){n8n.kill('SIGTERM'); await once(n8n,'exit');}
  if(service) await new Promise(resolve=>service.close(resolve));
  await Promise.all(pools?.map(pool=>pool.end()) ?? []);
  if(pg) await pg.stop();
  await rm(dir,{recursive:true,force:true});
}
