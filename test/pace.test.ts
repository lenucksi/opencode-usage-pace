import { describe, expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import {
  mostUrgent,
  pace,
  paceDriven,
  pressure,
  pressureColor,
  usagePressure,
  type Samples,
  type ThemeColors,
} from "../src/pace"

const minute = 60_000
const hour = 60 * minute
const day = 24 * hour

const theme: ThemeColors = {
  text: {
    muted: RGBA.fromInts(128, 128, 128),
    feedback: {
      success: { base: RGBA.fromInts(0, 200, 0) },
      warning: { base: RGBA.fromInts(245, 167, 66) },
      error: { base: RGBA.fromInts(224, 108, 117) },
    },
  },
}

const meter = (percent: number, resetsIn = day) => ({
  percent,
  limited: false,
  resetsAt: Date.now() + resetsIn,
})

/**
 * Two samples of the same window: one reset, so a pace may use them as a baseline. The reset is a parameter because the
 * meter passed to `pace` must carry the same one — a different millisecond reads as a new window.
 */
const samples = (
  percentThen: number,
  percentNow: number,
  span = 10 * minute,
  resetsIn = day,
  resetsAt = Date.now() + resetsIn,
): Samples => {
  const reset = resetsAt
  return {
    at: [Date.now() - span, Date.now()],
    resets: { rolling: [reset, reset], weekly: [reset, reset], monthly: [reset, reset] },
    rolling: [percentThen, percentNow],
    weekly: [percentThen, percentNow],
    monthly: [percentThen, percentNow],
  }
}

describe("pressure", () => {
  test("follows consumption when nothing is projected", () => {
    expect(pressure(0, false, undefined)).toBe("plenty")
    expect(pressure(29, false, undefined)).toBe("plenty")
    expect(pressure(30, false, undefined)).toBe("steady")
    expect(pressure(49, false, undefined)).toBe("steady")
    expect(pressure(50, false, undefined)).toBe("watching")
    expect(pressure(69, false, undefined)).toBe("watching")
    expect(pressure(70, false, undefined)).toBe("close")
    expect(pressure(84, false, undefined)).toBe("close")
    expect(pressure(85, false, undefined)).toBe("critical")
    expect(pressure(100, false, undefined)).toBe("critical")
  })

  test("lets a hard limit outrank the percentage", () => {
    expect(pressure(2, true, undefined)).toBe("critical")
  })

  test("only an imminent projection outranks consumption", () => {
    expect(pressure(5, false, 30 * minute)).toBe("critical")
    expect(pressure(5, false, 3 * hour)).toBe("close")
    expect(pressure(5, false, 30 * hour)).toBe("plenty")
    expect(pressure(60, false, 30 * hour)).toBe("watching")
  })
})

describe("mostUrgent", () => {
  test("names the exhausted window over a calm rolling one", () => {
    const entries = [
      { window: "rolling", percent: 11, pressure: pressure(11, false, undefined) },
      { window: "weekly", percent: 100, pressure: pressure(100, false, undefined) },
      { window: "monthly", percent: 50, pressure: pressure(50, false, undefined) },
    ]
    expect(mostUrgent(entries)?.window).toBe("weekly")
  })

  test("breaks a pressure tie on the higher percentage", () => {
    const entries = [
      { window: "a", percent: 60, pressure: pressure(60, false, undefined) },
      { window: "b", percent: 64, pressure: pressure(64, false, undefined) },
    ]
    expect(mostUrgent(entries)?.window).toBe("b")
  })
})

describe("usage versus pace", () => {
  test("separates what a row is coloured for", () => {
    expect(usagePressure(69, false)).toBe("watching")
    expect(pressure(69, false, 20 * hour)).toBe("close")
    expect(paceDriven(69, false, 20 * hour)).toBe(true)
    expect(usagePressure(5, false)).toBe("plenty")
    expect(paceDriven(5, false, 30 * minute)).toBe(true)
    expect(paceDriven(5, false, undefined)).toBe(false)
  })
})

describe("pressureColor", () => {
  test("walks the theme from success to error", () => {
    const colors = (["plenty", "steady", "watching", "close", "critical"] as const).map((value) =>
      pressureColor(theme, value).toInts().slice(0, 3),
    )
    expect(colors[0]).toEqual([0, 200, 0])
    // steady is a green/yellow mix, not the muted grey it used to be
    expect(colors[1]).toEqual([135, 182, 36])
    expect(colors[2]).toEqual([245, 167, 66])
    expect(colors[4]).toEqual([224, 108, 117])
    // Orange sits between warning and error, so it reads as its own step.
    expect(colors[3]![0]).toBeGreaterThan(224)
    expect(colors[3]![0]).toBeLessThan(246)
  })
})

describe("pace", () => {
  test("projects a rising window", () => {
    // 5 points in ten minutes means 90 points left takes three hours.
    const resetsAt = Date.now() + day
    const eta = pace("rolling", { percent: 10, limited: false, resetsAt }, samples(5, 10, 10 * minute, day, resetsAt))!
    expect(eta).toBeCloseTo(3 * hour, -4)
  })

  test("refuses to project from a short or flat baseline", () => {
    expect(pace("rolling", meter(10), samples(5, 5))).toBeUndefined()
    expect(
      pace("rolling", meter(10), {
        at: [Date.now() - minute, Date.now()],
        resets: { rolling: [0, 0], weekly: [0, 0], monthly: [0, 0] },
        rolling: [5, 9],
        weekly: [],
        monthly: [],
      }),
    ).toBeUndefined()
    expect(
      pace("rolling", meter(10), {
        at: [],
        resets: { rolling: [], weekly: [], monthly: [] },
        rolling: [],
        weekly: [],
        monthly: [],
      }),
    ).toBeUndefined()
  })

  test("ignores a baseline from a window that already reset", () => {
    const value = samples(5, 10)
    const stale: Samples = { ...value, resets: { ...value.resets, rolling: [1, value.resets.rolling[1]!] } }
    expect(pace("rolling", meter(10), stale)).toBeUndefined()
  })

  test("ignores a baseline outside the window's horizon", () => {
    const resetsAt = Date.now() + 60 * day
    const old = samples(5, 10, 48 * hour, 60 * day, resetsAt)
    expect(pace("rolling", meter(10), old)).toBeUndefined()
    expect(pace("monthly", { percent: 10, limited: false, resetsAt }, old)).toBeDefined()
  })

  test("does not project a limit that lands after the reset", () => {
    expect(pace("rolling", meter(10, 30 * minute), samples(5, 10))).toBeUndefined()
  })

  test("does not project an exhausted window", () => {
    expect(pace("rolling", meter(100), samples(5, 10))).toBeUndefined()
  })
})
