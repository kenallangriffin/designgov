#!/usr/bin/env node
// designgov-mcp: serves a repository's designgov.md to AI coding agents over MCP.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DesignGov, Rule, expand, findSection, isPlaceholder, parse, score, tokens } from "./parser.js";
import { lint } from "./lint.js";

const VERSION = "0.1.0";
const NAMES = ["designgov.md", "DESIGNGOV.md", "Designgov.md", "docs/designgov.md", ".github/designgov.md"];

// ---------- Locating and loading the file ----------

function argPath(): string | undefined {
  const i = process.argv.findIndex((a) => a === "--file" || a === "-f");
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  const eq = process.argv.find((a) => a.startsWith("--file="));
  return eq ? eq.slice(7) : undefined;
}

function locate(): string | null {
  const explicit = argPath() ?? process.env.DESIGNGOV_FILE;
  if (explicit) return resolve(explicit);
  let dir = resolve(process.env.DESIGNGOV_ROOT ?? process.cwd());
  for (;;) {
    for (const n of NAMES) {
      const p = join(dir, n);
      if (existsSync(p) && statSync(p).isFile()) return p;
    }
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

let cache: { path: string; mtime: number; dg: DesignGov } | null = null;

function load(): DesignGov {
  const path = locate();
  if (!path || !existsSync(path)) {
    throw new Error(
      "No designgov.md found. Put designgov.md in the repository root, or start the server with --file <path> or DESIGNGOV_FILE=<path>. " +
        "Blank spec: https://github.com/kenallangriffin/designgov/blob/main/SPEC.md",
    );
  }
  const mtime = statSync(path).mtimeMs;
  if (cache && cache.path === path && cache.mtime === mtime) return cache.dg;
  const dg = parse(readFileSync(path, "utf8"), path);
  cache = { path, mtime, dg };
  return dg;
}

// ---------- Helpers ----------

type Content = { content: { type: "text"; text: string }[]; isError?: boolean };

function text(s: string): Content {
  return { content: [{ type: "text", text: s }] };
}

function safe<A>(fn: (args: A) => string): (args: A) => Content {
  return (args: A) => {
    try {
      return text(fn(args));
    } catch (e) {
      return { content: [{ type: "text", text: `designgov: ${(e as Error).message}` }], isError: true };
    }
  };
}

function formatRule(r: Rule): string {
  let s = `- ${r.kind}: ${r.text}`;
  if (r.instead) s += `\n  Instead: ${r.instead}`;
  if (r.reason) s += `\n  Reason: ${r.reason}`;
  if (r.exception) s += `\n  Exception: ${r.exception}`;
  return s + `\n  (from: ${r.section})`;
}

function tierGuidance(dg: DesignGov, tier: string): string {
  const notes = dg.tierNotes.filter((n) => n.tier === tier);
  if (!notes.length) return `No tier-specific notes for Tier ${tier}.`;
  return notes.map((n) => `From "${n.section}":\n${n.text}`).join("\n\n");
}

const NO_PATTERN = "<!-- designgov: no pattern defined for [component], needs review -->";
const A11Y_FLAG = "<!-- a11y tier 2 review required: [rule] -->";

// ---------- Server ----------

const server = new McpServer(
  { name: "designgov", version: VERSION },
  {
    instructions:
      "This server exposes the repository's designgov.md: the authoritative brand, behavior, and accessibility contract for UI work. " +
      "Before generating or reviewing UI: call designgov_overview, identify the product's brand tier with get_brand_tier, " +
      "use find_component for every UI job, call check_pattern before inventing an interaction, and run lint_ui on the code you wrote. " +
      `If no approved pattern exists, do not invent one: add ${NO_PATTERN}. Flag Tier 2 accessibility items with ${A11Y_FLAG}.`,
  },
);

server.registerTool(
  "designgov_overview",
  {
    title: "designgov.md overview",
    description:
      "Call this first before building or reviewing UI. Returns the file status, the sections defined, the brand tiers and products, " +
      "how complete the file is, and the AI agent decision protocol.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  safe(() => {
    const dg = load();
    const status = findSection(dg, "File status");
    const quick = dg.sections.find((s) => /quick reference|for ai coding agents/i.test(s.heading));
    const top = dg.sections.filter((s) => s.level === 2).map((s) => `- ${s.heading}`);
    const tiers = [...new Set(dg.tierNotes.map((n) => n.tier).concat(dg.assignments.map((a) => a.tier)))].sort();
    const products = dg.assignments.map((a) => `- ${a.product}: Tier ${a.tier}${a.rationale ? ` (${a.rationale})` : ""}`);
    const out = [
      `# ${dg.title || "designgov.md"}`,
      `File: ${dg.path}`,
      "",
      "## Status",
      status ? status.body.replace(/^##.*\n/, "").trim() : "No File status section.",
      "",
      "## Sections",
      ...top,
      "",
      `## Parsed`,
      `${dg.entries.length} token and component entries, ${dg.rules.length} rules, ${dg.checklist.length} checklist items, ${dg.palette.size} palette colors.`,
      dg.placeholders ? `Warning: ${dg.placeholders} blanks ("______") are still unfilled. Treat unfilled items as undefined and flag them for review.` : "No unfilled blanks.",
      "",
      "## Brand tiers",
      tiers.length ? `Tiers in use: ${tiers.join(", ")}` : "No brand tiers defined (single-brand organization).",
      ...(products.length ? ["Products:", ...products] : []),
      "",
      "## Agent protocol",
      quick
        ? quick.body.replace(/^##.*\n/, "").trim()
        : [
            "1. Identify the brand tier before generating UI. If unclear, ask.",
            "2. Use only components in the component vocabulary (find_component).",
            "3. Never implement NEVER or PROHIBITED patterns (check_pattern).",
            "4. Apply all Tier 1 accessibility rules automatically.",
            `5. Flag Tier 2 accessibility items: ${A11Y_FLAG}`,
            "6. Follow the destructive action protocol exactly.",
            `7. When uncertain, do not invent: ${NO_PATTERN}`,
          ].join("\n"),
    ];
    return out.join("\n");
  }),
);

server.registerTool(
  "get_section",
  {
    title: "Get a designgov.md section",
    description: 'Return the full text of a section by number or name, for example "3.3", "4", "Component vocabulary", or "Voice and copy".',
    inputSchema: { section: z.string().describe('Section number or name, e.g. "2.3" or "Behavioral contracts"') },
    annotations: { readOnlyHint: true },
  },
  safe(({ section }: { section: string }) => {
    const dg = load();
    const s = findSection(dg, section);
    if (!s) {
      return `No section matches "${section}". Available sections:\n` + dg.sections.map((x) => `${"  ".repeat(x.level - 2)}- ${x.heading}`).join("\n");
    }
    return s.body;
  }),
);

server.registerTool(
  "get_tokens",
  {
    title: "Get visual tokens",
    description:
      "Return approved visual tokens (colors, typography, spacing, radius, elevation) and any tier-specific overrides. " +
      "Pass the product's brand tier to get the overrides that apply to it.",
    inputSchema: {
      category: z.enum(["all", "color", "typography", "spacing", "radius", "elevation"]).default("all"),
      tier: z.string().optional().describe('Brand tier letter, e.g. "A", "B" or "C"'),
    },
    annotations: { readOnlyHint: true },
  },
  safe(({ category, tier }: { category: string; tier?: string }) => {
    const dg = load();
    const map: Record<string, RegExp> = {
      color: /colou?r/i,
      typography: /typograph|font/i,
      spacing: /spacing/i,
      radius: /radius/i,
      elevation: /elevation|shadow/i,
    };
    let parts: string[];
    if (category === "all") {
      const s = findSection(dg, "1");
      if (!s) return "No visual tokens section (1) in this file. It may reference DESIGN.md instead.";
      parts = [s.body];
    } else {
      const s = dg.sections.find((x) => (x.number?.startsWith("1.") || x.parent === "1") && map[category].test(x.title));
      if (!s) return `No ${category} tokens defined in this file.`;
      parts = [s.body];
    }
    if (tier) {
      const t = tier.toUpperCase();
      const notes = dg.tierNotes.filter((n) => n.tier === t && (category === "all" || map[category].test(n.section)));
      parts.push(
        `\n---\nTier ${t} overrides:\n` +
          (notes.length ? notes.map((n) => `From "${n.section}":\n${n.text}`).join("\n\n") : "None. The base tokens apply as written."),
      );
    }
    return parts.join("\n");
  }),
);

server.registerTool(
  "find_component",
  {
    title: "Find the approved component for a UI job",
    description:
      'Describe the UI job (for example "pick one of 8 countries", "confirm deleting a course", "show a success message") ' +
      "and get the approved component plus the rules that govern it. Use this for every UI element instead of inventing one.",
    inputSchema: { job: z.string().describe("What the UI element needs to do") },
    annotations: { readOnlyHint: true },
  },
  safe(({ job }: { job: string }) => {
    const dg = load();
    const q = expand(tokens(job));
    const comp = dg.entries.filter((e) => /^2(\.|\s)|component/i.test(e.section) || dg.sections.find((s) => s.heading === e.section)?.parent === "2");
    const numMatch = /\b(\d+)\b/.exec(job);
    const ranked = comp
      .map((e) => {
        let s = score(q, e.key) * 2 + score(q, e.value) + score(q, e.section) * 0.5;
        // Option counts like "SELECT (2–5)" vs "SELECT (6+)".
        const range = /\((\d+)\s*[–-]\s*(\d+)\)|\((\d+)\+\)/.exec(e.key);
        if (numMatch && range && s > 0) {
          const n = parseInt(numMatch[1], 10);
          const ok = range[3] ? n >= parseInt(range[3], 10) : n >= parseInt(range[1], 10) && n <= parseInt(range[2], 10);
          s += ok ? 3 : -3;
        }
        return { e, s };
      })
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 5);

    if (!ranked.length) {
      return `No approved component matches "${job}". Do not invent one. Use the closest standard pattern and add:\n${NO_PATTERN}`;
    }
    const sections = [...new Set(ranked.map((r) => r.e.section))];
    const related = dg.rules.filter((r) => sections.includes(r.section) || score(q, r.text) >= 4).slice(0, 8);
    const out = ["Approved components (best match first):"];
    for (const { e } of ranked) {
      const blank = isPlaceholder(e.value) ? "  [UNFILLED in designgov.md: flag for review]" : "";
      out.push(`- ${e.key}: ${e.value.replace(/\n/g, "\n    ")}${blank}\n  (from: ${e.section})`);
    }
    if (related.length) out.push("", "Rules that apply:", ...related.map(formatRule));
    const tierNotes = dg.tierNotes.filter((n) => sections.includes(n.section));
    if (tierNotes.length) out.push("", "Tier-specific notes:", ...tierNotes.map((n) => n.text));
    out.push("", `If none of these fits the job, do not invent a pattern: ${NO_PATTERN}`);
    return out.join("\n");
  }),
);

server.registerTool(
  "check_pattern",
  {
    title: "Check an interaction pattern against the rules",
    description:
      'Before implementing an interaction, describe it (for example "auto-advance to the next quiz question after 3 seconds", ' +
      '"drag cards to reorder", "show errors in a modal") and get any NEVER or PROHIBITED rules it may break, with the approved alternative.',
    inputSchema: { pattern: z.string().describe("The interaction or UI pattern you plan to implement") },
    annotations: { readOnlyHint: true },
  },
  safe(({ pattern }: { pattern: string }) => {
    const dg = load();
    const q = expand(tokens(pattern));
    const hits = dg.rules
      .filter((r) => r.kind === "NEVER" || r.kind === "PROHIBITED" || /never|prohibit/i.test(r.text))
      .filter((r) => !isPlaceholder(r.text))
      .map((r) => ({ r, s: score(q, r.text) + score(q, r.instead ?? "") * 0.5 }))
      .filter((x) => x.s >= 3)
      .sort((a, b) => b.s - a.s)
      .slice(0, 6);
    if (!hits.length) {
      return `No NEVER or PROHIBITED rule appears to match "${pattern}". This is a keyword check, so also confirm the pattern exists in the component vocabulary (find_component). If it is a new pattern, flag it: ${NO_PATTERN}`;
    }
    return [
      `Possible conflicts for "${pattern}" (keyword match, strongest first). Treat any real match as a hard stop:`,
      ...hits.map((h) => formatRule(h.r)),
    ].join("\n");
  }),
);

server.registerTool(
  "get_accessibility_requirements",
  {
    title: "Get accessibility contracts",
    description:
      "Return the accessibility contract: Tier 1 (automated, apply always), Tier 2 (human review, flag in code), Tier 3 (prohibited patterns), " +
      "and the vertical extension for the product type (education, healthcare, financial services, government).",
    inputSchema: {
      tier: z.enum(["all", "1", "2", "3"]).default("all"),
      vertical: z.enum(["none", "education", "healthcare", "financial", "government"]).default("none"),
    },
    annotations: { readOnlyHint: true },
  },
  safe(({ tier, vertical }: { tier: string; vertical: string }) => {
    const dg = load();
    const out: string[] = [];
    const commit = dg.sections.find((s) => /commitment declaration/i.test(s.title));
    if (commit) out.push(commit.body);
    const want = tier === "all" ? ["1", "2", "3"] : [tier];
    for (const t of want) {
      const s = dg.sections.find((x) => new RegExp(`^tier ${t}\\b`, "i").test(x.title) && (x.parent === "4" || /^4\./.test(x.number ?? "")));
      if (s) out.push(s.body);
    }
    if (!out.length) {
      const s = findSection(dg, "Accessibility");
      out.push(s ? s.body : "No accessibility section in this file. Apply WCAG 2.1 AA by default and flag for review.");
    }
    if (vertical !== "none") {
      const re = { education: /education/i, healthcare: /health/i, financial: /financ/i, government: /government|civic/i }[vertical]!;
      const v = dg.sections.find((s) => re.test(s.title) && /^4\.5/.test(s.number ?? ""));
      out.push(v ? v.body : `No ${vertical} extension in this file.`);
    }
    out.push(`\nFlag Tier 2 items in code with: ${A11Y_FLAG}`);
    return out.join("\n\n");
  }),
);

server.registerTool(
  "get_destructive_action_protocol",
  {
    title: "Get the destructive action protocol",
    description: "Return the mandatory protocol for irreversible actions (delete, remove, revoke, publish, submit). Follow it exactly.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  safe(() => {
    const dg = load();
    const s = dg.sections.find((x) => /destructive action/i.test(x.title));
    const related = dg.rules.filter((r) => /destructive|delete|irreversible/i.test(r.text));
    const out = [s ? s.body : "No destructive action protocol in this file. Default: a confirmation dialog stating exact consequences, a confirm label that names the action, Cancel as the default, and an explicit statement when the action cannot be undone. Flag for review."];
    if (related.length) out.push("", "Related rules:", ...related.map(formatRule));
    return out.join("\n");
  }),
);

server.registerTool(
  "get_brand_tier",
  {
    title: "Get a product's brand tier",
    description:
      "Look up which brand tier a product belongs to (A fully aligned, B loosely aligned, C independent) and what that tier must share, " +
      "may change, and has documented as intentional divergence. Call this before generating UI for a specific product.",
    inputSchema: { product: z.string().optional().describe("Product or platform name. Leave empty to list all products and tiers.") },
    annotations: { readOnlyHint: true },
  },
  safe(({ product }: { product?: string }) => {
    const dg = load();
    const nonNeg = dg.sections.find((s) => /always shared|non-negotiable/i.test(s.title));
    const divergence = dg.sections.find((s) => /intentional divergence/i.test(s.title));
    if (!dg.assignments.length && !dg.tierNotes.length) {
      return "This file defines no brand tiers, so it applies to every product as written (single-brand organization).";
    }
    if (!product) {
      return ["Products and tiers:", ...dg.assignments.map((a) => `- ${a.product}: Tier ${a.tier}${a.rationale ? ` (${a.rationale})` : ""}`)].join("\n");
    }
    const q = product.toLowerCase();
    const match =
      dg.assignments.find((a) => a.product.toLowerCase() === q) ??
      dg.assignments.find((a) => a.product.toLowerCase().includes(q) || q.includes(a.product.toLowerCase()));
    if (!match) {
      return [
        `"${product}" is not in the product tier register. Do not guess its tier: ask a human.`,
        "Known products:",
        ...dg.assignments.map((a) => `- ${a.product}: Tier ${a.tier}`),
      ].join("\n");
    }
    const out = [
      `${match.product} is Tier ${match.tier}.${match.rationale ? ` Rationale: ${match.rationale}.` : ""}${match.owner ? ` Owner: ${match.owner}.` : ""}`,
      "",
      `What Tier ${match.tier} means across this file:`,
      tierGuidance(dg, match.tier),
    ];
    if (nonNeg) out.push("", "Non-negotiables for every tier:", nonNeg.body.replace(/^#+.*\n/, "").trim());
    if (divergence) out.push("", "Documented intentional divergence:", divergence.body.replace(/^#+.*\n/, "").trim());
    out.push("", "Anything not documented here as divergence is drift. Do not introduce it.");
    return out.join("\n");
  }),
);

server.registerTool(
  "lint_ui",
  {
    title: "Lint UI code against designgov.md",
    description:
      "Check a snippet of UI code (HTML, JSX, CSS, Vue, Svelte) for likely violations: off-palette colors, off-grid spacing, unapproved fonts, " +
      "suppressed focus rings, placeholder-only labels, missing alt text, icon buttons without names, click handlers on divs, drag-only reordering, " +
      "autoplay, vague confirm labels, and destructive actions without undo copy. Run it on code you generate before returning it.",
    inputSchema: {
      code: z.string().describe("The UI code to check"),
      tier: z.string().optional().describe("Brand tier of the product the code is for"),
    },
    annotations: { readOnlyHint: true },
  },
  safe(({ code, tier }: { code: string; tier?: string }) => {
    const dg = load();
    const findings = lint(dg, code, tier);
    if (!findings.length) {
      return "No issues found by the automated checks. These checks are heuristic: still apply the Tier 2 accessibility review items and the behavioral contracts.";
    }
    const order = { violation: 0, warning: 1, review: 2 } as const;
    findings.sort((a, b) => order[a.severity] - order[b.severity]);
    const counts = (["violation", "warning", "review"] as const).map((k) => `${findings.filter((f) => f.severity === k).length} ${k}s`).join(", ");
    return [
      `${findings.length} findings (${counts}):`,
      ...findings.map((f, i) => `${i + 1}. [${f.severity.toUpperCase()}] ${f.rule}\n   ${f.detail}\n   Fix: ${f.fix}`),
    ].join("\n");
  }),
);

// Full file as a resource, so clients that support resources can attach it as context.
server.registerResource(
  "designgov-file",
  "designgov://file",
  { title: "designgov.md", description: "The full designgov.md contract for this repository", mimeType: "text/markdown" },
  async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: load().raw }] }),
);

server.registerPrompt(
  "build-ui-with-designgov",
  {
    title: "Build UI with designgov.md",
    description: "Start a UI task that follows the repository's designgov.md contract",
    argsSchema: {
      task: z.string().describe("What to build"),
      product: z.string().optional().describe("Product the UI is for"),
    },
  },
  ({ task, product }) => ({
    messages: [
      {
        role: "user",
        content: {
          type: "text",
          text: [
            `Build this UI: ${task}${product ? ` (product: ${product})` : ""}.`,
            "Follow designgov.md strictly:",
            "1. Call designgov_overview.",
            product ? `2. Call get_brand_tier for "${product}".` : "2. Ask which product this is for if the brand tier matters.",
            "3. Call find_component for each UI element, and check_pattern for each interaction.",
            "4. For irreversible actions, call get_destructive_action_protocol and follow it exactly.",
            "5. Apply Tier 1 accessibility rules and flag Tier 2 items in code.",
            "6. Run lint_ui on your code and fix every violation before you finish.",
            `7. Where no pattern exists, add ${NO_PATTERN} instead of inventing one.`,
          ].join("\n"),
        },
      },
    ],
  }),
);

async function main() {
  if (process.argv.includes("--version")) {
    console.log(VERSION);
    return;
  }
  if (process.argv.includes("--check")) {
    // Quick local sanity check: parse the file and print a summary.
    const dg = load();
    console.log(`${dg.path}\n${dg.sections.length} sections, ${dg.entries.length} entries, ${dg.rules.length} rules, ${dg.checklist.length} checklist items, ${dg.palette.size} colors, ${dg.assignments.length} products, ${dg.placeholders} unfilled blanks`);
    return;
  }
  await server.connect(new StdioServerTransport());
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
