import { Database } from "bun:sqlite"
import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { billed, readBudgets, readCostByProject, readGoToday, readModelsPage, readRequestLogs } from "../src/console"
import { count, dataDirectory, dayKey, meter, readCredential } from "../src/data"

const dir = () => mkdtempSync(path.join(tmpdir(), "usage-pace-"))

/** A credential database with the columns the running server writes, and one row to select. */
const database = (row: { value: string; active?: number; integration?: string } | undefined, schema = true) => {
  const file = path.join(dir(), "opencode.db")
  const db = new Database(file)
  if (schema)
    db.run("create table credential (id text primary key, integration_id text, label text, value text, active integer)")
  if (row)
    db.run("insert into credential values (?, ?, ?, ?, ?)", [
      "cred_test",
      row.integration ?? "opencode",
      "default",
      row.value,
      row.active ?? 1,
    ])
  db.close()
  return file
}

const credential = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: "oauth",
    access: "test-access",
    expires: Date.now() + 86_400_000,
    metadata: { server: "https://console.example", orgID: "org_test" },
    ...overrides,
  })

describe("count", () => {
  test("reads the decimal strings the Console sends", () => {
    expect(count("1234")).toBe(1234)
    expect(count(7)).toBe(7)
    expect(count(null)).toBe(0)
    expect(count(undefined)).toBe(0)
    expect(count("not a number")).toBe(0)
  })
})

describe("billed", () => {
  test("converts microcents and adds the cache columns", () => {
    const value = billed({
      totalRequests: "10",
      totalInputTokens: "1000",
      totalOutputTokens: "200",
      totalCacheReadTokens: "5000",
      totalCacheWrite5mTokens: "10",
      totalCacheWrite1hTokens: "5",
      totalCostMicroCents: "250000000",
    })!
    expect(value.cost).toBe(2.5)
    expect(value.tokens).toBe(1000 + 200 + 5000 + 15)
    expect(value.requests).toBe(10)
  })

  test("rejects what it cannot read", () => {
    expect(billed(undefined)).toBeUndefined()
    expect(billed("nope")).toBeUndefined()
    expect(billed({ totalCostMicroCents: "abc" })!.cost).toBe(0)
  })

  test("keeps the previous period and the separate service line items", () => {
    const value = billed({
      totalInputTokens: "10",
      comparison: { previous: { totalTokens: "25" } },
      services: [
        { service: "web-search", totalRequests: "3", totalCostMicroCents: "100000000" },
        { service: "box" },
        null,
      ],
    })!
    expect(value.previousTokens).toBe(25)
    expect(value.services).toHaveLength(2)
    expect(value.services[0]).toEqual({ service: "web-search", requests: 3, cost: 1 })
    expect(value.services[1]).toEqual({ service: "box", requests: 0, cost: 0 })
    expect(billed({ comparison: {} })!.previousTokens).toBeUndefined()
  })
})

describe("meter", () => {
  test("keeps the percent, the limit flag and the reset", () => {
    const at = new Date(Date.now() + 60_000).toISOString()
    expect(meter({ percent: 7, status: "rate-limited", resetsAt: at })).toEqual({
      percent: 7,
      limited: true,
      resetsAt: Date.parse(at),
    })
  })

  test("rejects a payload without a usable percent or reset", () => {
    expect(meter(undefined)).toBeUndefined()
    expect(meter({ percent: "7", resetsAt: new Date().toISOString() })).toBeUndefined()
    expect(meter({ percent: 7 })).toBeUndefined()
    expect(meter({ percent: 7, resetsAt: "not a date" })).toBeUndefined()
  })
})

describe("readBudgets", () => {
  test("keeps readable budgets and skips the rest", () => {
    const resetsAt = new Date(Date.now() + 86_400_000).toISOString()
    const values = readBudgets([
      { limitDollars: 50, spentDollars: 12.5, resetsAt },
      { limitDollars: "50", spentDollars: 12.5, resetsAt },
      { limitDollars: 50, spentDollars: 12.5, resetsAt: "nope" },
      null,
      "junk",
    ])
    expect(values).toHaveLength(1)
    expect(values[0]!.left).toBeCloseTo(37.5, 6)
    expect(values[0]!.limit).toBe(50)
  })

  test("returns nothing for a payload that is not a list", () => {
    expect(readBudgets(undefined)).toEqual([])
    expect(readBudgets({})).toEqual([])
  })
})

describe("readModelsPage", () => {
  test("reads rows and the page count", () => {
    const page = readModelsPage({
      items: [
        {
          model: "deepseek",
          provider: "opencode-go",
          totalRequests: "912",
          totalInputTokens: "2000",
          totalOutputTokens: "400",
          totalCacheReadTokens: "6000",
          totalCacheWrite5mTokens: "1",
          totalCacheWrite1hTokens: "2",
          totalCostMicroCents: "132000000",
        },
        { model: 42 },
      ],
      pageInfo: { pageCount: 3 },
    })
    expect(page.pages).toBe(3)
    expect(page.rows).toHaveLength(1)
    expect(page.rows[0]!.cost).toBe(1.32)
    expect(page.rows[0]!.cacheWrite).toBe(3)
  })

  test("falls back to a single page for junk", () => {
    expect(readModelsPage(undefined)).toEqual({ rows: [], pages: 1 })
    expect(readModelsPage({ pageInfo: { pageCount: "x" } })).toEqual({ rows: [], pages: 1 })
  })
})

