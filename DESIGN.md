---
name: "Boiscanner Precision Vision"
description: "Mobile-first computer vision design system for real-time cattle detection, tracking, re-identification, and virtual-line counting under outdoor sunlight."
---

## Overview

Boiscanner is a mobile-first real-time computer vision tool for cattle detection, tracking, re-identification, and automated counting. Its visual language pairs the precision and restraint of Linear and Stripe with high-contrast outdoor legibility for field operators walking corrals, gates, and chutes with one hand.

The camera feed and AI telemetry overlays are the center of the experience—never a generic farm ERP. Controls are large, thumb-reachable in the lower third, and backed by crisp tonal surfaces that remain readable in direct sunlight.

## Colors

The palette anchors on deep forest green (`#123B2A`) for high-contrast primary actions and authority, paired with technological emerald (`#20C997`) for active AI detections, entry flow, and live telemetry, and signal blue (`#2386C8`) for re-identification tracking, exit flow, and secondary actions. Light mode uses a clean neutral ground (`#F5F7F6`) and deep ink (`#17211D`) for maximum outdoor contrast; dark surfaces are reserved for the live camera HUD and stabilization overlays.

- **Primary (`#123B2A`):** Deep forest green for primary buttons, active states, and top-level anchors.
- **Tech Green (`#20C997`):** Active AI bounding boxes, virtual line entry direction, and live detection badges.
- **Signal Blue (`#2386C8`):** Re-identification tags, exit flow indicators, and calibration controls.
- **Warning (`#D97706`):** Uncertain identity state, low detection confidence, and stabilization alerts.

```yaml
colors:
  dark-forest: "#123B2A"
  tech-green: "#20C997"
  signal-blue: "#2386C8"
  warning: "#D97706"
  on-warning: "#2A2A2A"
  warning-container: "#FEF3C7"
  on-warning-container: "#78350F"
  light:
    primary: "#123B2A"
    on-primary: "#FFFFFF"
    primary-container: "#CEFBE2"
    on-primary-container: "#002114"
    secondary: "#006C4F"
    on-secondary: "#FFFFFF"
    secondary-container: "#BCFFE0"
    on-secondary-container: "#002116"
    tertiary: "#00639A"
    on-tertiary: "#FFFFFF"
    tertiary-container: "#E8F2FF"
    on-tertiary-container: "#001D32"
    error: "#BA1A1A"
    on-error: "#FFFFFF"
    error-container: "#FFDAD6"
    on-error-container: "#410002"
    background: "#F5F7F6"
    on-background: "#17211D"
    surface: "#F5F7F6"
    surface-dim: "#D8DAD9"
    surface-bright: "#FFFFFF"
    surface-container-lowest: "#FFFFFF"
    surface-container-low: "#EFF1F0"
    surface-container: "#E6E9E8"
    surface-container-high: "#DDE4DE"
    surface-container-highest: "#D3DAD5"
    on-surface: "#17211D"
    surface-variant: "#DDE4DE"
    on-surface-variant: "#414844"
    outline: "#717973"
    outline-variant: "#C1C8C2"
    inverse-surface: "#17211D"
    inverse-on-surface: "#EFF1F0"
    inverse-primary: "#A5D0B8"
    shadow: "#000000"
    scrim: "#000000"
  dark:
    primary: "#20C997"
    on-primary: "#002116"
    primary-container: "#123B2A"
    on-primary-container: "#CEFBE2"
    secondary: "#44DFAB"
    on-secondary: "#003827"
    secondary-container: "#00513A"
    on-secondary-container: "#BCFFE0"
    tertiary: "#5DB2F7"
    on-tertiary: "#001D32"
    tertiary-container: "#003758"
    on-tertiary-container: "#E8F2FF"
    error: "#FFB4AB"
    on-error: "#690005"
    error-container: "#93000A"
    on-error-container: "#FFDAD6"
    background: "#0E1412"
    on-background: "#E6ECE9"
    surface: "#111815"
    surface-dim: "#0B0F0E"
    surface-bright: "#27302C"
    surface-container-lowest: "#0B0F0E"
    surface-container-low: "#17211D"
    surface-container: "#1D2823"
    surface-container-high: "#26332D"
    surface-container-highest: "#303F38"
    on-surface: "#E6ECE9"
    surface-variant: "#2B3530"
    on-surface-variant: "#C1C8C2"
    outline: "#8B938D"
    outline-variant: "#36423C"
    inverse-surface: "#F5F7F6"
    inverse-on-surface: "#17211D"
    inverse-primary: "#123B2A"
    shadow: "#000000"
    scrim: "#000000"
```

