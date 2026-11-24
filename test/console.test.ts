import { Database } from "bun:sqlite"
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import {
  loadBilled,
  loadConsole,
  loadCostByProject,
  loadModels,
  loadRequestLogs,
  loadUsageExport,
} from "../src/console"

const originalFetch = globalThis.fetch
const previous = { data: process.env.OPENCODE_DATA_DIR, db: process.env.OPENCODE_DB }
let root: string

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "usage-pace-console-"))
  process.env.OPENCODE_DATA_DIR = root
  delete process.env.OPENCODE_DB
  const db = new Database(path.join(root, "opencode.db"))
  db.run("create table credential (id text primary key, integration_id text, label text, value text, active integer)")
  db.run("insert into credential values (?, ?, ?, ?, ?)", [
    "cred",
    "opencode",
    "default",
    JSON.stringify({
      type: "oauth",
      access: "test-access",
      expires: Date.now() + 3_600_000,
      metadata: { server: "https://console.example", orgID: "org_test" },
    }),
    1,
  ])
  db.close()
})

afterEach(() => {
  globalThis.fetch = originalFetch
  if (previous.data === undefined) delete process.env.OPENCODE_DATA_DIR
  else process.env.OPENCODE_DATA_DIR = previous.data
  if (previous.db !== undefined) process.env.OPENCODE_DB = previous.db
  rmSync(root, { recursive: true, force: true })
})

/** Answer by pathname fragment; the unused ones return 404 so a wrong URL is visible in a failing assertion. */
const respond = (routes: ReadonlyArray<[string, unknown | string]>) => {
  const urls: string[] = []
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    urls.push(url)
    const route = routes.find(([fragment]) => url.includes(fragment))
    if (!route) return new Response(null, { status: 404 })
    return new Response(typeof route[1] === "string" ? route[1] : JSON.stringify(route[1]), {
      status: 200,
      headers: { "content-type": "application/json" },
    })
  }) as typeof fetch
  return urls
}

const at = new Date(Date.now() + 86_400_000).toISOString()
const today = new Date().toISOString().slice(0, 10)
const meter = { status: "ok", percent: 7, resetsAt: at }
const baseRoutes: Array<[string, unknown | string]> = [
  ["/zen/go/v1/usage", { usage: { rolling: meter, weekly: meter, monthly: meter } }],
  [
    "/api/policies/current-budgets",
    [
      { ruleID: "other", limitDollars: 10, spentDollars: 1, resetsAt: at, scope: "team", per: "week" },
      { ruleID: "mine", limitDollars: 20, spentDollars: 19, resetsAt: at, scope: "member", per: "month", picked: true },
    ],
  ],
  ["/api/usage/cost-by-day", [{ date: `${today}T00:00:00Z`, totalCostMicroCents: "100000000", totalTokens: "5" }]],
  [
    "/api/activity/go",
    {
      daily: [
        { date: "2020-01-01", totalTokens: "1" },
        { date: today, totalTokens: "99", totalRequests: "7" },
      ],
    },
  ],
]

describe("loadConsole", () => {
  test("joins the Go meters, today's tokens, the daily series and the picked budget", async () => {
    const urls = respond(baseRoutes)
    const value = await loadConsole()
    expect(value?.go?.rolling.percent).toBe(7)
    expect(value?.goToday).toEqual({ date: today, tokens: 99, requests: 7 })
    expect(value?.days).toEqual([{ date: today, cost: 1, tokens: 5 }])
    expect(value?.budgets[0]?.id).toBe("mine")
    expect(value?.budgets[0]?.scope).toBe("member")
    expect(value?.budgets[1]?.id).toBe("other")
    expect(urls.some((url) => url.includes("/api/activity/go"))).toBe(true)
  })

  test("still returns a block when only the Go activity answers", async () => {
    respond([
      ["/zen/go/v1/usage", {}],
      ["/api/policies/current-budgets", null],
      ["/api/usage/cost-by-day", null],
      ["/api/activity/go", { daily: [{ date: today, totalTokens: "3", totalRequests: "1" }] }],
    ])
    const value = await loadConsole()
    expect(value?.go).toBeUndefined()
    expect(value?.goToday?.tokens).toBe(3)
  })

  test("returns nothing when no Console view carries data", async () => {
    respond([])
    expect(await loadConsole()).toBeUndefined()
  })
})

describe("loadBilled", () => {
  test("reads all three ranges", async () => {
    const urls = respond([
      ["/api/usage/summary?range=24h", { totalInputTokens: "1", totalCostMicroCents: "100000000" }],
      ["/api/usage/summary?range=7d", { totalInputTokens: "2", totalCostMicroCents: "200000000" }],
      ["/api/usage/summary?range=30d", { totalInputTokens: "3", totalCostMicroCents: "300000000" }],
    ])
    const value = await loadBilled()
    expect(value?.["24h"].tokens).toBe(1)
    expect(value?.["7d"].cost).toBe(2)
    expect(value?.["30d"].cost).toBe(3)
    expect(urls).toHaveLength(3)
  })

  test("hides the block when one range is missing", async () => {
    respond([["/api/usage/summary?range=24h", { totalInputTokens: "1" }]])
    expect(await loadBilled()).toBeUndefined()
  })
})

describe("loadModels", () => {
  test("follows the reported page count and sorts by cost", async () => {
    respond([
      [
        "/api/usage/models?range=24h&pageSize=100&page=1",
        { items: [{ model: "cheap", totalCostMicroCents: "1" }], pageInfo: { pageCount: 2 } },
      ],
      [
        "/api/usage/models?range=24h&pageSize=100&page=2",
        { items: [{ model: "dear", totalCostMicroCents: "2", subscription: true }] },
      ],
    ])
    const rows = await loadModels("24h")
    expect(rows.map((row) => row.model)).toEqual(["dear", "cheap"])
    expect(rows[0]?.subscription).toBe(true)
  })
})

describe("the remaining Console readers", () => {
  test("reads request logs, project totals and the CSV export", async () => {
    const urls = respond([
      ["/api/request-logs", { items: [{ model: "hy4", outcome: "succeeded", durationMs: 10 }] }],
      [
        "/api/usage/cost-by-project",
        { rows: [{ project: { name: "app" }, totalTokens: "8", totalCostMicroCents: "1" }] },
      ],
      ["/api/v2/usage/export", "day,model\n2026-11-24,hy4\n"],
    ])
    expect((await loadRequestLogs())[0]?.model).toBe("hy4")
    expect((await loadCostByProject("24h"))[0]?.tokens).toBe(8)
    expect(await loadUsageExport("24h")).toContain("hy4")
    expect(urls.at(-1)).toContain("range=7d")
  })
})
