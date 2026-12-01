import {it,expect} from 'vitest';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),a=require('../../scripts/coaching-foundations/audit-reliability.cjs'),t=require('../../scripts/coaching-foundations/transition.cjs'),r=require('../../src/lib/foundations-record.cjs');
const blocks=[{id:'T1',text:'Rep: I will send the agreement and also the benefits sheet.'}],prepared=r.prepare({sourceId:'s',policyRevision:'p',policyText:'p',blocks});
const report={version:'coaching-foundations-v3',status:'completed',exclusion_reason:'',offer_family:'main_istv',show:'Documentary',outcome:{payment:'not_confirmed',text:'Document promised.',evidence_ids:['T1']},objections:[],lessons:[{id:'L1',purpose:'repeat',title:'Follow up',observation:'You offered documents.',teaching:'Make commitments clear.',example:'',evidence_ids:['T1'],counterevidence_ids:[]}],focus_id:'L1',next_steps:[{kind:'agreed',text:'Send the benefits sheet.',evidence_ids:['T1']}]};
function state(){const candidate={prepared,report:structuredClone(report),digest:r.digest(report),writerRequestId:'w',reviewRequestId:'r',safety:null},body={system:'audit',prompt:'complete source'},stage='safety',model='s';const id=r.digest({source:prepared.sourceHash,sourceId:'s',policy:prepared.policyHash,stage,model,...body});return {prepared,candidate,channel:'official',call:{metadata:{},blocks},reasoning:{version:'interaction-identity-v1',auditProtocol:a.VERSION},models:{reviewer:'r',safety:'s',safetyFormat:'sf'},status:'request',repairCount:0,provider_results:[],request:{request_id:id,case_id:'s',stage,model,...body},auditCandidateDigest:candidate.digest};}
const response=(s:any,p:any)=>({request_id:s.request.request_id,ok:true,provider_response_id:'paid',stop_reason:'stop',parsed_json:p});
it('binds audit to full immutable application request without model echo',()=>{const s=state();const done=t.advance(s,response(s,{pass:true,findings:[],l1_decisions:[]}));expect(done.status).toBe('completed');expect(done.payload.reviewed_coaching_v3.safety.candidateDigest).toBe(s.candidate.digest);for(const bad of [{...s,request:{...s.request,prompt:'different'}},{...s,candidate:{...s.candidate,report:{...report,show:'Wrong'}}}])expect(()=>t.advance(bad,response(s,{pass:true,findings:[],l1_decisions:[]}))).toThrow();expect(()=>t.advance(s,response(s,{candidate_digest:s.candidate.digest,pass:true,findings:[],l1_decisions:[]}))).toThrow();});
it('routes supported structured-field findings through one adjudication and fresh audit',()=>{const s=state(),findings=[{path:'next_steps.0.kind',before:'agreed',reason:'One sided promise.'}];const next=t.advance(s,response(s,{pass:false,findings,l1_decisions:[]}));expect(next.request.stage).toBe('safety-adjudication');const audited=t.advance(next,response(next,{decisions:[{...findings[0],after:'promised',evidence:[{id:'T1',text:'I will send the agreement'}]}]}));expect(audited.request.stage).toBe('safety');expect(audited.candidate.report.next_steps[0].kind).toBe('promised');expect(audited.candidate.safety).toBeNull();expect(t.advance(audited,response(audited,{pass:true,findings:[],l1_decisions:[]})).status).toBe('completed');expect(()=>t.advance(audited,response(audited,{pass:false,findings:[{...findings[0],before:'promised'}],l1_decisions:[]}))).toThrow();});
it('retains evidence-supported prose after disagreement but never skips fresh audit',()=>{const s=state();s.repairCount=1;const f={path:'next_steps.0.text',before:'Send the benefits sheet.',reason:'No promise.'};const next=t.advance(s,response(s,{pass:false,findings:[f],l1_decisions:[]}));const decision={...f,after:f.before,reason:'The source explicitly offers it.',evidence:[{id:'T1',text:'and also the benefits sheet.'}]};expect(()=>t.advance(next,response(next,{decisions:[{...decision,evidence:[{id:'T1',text:'invented'}]}]}))).toThrow();const audit=t.advance(next,response(next,{decisions:[decision]}));expect(audit.request.stage).toBe('safety');expect(audit.request.prompt).toContain('FALLIBLE DISPUTE REVIEW');expect(()=>t.advance(audit,response(audit,{pass:false,findings:[f],l1_decisions:[]}))).toThrow();});
it('rejects unknown paths and stale findings before any adjudication',()=>{for(const path of ['source_id','version','objections.0.id','__proto__.x']){const s=state();expect(()=>t.advance(s,response(s,{pass:false,findings:[{path,before:'wrong',reason:'change'}],l1_decisions:[]}))).toThrow();}});
it('corrects typed metadata only after evidence and independent safety',()=>{
 const s=state(),f={path:'outcome.payment',before:'not_confirmed',reason:'Needs clarification'};
 const next=t.advance(s,response(s,{pass:false,findings:[f],l1_decisions:[]}));
 const evidence=[{id:'T1',text:'I will send the agreement'}];
 const audit=t.advance(next,response(next,{decisions:[{...f,after:'unclear',evidence}]}));
 expect(audit.request.stage).toBe('safety');expect(audit.candidate.report.outcome.payment).toBe('unclear');expect(audit.candidate.report.lessons).toEqual(s.candidate.report.lessons);
 expect(()=>t.advance(next,response(next,{decisions:[{...f,after:'invented_enum',evidence}]}))).toThrow();
 const identity={path:'offer_family',before:'main_istv',reason:'Check identity'};
 const review=t.advance(state(),response(state(),{pass:false,findings:[identity],l1_decisions:[]}));
 expect(()=>t.advance(review,response(review,{decisions:[{...identity,after:'reality',evidence}]}))).toThrow('Identity change requires reanalysis');
});
it('validates policy citations separately and never treats policy as transcript evidence',()=>{
 const s=state();s.prepared={...s.prepared,policyText:'\n<governed_offer_knowledge>\nFacts\n'+JSON.stringify({sources:[{id:'governed-offer-policy',text:'Publication is not guaranteed.'}]})+'\n</governed_offer_knowledge>\n'};
 expect(a.resolveEvidence(s,{id:'governed-offer-policy',text:'Publication is not guaranteed.'})).toMatchObject({kind:'policy'});
 expect(()=>a.resolveEvidence(s,{id:'governed-offer-policy',text:'Publication is guaranteed.'})).toThrow();
 expect(()=>a.resolveEvidence(s,{id:'invented',text:'Publication is not guaranteed.'})).toThrow();
});
it('uses one distinct compact format request for terminal exhaustion, not uncertain outcomes',()=>{const s=state(),failed={...response(s,null),stop_reason:'length'};const next=t.advance(s,failed);expect(next.request.stage).toBe('safety-contract-repair');expect(next.request.model).toBe('sf');expect(()=>t.advance(next,{...failed,request_id:next.request.request_id})).toThrow();expect(()=>t.advance(s,{...failed,provider_response_id:null})).toThrow();});
it('restores adjudication evidence typography without mutating receipts or skipping safety',()=>{
 const s=state(),f={path:'next_steps.0.kind',before:'agreed',reason:'One-sided promise.'};
 const next=t.advance(s,response(s,{pass:false,findings:[f],l1_decisions:[]}));
 const receipt=response(next,{decisions:[{...f,after:'promised',evidence:[{id:'T1',text:'i will send  the agreement'}]}]});
 const raw=JSON.stringify(receipt),out=t.advance(next,receipt);
 expect(out.request.stage).toBe('safety');
 expect(out.candidate.auditAdjudication.decisions[0].evidence[0].text).toBe('I will send the agreement');
 expect(JSON.stringify(receipt)).toBe(raw);
});
it('restores only the already-bound official show with the exact original transcript evidence',()=>{
 const quote={id:'T1',text:'I will send the agreement'};
 const identity={family:'main_istv',show:'Bound Documentary',evidence:[quote]};
 const s={...state(),analysis:{offer_identity:identity}};
 s.prepared={...s.prepared,policyRevision:'p:identity:'+r.digest(identity)};
 s.candidate.prepared=s.prepared;
 const finding={path:'show',before:'Documentary',reason:'Display label drift'};
 const next=t.advance(s,response(s,{pass:false,findings:[finding],l1_decisions:[]}));
 const decision={...finding,after:identity.show,evidence:[quote]};
 for(const bad of [{...decision,after:'Other show'},{...decision,evidence:[{...quote,text:'benefits sheet'}]}]){
  expect(()=>t.advance(next,response(next,{decisions:[bad]}))).toThrow('Identity change requires reanalysis');
 }
 expect(()=>t.advance({...next,channel:'manual'},response(next,{decisions:[decision]}))).toThrow('Identity change requires reanalysis');
 const revised=t.advance(next,response(next,{decisions:[decision]}));
 expect(revised.request.stage).toBe('safety');
 expect(revised.candidate.report).toEqual({...report,show:identity.show});
 expect(revised.candidate.safety).toBeNull();
 expect(revised.candidate.prepared.policyHash).toBe(s.prepared.policyHash);
});
it('bounds official safety shortening and requires safety on the resulting candidate',()=>{
 const s=state();
 const concise={...s.candidate.report,presentation:'syed-review-v1',summary:'Follow up on agreed documents.'};
 s.candidate={...s.candidate,report:concise,digest:r.digest(concise)};
 const findings=[{path:'lessons.0.teaching',before:concise.lessons[0].teaching,reason:'Clarify what to send.'}];
 const repair=t.request({...s,system:'# Coaching report instructions',findings},'safety-repair','r',{system:'repair',prompt:'repair'});
 const patches=(after:string)=>({patches:[{path:findings[0].path,before:findings[0].before,after}]});
 const tooLong='document '.repeat(31).trim();
 const first=t.advance(repair,response(repair,patches(tooLong)));
 const second=t.advance(first,response(first,patches(tooLong)));
 expect(second.request.request_id).not.toBe(first.request.request_id);
 expect(second.request.prompt).toContain('Unpatched sibling fields count');
 expect(()=>t.advance(second,response(second,patches(tooLong)))).toThrow('teaching exceeds 30 words');
 const reviewed=t.advance(second,response(second,patches('Confirm and send the promised documents.')));
 expect(reviewed.request.stage).toBe('safety');
 expect(reviewed.candidate.safety).toBeNull();
 expect(reviewed.candidate.report.next_steps).toEqual(concise.next_steps);
 expect(reviewed.provider_results.map((x:any)=>x.purpose)).toEqual(['safety-repair','safety-length-repair','safety-length-repair']);
});
it('can adjudicate a coverage explanation while protecting its source identity and disposition',()=>{
 const s: ReturnType<typeof state> & {candidate:any}=state();
 const row={id:'A1',decision:'retained',reason:'The rep promised both items.',report_targets:['summary']};
 s.candidate.report={...s.candidate.report,coverage:[row]};
 s.candidate.digest=r.digest(s.candidate.report);
 s.auditCandidateDigest=s.candidate.digest;
 const finding={path:'coverage.0.reason',before:row.reason,reason:'Check who promised the agreement.'};
 const next=t.advance(s,response(s,{pass:false,findings:[finding],l1_decisions:[]}));
 expect(next.request.stage).toBe('safety-adjudication');
 const revised=t.advance(next,response(next,{decisions:[{...finding,after:'The rep agreed to send the agreement.',evidence:[{id:'T1',text:'I will send the agreement'}]}]}));
 expect(revised.request.stage).toBe('safety');
 expect(revised.candidate.report.coverage[0]).toEqual({...row,reason:'The rep agreed to send the agreement.'});
 for(const key of ['id','decision','report_targets']){
  expect(()=>a.validateFindings(s.candidate,[{...finding,path:'coverage.0.'+key,before:row[key as keyof typeof row]}])).toThrow();
 }
});

