"""Patch a fresh scanner export using the live official workflow's authenticated claim node."""
import copy
import json
import pathlib
import sys
import uuid


def build(scanner, official):
    assert scanner['id'] == 'mIsdpJO71D8DMrxe' and official['id'] == 'L8Nn7xncA9ZPDdWA'
    patched = copy.deepcopy(scanner)
    planner = next(n for n in patched['nodes'] if n['name'] == 'Plan Missing Calls')
    lookup = copy.deepcopy(next(n for n in official['nodes'] if n['name'] == 'MM Claim Source'))
    lookup.update(name='Lookup Durable Source Owner', id=str(uuid.uuid4()),
                  position=[planner['position'][0]-400, planner['position'][1]-200])
    lookup['parameters']['body'] = "={{ JSON.stringify({action:'lookup_owner',execution_id:String($json.id)}) }}"
    patched['nodes'].append(lookup)
    previous = patched['connections']['Read Failed Execution']
    assert previous['main'][0][0]['node'] == 'Read Completion Receipts'
    patched['connections'][lookup['name']] = previous
    patched['connections']['Read Failed Execution'] = {'main': [[{'node': lookup['name'], 'type': 'main', 'index': 0}]]}
    scope = {'name':'Scope Delivery Lookup', 'id':str(uuid.uuid4()), 'type':'n8n-nodes-base.code',
             'typeVersion':2, 'position':[lookup['position'][0]+180,lookup['position'][1]],
             'parameters':{'jsCode':"""const lookup=$input.first().json;
const e=$('Read Failed Execution').first(0,$runIndex).json;
if(lookup.owner!==String(e.id)||!Array.isArray(lookup.sources))throw Error('Invalid owner response');
const rows=e.data?.resultData?.runData?.['Normalize Airtable Row']||[];
const ids=new Set(lookup.sources);
for(const row of rows)for(const item of row.data?.main?.[0]||[]){
 const id=item.json?.['Source Airtable Record ID'];if(id)ids.add(id);
}
return [...(ids.size?ids:['no-source-in-execution'])].map(source_id=>({json:{source_id}}));"""}}
    patched['nodes'].append(scope)
    patched['connections'][lookup['name']]={'main':[[{'node':scope['name'],'type':'main','index':0}]]}
    patched['connections'][scope['name']]=previous
    receipts=next(n for n in patched['nodes'] if n['name']=='Read Completion Receipts')
    receipts['alwaysOutputData']=True
    receipts['parameters'].update(matchType='allConditions',filters={'conditions':[{
        'keyName':'source_id','condition':'eq','keyValue':'={{ $json.source_id }}'}]})
    lib = pathlib.Path(__file__).with_name('crash-recovery.mjs').read_text().replace('export ', '')
    code = planner['parameters']['jsCode']
    tail = code[code.index("const e=$('Read Failed Execution').first"):]
    old = 'planMissing(e,$input.all().map(x=>x.json))'
    assert tail.count(old) == 1
    planner['parameters']['jsCode'] = lib + '\n' + tail.replace(old, "planOwnedCalls(e,$input.all().map(x=>x.json),$('Lookup Durable Source Owner').first(0,$runIndex).json)")
    return patched


if __name__ == '__main__':
    scanner, official, target = map(pathlib.Path, sys.argv[1:])
    target.write_text(json.dumps(build(json.loads(scanner.read_text()), json.loads(official.read_text()))))
