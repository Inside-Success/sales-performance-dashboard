import { JSDOM } from "jsdom";

const origin = "https://magicmike.insidesuccess.ai";
const cookie = process.env.MAGIC_MIKE_ADMIN_COOKIE;
if (!cookie?.trim()) throw Error("An authorized admin session cookie is required.");
const expected = new Map([
  ["/manager/coaching-insights", ["AI Coaching Objection Library", /\d+ distinct objections/]],
  ["/manager/usage", ["AI Coaching Rep Usage"]],
  ["/manager/sales-correlation", ["AI Coaching Sales Impact"]],
  ["/manager/coaching-review", ["AI Coaching Report Review"]],
  ["/manager/trainingtube", ["TrainingTube"]],
  ["/manager/quitter-clock", ["Quitter Clock"]],
  ["/manager/rep-no-show", ["Sales Call Rep No-Shows"]],
  ["/manager/compliance", ["Sales Compliance Review"]],
  ["/manager/script-adherence", ["Sales Script Adherence"]],
  ["/ask-sales-faq/admin/usage", ["Sales FAQ Chatbot Usage"]],
  ["/ask-sales-faq/admin", ["Sales FAQ Chatbot Conversations", /\d+ conversations?\b|No conversations/i]],
]);
async function read(path) {
  const response = await fetch(new URL(path,origin), {
    redirect:"manual", headers:{cookie}, signal:AbortSignal.timeout(30_000)
  });
  if (!response.ok) throw Error(`Expected signed-in HTTP 200, received ${response.status}`);
  const {document} = new JSDOM(await response.text()).window;
  if (!document.querySelector("h1")) throw Error("Page heading missing");
  return document;
}
const directory = await read("/admin");
if (directory.querySelector("h1").textContent.trim() !== "Admin Insights") throw Error("Admin access not verified");
const routes = new Set(Array.from(directory.querySelectorAll('a[href]'), link => new URL(link.getAttribute("href"),origin))
  .filter(url => url.origin===origin && /^(\/manager\/|\/ask-sales-faq\/admin)/.test(url.pathname))
  .map(url=>url.pathname).filter(path=>path!=="/manager/rep-scoring"));
if (!routes.has("/manager/coaching-insights")) throw Error("Objection Library missing from admin directory");
if (!routes.size) throw Error("No admin routes surfaced");
for (const path of routes) {
  try {
    const rule=expected.get(path);
    if (!rule) throw Error("Add a page-specific check for this admin destination");
    const document=await read(path);
    const title=document.querySelector("h1").textContent.trim();
    const content=document.body.textContent;
    const alert=Array.from(document.querySelectorAll('[role="alert"]'), e=>e.textContent).join(" ");
    if (!title.includes(rule[0]) || (rule[1]&&!rule[1].test(content))) throw Error("Expected page content missing");
    if (/could not be loaded|refresh failed|application error|unable to load/i.test(alert+" "+content)) {
      throw Error("Page reports a data or application error");
    }
    console.log("PASS",path);
  } catch(error) {
    process.exitCode=1;
    console.error("FAIL",path,error.message);
  }
}
