// Heuristic checks of a UI code snippet against a parsed designgov.md.
// These are fast, regex-based signals for an agent to act on, not a full audit.

import { DesignGov, normalizeHex } from "./parser.js";

export interface Finding {
  severity: "violation" | "warning" | "review";
  rule: string;
  detail: string;
  fix: string;
}

export function lint(dg: DesignGov, code: string, tier?: string): Finding[] {
  const f: Finding[] = [];
  const t = tier?.toUpperCase();

  // 1. Colors outside the palette.
  if (dg.palette.size) {
    const otherTierHex = new Set<string>();
    const ownTierHex = new Set<string>();
    for (const n of dg.tierNotes) {
      for (const h of n.text.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g) ?? []) {
        (t && n.tier === t ? ownTierHex : otherTierHex).add(normalizeHex(h));
      }
    }
    const seen = new Set<string>();
    for (const h of code.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g) ?? []) {
      const n = normalizeHex(h);
      if (seen.has(n)) continue;
      seen.add(n);
      const inPalette = dg.palette.has(n);
      const onlyOtherTier = inPalette && otherTierHex.has(n) && !ownTierHex.has(n) && isOnlyInTierNotes(dg, n);
      if (!inPalette) {
        f.push({
          severity: "violation",
          rule: "1.1 Color palette: never use a color outside the palette",
          detail: `${h} is not defined in the designgov.md palette.`,
          fix: "Replace it with the closest approved token, or flag it: <!-- designgov: no pattern defined for this color, needs review -->",
        });
      } else if (t && onlyOtherTier) {
        f.push({
          severity: "warning",
          rule: "6. Brand architecture: tier-specific tokens",
          detail: `${h} is approved for a different brand tier, not Tier ${t}.`,
          fix: "Use the token approved for this product's tier.",
        });
      }
    }
  }

  // 2. Spacing off the base grid.
  const spacingSection = dg.sections.find((s) => /spacing/i.test(s.title));
  const base = spacingSection && /multiples? of 8/i.test(spacingSection.body) ? 4 : null;
  if (base) {
    const re = /\b(margin|padding|gap|row-gap|column-gap|top|left|right|bottom|inset)[\w-]*\s*[:=]\s*["'`{]?\s*([^;"'`}\n]+)/gi;
    const bad = new Set<string>();
    for (const m of code.matchAll(re)) {
      for (const px of m[2].matchAll(/(-?\d+(?:\.\d+)?)px/g)) {
        const v = Math.abs(parseFloat(px[1]));
        if (v !== 0 && v !== 1 && v % base !== 0) bad.add(px[0]);
      }
      if (/margin[\w-]*\s*[:=]\s*["'`{]?\s*-\d/.test(m[0])) {
        f.push({
          severity: "violation",
          rule: "1.3 Spacing: never use negative margins to fix layout",
          detail: `Negative margin found: ${m[0].trim()}`,
          fix: "Fix the layout with the spacing scale instead of negative margins.",
        });
      }
    }
    if (bad.size) {
      f.push({
        severity: "violation",
        rule: "1.3 Spacing: values must be multiples of 8 (or 4 for tight contexts)",
        detail: `Off-grid spacing values: ${[...bad].join(", ")}`,
        fix: "Use the spacing tokens from section 1.3.",
      });
    }
  }

  // 3. Fonts outside the typography section.
  const typo = dg.sections.find((s) => /typography/i.test(s.title));
  if (typo && (!t || t === "A")) {
    const allowed = typo.body.toLowerCase();
    for (const m of code.matchAll(/font-?family\s*[:=]\s*["'`{]?\s*([^;"'`}\n]+)/gi)) {
      const first = m[1].split(",")[0].replace(/["']/g, "").trim();
      const generic = /^(serif|sans-serif|monospace|inherit|initial|var\(|-apple-system|system-ui)/i.test(first);
      if (first && !generic && !allowed.includes(first.toLowerCase())) {
        f.push({
          severity: "violation",
          rule: "1.2 Typography: use only approved fonts",
          detail: `Font "${first}" is not in the typography section.`,
          fix: "Use the approved UI or editorial font for this context.",
        });
      }
    }
  }

  // 4. Focus ring suppressed.
  if (/outline\s*:\s*(none|0)\b/i.test(code) || /\boutline-none\b/.test(code)) {
    const replaced = /focus-visible/i.test(code);
    f.push({
      severity: replaced ? "review" : "violation",
      rule: "Accessibility Tier 1: focus ring always visible, never suppressed",
      detail: "The focus outline is removed" + (replaced ? " (a :focus-visible style exists; confirm it meets 3:1 contrast)." : "."),
      fix: "Keep the focus ring, or replace it with the approved FOCUS RING token on :focus-visible.",
    });
  }

  // 5. Placeholder used as the only label.
  for (const m of code.matchAll(/<(input|textarea)\b[^>]*>/gi)) {
    const tag = m[0];
    if (/placeholder\s*=/.test(tag) && !/aria-label(ledby)?\s*=/.test(tag)) {
      const id = /\bid\s*=\s*["'{]([^"'}]+)/.exec(tag)?.[1];
      const hasLabel = id ? new RegExp(`(for|htmlFor)\\s*=\\s*["'{]${escapeRe(id)}`).test(code) : /<label\b/i.test(code);
      if (!hasLabel) {
        f.push({
          severity: "violation",
          rule: "Accessibility Tier 3: placeholder text as the only label is prohibited",
          detail: `Input with a placeholder and no associated label: ${truncate(tag)}`,
          fix: "Add a visible, persistent <label> above the input, linked with for/id.",
        });
      }
    }
  }

  // 6. Images without alt.
  for (const m of code.matchAll(/<img\b[^>]*>/gi)) {
    if (!/\balt\s*=/.test(m[0])) {
      f.push({
        severity: "violation",
        rule: "Accessibility Tier 1: all images have alt text",
        detail: `Image without alt: ${truncate(m[0])}`,
        fix: 'Add meaningful alt text, or alt="" if the image is decorative. Meaningful alt text is a Tier 2 review item.',
      });
    }
  }

  // 7. Icon-only buttons without an accessible name.
  for (const m of code.matchAll(/<(button|IconButton)\b([^>]*)>([\s\S]*?)<\/\1>/g)) {
    const inner = m[3].replace(/<[^>]+>/g, "").replace(/\{[^}]*\}/g, "").trim();
    if (!inner && !/aria-label(ledby)?\s*=/.test(m[2])) {
      f.push({
        severity: "violation",
        rule: "Accessibility Tier 3: icon-only buttons without an accessible name are prohibited",
        detail: `Button with no text and no aria-label: ${truncate(m[0])}`,
        fix: "Add an aria-label that names the action, plus a visible tooltip on hover and focus.",
      });
    }
  }

  // 8. Click handlers on non-interactive elements.
  for (const m of code.matchAll(/<(div|span|li|td)\b[^>]*\bon[Cc]lick\b[^>]*>/g)) {
    if (!/\brole\s*=/.test(m[0]) || !/tabIndex|tabindex/.test(m[0])) {
      f.push({
        severity: "violation",
        rule: "Accessibility Tier 1: all interactive elements operable by keyboard",
        detail: `Click handler on a <${m[1]}> without role and tabIndex: ${truncate(m[0])}`,
        fix: "Use a real <button> or <a>, or the approved component from the component vocabulary.",
      });
    }
  }

  // 9. Custom div-based dropdowns.
  if (/(class(Name)?\s*=\s*["'`{][^"'`}]*\b(dropdown|select-menu|custom-select)\b)/i.test(code) && !/<select\b|role\s*=\s*["']?(listbox|combobox)/i.test(code)) {
    f.push({
      severity: "violation",
      rule: "Accessibility Tier 3: custom div-based dropdowns without full ARIA are prohibited",
      detail: "Looks like a custom dropdown built from generic elements.",
      fix: "Use a native <select> or the approved Select / Combobox component.",
    });
  }

  // 10. Drag and drop without a keyboard alternative.
  if (/\b(draggable|onDrag\w*|ondrag\w*|useDrag|DndContext|Sortable)\b/.test(code) && !/onKeyDown|onkeydown|move up|move down|aria-keyshortcuts/i.test(code)) {
    f.push({
      severity: "violation",
      rule: "Accessibility Tier 3: drag and drop as the only way to reorder is prohibited",
      detail: "Drag-and-drop code found with no keyboard alternative.",
      fix: "Add keyboard-accessible Move up / Move down controls alongside drag and drop.",
    });
  }

  // 11. Autoplaying media.
  if (/<(video|audio)\b[^>]*\bautoplay\b/i.test(code) || /autoPlay(\s*=\s*\{?\s*true)?[\s>}]/.test(code) && /<(video|audio)/i.test(code)) {
    f.push({
      severity: "violation",
      rule: "Accessibility Tier 3: auto-playing media without visible controls is prohibited",
      detail: "Media element set to autoplay.",
      fix: "Pause media by default and show controls without interaction.",
    });
  }

  // 12. Vague confirm labels and destructive actions.
  const destructive = /\b(delete|remove|revoke|destroy|erase|permanently)\b/i.test(code);
  for (const m of code.matchAll(/>\s*(OK|Ok|Okay|Yes|Submit)\s*</g)) {
    f.push({
      severity: destructive ? "violation" : "warning",
      rule: "3.3 Destructive action protocol / 5.3 Action labels: confirm labels describe the action",
      detail: `Button labelled "${m[1]}".`,
      fix: 'Use a verb that names the action, such as "Delete project". Never "OK" or "Yes".',
    });
  }
  if (destructive && !/(cannot be undone|can't be undone|can not be undone|undo)/i.test(code)) {
    f.push({
      severity: "review",
      rule: "3.3 Destructive action protocol",
      detail: "A destructive action appears without an explicit statement about undo.",
      fix: 'Follow the protocol exactly: confirmation dialog stating consequences, a specific confirm label, Cancel as the default, and "This cannot be undone." when there is no undo. Call get_destructive_action_protocol.',
    });
  }

  // 13. Timers and timed interactions need Tier 2 review.
  if (/\b(setTimeout|setInterval|countdown|timer|timeLimit|time_limit)\b/i.test(code) && /(assessment|quiz|exam|test|session|expire)/i.test(code)) {
    f.push({
      severity: "review",
      rule: "Accessibility Tier 2: timed interactions need pause and extend controls",
      detail: "Timed interaction detected.",
      fix: "Add pause and extend controls, and flag: <!-- a11y tier 2 review required: timed interaction -->",
    });
  }

  // 14. Error toast set to auto-dismiss.
  if (/(variant|type|severity)\s*=\s*["'{]?error/i.test(code) && /(autoDismiss|duration|autoHideDuration|timeout)\s*=/i.test(code)) {
    f.push({
      severity: "warning",
      rule: "2.4 Feedback: error messages never auto-dismiss",
      detail: "An error message appears to have an auto-dismiss duration.",
      fix: "Remove the duration so errors stay until the user dismisses them.",
    });
  }

  return f;
}

function isOnlyInTierNotes(dg: DesignGov, hex: string): boolean {
  const where = dg.palette.get(hex) ?? "";
  return /^TIER\b|Pathwright|retains|maintains/i.test(where) || dg.tierNotes.some((n) => n.text.includes(where));
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function truncate(s: string, n = 120) {
  const one = s.replace(/\s+/g, " ");
  return one.length > n ? one.slice(0, n) + "…" : one;
}
