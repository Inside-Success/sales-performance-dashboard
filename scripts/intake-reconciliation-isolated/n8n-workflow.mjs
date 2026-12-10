import { randomUUID } from 'node:crypto';

export const rehearsalId = 'IntakeTest261210';

export function buildRehearsalWorkflow({ published, origin }) {
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin)) throw new Error('Use a loopback-only service');
  const source = published.activeVersion ?? published;
  const nodes = [];
  const connections = {};
  const add = (name, type, typeVersion, parameters) => {
    const node = { id: randomUUID(), name, type: 'n8n-nodes-base.' + type, typeVersion,
      position: [nodes.length * 180, 300], parameters };
    nodes.push(node);
    return node;
  };
  const connect = (from, to) => {
    const out = connections[from.name] ??= {main:[[]]};
    out.main[0].push({node:to.name,type:'main',index:0});
  };
  const safeNormalizer = (name, account) => {
    const code = source.nodes.find(node => node.name === name)?.parameters.jsCode;
    if (typeof code !== 'string') throw new Error('Missing published normalizer: ' + name);
    const aliases = {
      zoomAccountId:account, zoomSalesGroupId:'closer-test-' + account, airtableBaseId:'test-base',
      airtableTableId:'test-calls', googleDriveFolderId:'test-folder',
    };
    return code.replace(/^(\s*)(\w+): '[^']+',\s*$/gm, (line, spaces, field) =>
      Object.hasOwn(aliases, field) ? spaces + field + ': ' + JSON.stringify(aliases[field]) + ',' : line);
  };
  const request = (name, path) => add(name,'httpRequest',4.2,{
    method:'POST',url:origin+path,sendBody:true,specifyBody:'json',
    jsonBody:'={{ JSON.stringify($json) }}',options:{timeout:55000},
  });
  const stamp = add('Attach isolated source and execution ID','code',2,{jsCode:`
return $input.all().map((item, index) => ({
  json: { ...item.json, executionId: String($execution.id) },
  pairedItem: { item: index }
}));
`});
  const dispatch = request('Run shared intake worker','/process');
  connect(stamp,dispatch);
  for (const [account,suffix] of [['main',''],['legacy',' - Legacy Makers TV LLC']]) {
    const webhook = add('Zoom Webhook ' + account,'webhook',2.1,{
      httpMethod:'POST',path:'magic-mike-intake-'+account,responseMode:'onReceived',options:{},
    });
    webhook.webhookId=randomUUID();
    const name = 'Normalize Zoom Webhook'+suffix;
    const normalized = add(name,'code',2,{jsCode:safeNormalizer(name,account)});
    connect(webhook,normalized);
    connect(normalized,stamp);
  }
  const scheduleBaseline = source.nodes.find(node => node.name === 'Schedule Reconciliation');
  if (scheduleBaseline?.parameters?.rule?.interval?.[0]?.hoursInterval !== 1) {
    throw new Error('Published hourly schedule drifted');
  }
  const schedule = add('Schedule Reconciliation','scheduleTrigger',scheduleBaseline.typeVersion,
    {rule:{interval:[{field:'seconds',secondsInterval:2}]}});
  const accounts = add('Enumerate Both Closer Groups','code',2,{jsCode:`
return ['main','legacy'].map(account => ({json:{account, executionId:String($execution.id)},pairedItem:{item:0}}));
`});
  const listing = request('Read Isolated Zoom Inventory','/discover');
  const next = add('Unwrap Account Batches','code',2,{jsCode:`
return $input.all().filter(item => {
  if (!item.json.enabled) return false;
  if (!['main','legacy'].includes(item.json.account)) throw new Error('Unexpected account from local discovery');
  return true;
}).map(item=>({json:item.json,pairedItem:{item:$input.all().indexOf(item)}}));
`});
  connect(schedule,accounts);
  connect(accounts,listing);
  connect(listing,next);
  connect(next,stamp);
  if (nodes.some(node => node.credentials || JSON.stringify(node.parameters).includes('https://'))) {
    throw new Error('Rehearsal must use generated loopback URLs and no credentials');
  }
  if (source.nodes.find(node=>node.name==='Claude Sonnet 4.6')?.parameters.model?.value !== 'claude-sonnet-4-6') {
    throw new Error('Published classifier model drifted');
  }
  return {id:rehearsalId,name:'Magic Mike single intake isolated rehearsal',active:false,nodes,connections,
    settings:{executionOrder:'v1',timezone:'UTC',saveDataSuccessExecution:'all'}};
}
