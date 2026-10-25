import { describe, expect, test } from "bun:test"
import { dayLabel } from "../src/chart"
import { duration, reset } from "../src/format"

const minute = 60_000
const hour = 60 * minute

/** A timestamp on the current local day, so the "today" branch is the one under test. */
const today = (() => {
  const date = new Date()
  date.setHours(15, 4, 0, 0)
  return date.getTime()
})()

/** The same clock reading the runtime's own formatter produces, for the locale under test. */
const expected = (at: number, locale: string) =>
  new Date(at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }).replace(/\u202f/g, " ")

describe("reset", () => {
  test("uses 24-hour time for a 24-hour locale", () => {
    const value = reset(today, "de-DE")
    expect(value).toBe(expected(today, "de-DE"))
    expect(value).toMatch(/^\d{2}:\d{2}$/)
    expect(value).not.toContain("AM")
  })

  test("uses AM/PM for a 12-hour locale, without the narrow no-break space", () => {
    const value = reset(today, "en-US")
    expect(value).toBe(expected(today, "en-US"))
    expect(value).toMatch(/(AM|PM)$/)
    expect(value).not.toContain("\u202f")
  })

  test("names only the day for a midnight reset on another day", () => {
    const midnight = new Date()
    midnight.setDate(midnight.getDate() + 3)
    midnight.setHours(0, 0, 0, 0)
    const value = reset(midnight.getTime(), "de-DE")
    expect(value).toBe(midnight.toLocaleDateString("de-DE", { month: "short", day: "numeric" }))
    expect(value).not.toContain(":")
  })

  test("names the day and the clock otherwise", () => {
    const later = new Date(today + 72 * hour)
    later.setMinutes(30, 0, 0)
    const value = reset(later.getTime(), "de-DE")
    expect(value).toBe(
      `${later.toLocaleDateString("de-DE", { month: "short", day: "numeric" })} ${expected(later.getTime(), "de-DE")}`,
    )
  })

  test("falls back to the runtime locale when none is given", () => {
    const value = reset(today)
    expect(value).toBe(expected(today, Intl.DateTimeFormat().resolvedOptions().locale))
  })
})

describe("dayLabel", () => {
  test("orders month and day by locale", () => {
    expect(dayLabel("2026-10-25", "de-DE")).toBe(
      new Date("2026-10-25T00:00:00Z").toLocaleDateString("de-DE", {
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      }),
    )
    expect(dayLabel("2026-10-25", "en-US")).toBe("Oct 25")
    expect(dayLabel("2026-10-25", "de-DE")).not.toBe(dayLabel("2026-10-25", "en-US"))
  })

  test("returns nothing for a missing day", () => {
    expect(dayLabel(undefined)).toBe("")
    expect(dayLabel(undefined, "de-DE")).toBe("")
  })
})

describe("duration", () => {
  test("names the coarsest unit that still reads precisely", () => {
    expect(duration(0)).toBe("1m")
    expect(duration(30_000)).toBe("1m")
    expect(duration(45 * minute)).toBe("45m")
    expect(duration(3 * hour)).toBe("3h")
    expect(duration(47 * hour)).toBe("47h")
    expect(duration(3 * 24 * hour)).toBe("3d")
  })
})
