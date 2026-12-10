import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const lib = file => readFileSync(new URL(file,import.meta.url),'utf8').replace(/^export /gm,'');
const intent = lib('intent.mjs');
const discovery = lib('discovery.mjs');
const zoom = lib('../intake-reconciliation-isolated/zoom-discovery.mjs');
function branch(node){return [{node:node.name,type:'main',index:0}];}

function editing(snapshot) {
  const workflow = structuredClone(snapshot.activeVersion ?? snapshot);
  const node = name => {
    const n=workflow.nodes.find(n=>n.name===name);
    if(!n) throw Error('Missing expected workflow node '+name);
    return n;
  };
  const add = (name, template, parameters, extra = {}) => {
    if(workflow.nodes.some(n=>n.name===name))throw Error('Duplicate node '+name);
    const n={id:randomUUID(),name,type:template.type,typeVersion:template.typeVersion,
      position:[template.position[0],template.position[1]+160+workflow.nodes.length%7*60],parameters,...extra};
    workflow.nodes.push(n);
    return n;
  };
  const wire=(from,to,i=0)=>{(workflow.connections[from.name]??={main:[]}).main[i]=branch(to);};
  const redirect=(from,to,excluding)=> {
    for(const [name,connection] of Object.entries(workflow.connections)) {
      if(name===excluding)continue;
      for(const edges of connection.main??[])for(const edge of edges??[])if(edge.node===from.name)edge.node=to.name;
    }
  };
  return {workflow,node,add,wire,redirect};
}

