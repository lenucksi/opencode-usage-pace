import { Database } from "bun:sqlite"
import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { billed, readBudgets, readCostByProject, readModelsPage, readRequestLogs, todayFromCsv } from "../src/console"
import {
  consoleClient,
  consoleHeaders,
  count,
  dataDirectory,
  dayKey,
  listPrice,
  meter,
  readCredentials,
  usable,
} from "../src/data"
import { byProvider, localListPrice, localSince, providerShares, readLocalSessions } from "../src/local"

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

const credentialValue = (overrides: Record<string, unknown> = {}) =>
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

describe("todayFromCsv", () => {
  const today = new Date().toISOString().slice(0, 10)
  const row = (day: string, requests: number, input: number) => ({
    day,
    provider: "opencode-go",
    model: "hy4-flash",
    requests,
    input,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    cost: 0,
  })

  test("sums today's rows and ignores the rest", () => {
    expect(todayFromCsv([row("2020-01-01", 1, 1), row(today, 2, 10), row(today, 3, 12)])).toEqual({
      date: today,
      tokens: 22,
      requests: 5,
    })
  })

  test("returns undefined only when there is no export at all", () => {
    expect(todayFromCsv([])).toBeUndefined()
    expect(todayFromCsv([row("2020-01-01", 1, 1)])).toEqual({ date: today, tokens: 0, requests: 0 })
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

describe("readCredentials", () => {
  test("reads a device sign-in", () => {
    const file = database({ value: credentialValue() })
    expect(readCredentials(file)).toEqual([
      {
        id: "cred_test",
        kind: "oauth",
        secret: "test-access",
        orgID: "org_test",
        server: "https://console.example",
        active: true,
        expires: expect.any(Number),
      },
    ])
    rmSync(path.dirname(file), { recursive: true, force: true })
  })

  test("reads an API key without a workspace", () => {
    const file = database({
      value: credentialValue({
        type: "key",
        key: "oc_sk_test",
        access: undefined,
        expires: undefined,
        metadata: undefined,
      }),
    })
    expect(readCredentials(file)).toEqual([
      {
        id: "cred_test",
        kind: "key",
        secret: "oc_sk_test",
        server: "https://opencode.ai/console",
        active: true,
      },
    ])
    rmSync(path.dirname(file), { recursive: true, force: true })
  })

  test("keeps an expired sign-in but does not consider it usable", () => {
    const file = database({ value: credentialValue({ expires: Date.now() - 1000 }) })
    const [signIn] = readCredentials(file)
    expect(signIn?.kind).toBe("oauth")
    expect(usable(signIn!)).toBe(false)
    rmSync(path.dirname(file), { recursive: true, force: true })
  })

  test("skips rows it cannot read", () => {
    for (const value of ["{not json", JSON.stringify({ type: "api", key: "x" }), JSON.stringify({ type: "oauth" })]) {
      const file = database({ value })
      expect(readCredentials(file)).toEqual([])
      rmSync(path.dirname(file), { recursive: true, force: true })
    }
    const foreign = database({ value: credentialValue(), integration: "openai" })
    expect(readCredentials(foreign)).toEqual([])
    expect(readCredentials(path.join(dir(), "absent.db"))).toEqual([])
    rmSync(path.dirname(foreign), { recursive: true, force: true })
  })

  test("keeps an inactive sign-in so it can still be queried by id", () => {
    const file = database({ value: credentialValue(), active: 0 })
    expect(readCredentials(file)[0]?.active).toBe(false)
    rmSync(path.dirname(file), { recursive: true, force: true })
  })
})

describe("consoleHeaders", () => {
  const base = { id: "cred", server: "https://console.example", active: true }
  test("sends the workspace only for a device sign-in", () => {
    expect(consoleHeaders({ ...base, kind: "oauth", secret: "st_test", orgID: "org_test" })).toEqual({
      authorization: "Bearer st_test",
      accept: "application/json",
      "x-org-id": "org_test",
    })
    expect(consoleHeaders({ ...base, kind: "key", secret: "oc_sk_test" })).toEqual({
      authorization: "Bearer oc_sk_test",
      accept: "application/json",
    })
  })
})

describe("listPrice", () => {
  const catalog = [
    { id: "hy4-flash", providerID: "opencode-go", cost: [{ input: 1, output: 2, cache: { read: 0.5, write: 1 } }] },
  ]
  const row = { model: "hy4-flash", provider: "opencode-go", input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 }

  test("prices tokens the provider billed at zero", () => {
    expect(listPrice(row, catalog)).toBe(1)
  })

  test("returns nothing without a catalog price, so no number is invented", () => {
    expect(listPrice({ ...row, model: "unknown" }, catalog)).toBeUndefined()
    expect(listPrice({ ...row, input: 0 }, catalog)).toBeUndefined()
    expect(listPrice(row, undefined)).toBeUndefined()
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

describe("consoleClient", () => {
  const base = { id: "cred", server: "https://console.example", active: true }

  test("sends only the bearer for a key and the workspace for a device sign-in", () => {
    expect(consoleClient({ ...base, kind: "key", secret: "oc_sk_test" }).headers).toEqual({
      authorization: "Bearer oc_sk_test",
      accept: "application/json",
    })
    const oauth = consoleClient({ ...base, kind: "oauth", secret: "st_test", orgID: "org_test" })
    expect(oauth.headers["x-org-id"]).toBe("org_test")
    // The Go allowance lives on zen and expects the other org header.
    expect(oauth.goHeaders["x-opencode-org-id"]).toBe("org_test")
    expect(oauth.goHeaders["x-org-id"]).toBeUndefined()
  })
})

describe("the local session table", () => {
  const previous = { data: process.env.OPENCODE_DATA_DIR, db: process.env.OPENCODE_DB }
  const setup = (rows: ReadonlyArray<{ provider: string; model: string; input: number; cacheRead: number }>) => {
    const root = dir()
    const db = new Database(path.join(root, "opencode.db"))
    db.run(
      "create table session_v2 (id text primary key, model text, tokens_input integer, tokens_output integer, tokens_reasoning integer, tokens_cache_read integer, tokens_cache_write integer, time_updated integer)",
    )
    rows.forEach((row, index) =>
      db.run("insert into session_v2 values (?, ?, ?, ?, ?, ?, ?, ?)", [
        `ses_${index}`,
        JSON.stringify({ id: row.model, providerID: row.provider }),
        row.input,
        0,
        0,
        row.cacheRead,
        0,
        Date.now() - index * 1000,
      ]),
    )
    db.close()
    process.env.OPENCODE_DATA_DIR = root
    delete process.env.OPENCODE_DB
    return root
  }

  test("aggregates tokens per provider and model", () => {
    const root = setup([
      { provider: "opencode-go", model: "hy4-flash", input: 10, cacheRead: 100 },
      { provider: "opencode-go", model: "hy4-flash", input: 20, cacheRead: 200 },
      { provider: "opencode", model: "other", input: 5, cacheRead: 0 },
    ])
    const sessions = readLocalSessions(29)
    const rows = localSince(sessions, Date.now() - 86_400_000)
    expect(rows.find((row) => row.model === "hy4-flash")).toMatchObject({ input: 30, cacheRead: 300 })
    const providers = byProvider(rows)
    expect(providers[0]?.provider).toBe("opencode-go")
    expect(providers[0]?.tokens).toBe(330)
    expect(providers[1]?.tokens).toBe(5)
    // Shares add up to one, so the UI can scale them to the exact headline.
    expect(providerShares(rows).reduce((sum, row) => sum + row.share, 0)).toBeCloseTo(1)
    rmSync(root, { recursive: true, force: true })
  })

  test("returns nothing instead of throwing when the database is absent", () => {
    process.env.OPENCODE_DATA_DIR = path.join(dir(), "absent")
    expect(readLocalSessions(29)).toEqual([])
  })

  afterAll(() => {
    if (previous.data === undefined) delete process.env.OPENCODE_DATA_DIR
    else process.env.OPENCODE_DATA_DIR = previous.data
    if (previous.db === undefined) delete process.env.OPENCODE_DB
    else process.env.OPENCODE_DB = previous.db
  })
})

describe("localListPrice", () => {
  test("prices the local tokens at catalog rates", () => {
    const catalog = [
      { id: "hy4-flash", providerID: "opencode-go", cost: [{ input: 1, output: 0, cache: { read: 0, write: 0 } }] },
    ]
    const rows = [
      {
        provider: "opencode-go",
        model: "hy4-flash",
        requests: 1,
        input: 1_000_000,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
      },
    ]
    expect(localListPrice(rows, catalog)).toBe(1)
    // A session can carry older days; scaling to the exact headline keeps the comparison honest.
    expect(localListPrice(rows, catalog, 500_000)).toBe(0.5)
    expect(localListPrice([{ ...rows[0]!, input: 0 }], catalog)).toBeUndefined()
  })
})
