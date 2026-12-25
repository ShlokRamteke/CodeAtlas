---
name: CodeAtlas
description: Evidence-backed repository understanding for pre-change investigation.
colors:
  ground-chart: "#EFEBDD"
  well-chart: "#E9E3D2"
  panel-chart: "#F6F2E7"
  panel-raised: "#EDE7D6"
  ink-chart: "#1B1D1A"
  ink-dim: "#4D4840"
  ink-faint: "#6C6455"
  rule: "#CFC5AE"
  rule-soft: "#DED5C0"
  airspace-magenta: "#A62E5B"
  magenta-bright: "#C43B6E"
  restricted-red: "#B23A2E"
  terrain-green: "#2F6B4F"
  water-cobalt: "#2F5E8C"
  warn-ochre: "#94620F"
typography:
  display:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "2.25rem"
    fontWeight: 600
    lineHeight: 1.12
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: "0em"
  label:
    fontFamily: "Archivo Narrow, Archivo, sans-serif"
    fontSize: "0.625rem"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "0.13em"
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "0.6875rem"
    fontWeight: 400
    lineHeight: 1.4
rounded:
  sm: "3px"
  md: "3px"
  lg: "4px"
  xl: "4px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "20px"
  xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.airspace-magenta}"
    textColor: "{colors.panel-chart}"
    rounded: "{rounded.sm}"
    padding: "6px 14px"
  button-quiet:
    backgroundColor: "{colors.panel-chart}"
    textColor: "{colors.ink-chart}"
    rounded: "{rounded.sm}"
    padding: "6px 14px"
  input:
    backgroundColor: "{colors.well-chart}"
    textColor: "{colors.ink-chart}"
    rounded: "{rounded.sm}"
    padding: "6px 10px"
  badge:
    backgroundColor: "{colors.panel-raised}"
    textColor: "{colors.ink-dim}"
    rounded: "{rounded.sm}"
    padding: "2px 6px"
  panel:
    backgroundColor: "{colors.panel-chart}"
    textColor: "{colors.ink-chart}"
    rounded: "0px"
    padding: "0px"
---

# Design System: CodeAtlas

## Overview

**Creative North Star: "The Sectional Chart"**

CodeAtlas is a flight-planning desk for software changes. A repository is read the way a pilot reads a sectional chart: components are waypoints, dependencies are airways, quarters are stations along a route, and risk is restricted airspace you must plan around. The interface is a working sheet, not a console: chart-paper ground, neatline rules, legend strips, condensed annotations, and one route that carries the repository's history.

The use scene decides the light: a senior engineer at a daylight desk, spreading a printed chart beside the code, cross-checking a route before filing a change. That makes the field paper-white and the ink near-black; magenta is the airspace ink that marks the working route, cobalt is water and structure, green is clear terrain, and red is restricted airspace that only appears where a real defect or critical state exists.

Brand commitment carried from PRODUCT.md: modern, clean, high-density analytics, refined rather than loud. The world supplies type, palette, density, and one signature move; navigation and controls stay the standard web conventions an engineer already knows.

**Key Characteristics:**
- One signature move: the Route profile on Overview — quarters as stations along a horizontal airway, volume above the line, restricted airspace below.
- Legend, not tabs: five colour-keyed work areas in the rail; the key line is the area's identity.
- Magenta is the working ink; cobalt, green, and red stay factual.
- Archivo for reading, Archivo Narrow caps for chart annotations, system mono for paths, hashes, and counts.
- Paper flat at rest: neatline rules and tonal steps, never glass or glow.

## Colors

A chart-paper field with near-black ink and airspace magenta for the working route; state colours are chart symbols and appear only where they mean something.

