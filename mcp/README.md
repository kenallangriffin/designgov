# designgov-mcp

> An MCP server that serves your repository's `designgov.md` to AI coding agents.
> The designer is present in the file, and now the agent can ask the file questions.

[`designgov.md`](https://github.com/kenallangriffin/designgov) is an open standard for brand, behavior, and accessibility contracts in AI-assisted development. Telling an agent "read designgov.md first" works, but long files get skimmed, and agents rarely re-check the rules halfway through a task.

`designgov-mcp` turns the file into tools an agent can call while it works. It can look up the approved component for a job, check a pattern against the NEVER list, confirm a product's brand tier, and lint the code it just wrote.

It works with Claude Code, Cursor, VS Code (GitHub Copilot), Claude Desktop, Windsurf, and any other MCP client.

---

## Tools

| Tool | What the agent asks | What it gets back |
|---|---|---|
| `designgov_overview` | "What are the rules here?" | File status, sections, brand tiers, products, unfilled blanks, and the AI decision protocol |
| `get_brand_tier` | "Which tier is Pathwright?" | The tier, its rationale, the tier-specific guidance from every section, non-negotiables, and documented divergences. Unknown products return "ask a human" |
| `find_component` | "Pick one of 12 countries" | The approved component (`SELECT (6+)`: Select or Combobox), the rules that govern it, and tier notes |
| `check_pattern` | "Auto-advance to the next question after 3 seconds" | Any NEVER or PROHIBITED rule it breaks, with the approved alternative |
| `get_tokens` | "Colors for Tier B" | Visual tokens, plus the overrides for that tier |
| `get_accessibility_requirements` | "Tier 3, education" | Tier 1, 2, and 3 contracts, the vertical extension, and the Tier 2 flag format |
| `get_destructive_action_protocol` | "I'm building a delete button" | The mandatory protocol, exactly as written |
| `get_section` | "Section 5.3" | Any section, by number or name |
| `lint_ui` | "Check this JSX" | Likely violations, with the rule and a fix for each |

It also provides:
- **Resource** `designgov://file`: the full file, for clients that attach resources as context.
- **Prompt** `build-ui-with-designgov`: starts a UI task with the full protocol (tier, components, patterns, a11y, lint).

### What `lint_ui` checks

Lint checks are fast heuristics an agent can act on immediately, not a replacement for a full audit or human Tier 2 review.

- Colors outside the palette, and colors approved for a different brand tier
- Spacing off the 8px/4px grid, and negative margins
- Fonts outside the typography section
- Suppressed focus rings (`outline: none`)
- Placeholder used as the only label
- Images without `alt`
- Icon-only buttons without an accessible name
- Click handlers on `div`/`span` without role and keyboard support
- Custom div-based dropdowns
- Drag and drop with no keyboard alternative
- Autoplaying media
- "OK" / "Yes" confirm labels, and destructive actions without undo copy
- Timed interactions (flagged for Tier 2 review)
- Error toasts set to auto-dismiss

---

## Setup

The server finds `designgov.md` by searching from the working directory up to the filesystem root. It also checks `docs/designgov.md` and `.github/designgov.md`. To point it at a specific file, use `--file path/to/designgov.md` or set `DESIGNGOV_FILE`.

The file is re-read whenever it changes, so edits take effect without a restart.

### Claude Code

```bash
claude mcp add designgov -- npx -y designgov-mcp
```

To share it with your team, add it at project scope. This writes `.mcp.json` to the repo:

```bash
claude mcp add designgov --scope project -- npx -y designgov-mcp
```

### Cursor

`.cursor/mcp.json` in your repository:

```json
{
  "mcpServers": {
    "designgov": { "command": "npx", "args": ["-y", "designgov-mcp"] }
  }
}
```

### VS Code (GitHub Copilot agent mode)

`.vscode/mcp.json`:

```json
{
  "servers": {
    "designgov": { "type": "stdio", "command": "npx", "args": ["-y", "designgov-mcp"] }
  }
}
```

### Claude Desktop, Windsurf, and others

Claude Desktop and Windsurf don't start in your repository, so pass the file path explicitly:

```json
{
  "mcpServers": {
    "designgov": {
      "command": "npx",
      "args": ["-y", "designgov-mcp", "--file", "/absolute/path/to/your-repo/designgov.md"]
    }
  }
}
```

### Running from source (before the npm release)

```bash
git clone https://github.com/kenallangriffin/designgov
cd designgov/mcp
npm install && npm run build
claude mcp add designgov -- node "$(pwd)/dist/index.js"
```

### Check that your file parses

```bash
npx designgov-mcp --check --file designgov.md
# designgov.md
# 25 sections, 34 entries, 9 rules, 14 checklist items, 8 colors, 3 products, 0 unfilled blanks
```

---

## Tell your agent to use it

Add this to `CLAUDE.md`, `AGENTS.md`, or your Cursor rules:

```markdown
Before generating any UI, use the designgov MCP tools:
1. designgov_overview, then get_brand_tier for the product
2. find_component for every UI element; check_pattern for every interaction
3. get_destructive_action_protocol for any irreversible action
4. Run lint_ui on your code and fix every violation before finishing
5. If no approved pattern exists, add <!-- designgov: no pattern defined for [component], needs review -->
```

---

## How it fits with the rest of your stack

- **DESIGN.md / Figma Dev Mode MCP / token servers** give agents access to *what exists*: colors, components, frames.
- **designgov-mcp** tells agents *the rules for using it*: which component for which job, what's prohibited, what each brand tier may change, and what must never change.

Use them together.

---

## Development

```bash
npm install
npm test        # builds, then runs end-to-end tests over stdio against test/fixtures
node test/run.mjs -v   # same, printing every tool response
```

`test/fixtures/` contains a complete fictional file (Harbor Financial) and a minimal file. The tests also run against the public Meridian example in `examples/meridian/`.

The parser is deliberately forgiving. It recognizes `KEY: value` entries, `NEVER:` / `PROHIBITED:` rules with `instead:` lines, checklists, tier annotation boxes, and the product tier register, and it keeps every section's raw text so nothing is lost. Unfilled `______` blanks are reported, so agents treat them as undefined.

## License

MIT. Part of the [designgov.md](https://github.com/kenallangriffin/designgov) open standard.
