// ============================================================
// Tremor chartColors [v0.1.0] — copied from tremorlabs/tremor.
//
// The Tremor charts source uses these helpers to map a category
// name to a stable Tailwind color class (`bg-brand-violet`,
// `fill-brand-cyan`, …). Tremor's "Raw" distribution is copy-paste
// — there is no `@tremor/raw` npm package — so the canonical
// approach is to vendor the file unchanged and customise locally.
//
// Source: https://github.com/tremorlabs/tremor/blob/main/src/utils/chartColors.ts
// License: Apache 2.0 (Tremor)
//
// WACRM: every palette entry now points at the semantic WACRM
// identity tokens (neon, emerald, magenta, violet, cyan, orange,
// gold) so charts follow the same colour language as badges and
// chat bubbles in both modes.
// ============================================================

export type ColorUtility = "bg" | "stroke" | "fill" | "text"

export const chartColors = {
  blue: {
    bg: "bg-brand-cyan",
    stroke: "stroke-brand-cyan",
    fill: "fill-brand-cyan",
    text: "text-brand-cyan",
  },
  emerald: {
    bg: "bg-brand-emerald",
    stroke: "stroke-brand-emerald",
    fill: "fill-brand-emerald",
    text: "text-brand-emerald",
  },
  violet: {
    bg: "bg-brand-violet",
    stroke: "stroke-brand-violet",
    fill: "fill-brand-violet",
    text: "text-brand-violet",
  },
  amber: {
    bg: "bg-gold",
    stroke: "stroke-gold",
    fill: "fill-gold",
    text: "text-gold",
  },
  gray: {
    bg: "bg-muted",
    stroke: "stroke-muted-foreground",
    fill: "fill-muted-foreground",
    text: "text-muted-foreground",
  },
  cyan: {
    bg: "bg-brand-cyan",
    stroke: "stroke-brand-cyan",
    fill: "fill-brand-cyan",
    text: "text-brand-cyan",
  },
  pink: {
    bg: "bg-magenta",
    stroke: "stroke-magenta",
    fill: "fill-magenta",
    text: "text-magenta",
  },
  lime: {
    bg: "bg-neon",
    stroke: "stroke-neon",
    fill: "fill-neon",
    text: "text-neon",
  },
  fuchsia: {
    bg: "bg-brand-violet",
    stroke: "stroke-brand-violet",
    fill: "fill-brand-violet",
    text: "text-brand-violet",
  },
  teal: {
    bg: "bg-neon",
    stroke: "stroke-neon",
    fill: "fill-neon",
    text: "text-neon",
  },
} as const satisfies {
  [color: string]: {
    [key in ColorUtility]: string
  }
}

export type AvailableChartColorsKeys = keyof typeof chartColors

export const AvailableChartColors: AvailableChartColorsKeys[] = Object.keys(
  chartColors,
) as Array<AvailableChartColorsKeys>

export const constructCategoryColors = (
  categories: string[],
  colors: AvailableChartColorsKeys[],
): Map<string, AvailableChartColorsKeys> => {
  const categoryColors = new Map<string, AvailableChartColorsKeys>()
  categories.forEach((category, index) => {
    categoryColors.set(category, colors[index % colors.length])
  })
  return categoryColors
}

export const getColorClassName = (
  color: AvailableChartColorsKeys,
  type: ColorUtility,
): string => {
  const fallbackColor = {
    bg: "bg-muted",
    stroke: "stroke-muted-foreground",
    fill: "fill-muted-foreground",
    text: "text-muted-foreground",
  }
  return chartColors[color]?.[type] ?? fallbackColor[type]
}
