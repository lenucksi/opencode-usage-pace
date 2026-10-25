import { describe, expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { axisMoney, burnChart, burns, monthStart, niceMax, sparkline, type Run } from "../src/chart"

const red = RGBA.fromInts(255, 0, 0)
const blue = RGBA.fromInts(0, 0, 255)
const green = RGBA.fromInts(0, 255, 0)
const grey = RGBA.fromInts(128, 128, 128)

const chart = (input: Partial<Parameters<typeof burnChart>[0]> = {}) =>
  burnChart({
    actual: [1, 2, 3],
    projected: [3, 4, 5],
    height: 5,
    format: axisMoney,
    labels: [{ at: 0, text: "A" }],
    colorOf: () => green,
    capColor: grey,
    projectionColor: red,
    exhaustColor: blue,
    axisColor: grey,
    labelColor: grey,
    ...input,
  })

const text = (runs: ReadonlyArray<Run>) => runs.map((run) => run.text).join("")

describe("niceMax", () => {
  test("rounds up along the ladder", () => {
    expect(niceMax(48)).toBe(50)
    expect(niceMax(252)).toBe(300)
    expect(niceMax(3)).toBe(3)
    expect(niceMax(0)).toBe(1)
    expect(niceMax(-4)).toBe(1)
  })
})

describe("monthStart", () => {
  test("one calendar month back", () => {
    const start = new Date(monthStart(new Date(2026, 9, 24, 12).getTime()))
    expect([start.getFullYear(), start.getMonth(), start.getDate()]).toEqual([2026, 8, 24])
  })

  test("clamps a month end instead of rolling forward", () => {
    const start = new Date(monthStart(new Date(2026, 2, 31, 12).getTime()))
    expect([start.getMonth(), start.getDate()]).toEqual([1, 28])
  })
})

describe("sparkline", () => {
  test("keeps one glyph per sample and marks empty days", () => {
    expect(sparkline([{ weight: 0 }, { weight: 1 }, { weight: 2 }, { weight: 8 }])).toBe("·▁▂█")
    expect(sparkline([{ weight: 0 }])).toBe("·")
    expect(sparkline([])).toBe("")
  })
})

describe("burnChart", () => {
  test("draws solid history, hatched projection and a dashed cap", () => {
    const result = chart({ cap: 4 })
    const lines = result.lines.map(text)
    expect(lines).toHaveLength(5)
    expect(lines[4]).toContain("█")
    expect(lines.some((line) => line.includes("░"))).toBe(true)
    expect(lines.some((line) => line.includes("╌"))).toBe(true)
    expect(lines[1]).toContain("cap")
    expect(result.cap).toBeUndefined()
    expect(text(result.legend)).toContain("A")
  })

  test("reports a cap that sits above the plotted window instead of drawing it", () => {
    const result = chart({ cap: 100 })
    expect(result.cap).toBe(100)
    expect(result.lines.map(text).some((line) => line.includes("╌"))).toBe(false)
  })

  test("marks the day the allowance runs out and colours the overshoot", () => {
    const result = chart({ actual: [1, 2], projected: [2, 3, 4], exhaust: 3 })
    const lines = result.lines.map(text)
    expect(lines.some((line) => line.includes("┊"))).toBe(true)
    const hatched = result.lines.flatMap((line) => line.filter((run) => run.text.includes("░")))
    expect(new Set(hatched.map((run) => run.color))).toEqual(new Set([red, blue]))
  })

  test("drops a label that would collide with its neighbour", () => {
    const result = chart({
      labels: [
        { at: 0, text: "Oct 1" },
        { at: 1, text: "Oct 2" },
      ],
    })
    expect(text(result.legend)).toContain("Oct 1")
    expect(text(result.legend)).not.toContain("Oct 2")
  })

  test("draws a flat series without a projection column", () => {
    const result = chart({ actual: [2, 2], projected: [2], height: 3 })
    expect(result.lines.map(text)[2]).toContain("█")
  })
})

describe("burns", () => {
  const day = 86_400_000
  const date = (offset: number) => new Date(Date.now() + offset * day).toISOString().slice(0, 10)

  const usage = (percent: number, cost = 0.4) => ({
    go: {
      rolling: { percent, limited: false, resetsAt: Date.now() + day },
      weekly: { percent, limited: false, resetsAt: Date.now() + 3 * day },
      monthly: { percent, limited: false, resetsAt: Date.now() + 20 * day },
    },
    budgets: [],
    days: Array.from({ length: Math.min(6, Math.max(1, 10)) }, (_, index) => ({
      date: date(index - 5),
      cost,
    })),
  })

  test("walks the calendar, filling the days the Console omits", () => {
    const value = burns(usage(60))!
    expect(value.dates.length).toBe(value.actual.length)
    // The walk ends on the local calendar day, which is what the axis labels; comparing against the UTC date would
    // pass only while local and UTC agree.
    const today = new Date()
    const pad = (part: number) => String(part).padStart(2, "0")
    expect(value.dates.at(-1)).toBe(`${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`)
    expect(value.spent).toBeCloseTo(0.4 * 6, 6)
    expect(value.actual.at(-1)).toBeCloseTo(value.spent, 6)
  })

  test("marks the exhaustion column only when the pace crosses the allowance", () => {
    expect(burns(usage(60))!.exhaust).toBeDefined()
    expect(burns(usage(2))!.exhaust).toBeUndefined()
  })

  test("ignores data it cannot chart", () => {
    expect(burns(undefined)).toBeUndefined()
    expect(burns({ budgets: [], days: [] })).toBeUndefined()
    expect(burns({ budgets: [], days: [{ date: date(-1), cost: 1 }] })).toBeUndefined()
  })

  test("takes a cap only from a budget that resets with the monthly meter", () => {
    const base = usage(2)
    const withMatch = {
      ...base,
      budgets: [{ left: 4, limit: 6, resetsAt: base.go.monthly.resetsAt }],
    }
    const withForeign = {
      ...base,
      budgets: [{ left: 4, limit: 6, resetsAt: base.go.monthly.resetsAt + 40 * day }],
    }
    expect(burns(withMatch)!.cap).toBe(6)
    expect(burns(withForeign)!.cap).toBeUndefined()
  })
})
