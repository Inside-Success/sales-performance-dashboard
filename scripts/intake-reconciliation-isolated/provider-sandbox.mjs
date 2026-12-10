import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {readFile,rename,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

export function providerSandbox({airtableScript,table,jobs}) {
  if (!airtableScript || !/^tbl[A-Za-z0-9]+$/.test(table ?? '') || !jobs) throw Error('Sandbox endpoints required');
  let tail=Promise.resolve();
  function airtable(method,data={}) {
    // Keep reads and writes in the same base below the REST request limit.
    const job=tail.then(async()=>{
      await sleep(225);
      return new Promise((resolve,reject)=>{
        const child=spawn('python3',[airtableScript,method],{stdio:['pipe','pipe','pipe']});
        let stdout='', stderr='';
        child.stdout.on('data',c=>{stdout+=c});
        child.stderr.on('data',c=>{stderr+=c});
        child.on('error',reject);
        child.stdin.on('error',reject);
        child.on('close',code=>{
          if(code) return reject(new Error('Sandbox Airtable operation failed: '+stderr.trim().slice(0,200)));
          try {resolve(JSON.parse(stdout));} catch(error) {reject(error);}
        });
        child.stdin.end(JSON.stringify({...data,table}));
      });
    });
    tail=job.catch(()=>{});
    return job;
  }
  async function createDocument(recording) {
    if (!/^[a-z][a-z0-9-]+$/.test(recording.uuid) || !['main','legacy'].includes(recording.account) ||
        recording.file!=='vtt-a') throw Error('Live provider writes require a synthetic fixture');
    const id=randomUUID();
    const title='Intake QA '+recording.account+' '+recording.uuid+' '+recording.file;
    const file=join(jobs,id+'.job.json');
    await writeFile(file+'.tmp',JSON.stringify({id,title}),{mode:0o600});
    await rename(file+'.tmp',file);
    for(let elapsed=0;elapsed<47000;elapsed+=150){
      try {
        const response=JSON.parse(await readFile(join(jobs,id+'.receipt.json'),'utf8'));
        if(response.error || !response.id || !response.url) throw Error('Drive operation requires readback');
        return response;
      } catch (error) {
        if(error.code!=='ENOENT') throw error;
      }
      await sleep(150);
    }
    throw Error('Drive acknowledgement not received');
  }
  return {airtable,createDocument};
}
