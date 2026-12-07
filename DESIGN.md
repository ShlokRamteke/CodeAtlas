---
name: CodeAtlas
description: Evidence-backed repository understanding for pre-change investigation.
colors:
  ground-shale: "#0B0E0F"
  well-shale: "#080B0C"
  panel-shale: "#111618"
  panel-raised: "#181E21"
  ink-chalk: "#E8E1D4"
  ink-dim: "#AAA292"
  ink-faint: "#8C8373"
  rule: "#2A3337"
  rule-soft: "#1F2629"
  ochre-oxide: "#D39845"
  ochre-bright: "#EEB463"
  iron-hematite: "#E07967"
  verdigris: "#5EB099"
  silt-blue: "#8DA6B9"
  warn-amber: "#DEB35E"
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
  md: "4px"
  lg: "5px"
  xl: "6px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "20px"
  xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.ochre-oxide}"
    textColor: "{colors.ground-shale}"
    rounded: "{rounded.md}"
    padding: "6px 14px"
  button-quiet:
    backgroundColor: "{colors.panel-raised}"
    textColor: "{colors.ink-chalk}"
    rounded: "{rounded.md}"
    padding: "6px 14px"
  input:
    backgroundColor: "{colors.well-shale}"
    textColor: "{colors.ink-chalk}"
    rounded: "{rounded.sm}"
    padding: "6px 10px"
  badge:
    backgroundColor: "{colors.panel-raised}"
    textColor: "{colors.ink-dim}"
    rounded: "{rounded.sm}"
    padding: "2px 6px"
  panel:
    backgroundColor: "{colors.panel-shale}"
    textColor: "{colors.ink-chalk}"
    rounded: "0px"
    padding: "0px"
---

# Design System: CodeAtlas

## Overview

**Creative North Star: "The Core Log"**

CodeAtlas is a core-logging bench for software. The repository is read as dated sediment: quarters stack as strata under a depth tape, boundaries are horizons where a component first appears, and the ochre working accent is the lamp raking across the core tray. The interface is a working instrument, not a dashboard of cards: dense ledgers, hairline rules, tabular figures, and one chart whose axis is time.

The system is dark-only by use scene: a senior engineer at a night desk reading a codebase the way a geologist reads a core sample. Depth and temperature come from the material — shale ground, chalk ink, oxide and hematite in the data — never from glass, glow, or gradient decoration. Every screen is a region of the same bench: navigation on the left, evidence in the middle, measurement at the edge.

Brand commitment carried from PRODUCT.md: modern, clean, high-density analytics, refined rather than loud. The world supplies type, palette, density, and one signature move; navigation and controls stay the standard web conventions an engineer already knows.

**Key Characteristics:**
- One signature move: the Core Column and its depth tape, on Overview.
- Ledgers, not card lattices: divided strips, tables, and panels with 1px rules.
- Ochre is a working accent, never a wash; iron, verdigris, silt, and amber carry state and data.
- Archivo for reading, Archivo Narrow caps for measurement labels, system mono for paths, hashes, and counts.
- Flat at rest; tonal layering instead of drop shadows.

## Colors

A shale-dark ground with chalk text and an iron-oxide accent; state colours are signal colours and appear only where they mean something.

