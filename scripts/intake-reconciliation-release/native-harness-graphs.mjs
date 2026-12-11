import {randomUUID} from 'node:crypto';
import {buildCandidate} from './build-workflow.mjs';

const main='appNIvRt5uouRrcZ6';
const calls='tblD1VHKC49agh9QZ';
const productionClaim='https://example.invalid/api/internal/zoom-airtable-write-claim';
const dir='/api/internal/zoom-airtable-write-claim';
const workflowIds=['MmNativeIntake01','MmNativeRepair01'];

export function nativeGraphs({intake,recovery,origin,base,table,airtableCredential,claimCredential,compatHttp=false}) {
  if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)||base!=='appJU1raDmMiCXGPC'||!/^tbl[A-Za-z0-9]+$/.test(table)) {
    throw Error('Sandbox-only native rehearsal configuration required');
  }
  const candidates=buildCandidate({intake,recovery,releaseAt:'2026-12-10T00:00:00Z',
    claimOrigin:'https://example.invalid',enableDiscovery:true});
  function subset(original,side,pick) {
    const workflow={id:workflowIds[side],name:side?'QA Native Repair':'QA Native Intake',active:false,
      nodes:[],connections:{},settings:{timezone:'UTC',executionOrder:'v1',saveDataSuccessExecution:'all',saveDataErrorExecution:'all'}};
    function add(name,type,typeVersion,parameters) {
      const n={name,type:'n8n-nodes-base.'+type,typeVersion,id:randomUUID(),
        position:[160*workflow.nodes.length,250],parameters};
      workflow.nodes.push(n);
      return n;
    }
    const node=name=>workflow.nodes.find(n=>n.name===name);
    const append=(a,b,output=0)=>{
      const list=(workflow.connections[a]??={main:[]}).main;
      (list[output]??=[]).push({node:b,type:'main',index:0});
    };
    for(const originalNode of original.nodes.filter(pick)){
      const n=JSON.parse(JSON.stringify(originalNode).replaceAll(productionClaim,origin+dir)
        .replaceAll(main,base).replaceAll(calls,table).replaceAll('"mode":"list"','"mode":"id"'));
      if(compatHttp && n.type==='n8n-nodes-base.httpRequest' && n.typeVersion===4.4)n.typeVersion=4.2;
      if(n.credentials?.airtableTokenApi)n.credentials={airtableTokenApi:airtableCredential};
      if(n.credentials?.httpHeaderAuth)n.credentials={httpHeaderAuth:claimCredential};
      if(n.type==='n8n-nodes-base.code' && n.onError && side)delete n.onError;
      workflow.nodes.push(n);
    }
    for(const [name,{main:outputs=[]}] of Object.entries(original.connections)){
      if(!node(name))continue;
      outputs.forEach((out,i)=>{
        for(const e of out??[])if(node(e.node))append(name,e.node,i);
      });
    }
    const hook=add('Synthetic Test Ingress','webhook',2.1,{
      path:side?'mm-qa-native-repair':'mm-qa-native-intake',httpMethod:'POST',responseMode:'onReceived',options:{}});
    hook.webhookId=randomUUID();
    const unpack=add('Unpack Test Fixture','code',2,{jsCode:'return $input.all().map(item=>({json:item.json.body}));'});
    append(hook.name,unpack.name);
    return {workflow,node,append,add,unpack};
  }

  const intakeNodes=new Set(['Prepare Airtable Write','Existing Airtable Record?','MM Checkpoint Airtable Update',
    'Final Pre-Create Airtable Key Search','Attach Final Pre-Create Search Result','Final Existing Airtable Record?',
    'Update Airtable Record','Create Airtable Record','Prepare Ignored Reconciliation Cleanup','Has Ignored Reconciliation Pending Row?',
    'Mark Ignored Reconciliation Pending Row','Schedule Reconciliation','MM Group Discovery Checks',
    'MM Forward Discovery Context','MM Forward Inventory',
    'Prepare Reconciliation Airtable Precheck','Search Reconciliation Existing Airtable',
    'Attach Reconciliation Precheck Result','Reconciliation Needs Processing?',
    'MM Is Forward Discovery','MM Read Exact Classification Receipts','MM Bound New Discovery']);
  const repairNodes=new Set(['Read Saved Airtable Update','Read Current Intake Record','Guard Saved Intake Update',
    'Needs Intake Update?','Apply Saved Intake Update','Verify Current Intake Record','Confirm Saved Intake Update']);
  const a=subset(candidates.intake,0,n=>intakeNodes.has(n.name)||n.name.startsWith('MM Reconcile '));
  const b=subset(candidates.recovery,1,n=>repairNodes.has(n.name)||n.name.startsWith('MM Reconcile '));

  // Keep the inventory probe and the synthetic data dispatch independent.
  // The probe fixture stops before the document stage and cannot authorize a write.
  delete a.workflow.connections['MM Forward Inventory'];
  delete a.workflow.connections['Schedule Reconciliation'];
  // Keep the actual scheduler, while advancing its cadence in the sandbox.
  a.node('Schedule Reconciliation').parameters.rule.interval=[{field:'seconds',secondsInterval:3}];
  const get=a.add('Read Synthetic Zoom Inventory','httpRequest',4.2,{url:origin+'/fixture',options:{timeout:5000}});
  const flatten=a.add('Unpack Scheduled Items','code',2,{jsCode:'return ($input.first().json.items || []).map(json=>({json}));'});
  a.append('Schedule Reconciliation',get.name);
  a.append(get.name,flatten.name);
  const pending=a.add('Unpack Pending Scheduled Items','code',2,{jsCode:'return ($input.first().json.pending || []).map(json=>({json}));'});
  a.append(get.name,pending.name);
  a.append(flatten.name,'Prepare Reconciliation Airtable Precheck');
  a.append(pending.name,'Prepare Reconciliation Airtable Precheck');
  a.append('MM Is Forward Discovery','Prepare Airtable Write',1);
  const skipped=a.add('Observe Completed Precheck','httpRequest',4.2,{method:'POST',url:origin+'/precheck-receipt',
    sendBody:true,specifyBody:'json',jsonBody:'={{ JSON.stringify({ key:$json.automationKey, record:$json.reconciliationPrecheckRecordId }) }}',
    options:{timeout:10000}});
  a.append('Reconciliation Needs Processing?',skipped.name,1);
  a.append('MM Bound New Discovery','Prepare Airtable Write');
  const inventory=a.add('Synthetic Inventory Probe','webhook',2.1,{path:'mm-qa-native-inventory',
    httpMethod:'POST',responseMode:'onReceived',options:{}});
  inventory.webhookId=randomUUID();
  const token=a.add('Define Synthetic Zoom Token','code',2,{jsCode:"return [{json:{access_token:'native-qa-only'}}];"});
  const count=a.add('Observe Zoom Inventory Items','httpRequest',4.2,{method:'POST',url:origin+'/inventory-receipt',
    sendBody:true,specifyBody:'json',jsonBody:'={{ JSON.stringify({ key:$json.automationKey }) }}',options:{timeout:10000}});
  const listing=a.node('MM Forward Inventory');
  listing.parameters.jsCode=listing.parameters.jsCode.replace('https://api.zoom.us/v2',origin+'/synthetic-zoom');
  a.append(inventory.name,'MM Forward Discovery Context');
  a.append('MM Forward Discovery Context',token.name);
  a.append(token.name,listing.name);
  a.append(listing.name,count.name);
  const route=a.add('Select Synthetic Source','if',2.3,{conditions:{
    options:{version:3,leftValue:'',caseSensitive:true,typeValidation:'strict'},
    conditions:[{id:randomUUID(),leftValue:'={{ $json.testReject === true }}',rightValue:true,operator:{type:'boolean',operation:'equals'}}],
    combinator:'and'}});
  a.append(a.unpack.name,route.name);
  a.append(route.name,'Prepare Ignored Reconciliation Cleanup');
  a.append(route.name,'Prepare Airtable Write',1);
  b.append(b.unpack.name,'Read Saved Airtable Update');

  for(const w of [a.workflow,b.workflow]){
    if(!w.nodes.every(n=>!n.credentials||Object.values(n.credentials).every(c=>
      [airtableCredential.id,claimCredential.id].includes(c.id))))throw Error('Unexpected credentials');
    if(JSON.stringify(w).includes(main)||JSON.stringify(w).includes('zoom.us'))throw Error('Production target in rehearsal graph');
  }
  return [a.workflow,b.workflow];
}
