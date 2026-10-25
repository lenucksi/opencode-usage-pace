/** The burn chart: cumulative spend, a projection, and the day the allowance runs out. */
import type { RGBA } from "@opentui/core"
import type { ConsoleUsage } from "./data"
import { timeLocale } from "./format"

export const bars = "▁▂▃▄▅▆▇█"

export function sparkline(days: ReadonlyArray<{ readonly weight: number }>) {
  const peak = Math.max(...days.map((day) => day.weight), 1)
  return days
    .map((day) => (day.weight === 0 ? "·" : bars[Math.max(0, Math.ceil((day.weight / peak) * bars.length) - 1)]))
    .join("")
}

/**
 * The scale the chart draws in, rounded up to the next step of a 1/1.25/1.5/2/2.5/3/4/5/6/8/10 ladder, so the cap line
 * and the projection never sit on the top edge and read as if they continued beyond the chart.
 */
export function niceMax(value: number) {
  if (value <= 0) return 1
  const magnitude = 10 ** Math.floor(Math.log10(value))
  const step = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((candidate) => value <= candidate * magnitude)
  return (step ?? 10) * magnitude
}

/** Where the current billing month started: one calendar month before the monthly meter resets. */
export function monthStart(resetsAt: number) {
  const date = new Date(resetsAt)
  const day = date.getDate()
  date.setDate(1)
  date.setMonth(date.getMonth() - 1)
  // Clamp instead of letting 31 March roll forward into March again.
  date.setDate(Math.min(day, new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()))
  return date.getTime()
}

export type Run = { readonly text: string; readonly color: RGBA }

export type Cell = { ch: string; color: RGBA }

/** Y ticks carry money, so the axis width follows the widest label the scale can produce. */
export function burns(remote: ConsoleUsage | undefined) {
  const meter = remote?.go?.monthly
  const days = remote?.days ?? []
  if (!meter || days.length === 0) return undefined
  const local = new Date(monthStart(meter.resetsAt))
  // Console keys days in UTC; starting from the UTC midnight of that local date keeps the first column aligned.
  const from = Date.UTC(local.getFullYear(), local.getMonth(), local.getDate())
  const spent = new Map(days.map((day) => [day.date, day.cost]))
  // Console omits days without usage; walking the calendar keeps the axis honest and the curve flat across gaps.
  const dates = Array.from({ length: Math.max(1, Math.floor((Date.now() - from) / 86_400_000) + 1) }, (_, index) =>
    new Date(from + index * 86_400_000).toISOString().slice(0, 10),
  )
  const actual: number[] = []
  let running = 0
  for (const date of dates) {
    running += spent.get(date) ?? 0
    actual.push(running)
  }
  const recent = dates.slice(-7).map((date) => spent.get(date) ?? 0)
  const slope = recent.reduce((sum, cost) => sum + cost, 0) / recent.length
  const daysLeft = Math.max(0, Math.ceil((meter.resetsAt - Date.now()) / 86_400_000))
  const projected = Array.from({ length: daysLeft + 1 }, (_, index) => running + slope * index)
  // Budgets sort by what is left, which may be a model budget on a different cycle; only a matching window is a cap.
  const budget = remote?.budgets?.find((value) => Math.abs(value.resetsAt - meter.resetsAt) < 2 * 86_400_000)
  const end = projected[projected.length - 1] ?? running
  return {
    actual,
    dates,
    projected,
    cap: budget?.limit,
    projectedPercent: running > 0 ? meter.percent * (end / running) : meter.percent,
    // The column where the projected curve reaches 100% of the allowance, so the chart can mark the day it runs out.
    exhaust: (() => {
      const at = projected.findIndex(
        (value, index) => index > 0 && running > 0 && meter.percent * (value / running) >= 100,
      )
      return at <= 0 ? undefined : actual.length + at - 1
    })(),
    spent: running,
    slope,
    daysLeft,
    from,
    resetAt: meter.resetsAt,
    dayAt: (column: number) => from + column * 86_400_000,
  }
}

/**
 * Cumulative spend as columns: solid for days already billed, hatched for the projection, dashed for the cap. Built as
 * a cell grid and emitted as one run list per line, so a chart row is a single <text> instead of one per cell.
 */
