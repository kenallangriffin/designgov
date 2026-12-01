# designgov.md — Harbor Financial (test fixture)

> Fictional company used to test designgov-mcp. Covers every section of the spec.

## File status

```
Status:        [x] Active
Version:       1.0
Last updated:  2026-11-01
Owner:         Test Owner, Design Systems Lead
Product:       Harbor Financial — Parent Brand
Applies to:    [x] All UI
```

## 1. Visual tokens

### 1.1 Color palette

```
PRIMARY ACTION:     hex: #0B5FFF   usage: Primary buttons, links
TEXT PRIMARY:       hex: #111827   usage: Body text
BACKGROUND:         hex: #FFFFFF   usage: Page background
SUCCESS:            hex: #047857   usage: Success states
WARNING:            hex: #B45309   usage: Warnings
ERROR:              hex: #B91C1C   usage: Errors and destructive indicators
FOCUS RING:         hex: #F59E0B   usage: Keyboard focus
```

```
┌──────────────────────────────────────────────────────────┐
│ TIER A — Harbor core products                             │
│ Use this palette exactly.                                 │
├──────────────────────────────────────────────────────────┤
│ TIER B — Tidewater                                        │
│ Tidewater keeps its green primary (#0F766E).              │
│ REQUIRED to adopt: FOCUS RING, SUCCESS, WARNING, ERROR.   │
└──────────────────────────────────────────────────────────┘
```

### 1.2 Typography

```
UI FONT:         Inter       usage: All UI
MONOSPACE:       IBM Plex Mono   usage: Account numbers and amounts
```

### 1.3 Spacing system

Base unit: 8px. All values must be multiples of 8 (or 4 for tight contexts).

```
sm:    8px    input padding
md:    16px   card padding
lg:    24px   section separation
```

## 2. Component vocabulary

### 2.2 Actions

```
PRIMARY:         HFS Button variant="primary" — one per screen region
DESTRUCTIVE:     HFS Button variant="destructive" — always follow section 3.3 protocol
ICON-ONLY:       HFS IconButton — always requires aria-label + HFS Tooltip
```

### 2.3 Forms and inputs

```
TEXT INPUT:      HFS Input
SELECT (2–5):    HFS RadioGroup
SELECT (6+):     HFS Select or HFS Combobox (if searchable)
DATE:            HFS DatePicker
TOGGLE:          HFS Switch (immediate binary state change only)
```

**Form rules — always enforced:**

- Every input: visible persistent label above the field — never placeholder-only
- Never clear form on validation failure — always preserve user input

### 2.4 Feedback and status

```
SUCCESS TOAST:   HFS Toast variant="success"   auto-dismiss: 5000ms
ERROR TOAST:     HFS Toast variant="error"     never auto-dismiss
```

## 3. Behavioral contracts

### 3.1 Always do

```
[x] Show a loading indicator for any async operation exceeding 200ms
[x] Return focus to the trigger element when a modal or dialog closes
```

### 3.2 Never do

```
NEVER: Auto-advance a user to the next step without their explicit action
       instead: always require a deliberate forward action

NEVER: Use color alone to communicate state
       instead: always pair with an icon, label, or text change

NEVER: Use a modal to show an error that resulted from a modal action
       instead: collapse back to the form with inline error

NEVER: Move money without showing the amount and recipient on a review screen
       instead: always show a review step before submitting a transfer
```

### 3.3 Destructive action protocol

```
DESTRUCTIVE ACTION TRIGGER:   "Close account" — text button, bottom of settings, separated by a divider
STEP 1 — CONFIRMATION:        Type-to-confirm dialog
CONFIRMATION COPY:            "This permanently closes your account. This cannot be undone."
CONFIRM BUTTON LABEL:         "Close my account"
CANCEL BUTTON LABEL:          "Cancel"
CANCEL IS DEFAULT:            [x] yes — pressing Enter or Escape cancels, not confirms
UNDO AVAILABLE:               [x] no — state this explicitly to user
```

## 4. Accessibility contracts

### 4.1 Commitment declaration

```
WCAG TARGET:       [x] 2.2 AA
PRODUCT TYPE:      [x] Financial services
```

### 4.2 Tier 1 — automated enforcement

```
[x] All text meets WCAG AA contrast ratio (4.5:1 for normal text, 3:1 for large text)
[x] All images have alt text — decorative images use alt=""
[x] Focus ring is always visible and meets 3:1 contrast against adjacent background
```

### 4.3 Tier 2 — human review required

```
[x] Timeouts are reasonable for the task — timed interactions must have a pause or extend option
[x] Error messages are specific and actionable
```

### 4.4 Tier 3 — prohibited patterns

```
PROHIBITED: Drag-and-drop as the only means of reordering or placing items
            use instead: always provide keyboard-accessible up/down/move controls

PROHIBITED: Placeholder text used as the only label for an input
            use instead: always provide a visible persistent label above the input

PROHIBITED: Custom dropdown/select built from div/ul elements without full ARIA implementation
            use instead: native <select> or HFS Select
```

### 4.5 Vertical extensions

#### 4.5c Financial services

```
[x] Required regulatory disclosures are always visible — never hidden behind interactions
[x] High-value data entry (amounts, account numbers) requires explicit confirmation before processing
```

## 6. Hybrid brand architecture

### 6.3 Product tier register

```
| Product / Platform      | Tier | Rationale                        | Owner          |
|-------------------------|------|----------------------------------|----------------|
| Harbor Online Banking   | A    | Core product                     | Digital team   |
| Tidewater               | B    | Acquired credit union app        | Tidewater team |
| Keel Payments           | C    | White-label for partner banks    | Keel team      |
```

### 6.4 What is always shared — non-negotiables across all tiers

```
[x] Section 3 behavioral contracts — in full
[x] Accessibility Tier 1, 2 and 3 — no exceptions
[x] Semantic color values — SUCCESS, WARNING, ERROR hex values consistent
```

### 6.5 Documented intentional divergence

```
TIER B APPROVED DIVERGENCES:
  [x] Primary color: #0F766E  approved by: Test Owner  date: 2026-06-01
TIER C APPROVED DIVERGENCES:
  [x] Full visual independence  approved by: Test Owner  date: 2026-06-01
```

## For AI coding agents — quick reference

1. Identify your brand tier before generating any UI. If unclear, ask.
2. Use only components defined in the component vocabulary.
3. Never implement patterns on the NEVER list.
