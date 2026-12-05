// Keep one source-bound copy of the transition for advancing and publication.
// Routing and provider execution only need the status and the resolved request.
function compactProgress(baseline) {
  const workflow=structuredClone(baseline);
  const get=name=>workflow.nodes.find(node=>node.name===name).parameters;
  const restore=get('Restore Progress');
  const before="return [{json:item}];";
  if(!restore.jsCode.endsWith(before))throw Error('Unexpected progress restore');
  restore.jsCode=restore.jsCode.slice(0,-before.length)+
    "return [{json:{status:item.transition.status,provider_request:item.provider_request},pairedItem:{item:0}}];";
  const condition=get('Request Needed').conditions.conditions[0];
  if(condition.leftValue!=='={{ $json.transition.status }}')throw Error('Unexpected routing condition');
  condition.leftValue='={{ $json.status }}';
  for(const [name,from,to] of [
    ['Advance',"$('Request Needed').itemMatching(0).json.transition","$('Progress Envelope').itemMatching(0).json.transition"],
    ['Return Report','const t=$json.transition;', "const t=$('Progress Envelope').itemMatching(0).json.transition;"]
  ]) {
    const node=get(name);
    if(node.jsCode.split(from).length!==2)throw Error('Unexpected transition access in '+name);
    node.jsCode=node.jsCode.replace(from,to);
  }
  return workflow;
}
module.exports={compactProgress};
