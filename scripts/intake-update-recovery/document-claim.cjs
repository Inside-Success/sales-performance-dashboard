const {randomUUID}=require('node:crypto');

function buildDocumentClaim(intake,progress){
 const w=structuredClone(intake);
 const get=name=>w.nodes.find(node=>node.name===name);
 const attach=(name,type,typeVersion,parameters,credentials)=>{
  if(get(name))throw Error('Document claim node already exists');
  w.nodes.push({id:randomUUID(),name,type:'n8n-nodes-base.'+type,typeVersion,parameters,
   position:[1800,w.nodes.length*25],...(credentials?{credentials}:{})});
 };
 const edge=(from,...branches)=>{w.connections[from]={main:branches.map(names=>names.map(node=>({node,type:'main',index:0})))};};
 const source='Build Transcript Document',meta='Build Google Doc Metadata',checkpoint='MM Checkpoint Create Transcript Google Doc';
 for(const [from,to] of [[source,checkpoint],[meta,'Prepare Airtable Write']])
  if(w.connections[from]?.main[0]?.length!==1||w.connections[from].main[0][0].node!==to)throw Error('Intake routing changed');
 const hash='Hash Recording Transcript',claim='Claim Recording Transcript',ready='Record Finished Transcript';
 const create='Create New Transcript?',reuse='Reuse Finished Transcript?',request='Restore Transcript Input',known='Restore Finished Document',saved='Restore Airtable Input';
 const template=progress.nodes.find(n=>n.name==='Save Progress');
 if(template.credentials?.httpHeaderAuth?.name!=='Sales Performance Dashboard Ingest')throw Error('Missing dashboard credential');
 const expression=template.parameters.url.replace('/coaching-progress','/zoom-transcript-claim');
 if(expression===template.parameters.url)throw Error('Dashboard endpoint changed');
 attach(hash,'crypto',1,{action:'hash',type:'SHA256',value:'={{ $json.mergedTranscript || $json.plainTranscript || $json.rawTranscript }}',dataPropertyName:'transcriptFingerprint',encoding:'hex'});
 for(const [name,action] of [[claim,'claim'],[ready,'ready']]){
  const data=action==='claim'?'$json':"$('Hash Recording Transcript').item.json";
  const body="={{ (() => { const s="+data+"; return JSON.stringify({action:'"+action+"',account:s.accountId||s.zoomAccountId||'nTC8wAG7SsijjSRAP3IOng',meeting:s.meetingUuid,file:s.recordingFileId,key:s.automationKey,hash:s.transcriptFingerprint,execution:String($execution.id)"+(action==='ready'?",document:$json.documentId":"")+"}); })() }}";
  attach(name,'httpRequest',template.typeVersion,{...template.parameters,url:expression,body},structuredClone(template.credentials));
 }
 for(const [name,status] of [[create,'create'],[reuse,'ready']]){
  const parameters=structuredClone(get('Existing Record Has Transcript Doc?').parameters);
  parameters.conditions.conditions[0].leftValue="={{ $json.status === '"+status+"' }}";
  attach(name,'if',get('Existing Record Has Transcript Doc?').typeVersion,parameters);
 }
 function code(name,body){attach(name,'code',2,{jsCode:'return $input.all().map((item,i)=>({json:'+body+',pairedItem:{item:i}}));'});}
 code(request,"$('Build Transcript Document').itemMatching(i).json");
 code(known,"({...$('Build Transcript Document').itemMatching(i).json,documentId:item.json.document,documentUrl:'https://docs.google.com/document/d/'+item.json.document+'/edit'})");
 code(saved,"$('Build Google Doc Metadata').itemMatching(i).json");
 edge(source,[hash]);edge(hash,[claim]);edge(claim,[create]);edge(create,[request],[reuse]);edge(request,[checkpoint]);edge(reuse,[known],[]);edge(known,['Prepare Airtable Write']);
 edge(meta,[ready]);edge(ready,[saved]);edge(saved,['Prepare Airtable Write']);
 const write=get('Create Airtable Record');
 if(write.parameters.operation!=='create'||!write.parameters.columns.value['Automation Key'])throw Error('Airtable create drift');
 write.parameters.operation='upsert';write.parameters.columns.matchingColumns=['Automation Key'];
 return w;
}
module.exports={buildDocumentClaim};
