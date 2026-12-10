import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {buildCandidate} from './build-workflow.mjs';

const root=process.env.MAGIC_MIKE_RELEASE_BASELINES;
const load=id=>JSON.parse(readFileSync(root+'/release-before-'+id+'.json','utf8'));
const graph=s=>s.activeVersion??s;
const node=(w,n)=>w.nodes.find(x=>x.name===n);
const edge=(w,n,idx=0)=>(w.connections[n]?.main?.[idx]??[]).map(e=>e.node);
test('both live graph snapshots compile and preserve AI, triggers, and writer error paths', {skip:!root},()=>{
  const live=load('qMQYNQtQbRZWjtG2');
  const worker=load('4WXlEbkTrja4AjRa');
  for(const enableDiscovery of [false,true]){
    const {intake,recovery}=buildCandidate({intake:live,recovery:worker,claimOrigin:'https://example.invalid',
      releaseAt:'2026-12-10T00:00:00Z',enableDiscovery});
    const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
    for(const w of [intake,recovery])for(const n of w.nodes.filter(n=>n.name.startsWith('MM'))) {
      if(n.parameters.jsCode)new AsyncFunction('$input','$','$execution',n.parameters.jsCode);
    }
    for(const n of ['Claude Sonnet 4.6','Classify Sales Call','Sales Call Structured Parser',
      'Zoom Recording Webhook','Zoom Recording Webhook - Legacy Makers TV LLC','Schedule Reconciliation']) {
      assert.deepEqual(node(intake,n),node(graph(live),n));
    }
    for(const [w,b,name,tag] of [
      [intake,graph(live),'Create Airtable Record','Create'],
      [intake,graph(live),'Update Airtable Record','Update'],
      [intake,graph(live),'Mark Ignored Reconciliation Pending Row','Reject'],
      [recovery,graph(worker),'Apply Saved Intake Update','Repair'],
    ]) {
      assert.equal(node(w,name).retryOnFail,false);
      assert.deepEqual(edge(w,name,1),edge(b,name,1));
      assert.deepEqual(edge(w,'MM Reconcile '+tag+' Can Write'),[name]);
      assert.deepEqual(edge(w,name),['MM Reconcile '+tag+' Receipt']);
    }
    assert.equal(edge(intake,'Schedule Reconciliation').length,edge(graph(live),'Schedule Reconciliation').length+(enableDiscovery?2:0));
  }
});

test('known terminal results do not spend the forward hourly batch capacity', {skip:!root},()=>{
  const {intake}=buildCandidate({intake:load('qMQYNQtQbRZWjtG2'),recovery:load('4WXlEbkTrja4AjRa'),
    claimOrigin:'https://example.invalid',releaseAt:'2026-12-10T00:00:00Z',enableDiscovery:true});
  const source=['rejected','first','second','deferred'].map(automationKey=>({automationKey,__mmForwardDiscovery:true}));
  const execute=new Function('$input','$',node(intake,'MM Bound New Discovery').parameters.jsCode);
  const items=execute({all:()=>[{json:{excluded:['rejected']}}]},()=>({itemMatching:()=>({json:{items:source}})}));
  assert.deepEqual(items.map(x=>x.json.automationKey),['first','second']);
  assert.throws(()=>execute({all:()=>[{json:{excluded:['wrong-account-key']}}]},
    ()=>({itemMatching:()=>({json:{items:source}})})));
});
