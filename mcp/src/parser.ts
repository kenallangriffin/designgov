// Parser for designgov.md files.
// The format is human-first markdown with structured code blocks, so the parser is
// deliberately forgiving: it extracts what it can recognize and keeps the raw text
// of every section so nothing is lost.

export interface Section {
  number: string | null; // "3.2", "4.5a", or null for unnumbered sections
  title: string; // heading text without the number
  heading: string; // full heading text
  level: number; // 2 for ##, 3 for ###, 4 for ####
  body: string; // markdown from the heading to the next heading of the same or higher level
  parent: string | null; // number of the parent section, if any
}

export interface Entry {
  key: string; // e.g. "PRIMARY ACTION", "SELECT (6+)"
  value: string; // text after the colon, continuation lines joined with newlines
  section: string; // heading of the section the entry came from
}

export interface Rule {
  kind: "NEVER" | "PROHIBITED" | "ALWAYS" | "RULE";
  text: string; // the rule itself
  instead: string | null; // "instead:" / "use instead:" guidance
  reason: string | null;
  exception: string | null;
  section: string;
}

export interface CheckItem {
  checked: boolean;
  text: string;
  section: string;
}

export interface TierNote {
  tier: string; // "A", "B", "C" ...
  label: string; // first line, e.g. "TIER B — Pathwright"
  text: string; // full guidance for the tier in this box
  section: string;
}

export interface TierAssignment {
  product: string;
  tier: string;
  rationale: string;
  owner: string;
  source: string;
}

export interface DesignGov {
  path: string;
  raw: string;
  title: string;
  sections: Section[];
  entries: Entry[];
  rules: Rule[];
  checklist: CheckItem[];
  tierNotes: TierNote[];
  assignments: TierAssignment[];
  palette: Map<string, string>; // uppercase hex -> where it was defined
  placeholders: number; // count of "______" blanks still unfilled
}

const PLACEHOLDER = /_{4,}/;

export function isPlaceholder(s: string): boolean {
  return PLACEHOLDER.test(s);
}

interface Block {
  type: "code" | "text";
  lines: string[];
  section: string;
}

