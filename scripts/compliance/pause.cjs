const assert = require('node:assert/strict');

// Apply only to a fresh export. Preserve the provider node and its error branch for resumption.
function pauseCompliance(original) {
  const workflow = structuredClone(original);
  assert.equal(workflow.id, 'L8Nn7xncA9ZPDdWA');
  function edit(name, before, after) {
    const node = workflow.nodes.find(node => node.name === name);
    assert.equal(node.parameters.jsCode.split(before).length, 2, name);
    node.parameters.jsCode = node.parameters.jsCode.replace(before, () => after);
  }
  const prepare = 'MM Build Compliance Request';
  const screen = 'MM Build Safety Screen Request';
  const provider = workflow.connections[prepare].main[0];
  assert.deepEqual(provider, [{node: 'MM Compliance Provider', type: 'main', index: 0}]);
  provider[0].node = screen;
  const build = workflow.nodes.find(node => node.name === prepare);
  const tail = build.parameters.jsCode.slice(build.parameters.jsCode.lastIndexOf('const factCard ='));
  assert(tail.includes('providerBody(CUTOVER.compliance_model') && tail.length < 700);
  edit(prepare, tail, 'return { json: { state, compliance_status: "paused" } };');
  const code = workflow.nodes.find(node => node.name === screen).parameters.jsCode;
  const start = code.indexOf('const complianceResult = $json;');
  const end = code.indexOf('state.compliance_filter_log = filtered.filterLog;', start);
  assert(start >= 0 && end > start);
  const receipt = code.slice(start, end + 'state.compliance_filter_log = filtered.filterLog;'.length);
  edit(screen, receipt, [
    'if ($json.compliance_status !== "paused") throw Error("Missing compliance pause marker");',
    'state.compliance_status = "paused";',
    'state.compliance_raw = null;',
    'state.compliance_post_filter = { status: "paused" };',
    'state.compliance_filter_log = [];',
  ].join('\n'));
  edit('Performance Agent', 'const risk100 = riskTo100(compliance.compliance_risk_score, flags);',
    'const risk100 = state.compliance_status === "paused" ? null : riskTo100(compliance.compliance_risk_score, flags);');
  edit('Performance Agent', 'compliance.compliance_severity || (flags.length ? "Medium" : "None")',
    'state.compliance_status === "paused" ? "" : compliance.compliance_severity || (flags.length ? "Medium" : "None")');
  const deliveries = workflow.connections['Create a record'].main[0];
  assert.equal(deliveries.filter(edge => edge.node === 'Build Compliance Alert').length, 1);
  workflow.connections['Create a record'].main[0] = deliveries.filter(edge => edge.node !== 'Build Compliance Alert');
  return workflow;
}
module.exports = { pauseCompliance };