describe("dayKey", () => {
  test("uses the given timezone for the host's YYYY-MM-DD key", () => {
    const time = Date.parse("2026-11-24T23:30:00.000Z")
    expect(dayKey(time, "UTC")).toBe("2026-11-24")
    expect(dayKey(time, "Europe/Berlin")).toBe("2026-11-25")
  })
})

describe("readGoToday", () => {
  const today = new Date().toISOString().slice(0, 10)

  test("reads the last entry for the current UTC day", () => {
    expect(
      readGoToday({
        daily: [
          { date: "2020-01-01", totalTokens: "1", totalRequests: "1" },
          { date: today, totalTokens: "10", totalRequests: "2" },
          { date: today, totalTokens: "12", totalRequests: "3" },
        ],
      }),
    ).toEqual({ date: today, tokens: 12, requests: 3 })
  })

  test("skips payloads without today or without a daily list", () => {
    expect(readGoToday(undefined)).toBeUndefined()
    expect(readGoToday({})).toBeUndefined()
    expect(readGoToday({ daily: [{ date: "2020-01-01", totalTokens: "1" }] })).toBeUndefined()
    expect(readGoToday({ daily: [null, { date: today }] })).toEqual({ date: today, tokens: 0, requests: 0 })
  })
})

describe("readRequestLogs", () => {
  test("keeps the log columns the page shows", () => {
    const rows = readRequestLogs({
      items: [
        {
          model: "hy4-flash-free",
          outcome: "failed",
          durationMs: 1200,
          timeToFirstTokenMs: 300,
          inputTokens: "10",
          cacheReadTokens: "20",
        },
        { model: 7 },
      ],
    })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toEqual({
      model: "hy4-flash-free",
      outcome: "failed",
      durationMs: 1200,
      firstTokenMs: 300,
      input: 10,
      cacheRead: 20,
    })
    expect(readRequestLogs(undefined)).toEqual([])
    expect(readRequestLogs({ items: {} })).toEqual([])
  })
})

describe("readCostByProject", () => {
  test("reads project names, tokens and cost", () => {
    const rows = readCostByProject({
      rows: [{ project: { name: "app" }, totalTokens: "100", totalCostMicroCents: "250000000" }, { project: {} }],
    })
    expect(rows).toEqual([{ name: "app", tokens: 100, cost: 2.5 }])
    expect(readCostByProject(undefined)).toEqual([])
  })
})

describe("readCredential", () => {
  test("reads an active workspace sign-in", () => {
    const file = database({ value: credential() })
    expect(readCredential(file)).toEqual({
      access: "test-access",
      orgID: "org_test",
      server: "https://console.example",
    })
    rmSync(path.dirname(file), { recursive: true, force: true })
  })

  test("defaults to the hosted Console", () => {
    const file = database({ value: credential({ metadata: { orgID: "org_test" } }) })
    expect(readCredential(file)?.server).toBe("https://opencode.ai/console")
    rmSync(path.dirname(file), { recursive: true, force: true })
  })

  test("refuses an expired, non-oauth or workspace-less credential", () => {
    const expired = database({ value: credential({ expires: Date.now() - 1000 }) })
    const key = database({ value: credential({ type: "api" }) })
    const anonymous = database({ value: credential({ metadata: {} }) })
    expect(readCredential(expired)).toBeUndefined()
    expect(readCredential(key)).toBeUndefined()
    expect(readCredential(anonymous)).toBeUndefined()
    for (const file of [expired, key, anonymous]) rmSync(path.dirname(file), { recursive: true, force: true })
  })

  test("survives a broken database, a broken row and an inactive row", () => {
    const broken = database({ value: "{not json" })
    const empty = database(undefined)
    const inactive = database({ value: credential(), active: 0 })
    const foreign = database({ value: credential(), integration: "openai" })
    const missing = path.join(dir(), "absent.db")
    for (const file of [broken, empty, inactive, foreign, missing]) expect(readCredential(file)).toBeUndefined()
    for (const file of [broken, empty, inactive, foreign]) rmSync(path.dirname(file), { recursive: true, force: true })
  })
})

describe("dataDirectory", () => {
  test("follows OPENCODE_DATA_DIR, then XDG_DATA_HOME", () => {
    const previous = { data: process.env.OPENCODE_DATA_DIR, xdg: process.env.XDG_DATA_HOME }
    process.env.OPENCODE_DATA_DIR = "/tmp/explicit"
    expect(dataDirectory()).toBe("/tmp/explicit")
    delete process.env.OPENCODE_DATA_DIR
    process.env.XDG_DATA_HOME = "/tmp/xdg"
    expect(dataDirectory()).toBe(path.join("/tmp/xdg", "opencode"))
    process.env.OPENCODE_DATA_DIR = previous.data
    process.env.XDG_DATA_HOME = previous.xdg
  })
})