### Primary
- **Airspace Magenta** (#A62E5B): the working accent. Primary actions, active navigation, the selected route band, and the flown segment of the investigation route. Hover to Magenta Bright (#C43B6E).
- **Restricted Red** (#B23A2E): defect share, critical risk, failed requests, and blocking state. Drawn as hatch, never as decoration.
- **Terrain Green** (#2F6B4F): healthy state, guarding coverage, merged or closed artifacts.
- **Water Cobalt** (#2F5E8C): structural relationships, architectural composition, secondary data series.
- **Warn Ochre** (#94620F): degraded, moderate, or attention-needed state; deliberately darker than a console amber.

### Neutral
- **Chart Ground** (#EFEBDD): page field with a faint graticule.
- **Chart Well** (#E9E3D2): inputs, recessed cells, and the selected-sample strip.
- **Chart Panel** (#F6F2E7): panels and ledgers.
- **Panel Raised** (#EDE7D6): quiet buttons, headers, hover state.
- **Rule** (#CFC5AE) and **Rule Soft** (#DED5C0): 1px neatline structure and internal dividers.
- **Chart Ink** (#1B1D1A): primary text.
- **Dim Ink** (#4D4840): secondary text and body copy.
- **Faint Ink** (#6C6455): metadata at 4.5:1 or better; never below 10px.

### Named Rules
**The Airspace Rule.** Magenta is the only colour allowed to carry emphasis, and it carries the route. If a surface needs emphasis that is not a state, use weight, size, or a neatline — not a second accent.

**The Evidence-Before-Color Rule.** Red, green, cobalt, and ochre appear only where a fact exists behind them. A red hatch without a repair count and a green ring without a healthy check is decoration, which this system refuses.

### Night chart (dark mode)
The dark theme is the same chart after dusk, not an inversion. Ground `#0E1416`, well `#0A0F11`, panels `#131B1E`/`#1A2327`; warm paper ink `#E8E4D9`, dim `#B3ADA0`, faint `#948E82`; rules `#2F3A3E`/`#232D31`. Airspace magenta brightens to `#C13A6B` with a near-black `--on-accent` for button text; cobalt, verdigris, restricted red, and warn ochre brighten one step for contrast. The masthead carries a sun/moon toggle, the choice persists in `localStorage` (`codeatlas-theme`), and the first visit follows `prefers-color-scheme`. `color-scheme` switches to dark, the graticule dims, and Mermaid diagrams re-render with the dark palette.

## Typography

**Display Font:** Archivo (self-hosted, 400–700 variable)
**Body Font:** Archivo
**Label Font:** Archivo Narrow (self-hosted, 500–700 variable)
**Mono Font:** system monospace stack

**Character:** Archivo is a sturdy grotesque that holds at ledger density and reads as chart print rather than brand voice. The narrow cut, tracked in caps, gives labels the character of aeronautical marginalia. Mono is reserved for code-adjacent data — paths, hashes, counts, coordinates — never for prose.

### Hierarchy
- **Display** (600, 2.25rem/1.12, -0.02em): page and entity titles. One per screen; no gradient, no eyebrow above it.
- **Headline** (600, 1.125rem/1.3): section and panel titles.
- **Title** (600, 0.8125rem, tracking-wide): row titles, viewer headers.
- **Body** (400, 0.875rem/1.55, max 70ch): summaries and contextual prose, in Dim Ink.
- **Label** (600, 0.625rem, 0.13em, uppercase, Archivo Narrow): table headers, counts, field labels, chart margins.
- **Mono** (400, 0.6875rem, tabular): file paths, SHAs, line counts, waypoint keys.

### Named Rules
**The Tabular Rule.** Every number that can be compared vertically uses `font-variant-numeric: tabular-nums`. Columns must align to the digit.

**The Annotation Rule.** Tracked uppercase labels belong to measurement, never to marketing. A label above a headline is forbidden; labels sit in table headers, field chrome, and chart edges.

## Layout

A fixed 232px legend rail of five colour-keyed work areas, a 64px chart title-block masthead, and a fluid sheet capped at 1440px. Content padding is 20px at `lg`, 16px below. Panels sit square on the page, separated by 20px gutters; inside a panel, cells are divided by 1px Rule Soft lines and 12px padding.

Density is the default: tables at 11–12px with 10px row padding, ledger cells at 12px/10px. The rhythm is 4/8/12/20/32. Stats read as a divided strip, not four cards. Below 1024px the legend rail becomes a single horizontally scrollable row; below 640px the route profile's margin column compresses and the chart scrolls horizontally only when more than four waypoints exist. Touch targets on controls stay at least 28px high.

**One scroll per page.** Long lists — components, open pull requests, autocomplete results — show a short slice with a “Show all …” link or narrow by typing. They never get their own vertical scrollbar nested inside the page. History is a selector in the page bar, not a second card. On mobile, a Plan / Brief switch shows one pane at a time. Vertical scrolling belongs to the document; a modal body is the only other exception.

## Elevation & Depth

Paper flat by default. Depth is tonal: Ground → Well → Panel → Panel Raised, separated by 1px rules. Shadows exist only for overlays and the sticky shell, with a real offset and soft blur (`0 10px 24px -18px`); a zero-offset glow is refused. The Route profile is the one place depth is drawn physically: volume rises above the route line, restricted airspace falls below it, and the station rings sit on the line.

### Named Rules
**The Neatline Rule.** Structure is drawn with 1px. If a region needs separation, add a rule or a tonal step; do not add a second background, a gradient, or a shadow.

## Shapes

Rectilinear. Panels are square; controls and badges 3px; lamps are the only circles, with station rings as the measured exception. A one-sided stripe on a box is refused: use a full border, a tint, or a leading marker. Data shapes (route bands, hatches, rings, station ticks) are the only irregular geometry, and they are always measured.

## Components

### Buttons
- **Shape:** 3px radius, 1px border, 12px horizontal padding (`sm` 10px).
- **Primary:** Airspace Magenta field, Chart Panel text; hover Magenta Bright; disabled resolves to Panel Raised with Faint Ink.
- **Quiet:** Chart Panel field, Chart Ink text, Rule border; hover Rule Soft.
- **Ghost:** transparent, Dim Ink; hover Panel Raised. Used for tertiary actions and icon-only row actions.

### Panels and ledgers
- **Shape:** square corners; 1px Rule border; Chart Panel field. Signature panels carry a 2px Chart Ink top rule as a title block.
- **Header:** 10.5px/10px padding, 1px bottom rule, Title left, Label count right; optional hint in Faint Ink.
- **Divided strips:** one panel, cells split by 1px Rule Soft, no nested cards. Used for vitals, health, and counts.

### Inputs / fields
- **Style:** Well field, 1px Rule, 3px radius, 6px/10px padding, mono for paths and queries.
- **Focus:** 1px magenta border plus the global 2px magenta focus ring at 2px offset.
- **Placeholder:** Faint Ink at ≥4.5:1; disabled resolves to Panel with Faint Ink.

### Investigation entry
A flight plan, not a wizard. The target type is a tablist of sentence-case text tabs; the target combobox comes first and lists results inline, never over the form. Run investigation sits in the card's title row and stays disabled until both a resolved target and an intent exist. Examples appear only after a target resolves and always keep an Undo. The impact preview is a reserved 2×2 strip — blast radius, guarding tests, change risk, open PRs — with explicit loading, empty, and error states. Magenta marks only the run action.

### Brief document
The investigation brief is one paper panel, not a card stack. Header, key metrics, projection switcher, signals, blueprint, evidence, and claims are sections divided by 1px rules; the signals grid is one bordered region rather than two floating cards. Nested wells remain only where the content needs one — code, diffs, and alert fields. Repeated identical section cards down the page are refused.

When a brief exists, it takes 9 columns and the 3-column rail carries a **Mission** summary — target, status, risk, affected files, guarding tests, open PRs, confidence — above the **Contents** index, in one panel. The plan form returns only from **New investigation**; the top bar keeps the Recent investigations selector. Prose inside the document is capped at 75ch.

On wide screens the Contents rail **switches** one section at a time — Signals, Blueprint & blast radius, Guarding tests, Invariants & overlaps, Ownership, Claims — instead of stacking the whole report into one endless page. Only the selected section renders; the active item is underlined and the brief scrolls back to its top. On mobile the sidebar rail is hidden and a horizontal Contents strip above the brief carries the same section switch; the Plan/Brief switch still swaps panes.

The reading view shows only decision-relevant evidence: status, title, summary, target, blast radius, risk, guarding tests, and signals. Run telemetry, token budgets, the projection switcher, code-change specifications, blame breakdown, and statistical drawers are hidden; a single Export action remains. Internal claim IDs are never printed — the claim section carries them.

### Navigation
- **Masthead:** a 64px chart title block — route mark, wordmark with a "Sectional · pre-change" subtitle, aerodrome selector with branch, API/DB lamps, edition tag, re-index, connect. Sticky with the ground at 95% and a 2px ink rule.
- **Legend rail:** 232px, five work areas — Overview, Structure, History, Decisions, Investigation — each item 24px high with a 16px colour key line, a 14px icon, and a 13px label. A separated Utility action (Add / index code) sits below the five. Active: magenta text on an 8% magenta tint, no side stripe.
- **Purpose line:** every area states its job in one sentence under the breadcrumb (e.g. Structure: "Where the code lives: components, coupling, and the map you pick a target from.").
- **Primary views:** Structure shows Components; History shows Timeline, Commits, Pull requests, and Issues in one strip; Decisions shows Engineering context; Investigation is a single task surface. A facet strip appears only when an area has more than one primary view.
- **Secondary views:** relationships, symbol lookup, C4 diagrams, search, lineage tracing, and the raw agent context are header actions inside their area — reachable, but not peers of the human workflow. Deep links and `?section=` routes still resolve.
- **Mobile:** the rail becomes one horizontally scrollable row of the five areas plus the utility action; the wordmark and connect action remain, the subtitle hides, and the connect label collapses to its icon.

### Tables
- 10.5px tracked caps headers in Archivo Narrow; 11px tabular body in mono where the cell is code or a number. Rows divided by Rule Soft; hover washes Panel Raised; the first column carries the link, the last only an icon action.

### Route profile (signature)
A full-width chart of the repository's quarters: oldest at left, newest at right. Each waypoint is a station ring on a horizontal route line; the band above it carries commit volume (width is volume, height is density), and the hatch below carries defect share as restricted airspace. A cobalt triangle marks peak churn; a magenta diamond marks a component's first sighting. A single quarter renders as one centred station, never as a full-width bar. Stations are buttons: hover, focus, click, and `aria-pressed` select; the selected waypoint expands below with its real commits. Empty state is a plain well with one sentence, never a decorative grid.

### Status
Lamps are 6px circles with a soft 6px glow and a mono label; badges are square 3px caps in a 10% tinted field with a 35% border. Both derive tone from a single state map.

## Do's and Don'ts

### Do:
- **Do** keep magenta doing the route's work; let red, green, cobalt, and ochre stay factual.
- **Do** draw structure with 1px neatlines and tonal steps, and align every number to the digit.
- **Do** let the Route profile lead Overview at every breakpoint; it is the product's argument.
- **Do** preserve standard web controls and full keyboard access on charts, tables, and the rail.
- **Do** keep body copy at Dim Ink or brighter; Faint Ink is for metadata only.

### Don't:
- **Don't** add an eyebrow or kicker above a heading; the heading carries itself.
- **Don't** use gradient text, glass, zero-offset glows, or a bar down one side of a rounded box.
- **Don't** build pages from same-size icon/title/text cards or nest a card inside a card.
- **Don't** put emoji or Unicode glyphs in place of a drawn icon.
- **Don't** show colour where no state or data exists; a paper field with one accent is not restraint, it is an unfinished chart.
