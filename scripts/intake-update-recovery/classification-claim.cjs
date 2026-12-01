// Add single-flight classification to an intake that already owns document creation.
const {createHash,randomUUID}=require('node:crypto');
function buildClassificationClaim(baseline){
 const w=structuredClone(baseline);
 const node=name=>{const n=w.nodes.find(n=>n.name===name);if(!n)throw Error('Missing '+name);return n;};
 const append=(template,name,parameters)=>{
  if(w.nodes.some(n=>n.name===name))throw Error('Classification claim already installed');
  const n={...structuredClone(template),id:randomUUID(),name,parameters,position:[1000,w.nodes.length*25]};
  if(n.webhookId)n.webhookId=randomUUID();
  w.nodes.push(n);
 };
 const connect=(from,...to)=>{w.connections[from]={main:to.map(name=>[{node:name,type:'main',index:0}])};};
 const parsed='Parse VTT Transcript',agent='Classify Sales Call',checkpoint='MM Checkpoint Classify Sales Call',apply='Apply AI Sales Call Classification';
 if(w.connections[parsed]?.main[0]?.[0]?.node!==checkpoint||w.connections[agent]?.main[0]?.[0]?.node!==apply)throw Error('Unexpected classifier routing');
 const hash='Hash Classifier Input',claim='Claim Classifier Input',isNew='Classify This Input?',isCached='Classification Available?',wait='Wait For Matching Classification',restore='Restore Classifier Input',ready='Save Completed Classification';
 for(const key of ['Claim Recording Transcript','Record Finished Transcript']){
  const p=node(key).parameters;p.body=p.body.replace('account:s.accountId||s.zoomAccountId,',"account:s.accountId||s.zoomAccountId||'nTC8wAG7SsijjSRAP3IOng',");
 }
 const params=node(agent).parameters;
 if(!params.text.startsWith('=')||JSON.stringify(params.options).includes('{{'))throw Error('Classifier system context requires explicit fingerprinting');
 const revision=createHash('sha256').update(JSON.stringify([params,node('Claude Sonnet 4.6').parameters,node('Sales Call Structured Parser').parameters])).digest('hex');
 // Evaluate exactly the templated prompt seen by the model, including title,
 // participant names, speakers and transcript. Event names do not affect it.
 append(node('Hash Recording Transcript'),hash,{...node('Hash Recording Transcript').parameters,value:'='+revision+'\n'+params.text.slice(1),dataPropertyName:'classificationFingerprint'});
 for(const [name,action] of [[claim,'claim_classification'],[ready,'save_classification']]){
  const p=structuredClone(node('Claim Recording Transcript').parameters);
  p.body="={{ (() => { const s=$('Hash Classifier Input').item.json;return JSON.stringify({action:'"+action+"',account:s.accountId||s.zoomAccountId||'nTC8wAG7SsijjSRAP3IOng',meeting:s.meetingUuid,file:s.recordingFileId,key:s.automationKey,hash:s.classificationFingerprint,execution:String($execution.id)"+(name===ready?",output:$json.output??$json":"")+"}); })() }}";
  append(node('Claim Recording Transcript'),name,p);
 }
 for(const [name,status] of [[isNew,'classify'],[isCached,'cached']]){
  const p=structuredClone(node('Create New Transcript?').parameters);
  p.conditions.conditions[0].leftValue="={{ $json.status === '"+status+"' }}";
  append(node('Create New Transcript?'),name,p);
 }
 append(node('Restore Transcript Input'),restore,{jsCode:"return $input.all().map((_,i)=>({json:$('Hash Classifier Input').itemMatching(i).json,pairedItem:{item:i}}));"});
 append(node('MM Backoff Classify Sales Call'),wait,{resume:'timeInterval',amount:45,unit:'seconds'});
 connect(parsed,hash);connect(hash,claim);connect(claim,isNew);connect(isNew,restore,isCached);connect(restore,checkpoint);
 connect(isCached,apply,wait);connect(wait,claim);
 // Preserve the classifier's existing error output and bounded provider retry.
 w.connections[agent].main[0]=[{node:ready,type:'main',index:0}];connect(ready,apply);
 return w;
}
module.exports={buildClassificationClaim};