## Typography

**Mulish** provides crisp geometric clarity for headings and large real-time counters read at arm's length. **Instrument Sans** handles body copy, labels, and controls with open counters for sunlight legibility. **Source Code Pro** renders temporary tracking IDs (`#B-042`), bounding-box confidence scores, and session timestamps with `tabular-nums`.

```yaml
typography:
  display-lg:
    fontFamily: "Mulish"
    fontSize: 40px
    fontWeight: 800
    lineHeight: 44px
    letterSpacing: -0.5px
  display-lg-mobile:
    fontFamily: "Mulish"
    fontSize: 32px
    fontWeight: 800
    lineHeight: 36px
    letterSpacing: -0.25px
  headline-lg:
    fontFamily: "Mulish"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 34px
    letterSpacing: -0.25px
  headline-md:
    fontFamily: "Mulish"
    fontSize: 22px
    fontWeight: 700
    lineHeight: 28px
    letterSpacing: -0.15px
  title-lg:
    fontFamily: "Mulish"
    fontSize: 18px
    fontWeight: 700
    lineHeight: 24px
    letterSpacing: 0px
  title-md:
    fontFamily: "Instrument Sans"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: 0px
  body-lg:
    fontFamily: "Instrument Sans"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 24px
    letterSpacing: 0px
  body-md:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0.1px
  label-md:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.2px
  label-sm:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 14px
    letterSpacing: 0.3px
  mono-md:
    fontFamily: "Source Code Pro"
    fontSize: 13px
    fontWeight: 600
    lineHeight: 18px
    letterSpacing: 0px
  mono-sm:
    fontFamily: "Source Code Pro"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 14px
    letterSpacing: 0.2px
```

## Layout & Spacing

Mobile-first **Fluid Grid** targeting `390px` smartphone viewports, expanding cleanly to `1280px` desktop if viewed on larger screens. A strict 4px/8px base unit governs all spacing. Primary interactive controls sit in the lower thumb zone with a minimum height of `48px` (`56px` for primary camera/start actions) so operators can trigger counts with one hand while walking.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  section: 32px
  page-margin: 16px
```

## Elevation & Depth

Hierarchy relies on **Tonal Layers** (`surface` `#F5F7F6` ground with `surface-container-lowest` `#FFFFFF` cards) paired with crisp `1px` **Low-Contrast Outlines** (`outline-variant`). Drop shadows are omitted on cards to prevent muddy contrast outdoors; only floating camera HUD controls use subtle dark scrims (`scrim` at high opacity) to guarantee legibility over live cattle footage.

## Shapes

Technical, slightly softened corners keep the interface approachable yet precise.

```yaml
rounded:
  sm: 6px
  DEFAULT: 10px
  md: 12px
  lg: 16px
  xl: 24px
  full: 9999px
```

## Motion & Micro-interaction

Motion is crisp and immediate so live vision feedback never lags behind real-world animal movement. Interactive state changes land in `100ms`; sheets and drawers enter in `200ms` with deceleration.

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 200ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Language:** Portuguese (pt-BR), direct, operational, and free of generic farm-management jargon.
- **Tone:** Technical, clear, and decisive—built for rapid field scanning.
- **Capitalisation:** Sentence case across all headings, buttons, and status pills (`Iniciar contagem`, `Linha virtual`, `Ocupação atual`).
- **Terminology:** Always use `Ocupação` (current count in frame/zone), `Entradas` / `Saídas` (virtual-line crossings), `Indivíduos únicos` (re-identified animals), `Confiabilidade` (detection confidence), and `Estabilização` (camera gimbal/motion stability).
- **Numbers:** Use `tabular-nums` on all counters, IDs, percentages, and timestamps.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Tabs** → `@components/tabs.html` — `tabs-horizontal`, `tabs-with-icon`
- **Typography** → `@components/typography.html` — `typography-display`, `typography-body`, `typography-label`