export function parse(raw: string, path = "designgov.md"): DesignGov {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const headings: { idx: number; level: number; text: string }[] = [];
  const blocks: Block[] = [];

  let inCode = false;
  let current: Block | null = null;
  let currentSection = "(top)";
  let title = "";

  lines.forEach((line, idx) => {
    if (/^\s*```/.test(line)) {
      if (!inCode) {
        inCode = true;
        current = { type: "code", lines: [], section: currentSection };
        blocks.push(current);
      } else {
        inCode = false;
        current = null;
      }
      return;
    }
    if (inCode) {
      current!.lines.push(line);
      return;
    }
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) {
      const level = h[1].length;
      const text = h[2].trim();
      if (level === 1 && !title) title = text;
      if (level >= 2) {
        headings.push({ idx, level, text });
        currentSection = text;
      }
      current = null;
      return;
    }
    if (!current || current.type !== "text") {
      current = { type: "text", lines: [], section: currentSection };
      blocks.push(current);
    }
    current.lines.push(line);
  });

  // Sections with bodies.
  const sections: Section[] = headings.map((h, i) => {
    let end = lines.length;
    for (let j = i + 1; j < headings.length; j++) {
      if (headings[j].level <= h.level) {
        end = headings[j].idx;
        break;
      }
    }
    const m = /^(\d+(?:\.\d+)*[a-z]?|\d+[–-]\d+)\.?\s+(.*)$/.exec(h.text);
    return {
      number: m ? m[1] : null,
      title: m ? m[2] : h.text,
      heading: h.text,
      level: h.level,
      body: lines.slice(h.idx, end).join("\n").trim().replace(/\n+-{3,}\s*$/, "").trim(),
      parent: null,
    };
  });
  for (let i = 0; i < sections.length; i++) {
    for (let j = i - 1; j >= 0; j--) {
      if (sections[j].level < sections[i].level) {
        sections[i].parent = sections[j].number ?? sections[j].heading;
        break;
      }
    }
  }

  const entries: Entry[] = [];
  const rules: Rule[] = [];
  const checklist: CheckItem[] = [];
  const tierNotes: TierNote[] = [];
  const assignments: TierAssignment[] = [];
  const palette = new Map<string, string>();

  for (const b of blocks) {
    if (b.type === "code") {
      if (b.lines.some((l) => l.includes("┌") || l.includes("│"))) {
        tierNotes.push(...parseTierBox(b.lines, b.section));
        continue;
      }
      parseCodeBlock(b.lines, b.section, entries, rules, checklist, assignments);
    } else {
      parseText(b.lines, b.section, rules, checklist);
    }
  }

  // "Applies to:" lines inside tier boxes are tier assignments too.
  for (const n of tierNotes) {
    const m = /Applies to:\s*(.+)/i.exec(n.text);
    if (!m) continue;
    for (const p of splitProducts(m[1])) {
      if (!assignments.some((a) => a.product.toLowerCase() === p.name.toLowerCase())) {
        assignments.push({ product: p.name, tier: n.tier, rationale: p.note, owner: "", source: n.section });
      }
    }
  }

  // Palette: every hex code defined in section 1 (visual tokens), including tier boxes.
  const tokenSection = sections.find((s) => s.number === "1");
  for (const line of (tokenSection ? tokenSection.body : raw).split("\n")) {
    if (/PROHIBITED/i.test(line)) continue;
    for (const hex of line.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g) ?? []) {
      const n = normalizeHex(hex);
      if (!palette.has(n)) palette.set(n, line.replace(/[│]/g, "").trim());
    }
  }

  const placeholders = (raw.match(/_{4,}/g) || []).length;

  return { path, raw, title, sections, entries, rules, checklist, tierNotes, assignments, palette, placeholders };
}

function parseCodeBlock(
  lines: string[],
  section: string,
  entries: Entry[],
  rules: Rule[],
  checklist: CheckItem[],
  assignments: TierAssignment[],
) {
  let lastEntry: Entry | null = null;
  let lastRule: Rule | null = null;

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+$/, "");
    if (!line.trim()) {
      lastEntry = null;
      lastRule = null;
      continue;
    }

    // Markdown tables inside code blocks (product tier register, change log).
    if (/^\s*\|/.test(line)) {
      const cells = line.split("|").slice(1, -1).map((c) => c.trim());
      if (cells.length >= 2 && !/^-+$/.test(cells[0].replace(/[:\s]/g, "")) && /^[A-Z]$/i.test(cells[1] || "")) {
        if (!isPlaceholder(cells[0])) {
          assignments.push({
            product: cells[0],
            tier: cells[1].toUpperCase(),
            rationale: cells[2] ?? "",
            owner: cells[3] ?? "",
            source: section,
          });
        }
      }
      lastEntry = null;
      continue;
    }

    // Checklist items.
    const cb = /^\s*\[( |x|X)\]\s+(.*)$/.exec(line);
    if (cb) {
      checklist.push({ checked: cb[1].toLowerCase() === "x", text: cb[2].trim(), section });
      lastEntry = null;
      lastRule = null;
      continue;
    }

    // NEVER / PROHIBITED rules.
    const r = /^\s*(NEVER|PROHIBITED):\s*(.*)$/.exec(line);
    if (r) {
      lastRule = { kind: r[1] as Rule["kind"], text: r[2].trim(), instead: null, reason: null, exception: null, section };
      rules.push(lastRule);
      lastEntry = null;
      continue;
    }

    // Continuation lines for rules.
    if (lastRule && /^\s+/.test(line)) {
      const c = /^\s*(use instead|instead|reason|exception):\s*(.*)$/i.exec(line);
      if (c) {
        const k = c[1].toLowerCase();
        if (k === "reason") lastRule.reason = c[2].trim();
        else if (k === "exception") lastRule.exception = c[2].trim();
        else lastRule.instead = c[2].trim();
      } else if (lastRule.instead) {
        lastRule.instead += " " + line.trim();
      } else {
        lastRule.text += " " + line.trim();
      }
      continue;
    }

    // KEY: value entries. Keys are mostly upper case and may contain spaces, digits,
    // parentheses, slashes and dashes.
    const e = /^\s{0,2}([A-Z][A-Z0-9 /()+&.,'–-]*?[A-Z0-9)])\s*:\s+(.*)$/.exec(line);
    if (e && e[1].length <= 40) {
      lastEntry = { key: e[1].trim(), value: e[2].trim(), section };
      entries.push(lastEntry);
      lastRule = null;
      continue;
    }

    // Lowercase token scales such as "xs:    4px    icon-to-label gap".
    const t = /^\s{0,2}([a-z0-9]{1,4}|[A-Z][a-z]+):\s+(.*)$/.exec(line);
    if (t) {
      lastEntry = { key: t[1], value: t[2].trim(), section };
      entries.push(lastEntry);
      continue;
    }

    if (lastEntry && /^\s+/.test(line)) {
      lastEntry.value += "\n" + line.trim();
      continue;
    }

    // Free-form rule lines in code blocks ("- ______" style additional rules).
    const d = /^\s*-\s+(.*)$/.exec(line);
    if (d && !isPlaceholder(d[1])) {
      rules.push({ kind: "ALWAYS", text: d[1].trim(), instead: null, reason: null, exception: null, section });
    }
  }
}

function parseText(lines: string[], section: string, rules: Rule[], checklist: CheckItem[]) {
  let inRuleList = false;
  for (const line of lines) {
    if (/rules\b.*always enforced|always enforced/i.test(line)) {
      inRuleList = true;
      continue;
    }
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      const text = bullet[1].trim();
      const cbm = /^\[( |x|X)\]\s+(.*)$/.exec(text);
      if (cbm) {
        checklist.push({ checked: cbm[1].toLowerCase() === "x", text: cbm[2], section });
        continue;
      }
      if (inRuleList || /^(never|always|do not|don't|must)\b/i.test(text)) {
        rules.push({ kind: /^never|^do not|^don't/i.test(text) ? "NEVER" : "RULE", text, instead: null, reason: null, exception: null, section });
      }
      continue;
    }
    if (line.trim()) inRuleList = false;
  }
}

function parseTierBox(lines: string[], section: string): TierNote[] {
  const notes: TierNote[] = [];
  let cur: string[] = [];
  const flush = () => {
    const text = cur.map((l) => l.trim()).filter(Boolean);
    cur = [];
    if (!text.length) return;
    const m = /^TIER\s+([A-Z])\b/i.exec(text[0]);
    if (!m) return;
    notes.push({ tier: m[1].toUpperCase(), label: text[0], text: text.join("\n"), section });
  };
  for (const raw of lines) {
    if (/[┌├└]/.test(raw)) {
      flush();
      continue;
    }
    const inner = raw.replace(/^\s*│/, "").replace(/│\s*$/, "");
    cur.push(inner);
  }
  flush();
  return notes;
}

function splitProducts(s: string): { name: string; note: string }[] {
  const out: string[] = [];
  // Split on commas that are not inside parentheses.
  let depth = 0;
  let buf = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(buf);
      buf = "";
    } else buf += ch;
  }
  out.push(buf);
  return out
    .map((p) => p.trim())
    .filter((p) => p && !isPlaceholder(p))
    .map((p) => {
      const m = /^(.*?)\s*\((.*)\)\s*$/.exec(p);
      return m ? { name: m[1].trim(), note: m[2].trim() } : { name: p, note: "" };
    });
}

export function normalizeHex(h: string): string {
  let x = h.replace("#", "").toUpperCase();
  if (x.length === 3) x = x.split("").map((c) => c + c).join("");
  return "#" + x;
}

// ---------- Search helpers ----------

const STOP = new Set(
  "a an and are as at be by for from has have i in into is it its of on or that the this to with when where which use using used should can my our we you your build building create add make need want show one let user users".split(" "),
);

export function tokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9+\s-]/g, " ")
    .split(/[\s-]+/)
    .filter((w) => w && !STOP.has(w))
    .map(stem);
}

function stem(w: string): string {
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("es")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s")) return w.slice(0, -1);
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
  return w;
}

const SYNONYMS: Record<string, string[]> = {
  dropdown: ["select", "combobox"],
  select: ["dropdown", "combobox"],
  picker: ["select", "date"],
  pick: ["select", "radio"],
  choose: ["select", "radio"],
  choice: ["select", "radio"],
  option: ["select", "radio"],
  list: ["select"],
  popup: ["modal", "dialog", "popover"],
  modal: ["dialog", "overlay"],
  dialog: ["modal", "confirmation"],
  confirm: ["confirmation", "dialog", "destructive"],
  delete: ["destructive", "remove"],
  remove: ["destructive", "delete"],
  toast: ["message", "notification", "success", "error"],
  notification: ["toast", "message", "alert"],
  alert: ["banner", "error", "warning"],
  spinner: ["loading"],
  loader: ["loading", "skeleton"],
  table: ["data", "grid"],
  grid: ["card", "table"],
  upload: ["file"],
  toggle: ["switch"],
  switch: ["toggle"],
  checkbox: ["check"],
  menu: ["nav", "navigation"],
  nav: ["navigation"],
  navigation: ["nav"],
  sidebar: ["sidenav", "secondary"],
  tab: ["tabbar"],
  button: ["action", "primary"],
  cta: ["button", "primary", "action"],
  hint: ["tooltip"],
  tooltip: ["hint"],
  textbox: ["input", "text"],
  field: ["input"],
  input: ["field", "text"],
  drag: ["drag", "drop", "reorder"],
  reorder: ["drag", "move"],
  timer: ["timed", "timeout"],
  timeout: ["timed", "timer", "session"],
  autoplay: ["auto", "playing", "media"],
  swipe: ["gesture"],
  hover: ["hover", "tooltip"],
  color: ["colour"],
};

export function expand(ts: string[]): string[] {
  const out = new Set(ts);
  for (const t of ts) for (const s of SYNONYMS[t] ?? []) out.add(stem(s));
  return [...out];
}

export function score(query: string[], text: string): number {
  const hay = new Set(tokens(text));
  let s = 0;
  for (const q of query) if (hay.has(q)) s += q.length > 3 ? 2 : 1;
  return s;
}

export function findSection(dg: DesignGov, q: string): Section | undefined {
  const t = q.trim().toLowerCase().replace(/^section\s+/, "");
  return (
    dg.sections.find((s) => s.number?.toLowerCase() === t) ??
    dg.sections.find((s) => s.title.toLowerCase() === t || s.heading.toLowerCase() === t) ??
    dg.sections.find((s) => s.heading.toLowerCase().includes(t))
  );
}
