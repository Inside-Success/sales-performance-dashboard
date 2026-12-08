import { readFileSync, writeFileSync } from "node:fs";
import { failureDecision } from "../../src/lib/coaching-reliability-policy.mjs";

const [input,output] = process.argv.slice(2);
const workflow = JSON.parse(readFileSync(input,"utf8"));
if (workflow.id !== "L8Nn7xncA9ZPDdWA") throw Error("Expected the official coaching workflow");
const queue = workflow.nodes.find(node => node.name === "MM Queue Unfinished Coaching");
const code = queue?.parameters?.jsCode;
const tail = code?.indexOf("\nfunction queueFailure(");
if (!code?.startsWith("function failureDecision(") || tail <= 0 ||
    !code.includes("$json.source_id===source") || !code.includes("diagnostics")) {
  throw Error("Live retry policy or its source binding changed");
}
queue.parameters.jsCode = failureDecision.toString()+code.slice(tail);
writeFileSync(output,JSON.stringify(workflow),{mode:0o600});
