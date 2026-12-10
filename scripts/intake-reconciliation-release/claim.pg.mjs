import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {after,before,test} from 'node:test';

const root=process.env.MAGIC_MIKE_TEST_DEPS;
if(!root) throw new Error('Set MAGIC_MIKE_TEST_DEPS to the isolated test dependencies');
const require=createRequire(join(root,'package.json'));
const {default:Postgres}=await import(pathToFileURL(require.resolve('embedded-postgres')));
const {Pool}=require('pg');
const final=JSON.stringify(['final','vtt']);
const pending=JSON.stringify(['pending',null]);
const ignored=JSON.stringify(['ignored',null]);
let sandbox,sql,dir;

before(async()=>{
  dir=await mkdtemp(join(tmpdir(),'mm-release-claim-'));
  const s=createServer();
  await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));
  const {port}=s.address();
  await new Promise(resolve=>s.close(resolve));
  const options={port,host:'127.0.0.1',user:'postgres',password:randomUUID()};
  sandbox=new Postgres({...options,databaseDir:join(dir,'data'),onLog(){}});
  await sandbox.initialise();
  await sandbox.start();
  sql=[new Pool(options),new Pool(options)];
  await sql[0].query(await readFile(new URL('./claim.sql',import.meta.url),'utf8'));
});
after(async()=>{
  await Promise.all(sql?.map(pool=>pool.end())??[]);
  if(sandbox)await sandbox.stop();
  if(dir)await rm(dir,{recursive:true,force:true});
});
async function reserve(call,kind,owner,pool=0,account='main'){
  return (await sql[pool].query('SELECT zoom_airtable_reserve($1,$2,$3,$4) AS result',[account,call,kind,owner])).rows[0].result;
}
async function settle(call,kind,owner,rid,pool=0,account='main'){
  return (await sql[pool].query('SELECT zoom_airtable_settle($1,$2,$3,$4,$5) AS result',[account,call,kind,owner,rid])).rows[0].result;
}
test('only one webhook, scheduled, or repair writer can reserve the same exact recording',async()=>{
  const r=await Promise.all(Array.from({length:48},(_,i)=>reserve('race',final,String(i),i%2)));
  assert.equal(r.filter(x=>x.status==='write').length,1);
  const owner=String(r.findIndex(x=>x.status==='write'));
  assert.equal(await settle('race',final,'other','recA'),false);
  assert.equal(await settle('race',final,owner,'recA'),true);
  assert.deepEqual(await reserve('race',final,'repair',1),{status:'settled',recordId:'recA'});
  assert.equal(await settle('race',final,owner,'recB'),false);
});
test('pending and final writers share an occurrence fence across pooling sessions',async()=>{
  assert.equal((await reserve('shared',pending,'webhook')).status,'write');
  assert.equal((await reserve('shared',final,'schedule',1)).status,'held');
  assert.equal((await reserve('shared',ignored,'recovery',1)).status,'held');
  assert.equal(await settle('shared',pending,'webhook','recP'),true);
  assert.equal((await reserve('shared',final,'schedule',1)).status,'write');
  assert.equal((await reserve('shared',pending,'other')).status,'settled');
  assert.equal(await settle('shared',final,'schedule','recP',1),true);
});
test('a final write blocks creation of a later pending placeholder',async()=>{
  assert.equal((await reserve('stale-pending',final,'schedule')).status,'write');
  assert.equal(await settle('stale-pending',final,'schedule','recA'),true);
  assert.equal((await reserve('stale-pending',pending,'webhook',1)).status,'superseded');
});
test('lost acknowledgement stays held and cannot contaminate the other Zoom workspace',async()=>{
  assert.equal((await reserve('uncertain',final,'webhook')).status,'write');
  assert.equal((await reserve('uncertain',final,'schedule',1)).status,'held');
  assert.equal((await reserve('uncertain',pending,'schedule',1)).status,'held');
  assert.equal((await reserve('uncertain',final,'legacy-webhook',1,'legacy')).status,'write');
});