export function buildCandidate({intake,recovery,releaseAt,claimOrigin,enableDiscovery=false}) {
  if(!/^https:\/\/[a-z0-9.-]+$/i.test(claimOrigin))throw Error('Claim endpoint origin must be HTTPS');
  const target=editing(intake);
  const repair=editing(recovery);
  const oldPendingKey = "const pending='zoom-pending:'+want['Automation Key'].slice(5,-(want['Recording File ID'].length+1));";
  const correctedPendingKey = `const occurrenceSuffix=':'+want['Zoom Meeting UUID']+':'+want['Recording File ID'];
 const account=want['Automation Key']==='zoom'+occurrenceSuffix?'nTC8wAG7SsijjSRAP3IOng':
  want['Automation Key'].slice(5,-occurrenceSuffix.length);
 const pending='zoom-pending:'+account+':'+want['Zoom Meeting UUID'];`;
  for (const n of repair.workflow.nodes) {
    if (n.parameters.jsCode?.includes(oldPendingKey)) {
      n.parameters.jsCode=n.parameters.jsCode.replace(oldPendingKey,correctedPendingKey);
    }
  }
  const auth=target.node('Claim Classifier Input');
  const code=target.node('MM Checkpoint Airtable Update');
  const conditional=target.node('Create New Transcript?');

  function addClaim(ctx,name,expr) {
    const parameters={...structuredClone(auth.parameters),
      url:claimOrigin+'/api/internal/zoom-airtable-write-claim',body:'={{ JSON.stringify('+expr+') }}'};
    return ctx.add(name,auth,parameters,{credentials:structuredClone(auth.credentials)});
  }

  function guard(ctx, name, type) {
    const writer=ctx.node(name);
    const stem='MM Reconcile '+type;
    const init=ctx.add(stem+' Intent',code,{jsCode:intent+`
const source = $input.all();
return source.map((item,i)=>{
  const raw=item.json;
  const worker=${type==='Repair'};
  const ignored=${type==='Reject'};
  const saved=worker ? $('Read Saved Airtable Update').itemMatching(i).json.payload : null;
  const fields=worker ? saved.fields : ignored ? raw.pendingRowFields : raw;
  const expectedRecordId=worker ? saved.record_id : ignored ? raw.cleanupAirtableRecordId : raw.id;
  const owner=String($execution.id)+':${type}:'+i;
  const identity=writeIntent({fields,owner,writeKind:ignored?'ignored':undefined});
  return {json:{raw,identity,expectedRecordId,expectedDocumentId:fields['Transcript Google Doc ID']},pairedItem:{item:i}};
});`});
    const claim=addClaim(ctx,stem+' Claim','{...$json.identity, expectedRecordId:$json.expectedRecordId||undefined, expectedDocumentId:$json.expectedDocumentId||undefined}');
    const gate=ctx.add(stem+' Route',code,{jsCode:`
return $input.all().flatMap((item,i)=>{
  const base=$(${JSON.stringify(init.name)}).itemMatching(i).json;
  const status=item.json.status;
  if(!['write','settled','superseded','held','retry_preflight'].includes(status))throw Error('Unknown Airtable claim status');
  // The repair lane must run its independent verification even when another
  // writer holds the occurrence. That lane owns the original retry event.
  if(status!=='write' && ${type==='Repair'}) return [{json:{...base.raw,__write:false},pairedItem:{item:i}}];
  if(status!=='write')return [];
  return [{json:{...base.raw,__write:true},pairedItem:{item:i}}];
});`});
    const writeCheck=ctx.add(stem+' Can Write',conditional,{conditions:{options:{version:3,caseSensitive:true,leftValue:'',typeValidation:'strict'},
      conditions:[{id:randomUUID(),leftValue:'={{ $json.__write === true }}',rightValue:true,
        operator:{type:'boolean',operation:'equals'}}],combinator:'and'}});
    const prior=structuredClone(ctx.workflow.connections[writer.name]?.main?.[0]??[]);
    const finalize=ctx.add(stem+' Receipt',code,{jsCode:intent+`
return $input.all().map((item,i)=>{
  const initial=$(${JSON.stringify(init.name)}).itemMatching(i).json;
  const settled=confirmWriteReceipt(initial.identity,item.json,initial.expectedRecordId,initial.expectedDocumentId);
  return {json:{settled},pairedItem:{item:i}};
});`});
    const settle=addClaim(ctx,stem+' Settle','$json.settled');

    ctx.redirect(writer,init);
    ctx.wire(init,claim);
    ctx.wire(claim,gate);
    ctx.wire(gate,writeCheck);
    ctx.wire(writeCheck,writer);
    if(type==='Repair')ctx.wire(writeCheck,ctx.node('Verify Current Intake Record'),1);
    ctx.wire(writer,finalize);
    ctx.wire(finalize,settle);
    if(prior.length)ctx.workflow.connections[settle.name]={main:[prior]};
    writer.retryOnFail=false;
    delete writer.maxTries;
    delete writer.waitBetweenTries;
  }

  guard(target,'Create Airtable Record','Create');
  guard(target,'Update Airtable Record','Update');
  const ignore=target.node('Mark Ignored Reconciliation Pending Row').parameters.columns.value;
  if(!String(ignore['AI Confidence']).includes('cleanupAiConfidence'))throw Error('Ignored-row confidence mapping drifted');
  ignore['AI Confidence']="={{ ['high','medium','low'].includes($json.cleanupAiConfidence) ? $json.cleanupAiConfidence : 'low' }}";
  guard(target,'Mark Ignored Reconciliation Pending Row','Reject');
  guard(repair,'Apply Saved Intake Update','Repair');

  // New forward-only discovery must only be enabled after the shared writer
  // and repair fence have passed the provider-backed graph rehearsal.
  if(enableDiscovery) {
    const schedule=target.node('Schedule Reconciliation');
    for(const suffix of ['',' - Legacy Makers TV LLC']) {
      const oauth=target.node('Get Zoom OAuth Token (Reconciliation)'+suffix);
      const originalWindow=target.node('Build Reconciliation Window'+suffix);
      const readContext=originalWindow.parameters.jsCode
        .split('\n').find(line=>line.includes('return [{ json:'));
      if(!readContext)throw Error('Published Zoom context shape drifted');
      const context=target.add('MM Forward Discovery Context'+suffix,code,{jsCode:discovery+`
const bounds=discoveryWindow({releaseAt:${JSON.stringify(releaseAt)},now:new Date().toISOString()});
const windowStartAt=new Date(bounds.from), windowEndAt=new Date(bounds.until), goLiveAt=new Date(${JSON.stringify(releaseAt)});
const windowStart=windowStartAt, windowEnd=windowEndAt, goLive=goLiveAt, LOOKBACK_DAYS=2;
${readContext}`});
      const login=target.add('MM Forward Discovery OAuth'+suffix,oauth,structuredClone(oauth.parameters),
        {credentials:structuredClone(oauth.credentials)});
      const list=target.add('MM Forward Inventory'+suffix,code,{jsCode:zoom+'\n'+discovery+`
const cfg=$(${JSON.stringify(context.name)}).first().json;
const token=$input.first().json.access_token;
if(!token)throw Error('Zoom token was not returned');
const base='https://api.zoom.us/v2';
const get=async (path,query)=>{
  const q=Object.entries(query).filter(([,v])=>v!=='').map(([k,v])=>encodeURIComponent(k)+'='+encodeURIComponent(v)).join('&');
  return this.helpers.httpRequest({method:'GET',url:base+path+'?'+q,
    headers:{Authorization:'Bearer '+token},json:true,timeout:12000});
};
const found=await discoverReadyRecordings({account:cfg.zoomAccountId,groupId:cfg.zoomSalesGroupId,get,
  from:cfg.windowStartAt,until:cfg.windowEndAt});
if(!found.complete)throw Error('Zoom forward inventory was incomplete');
const items=[];
for(const recording of found.recordings.sort((a,b)=>Date.parse(a.startsAt)-Date.parse(b.startsAt)
  || a.uuid.localeCompare(b.uuid) || a.file.localeCompare(b.file))){
  const ready=makeReadyIntakeItem({baseline:{...cfg,accountQualified:${Boolean(suffix)}},recording,token});
  items.push({json:{...ready,__mmForwardDiscovery:true},pairedItem:{item:0}});
}
return items;`});
      target.workflow.connections[schedule.name].main[0].push(...branch(context));
      target.wire(context,login);
      target.wire(login,list);
      target.wire(list,target.node('Prepare Reconciliation Airtable Precheck'+suffix));
      const eligible=target.node('Reconciliation Needs Processing?'+suffix);
      const fetchContext=target.node('Fetch Zoom Context');
      if(!target.workflow.connections[eligible.name].main[0].some(edge=>edge.node===fetchContext.name)) {
        throw Error('Published reconciliation fan-in drifted');
      }
      const group=target.add('MM Group Discovery Checks'+suffix,code,{jsCode:`
const groups = new Map();
$input.all().forEach((item,i)=>{
  const raw=item.json;
  const account=raw.zoomAccountId;
  if(!account)throw Error('Missing Zoom discovery workspace');
  const buckets=groups.get(account)??[];
  if(!buckets.length||buckets.at(-1).length>=100)buckets.push([]);
  buckets.at(-1).push({raw,index:i});
  groups.set(account,buckets);
});
return [...groups].flatMap(([account,buckets])=>buckets.map(bucket=>({
  json:{account,items:bucket.map(x=>x.raw),candidates:bucket.map(x=>({
    occurrence:x.raw.meetingUuid,file:x.raw.recordingFileId,
  }))},pairedItem:bucket.map(x=>({item:x.index})),
}))); `});
      const inspect=addClaim(target,'MM Read Exact Classification Receipts'+suffix,
        "{action:'discovery',account:$json.account,candidates:$json.candidates}");
      const cap=target.add('MM Bound New Discovery'+suffix,code,{jsCode:`
let discovered=0;
return $input.all().flatMap((item,index)=>{
  const excluded=item.json.excluded;
  if(!Array.isArray(excluded))throw Error('Missing exact discovery receipt list');
  const original=$(${JSON.stringify(group.name)}).itemMatching(index).json.items;
  const keys=new Set(original.map(x=>x.automationKey));
  if(excluded.some(key=>!keys.has(key)))throw Error('Discovery receipt returned outside the expected source batch');
  const terminal=new Set(excluded);
  return original.flatMap(raw=>{
    if(raw.__mmForwardDiscovery===true&&(terminal.has(raw.automationKey)||++discovered>2))return [];
    return [{json:raw,pairedItem:{item:index}}];
  });
});`});
      const dispatch=target.add('MM Is Forward Discovery'+suffix,conditional,{conditions:{
        options:{version:3,caseSensitive:true,leftValue:'',typeValidation:'strict'},
        conditions:[{id:randomUUID(),leftValue:'={{ $json.__mmForwardDiscovery === true }}',rightValue:true,
          operator:{type:'boolean',operation:'equals'}}],combinator:'and',
      }});
      target.wire(eligible,dispatch);
      target.wire(dispatch,group);
      target.wire(dispatch,fetchContext,1);
      target.wire(group,inspect);
      target.wire(inspect,cap);
      target.wire(cap,fetchContext);
    }
  }
  return {intake:target.workflow,recovery:repair.workflow};
}

if (process.argv[1] && process.argv[1].endsWith('build-workflow.mjs')) {
  const [intake,recovery,out]=process.argv.slice(2);
  const read=p=>JSON.parse(readFileSync(p,'utf8'));
  const bundle=buildCandidate({intake:read(intake),recovery:read(recovery),releaseAt:'2099-01-01T00:00:00Z',
    claimOrigin:'https://example.invalid',enableDiscovery:false});
  writeFileSync(out,JSON.stringify(bundle),{mode:0o600});
}