it('requires evidence and an independent audit when the prose repair disputes every finding',()=>{
 const s={...state(),system:'# Coaching report instructions'};
 const f={path:'next_steps.0.text',before:'Send the benefits sheet.',reason:'No promise.'};
 const repair=t.advance(s,response(s,{pass:false,findings:[f],l1_decisions:[]}));
 const unchanged={patches:[{path:f.path,before:f.before,after:f.before}]};
 const dispute=t.advance(repair,response(repair,unchanged));
 expect(dispute.request.stage).toBe('safety-adjudication');
 expect(dispute.candidate.digest).toBe(s.candidate.digest);
 expect(()=>t.advance({...repair,adjudicationUsed:true},response(repair,unchanged))).toThrow();
 expect(()=>t.advance(repair,response(repair,{patches:[{...unchanged.patches[0],before:'stale'}]}))).toThrow();
});

it('repairs only the unbound adjudication quote within its original transcript block',()=>{
 const s={...state(),system:'# Coaching report instructions',repairCount:1};
 const f={path:'next_steps.0.text',before:'Send the benefits sheet.',reason:'No commitment.'};
 const dispute=t.advance(s,response(s,{pass:false,findings:[f],l1_decisions:[]}));
 const decision={...f,after:f.before,reason:'The rep promised the sheet.',evidence:[{kind:'transcript',id:'T1',text:'I shall send the sheet'}]};
 const fix=t.advance(dispute,response(dispute,{decisions:[decision]}));
 expect(fix.request.stage).toBe('adjudication-citation-repair');
 expect(()=>t.advance(fix,response(fix,{selections:[]}))).toThrow();
 const next=t.advance(fix,response(fix,{selections:[{key:'0/0',start:'T1:1'}]}));
 expect(next.request.stage).toBe('safety');
 expect(next.candidate.auditAdjudication.decisions[0].evidence[0].text).toBe(blocks[0].text);
 expect(next.candidate.report.next_steps[0].text).toBe(f.before);
});