export function burnChart(input: {
  readonly actual: readonly number[]
  readonly projected: readonly number[]
  readonly cap?: number
  /** Column where the projection runs out of allowance; everything from here on is drawn as overshoot. */
  readonly exhaust?: number
  readonly height: number
  readonly format: (value: number) => string
  readonly labels: ReadonlyArray<{ readonly at: number; readonly text: string }>
  readonly colorOf: (value: number) => RGBA
  readonly capColor: RGBA
  readonly projectionColor: RGBA
  readonly exhaustColor: RGBA
  readonly axisColor: RGBA
  readonly labelColor: RGBA
}) {
  const height = input.height
  const columns = input.actual.length + Math.max(0, input.projected.length - 1)
  const data = Math.max(...input.actual, ...input.projected)
  const visible = input.cap !== undefined && input.cap <= data * 1.1
  const top = niceMax(Math.max(data, visible ? input.cap! : 0) * 1.1)
  const row = (value: number) => Math.min(height - 1, Math.max(0, Math.round((1 - value / top) * (height - 1))))
  const grid: Cell[][] = Array.from({ length: height }, () =>
    Array.from({ length: columns }, (): Cell => ({ ch: " ", color: input.labelColor })),
  )
  const paint = (x: number, y: number, ch: string, color: RGBA) => {
    const line = grid[y]
    if (line === undefined || x < 0 || x >= columns) return
    line[x] = { ch, color }
  }
  input.actual.forEach((value, x) => {
    for (let y = row(value); y < height; y++) paint(x, y, "█", input.colorOf(value))
  })
  input.projected.forEach((value, index) => {
    if (index === 0) return
    const x = input.actual.length + index - 1
    const color = input.exhaust !== undefined && x >= input.exhaust ? input.exhaustColor : input.projectionColor
    for (let y = row(value); y < height; y++) if (grid[y]?.[x]?.ch === " ") paint(x, y, "░", color)
  })
  if (input.exhaust !== undefined)
    for (let y = 0; y < height; y++)
      if (grid[y]?.[input.exhaust]?.ch === " ") paint(input.exhaust, y, "┊", input.exhaustColor)
  const capRow = visible ? row(input.cap!) : undefined
  if (capRow !== undefined)
    for (let x = 0; x < columns; x++) if (grid[capRow]?.[x]?.ch === " ") paint(x, capRow, "╌", input.capColor)
  const ticks = [
    { row: row(top), text: input.format(top) },
    { row: row(top / 2), text: input.format(top / 2) },
    { row: row(0), text: input.format(0) },
  ].filter((tick, index, all) => all.findIndex((other) => other.row === tick.row) === index)
  const axis = Math.max(...ticks.map((tick) => tick.text.length), 4) + 1
  const lines = grid.map((line, y) => {
    const tick = ticks.find((value) => value.row === y)
    const label = tick?.text ?? (capRow === y ? "cap" : "")
    return [
      {
        text: label.padStart(axis - 1) + "┤",
        color: capRow === y && tick === undefined ? input.capColor : input.axisColor,
      },
      ...line.map((cell): Run => ({ text: cell.ch, color: cell.color })),
    ] satisfies Run[]
  })
  const legend = Array.from({ length: axis + columns }, () => " ")
  for (const label of input.labels) {
    const start = axis + Math.min(label.at, Math.max(0, columns - label.text.length))
    if (legend.slice(Math.max(0, start - 1), start + label.text.length + 1).some((slot) => slot !== " ")) continue
    label.text.split("").forEach((character, index) => (legend[start + index] = character))
  }
  return {
    lines,
    cap: visible ? undefined : input.cap,
    legend: [{ text: legend.join("").trimEnd(), color: input.labelColor }] satisfies Run[],
  }
}

export function axisMoney(value: number) {
  if (value >= 10) return `$${Math.round(value)}`
  return `$${value.toFixed(2)}`
}

/** A day as the chart's x axis names it in the system's time locale, or nothing when the entry is missing. */
export function dayLabel(date: string | undefined, locale: string | undefined = timeLocale()) {
  if (!date) return ""
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  })
}