### Primary
- **Ochre Oxide** (#D39845): the working accent. Primary actions, active navigation, selected core bands, horizons, and the core column's change hatch. Hover to Ochre Bright (#EEB463).
- **Iron Hematite** (#E07967): defect repairs, critical risk, failed requests, and destructive or blocking state. Never used as decoration.
- **Verdigris** (#5EB099): healthy state, guarding coverage, merged or closed artifacts.
- **Silt Blue** (#8DA6B9): structural relationships, architectural composition, secondary data series.
- **Warn Amber** (#DEB35E): degraded, moderate, or attention-needed state.

### Neutral
- **Shale Ground** (#0B0E0F): page field.
- **Deep Well** (#080B0C): inputs, code blocks, recessed ledger cells.
- **Panel Shale** (#111618): panels and ledgers.
- **Panel Raised** (#181E21): quiet buttons, headers, hover state.
- **Rule** (#2A3337) and **Rule Soft** (#1F2629): 1px structure and internal dividers.
- **Chalk Ink** (#E8E1D4): primary text.
- **Dim Ink** (#AAA292): secondary text and body copy.
- **Faint Ink** (#8C8373): metadata at 4.5:1 or better; never below 10px.

### Named Rules
**The One Oxide Rule.** Ochre is the only decorative-permitted colour, and even it appears mostly as data. If a surface needs emphasis that is not a state, use weight, size, or a rule — not a second accent.

**The Evidence-Before-Color Rule.** Iron, verdigris, amber, and silt appear only where a fact exists behind them. A green dot without a healthy check and a red block without a repair count is decoration, which this system refuses.

## Typography

**Display Font:** Archivo (self-hosted, 400–700 variable)
**Body Font:** Archivo
**Label Font:** Archivo Narrow (self-hosted, 500–700 variable)
**Mono Font:** system monospace stack

**Character:** Archivo is a sturdy grotesque that holds up at ledger density and reads as engineering print rather than brand voice. The narrow cut, tracked in caps, gives labels the character of drafting annotations. Mono is reserved for code-adjacent data — paths, hashes, counts, signatures — never for prose.

### Hierarchy
- **Display** (600, 2.25rem/1.12, -0.02em): page and entity titles. One per screen; no gradient, no eyebrow above it.
- **Headline** (600, 1.125rem/1.3): section and panel titles.
- **Title** (600, 0.8125rem, tracking-wide): row titles, viewer headers.
- **Body** (400, 0.875rem/1.55, max 70ch): summaries and contextual prose, in Dim Ink.
- **Label** (600, 0.625rem, 0.13em, uppercase, Archivo Narrow): table headers, counts, field labels, depth captions.
- **Mono** (400, 0.6875rem, tabular): file paths, SHAs, line counts, signatures.

### Named Rules
**The Tabular Rule.** Every number that can be compared vertically uses `font-variant-numeric: tabular-nums`. Columns must align to the digit.

**The Annotation Rule.** Tracked uppercase labels belong to measurement, never to marketing. A label above a headline is forbidden; labels sit in table headers, field chrome, and chart edges.

## Layout

A fixed 232px left rail of named sections over a hairline depth rule, a 56px top bar, and a fluid bench capped at 1440px. Content padding is 20px at `lg`, 16px below. Panels are unbordered on the outer page edge and separated by 20px gutters; inside a panel, cells are divided by 1px Rule Soft lines and 12px padding.

Density is the default: tables at 11–12px with 10px row padding, ledger cells at 12px/10px. The rhythm is 4/8/12/20/32. Stats read as a divided strip, not four cards. Below 1024px the rail becomes a single horizontally scrollable row; below 640px the Core Column's measurement column and the table's action column drop, and the column reorders above the vitals ledger so the signature leads the first viewport. Touch targets on controls stay at least 28px high.

## Elevation & Depth

Flat by default. Depth is tonal: Ground → Well → Panel → Panel Raised, separated by 1px rules. Shadows exist only for overlays and the sticky shell, with a real offset and soft blur (`0 10px 24px -18px`); a zero-offset glow is refused. The Core Column's strata are the one place depth is drawn physically: band height is commit volume, the iron field is defect share, the tape's ticks are the scale.

### Named Rules
**The Hairline Rule.** Structure is drawn with 1px. If a region needs separation, add a rule or a tonal step; do not add a second background, a gradient, or a shadow.

## Shapes

Rectilinear. Panels are square to 6px; controls and badges 3–4px; lamps are the only circles. A one-sided stripe on a box is refused: use a full border, a tint, or a leading marker. Data shapes (strata, hatches, ticks) are the only irregular geometry, and they are always measured.

## Components

### Buttons
- **Shape:** 4px radius, 1px border, 12px horizontal padding (`sm` 10px).
- **Primary:** Ochre Oxide field, Ground text, Iron-free; hover Ochre Bright; disabled resolves to Panel Raised with Faint Ink.
- **Quiet:** Panel Raised field, Chalk text, Rule border; hover Rule Soft.
- **Ghost:** transparent, Dim Ink; hover Panel Raised. Used for tertiary actions and icon-only row actions.

### Panels and ledgers
- **Shape:** square corners; 1px Rule border; Panel Shale field.
- **Header:** 10.5px/10px padding, 1px bottom rule, Title left, Label count right; optional hint in Faint Ink.
- **Divided strips:** one panel, cells split by 1px Rule Soft, no nested cards. Used for vitals, health, and counts.

### Inputs / fields
- **Style:** Well field, 1px Rule, 3px radius, 6px/10px padding, mono for paths and queries.
- **Focus:** 1px ochre border plus the global 2px ochre focus ring at 2px offset.
- **Placeholder:** Faint Ink at ≥4.5:1; disabled resolves to Panel Shale with Faint Ink.

### Navigation
- **Rail:** 232px, grouped by Structure / Provenance / Synthesis / Intake, each item 24px high with a 14px icon, 13px label, count in tabular mono. Active: ochre text on an 8% ochre tint, no side stripe.
- **Top bar:** wordmark, repository select, branch, API/DB lamps, re-index, connect. Sticky with the ground at 95% and a 1px rule.
- **Mobile:** the rail becomes one horizontally scrollable row; the wordmark and connect action remain, the connect label collapses to its icon.

### Tables
- 10.5px tracked caps headers in Archivo Narrow; 11px tabular body in mono where the cell is code or a number. Rows divided by Rule Soft; hover washes Panel Raised; the first column carries the link, the last only an icon action.

### Core Column (signature)
A full-width stratigraphic chart: quarters as bands, newest at top; band height is commit volume; the right edge of a band is an iron field sized to its defect share; a slit line marks peak churn; a 14px depth tape of ticks sits at the right edge; the right column prints lines/commits or the horizon (a component's first appearance in the commit record). Bands are buttons: hover, focus, click, and `aria-pressed` select; the selected sample expands below with its real commits. Empty state is a plain well with one sentence, never a decorative grid.

### Status
Lamps are 6px circles with a soft 6px glow and a mono label; badges are square 3px caps in a 10% tinted field with a 35% border. Both derive tone from a single state map.

## Do's and Don'ts

### Do:
- **Do** keep one accent doing the working job; let iron and verdigris stay factual.
- **Do** draw structure with 1px rules and tonal steps, and align every number to the digit.
- **Do** let the Core Column lead Overview at every breakpoint; it is the product's argument.
- **Do** preserve standard web controls and full keyboard access on charts, tables, and the rail.
- **Do** keep body copy at Dim Ink or brighter; Faint Ink is for metadata only.

### Don't:
- **Don't** add an eyebrow or kicker above a heading; the heading carries itself.
- **Don't** use gradient text, glass, zero-offset glows, or a bar down one side of a rounded box.
- **Don't** build pages from same-size icon/title/text cards or nest a card inside a card.
- **Don't** put emoji or Unicode glyphs in place of a drawn icon.
- **Don't** show color where no state or data exists; a grey screen with one accent is not restraint, it is an unfinished job.
