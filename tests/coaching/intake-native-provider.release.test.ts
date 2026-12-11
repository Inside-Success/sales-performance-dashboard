import { randomUUID } from "node:crypto";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { expect, it, vi } from "vitest";
import { POST } from "@/app/api/internal/zoom-airtable-write-claim/route";

const testTargets = process.env.MM_NATIVE_RELEASE_TARGETS;
const dependencyPath = process.env.MM_NATIVE_RELEASE_PG;
const n8nBinary = process.env.MM_NATIVE_RELEASE_N8N;
const query = vi.hoisted(() => vi.fn());
vi.mock("@neondatabase/serverless", () => ({ neon: () => query }));
vi.mock("@/lib/database-connection", () => ({ databaseUrl: () => "postgres://native-disposable" }));
const exec = promisify(execFile);
const account = "nTC8wAG7SsijjSRAP3IOng";
const bind = async (server: ReturnType<typeof createServer>) => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Missing sandbox port");
  return address.port;
};

it.skipIf(!testTargets || !dependencyPath || !n8nBinary)("runs the exact native Airtable writer and repair slices against isolated providers", async () => {
  const dependencies = createRequire(join(dependencyPath!, "package.json"));
  const { default: Postgres } = await import(/* @vite-ignore */ pathToFileURL(dependencies.resolve("embedded-postgres")).href);
  const { Pool } = dependencies("pg");
  const spec = JSON.parse(await readFile(join(testTargets!, "native-provider-target.json"), "utf8"));
  const access = (await exec("python3", ["-c", "from sandbox_keys import credentials; print(credentials()['airtable'])"],
    { cwd: testTargets })).stdout.trim();
  if (!/^pat[A-Za-z0-9.]+$/.test(access) || spec.base !== "appJU1raDmMiCXGPC" ||
      !/^tbl[A-Za-z0-9]+$/.test(spec.table)) throw Error("Missing test-only Airtable credentials");
  const snapshots = await Promise.all(["qMQYNQtQbRZWjtG2", "4WXlEbkTrja4AjRa"].map(async id =>
    JSON.parse(await readFile(join(testTargets!, `release-before-${id}.json`), "utf8"))));
  const sandbox = await mkdtemp(join(tmpdir(), "mm-intake-native-"));
  const prefix = "native-" + randomUUID().slice(0, 8) + "-";
  const secret = randomUUID();
  const nativeFetch = globalThis.fetch;
  const claims: Array<{ request: Record<string, string>; response: Record<string, string> }> = [];
  const faulty = new Set<string>();
  const inventoryKeys = new Set<string>();
  const prechecked = new Map<string, string>();
  const failures: string[] = [];
  let server: ReturnType<typeof createServer> | undefined;
  let n8n: ChildProcess | undefined;
  let pg;
  let pool: {
    query: (sql: string, values?: unknown[]) => Promise<{rows: Record<string, unknown>[]}>;
    end: () => Promise<void>;
  } | undefined;
  let scheduled: Record<string, unknown>[] = [];
  let pendingScheduled: Record<string, unknown>[] = [];
  let hold: { occurrence: string; proceed: Promise<void>; release: () => void } | undefined;

  async function until<T>(f: () => T | Promise<T>, name: string, ms = 28000): Promise<NonNullable<T>> {
    for (const end = Date.now() + ms; Date.now() < end;) {
      if (failures.length) throw Error(failures[0]);
      const x = await f();
      if (x) return x as NonNullable<T>;
      await delay(150);
    }
    throw Error("Timed out: " + name + " " + JSON.stringify(claims.slice(-7)));
  }

  try {
    const dbSocket = createServer();
    const pgPort = await bind(dbSocket);
    await new Promise<void>(resolve => dbSocket.close(() => resolve()));
    const connection = { host: "127.0.0.1", port: pgPort, user: "postgres", password: randomUUID() };
    pg = new Postgres({ ...connection, databaseDir: join(sandbox, "pg"), onLog() {} });
    await pg.initialise();
    await pg.start();
    pool = new Pool(connection);
    for (const file of ["claim.sql", "occurrence-fence.sql"]) {
      await pool!.query(await readFile("scripts/intake-reconciliation-release/" + file, "utf8"));
    }
    await pool!.query("CREATE TABLE zoom_intake_classifications(automation_key text, output jsonb, lease_until timestamptz, owner_execution text)");
    query.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.map((s, i) => i < values.length ? s + "$" + (i + 1) : s).join("");
      return (await pool!.query(text, values)).rows;
    });
    vi.stubEnv("INGEST_SECRET", secret);
    vi.stubEnv("AIRTABLE_API_KEY", access);
    vi.stubEnv("VERCEL_ENV", "");
    const tableUrl = `https://api.airtable.com/v0/${spec.base}/${spec.table}`;
    const main = "https://api.airtable.com/v0/appNIvRt5uouRrcZ6/tblD1VHKC49agh9QZ";
    vi.stubGlobal("fetch", (url: string, options?: RequestInit) => {
      if (!(typeof url === "string" && url.startsWith(main + "?"))) throw Error("Unexpected provider call from the claim route");
      return nativeFetch(tableUrl + url.slice(main.length), options);
    });
    const api = async (method = "GET", path = "", body?: unknown) => {
      const response = await nativeFetch(tableUrl + path, { method,
        headers: { Authorization: `Bearer ${access}`, "Content-Type":"application/json" },
        body: body ? JSON.stringify(body) : undefined });
      if (!response.ok) throw Error("Test Airtable " + method + " failed " + response.status + " " +
        JSON.stringify((await response.json()).error?.type));
      return await response.json();
    };
    const records = async (occurrence: string) => (await api("GET","?" + new URLSearchParams({
      filterByFormula: `{Zoom Meeting UUID} = ${JSON.stringify(occurrence)}`, maxRecords: "3",
    }))).records;
    server = createServer(async (req, res) => {
      try {
        if (req.url === "/fixture") {
          const items = scheduled;
          const pending = pendingScheduled;
          scheduled = [];
          pendingScheduled = [];
          res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ items, pending }));
          return;
        }
        if (req.url?.startsWith("/synthetic-zoom/")) {
          const url = new URL(req.url, "http://127.0.0.1");
          if (req.headers.authorization!=="Bearer native-qa-only") throw Error("Unexpected synthetic Zoom scope");
          const body = url.pathname.includes("/groups/")
            ? (url.searchParams.has("next_page_token")
              ? {members:[{id:"fixture-b"}]}
              : {members:[{id:"fixture-a"}],next_page_token:"next"})
            : (() => {
              const id=url.pathname.split("/")[3];
              return {meetings:[{uuid:prefix+id,host_id:id,id:"84200000000",
                start_time:new Date(Date.now()-90000).toISOString(),
                recording_files:[{id:"vtt",file_type:"TRANSCRIPT",status:"COMPLETED",download_url:"isolated-blob"}],
              }]};
            })();
          res.writeHead(200,{"Content-Type":"application/json"}).end(JSON.stringify(body));
          return;
        }
        if (req.url === "/precheck-receipt") {
          let raw = "";
          for await (const chunk of req) raw += chunk;
          const receipt = JSON.parse(raw);
          prechecked.set(receipt.key, receipt.record);
          res.writeHead(200, {"Content-Type": "application/json"}).end('{"ok":true}');
          return;
        }
        if (req.url === "/inventory-receipt") {
          let raw="";
          for await(const data of req) raw+=data;
          inventoryKeys.add(JSON.parse(raw).key);
          res.writeHead(200,{"Content-Type":"application/json"}).end('{"ok":true}');
          return;
        }
        if (req.url !== "/api/internal/zoom-airtable-write-claim") throw Error("Unexpected sandbox path");
        let payload = "";
        for await (const data of req) payload += data;
        const parsed = JSON.parse(payload);
        if (parsed.action === "settle" && faulty.delete(parsed.occurrence)) {
          claims.push({ request:parsed,response:{status:"ack_lost"} });
          res.writeHead(504, { "Content-Type":"application/json" }).end(JSON.stringify({ error:"Simulated lost acknowledgement" }));
          return;
        }
        const response = await POST(new Request("http://127.0.0.1/claim", {
          method: "POST", headers: { Authorization: String(req.headers.authorization ?? "") }, body: payload,
        }));
        const outcome = await response.json();
        claims.push({ request:parsed,response:outcome });
        const suspended = hold;
        if (parsed.action === "reserve" && suspended && parsed.occurrence === suspended.occurrence &&
            outcome.status === "write") await suspended.proceed;
        res.writeHead(response.status, { "Content-Type":"application/json" }).end(JSON.stringify(outcome));
      } catch (e) {
        failures.push(e instanceof Error ? e.message : "Unknown sandbox failure");
        res.writeHead(500).end("Sandbox bridge failed");
      }
    });
    const origin = "http://127.0.0.1:" + await bind(server);
    const n8nSocket = createServer();
    const port = await bind(n8nSocket);
    await new Promise<void>(resolve => n8nSocket.close(() => resolve()));
    const n8nOrigin = "http://127.0.0.1:" + port;
    const home = join(sandbox, "n8n-profile");
    const credentials = [
      { id:"MmNativeAirTestA",name:"Disposable Airtable",type:"airtableTokenApi",data:{accessToken:access} },
      { id:"MmNativeClaimTry01",name:"Disposable Claim Auth",type:"httpHeaderAuth",data:{name:"Authorization",value:`Bearer ${secret}`} },
    ];
    const credFile = join(sandbox, "credentials.json");
    await writeFile(credFile, JSON.stringify(credentials), { mode:0o600 });
    const { nativeGraphs } = await import(/* @vite-ignore */ join(process.cwd(), "scripts/intake-reconciliation-release/native-harness-graphs.mjs"));
    const graphFile = join(sandbox, "graph.json");
    const workflows = nativeGraphs({ intake:snapshots[0],recovery:snapshots[1],origin,base:spec.base,table:spec.table,
      compatHttp:process.env.MM_NATIVE_RELEASE_HTTP_COMPAT==='1',
      airtableCredential:{id:credentials[0].id,name:credentials[0].name},
      claimCredential:{id:credentials[1].id,name:credentials[1].name} });
    await writeFile(graphFile, JSON.stringify(workflows), { mode:0o600 });
    const env: NodeJS.ProcessEnv = { NODE_ENV:"production",PATH:process.env.PATH,N8N_USER_FOLDER:home,N8N_HOST:"127.0.0.1",
      N8N_LISTEN_ADDRESS:"127.0.0.1",N8N_PORT:String(port),N8N_PROTOCOL:"http",DB_TYPE:"sqlite",
      N8N_DIAGNOSTICS_ENABLED:"false",N8N_TEMPLATES_ENABLED:"false",N8N_VERSION_NOTIFICATIONS_ENABLED:"false",
      N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS:"true",N8N_SECURE_COOKIE:"false",N8N_PUBLIC_API_DISABLED:"true",
      N8N_RUNNERS_ENABLED:"true",N8N_RUNNERS_BROKER_PORT:String(port+1),N8N_RUNNERS_AUTH_TOKEN:randomUUID(),
    };
    await exec(n8nBinary!,["import:credentials","--input="+credFile],{env,timeout:65000});
    await rm(credFile);
    await exec(n8nBinary!,["import:workflow","--input="+graphFile],{env,timeout:65000});
    for (const w of workflows) {
      if(process.env.MM_NATIVE_RELEASE_HTTP_COMPAT==="1") {
        await exec(n8nBinary!,["update:workflow","--id="+w.id,"--active=true"],{env,timeout:65000});
      } else {
        await exec(n8nBinary!,["publish:workflow","--id="+w.id],{env,timeout:65000});
      }
    }
    n8n = spawn(n8nBinary!,["start"],{env,stdio:["ignore","pipe","pipe"]});
    const logs: string[]=[];
    n8n.stdout?.on("data",x=>logs.push(String(x)));
    n8n.stderr?.on("data",x=>logs.push(String(x)));
    const databaseFile=join(home,".n8n","database.sqlite");
    try {
      await until(async()=>{
        try {
          const list=await exec("sqlite3",["-readonly",databaseFile,
            "SELECT webhookPath FROM webhook_entity ORDER BY webhookPath;"]);
          return list.stdout.includes("mm-qa-native-intake") && list.stdout.includes("mm-qa-native-repair");
        } catch { return false; }
      },"registered n8n webhooks");
    } catch (error) { throw Error(String(error)+" "+logs.join("").slice(-2600)); }

    const hook = async (data: unknown,repair = false) => {
      const response = await nativeFetch(n8nOrigin+"/webhook/mm-qa-native-"+(repair?"repair":"intake"),{
        method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(data),
      });
      if(response.status!==200)throw Error("Native webhook "+response.status+" "+(await response.text()).slice(0,500));
    };
    const inventory = await nativeFetch(n8nOrigin+"/webhook/mm-qa-native-inventory", {
      method:"POST", headers:{"Content-Type":"application/json"},body:"{}",
    });
    expect(inventory.status).toBe(200);
    await until(()=>inventoryKeys.size===2,"the exact Zoom inventory node paginated the Closer roster");
    expect([...inventoryKeys].sort()).toEqual(["zoom:"+prefix+"fixture-a:vtt","zoom:"+prefix+"fixture-b:vtt"]);
    const doc = spec.documentId;
    if (!/^[A-Za-z0-9_-]{15,200}$/.test(doc??"")) throw Error("Missing approved sandbox Drive document ID");
    const documentUrl = `https://docs.google.com/document/d/${doc}/edit`;
    const source = (name: string) => {
      const occurrence = prefix+name;
      return { source:"webhook", automationKey:`zoom:${occurrence}:vtt`, meetingUuid:occurrence,
        recordingFileId:"vtt", meetingTitle:"Synthetic intake fixture",meetingId:"84200000001",
        meetingStartDate:"2026-12-10T12:00:00.000Z", documentId:doc,documentUrl,
        callNumber:"Call 1",zoomAccountId:account,showName:"QA only" };
    };
    const state = (call: string, status: string, op = "reserve") => claims.find(x =>
      x.request.occurrence===call && x.request.action===op && x.response.status===status);
    const persisted = async (call: string, kind = "final") => {
      const rows = await pool!.query("SELECT * FROM zoom_airtable_write_effects WHERE occurrence_id=$1 AND effect_key::jsonb ->> 0=$2",
        [call,kind]);
      return rows.rows.find(x=>x.completed_at);
    };
    const fixture = source("race");
    let release = () => {};
    const proceed = new Promise<void>(resolve=>{release=resolve;});
    hold = { occurrence:fixture.meetingUuid, proceed, release };
    await hook(fixture);
    try {
      await until(()=>state(fixture.meetingUuid,"write"),"the native webhook owns the create");
      scheduled=[{...fixture,source:"reconciliation",__mmForwardDiscovery:true}];
      await until(()=>state(fixture.meetingUuid,"held"),"the actual timer reached the same recording claim");
    } finally { release(); hold=undefined; }
    await until(()=>persisted(fixture.meetingUuid),"native create receipt");
    const actual = await records(fixture.meetingUuid);
    expect(actual).toHaveLength(1);
    expect(actual[0].fields["Meeting Transcript Link"]).toBe(documentUrl);

    const hourlyFirst = source("timer-first");
    const timerProceed = new Promise<void>(resolve=>{release=resolve;});
    hold = { occurrence:hourlyFirst.meetingUuid, proceed:timerProceed, release };
    scheduled = [{...hourlyFirst,source:"reconciliation",__mmForwardDiscovery:true}];
    try {
      await until(()=>state(hourlyFirst.meetingUuid,"write"),"the timer owns the native create");
      await hook(hourlyFirst);
      await until(()=>state(hourlyFirst.meetingUuid,"held"),"the webhook reached the timer's in-flight claim");
    } finally { release(); hold=undefined; }
    await until(()=>persisted(hourlyFirst.meetingUuid),"timer-first native Airtable write");
    const hourlyFirstRows = await records(hourlyFirst.meetingUuid);
    expect(hourlyFirstRows).toHaveLength(1);

    const forwardMissing = source("forward-precheck-new");
    const pendingMissing = source("pending-precheck-new");
    scheduled = [hourlyFirst, forwardMissing]
      .map(item => ({...item, source:"reconciliation", __mmForwardDiscovery:true}));
    pendingScheduled = [fixture, pendingMissing].map(item => ({...item, source:"reconciliation"}));
    await until(() => prechecked.size === 2, "the two scheduled lanes each read and skipped their completed row");
    expect(prechecked.get(hourlyFirst.automationKey)).toBe(hourlyFirstRows[0].id);
    expect(prechecked.get(fixture.automationKey)).toBe(actual[0].id);
    await until(async () => (await persisted(forwardMissing.meetingUuid)) &&
      (await persisted(pendingMissing.meetingUuid)), "each scheduled lane writes its own missing source");
    expect(await records(forwardMissing.meetingUuid)).toHaveLength(1);
    expect(await records(pendingMissing.meetingUuid)).toHaveLength(1);
    expect(claims.filter(x => x.request.action === "reserve" &&
      [fixture.meetingUuid, hourlyFirst.meetingUuid].includes(x.request.occurrence))).toHaveLength(4);

    const lost = source("lost-ack");
    faulty.add(lost.meetingUuid);
    await hook(lost);
    await until(()=>state(lost.meetingUuid,"ack_lost","settle"),"Airtable accepted a write with lost claim acknowledgement");
    await hook(lost);
    await until(()=>persisted(lost.meetingUuid),"exact provider readback settled the claim");
    expect(await records(lost.meetingUuid)).toHaveLength(1);
    expect(claims.filter(x=>x.request.occurrence===lost.meetingUuid&&x.response.status==="write")).toHaveLength(1);

    const afterFirst = { ...fixture, recordingFileId: "vtt-2", automationKey: fixture.automationKey.replace(/:vtt$/, ":vtt-2") };
    await hook(afterFirst);
    await until(() => state(fixture.meetingUuid, "superseded"), "second transcript held behind settled occurrence");
    expect((await records(fixture.meetingUuid)).map((row: {id: string}) => row.id)).toEqual([actual[0].id]);

    const seed = async (item: ReturnType<typeof source>) => await api("POST","",{fields:{
      "Meeting Title":"Synthetic pending","Meeting ID":item.meetingId,"Zoom Meeting UUID":item.meetingUuid,
      "Automation Key":`zoom-pending:${account}:${item.meetingUuid}`,
      "Call #":"Unknown","Processing Status":"Needs Review","Error Message":"Waiting for Zoom transcript: synthetic",
    }});
    const promote = source("promote");
    const pRow = await seed(promote);
    await hook({...promote,existingRecordId:pRow.id,existingFields:pRow.fields,airtableSearchMatchedBy:"guarded_meeting_identity"});
    await until(()=>persisted(promote.meetingUuid),"native pending update receipt");
    expect((await records(promote.meetingUuid)).map((row: { id:string })=>row.id)).toEqual([pRow.id]);

    const recovery = source("repair");
    const current = await seed(recovery);
    const payload={version:1,record_id:current.id,before:current.fields,fields:{
      ...current.fields,"Automation Key":recovery.automationKey,"Recording File ID":"vtt",
      "Call #":"Call 1","Processing Status":"Processed","Transcript Google Doc ID":doc,"Meeting Transcript Link":documentUrl,
    }};
    await hook({message:JSON.stringify(payload),id:"native-repair"},true);
    await until(()=>persisted(recovery.meetingUuid),"bounded repair wrote and settled its original row");
    await hook({message:JSON.stringify(payload),id:"native-repair-replay"},true);
    const repaired = await records(recovery.meetingUuid);
    const repairOwner=state(recovery.meetingUuid,"write")?.request.owner.split(":")[0];
    if(!repairOwner || !/^\d+$/.test(repairOwner))throw Error("Missing native repair execution owner");
    await until(async()=>{
      const {stdout}=await exec("sqlite3",["-readonly",databaseFile,
        "SELECT COUNT(*) FROM execution_entity WHERE id="+repairOwner+" AND status='success';"]);
      return stdout.trim()==="1";
    },"native repair reached its exact Airtable readback");
    expect(repaired.map((row: { id:string })=>row.id)).toEqual([current.id]);
    expect(repaired[0].fields["Transcript Google Doc ID"]).toBe(doc);

    const ignored = source("ignored");
    const ignoredRow=await seed(ignored);
    await hook({...ignored,testReject:true,source:"reconciliation",pendingAirtableRecordId:ignoredRow.id,
      pendingRowFields:ignoredRow.fields,isSalesCall:false,decisionCategory:"not_sales"});
    await until(()=>persisted(ignored.meetingUuid,"ignored"),"native ignored placeholder update receipt");
    expect((await records(ignored.meetingUuid)).map((row: { id:string })=>row.id)).toEqual([ignoredRow.id]);

    const owner = state(fixture.meetingUuid,"held")?.request.owner.split(":")[0];
    if (!owner || !/^\d+$/.test(owner)) throw Error("Missing exact timer race execution");
    await until(async () => {
      const {stdout} = await exec("sqlite3", ["-readonly",databaseFile,
        "SELECT mode,status FROM execution_entity WHERE id=" + owner + ";"]);
      const [mode,status] = stdout.trim().split("|");
      if (status === "error" || status === "crashed") {
        throw Error("Timer race execution " + owner + " ended with " + mode + "/" + status);
      }
      return mode === "trigger" && status === "success";
    }, "native timer race completed");
    const {stdout}=await exec("sqlite3",["-readonly",databaseFile,
      "SELECT id,mode,status FROM execution_entity ORDER BY id;"]);
    const executionRows = stdout.trim().split("\n");
    expect(executionRows.filter(x=>x.includes("|webhook|success")).length).toBeGreaterThanOrEqual(5);
    console.log(JSON.stringify({prefix,exactCases:7,bothSchedulePrechecks:true,racingOneGrant:true,recoveredLostAck:true,
      writerKinds:["Create","Update","Repair","Reject"],nativeExecutions:executionRows.length}));
  } finally {
    hold?.release();
    if(n8n && n8n.exitCode===null){n8n.kill("SIGTERM");await once(n8n,"exit");}
    if(server)await new Promise<void>(resolve=>server!.close(()=>resolve()));
    if(pool)await pool.end();
    if(pg)await pg.stop();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await rm(sandbox,{recursive:true,force:true});
  }
}, 240000);
