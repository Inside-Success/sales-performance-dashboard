import {expect,it} from 'vitest';
import {compactProgress} from '../../scripts/coaching-foundations/compact-progress.cjs';

it('routes only the current request and keeps the paired full transition available for final delivery',()=>{
 const named=(name:string,parameters:object)=>({name,parameters});
 const input={nodes:[
  named('Restore Progress',{jsCode:"const item=$('Progress Envelope').itemMatching(0).json;return [{json:item}];"}),
  named('Request Needed',{conditions:{conditions:[{leftValue:'={{ $json.transition.status }}'}]}}),
  named('Advance',{jsCode:"return $('Request Needed').itemMatching(0).json.transition;"}),
  named('Return Report',{jsCode:'const t=$json.transition;return t.payload;'})
 ]};
 const out=compactProgress(input);
 const state={status:'request',prepared:{sourceId:'case'},payload:{objections:[{id:'O1'},{id:'O2'}]}};
 const request={request_id:'stage-request'};
 const lookup=()=>({itemMatching:()=>({json:{transition:state,provider_request:request}})});
 const run=(name:string)=>new Function('$',out.nodes.find((node:{name:string})=>node.name===name).parameters.jsCode)(lookup);
 expect(run('Restore Progress')).toEqual([{json:{status:'request',provider_request:request},pairedItem:{item:0}}]);
 expect(run('Advance')).toBe(state);
 expect(run('Return Report')).toBe(state.payload);
 expect(()=>compactProgress(out)).toThrow();
});
