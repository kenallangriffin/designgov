// End-to-end tests: start the server over stdio with an MCP client and call every tool.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const server = join(here, "..", "dist", "index.js");
let failed = 0, passed = 0;
const verbose = process.argv.includes("-v");

async function withServer(fixture, fn) {
  const transport = new StdioClientTransport({ command: "node", args: [server, "--file", join(here, "fixtures", fixture)] });
  const client = new Client({ name: "test", version: "0" });
  await client.connect(transport);
  try { await fn(client); } finally { await client.close(); }
}

async function call(client, name, args = {}) {
  const r = await client.callTool({ name, arguments: args });
  const t = r.content.map((c) => c.text).join("\n");
  if (verbose) console.log(`\n--- ${name} ${JSON.stringify(args)}\n${t}`);
  return t;
}

function check(label, cond) {
  if (cond) { passed++; console.log(`  ok   ${label}`); }
  else { failed++; console.log(`  FAIL ${label}`); }
}

await withServer("harbor.md", async (c) => {
  console.log("harbor.md (full fixture)");
  const tools = (await c.listTools()).tools.map((t) => t.name);
  check("lists 9 tools", tools.length === 9);
  let t = await call(c, "designgov_overview");
  check("overview shows version and tiers", t.includes("Version:       1.0") && t.includes("Tiers in use: A, B, C"));
  check("overview includes agent protocol", t.includes("Identify your brand tier"));
  t = await call(c, "get_section", { section: "3.3" });
  check("get_section by number", t.includes("Close my account"));
  t = await call(c, "get_section", { section: "voice" });
  check("get_section unknown lists sections", t.includes("Available sections"));
  t = await call(c, "get_tokens", { category: "color", tier: "B" });
  check("tokens with tier B override", t.includes("#0B5FFF") && t.includes("#0F766E") && t.includes("Tier B overrides"));
  t = await call(c, "find_component", { job: "let the user pick one of 12 countries" });
  check("find_component picks SELECT (6+) for 12 options", t.split("\n")[1].includes("SELECT (6+)"));
  t = await call(c, "find_component", { job: "choose between 3 plans" });
  check("find_component picks SELECT (2–5) for 3 options", t.split("\n")[1].includes("SELECT (2–5)"));
  t = await call(c, "find_component", { job: "show an error message toast" });
  check("find_component finds error toast", t.includes("ERROR TOAST"));
  t = await call(c, "find_component", { job: "3D globe spinner carousel widget" });
  check("find_component unknown says do not invent", /do not invent/i.test(t));
  t = await call(c, "check_pattern", { pattern: "automatically advance to the next step after 3 seconds" });
  check("check_pattern catches auto-advance", t.includes("Auto-advance"));
  t = await call(c, "check_pattern", { pattern: "let users drag rows to reorder them" });
  check("check_pattern catches drag-and-drop", t.includes("Drag-and-drop"));
  t = await call(c, "check_pattern", { pattern: "show a modal with the error after the modal form fails" });
  check("check_pattern catches modal error", t.includes("modal to show an error"));
  t = await call(c, "get_accessibility_requirements", { tier: "3", vertical: "financial" });
  check("a11y tier 3 + financial", t.includes("PROHIBITED: Drag-and-drop") && t.includes("regulatory disclosures"));
  t = await call(c, "get_destructive_action_protocol");
  check("destructive protocol", t.includes("Type-to-confirm"));
  t = await call(c, "get_brand_tier", { product: "tidewater" });
  check("brand tier lookup", t.startsWith("Tidewater is Tier B") && t.includes("Non-negotiables") && t.includes("APPROVED DIVERGENCES"));
  t = await call(c, "get_brand_tier", { product: "Mystery App" });
  check("unknown product says ask a human", t.includes("ask a human"));
  const bad = `
<div class="custom-dropdown" onClick={open} style={{ padding: "10px", color: "#123456", fontFamily: "Comic Sans MS" }}>
  <input placeholder="Email" />
  <img src="logo.png">
  <button onClick={close}><Icon name="x" /></button>
  <button>OK</button> Delete account
</div>
<style>.x:focus { outline: none; }</style>`;
  t = await call(c, "lint_ui", { code: bad, tier: "A" });
  for (const k of ["#123456", "10px", "Comic Sans", "focus ring", "placeholder", "alt", "accessible name", "Click handler", "custom dropdown", '"OK"', "undo"]) {
    check(`lint catches ${k}`, t.toLowerCase().includes(k.toLowerCase()));
  }
  const good = `<label for="amt">Amount</label><input id="amt" placeholder="0.00" style="padding: 16px; color: #0B5FFF" />`;
  t = await call(c, "lint_ui", { code: good, tier: "A" });
  check("lint passes clean code", t.startsWith("No issues"));
  t = await call(c, "lint_ui", { code: `<p style="color:#0F766E">Hi</p>`, tier: "A" });
  check("lint flags Tier B color used in Tier A", t.includes("different brand tier"));
  t = await call(c, "lint_ui", { code: `<p style="color:#0F766E">Hi</p>`, tier: "B" });
  check("lint allows Tier B color in Tier B", t.startsWith("No issues"));
  const res = await c.readResource({ uri: "designgov://file" });
  check("resource returns the file", res.contents[0].text.includes("Harbor Financial"));
  const p = await c.getPrompt({ name: "build-ui-with-designgov", arguments: { task: "transfer form", product: "Tidewater" } });
  check("prompt renders", p.messages[0].content.text.includes('get_brand_tier for "Tidewater"'));
});

await withServer("../../../examples/meridian/designgov.md", async (c) => {
  console.log("examples/meridian/designgov.md (public example, sections 1–2)");
  let t = await call(c, "get_brand_tier", { product: "Pathwright" });
  check("Pathwright is Tier B from 'Applies to' box", t.startsWith("Pathwright is Tier B") && t.includes("DM Sans"));
  t = await call(c, "get_brand_tier", { product: "Vantage" });
  check("Vantage is Tier C", t.startsWith("Vantage Professional is Tier C"));
  t = await call(c, "find_component", { job: "pick a date" });
  check("finds MDS DatePicker", t.includes("MDS DatePicker"));
  t = await call(c, "find_component", { job: "button with only an icon" });
  check("finds MDS IconButton", t.includes("MDS IconButton"));
  t = await call(c, "lint_ui", { code: `<button style="background:#1A5EAB;padding:16px">Save changes</button>`, tier: "A" });
  check("Meridian clean button passes", t.startsWith("No issues"));
  t = await call(c, "lint_ui", { code: `<p style="color:#007C91">x</p>`, tier: "A" });
  check("Pathwright teal flagged for Tier A", t.includes("different brand tier"));
});

await withServer("minimal.md", async (c) => {
  console.log("missing designgov sections");
  const t = await call(c, "get_destructive_action_protocol");
  check("graceful default when section missing", t.includes("No destructive action protocol"));
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
