import { Database } from "bun:sqlite"
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import {
  daysFromCsv,
  loadBilled,
  loadConsole,
  loadCostByProject,
  loadModels,
  loadRequestLogs,
  loadUsageExport,
  modelsFromCsv,
  parseUsageCsv,
} from "../src/console"
import { consoleClient, credentials, type Credential } from "../src/data"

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

/** The credential the fixture database holds, wrapped in the client every loader now requires. */
const client = (overrides: Partial<Credential> = {}) =>
  consoleClient({
    ...credentials()[0]!,
    ...overrides,
  })

/** Answer by pathname fragment; the unused ones return 404 so a wrong URL is visible in a failing assertion. */
const respond = (routes: ReadonlyArray<[string, unknown | string | number]>) => {
  const urls: string[] = []
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    urls.push(url)
    const route = routes.find(([fragment]) => url.includes(fragment))
    if (!route) return new Response(null, { status: 404 })
    if (typeof route[1] === "number") return new Response(null, { status: route[1] })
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
const header =
  "day,user_type,user_id,user_name,provider,model,requests,input_tokens,output_tokens,cache_read_tokens,cache_write_5m_tokens,cache_write_1h_tokens,cost_micro_cents,cost_usd"
const csvToday = [header, `${today},member,u,n,opencode-go,hy4-flash,7,10,20,30,40,50,100000000,1`].join("\n")
const baseRoutes: Array<[string, unknown | string | number]> = [
  ["/zen/go/v1/usage", { usage: { rolling: meter, weekly: meter, monthly: meter } }],
  [
    "/api/policies/current-budgets",
    [
      { ruleID: "other", limitDollars: 10, spentDollars: 1, resetsAt: at, scope: "team", per: "week" },
      { ruleID: "mine", limitDollars: 20, spentDollars: 19, resetsAt: at, scope: "member", per: "month", picked: true },
    ],
  ],
  ["/api/v2/usage/export", csvToday],
]

describe("loadConsole", () => {
  test("joins the Go meters, today, the daily series and the picked budget", async () => {
    const urls = respond(baseRoutes)
    const value = await loadConsole(client())
    expect(value?.go?.rolling.percent).toBe(7)
    expect(value?.goToday).toEqual({ date: today, tokens: 150, requests: 7 })
    expect(value?.days).toEqual([{ date: today, cost: 1, tokens: 150 }])
    expect(value?.budgets[0]?.id).toBe("mine")
    expect(value?.budgets[1]?.id).toBe("other")
    expect(value?.problems).toEqual([])
    expect(urls.some((url) => url.includes("/api/activity"))).toBe(false)
  })

  test("does not report a 403 on budgets, because a key simply has no dollar policy", async () => {
    const urls = respond([
      ["/zen/go/v1/usage", { usage: { rolling: meter, weekly: meter, monthly: meter } }],
      ["/api/policies/current-budgets", 403],
      ["/api/v2/usage/export", csvToday],
    ])
    const value = await loadConsole(client({ id: "key", kind: "key", secret: "oc_sk_test", orgID: undefined }))
    expect(value?.go?.rolling.percent).toBe(7)
    expect(value?.budgets).toEqual([])
    expect(value?.problems).toEqual([])
    expect(urls.some((url) => url.includes("/api/policies/current-budgets"))).toBe(true)
  })

  test("falls back to the web daily series and the 24h summary when the export is missing", async () => {
    respond([
      ["/zen/go/v1/usage", { usage: { rolling: meter, weekly: meter, monthly: meter } }],
      ["/api/policies/current-budgets", []],
      ["/api/usage/cost-by-day", [{ date: `${today}T00:00:00Z`, totalCostMicroCents: "100000000", totalTokens: "5" }]],
      ["/api/usage/summary?range=24h", { totalRequests: "3", totalInputTokens: "9" }],
    ])
    const value = await loadConsole(client())
    expect(value?.days).toEqual([{ date: today, cost: 1, tokens: 5 }])
    expect(value?.goToday).toEqual({ date: today, tokens: 9, requests: 3 })
    expect(value?.problems).toEqual([])
  })

  test("returns nothing when no Console view carries data", async () => {
    respond([])
    expect(await loadConsole(client())).toBeUndefined()
  })

  test("falls back to the legacy usage path when the documented one fails", async () => {
    const urls = respond([
      ["/inference/go/v1/usage", 500],
      ["/zen/go/v1/usage", { usage: { rolling: meter, weekly: meter, monthly: meter } }],
      ["/api/policies/current-budgets", 403],
      ["/api/v2/usage/export", csvToday],
    ])
    const value = await loadConsole(client())
    expect(value?.go?.rolling.percent).toBe(7)
    expect(value?.problems).toEqual([])
    expect(urls.some((url) => url.includes("/inference/go/v1/usage"))).toBe(true)
    expect(urls.some((url) => url.includes("/zen/go/v1/usage"))).toBe(true)
  })

  test("names the gap when both usage paths fail", async () => {
    respond([
      ["/inference/go/v1/usage", 500],
      ["/zen/go/v1/usage", 503],
      ["/api/policies/current-budgets", 403],
      ["/api/v2/usage/export", csvToday],
    ])
    const value = await loadConsole(client())
    expect(value?.go).toBeUndefined()
    expect(value?.problems).toContain("Go allowance: HTTP 503")
  })

  test("calls a 200 without the meters a format change", async () => {
    respond([
      ["/zen/go/v1/usage", { usage: { rolling: meter } }],
      ["/api/policies/current-budgets", []],
      ["/api/v2/usage/export", csvToday],
    ])
    const value = await loadConsole(client())
    expect(value?.go).toBeUndefined()
    expect(value?.problems).toContain("Go allowance: format changed")
  })

  test("calls a budget payload of the wrong shape a format change", async () => {
    respond([
      ["/zen/go/v1/usage", { usage: { rolling: meter, weekly: meter, monthly: meter } }],
      ["/api/policies/current-budgets", { rules: [] }],
      ["/api/v2/usage/export", csvToday],
    ])
    const value = await loadConsole(client())
    expect(value?.problems).toContain("budgets: format changed")
  })
})

describe("loadBilled", () => {
  test("reads all three ranges", async () => {
    const urls = respond([
      ["/api/usage/summary?range=24h", { totalInputTokens: "1", totalCostMicroCents: "100000000" }],
      ["/api/usage/summary?range=7d", { totalInputTokens: "2", totalCostMicroCents: "200000000" }],
      ["/api/usage/summary?range=30d", { totalInputTokens: "3", totalCostMicroCents: "300000000" }],
    ])
    const value = await loadBilled(client())
    expect(value?.["24h"].tokens).toBe(1)
    expect(value?.["7d"].cost).toBe(2)
    expect(value?.["30d"].cost).toBe(3)
    expect(urls).toHaveLength(3)
  })

  test("hides the block when one range is missing", async () => {
    respond([["/api/usage/summary?range=24h", { totalInputTokens: "1" }]])
    expect(await loadBilled(client())).toBeUndefined()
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
    const rows = await loadModels("24h", client())
    expect(rows.map((row) => row.model)).toEqual(["dear", "cheap"])
    expect(rows[0]?.subscription).toBe(true)
  })
})

describe("the documented CSV export", () => {
  test("maps columns by header name and keeps a row without optional columns", () => {
    const rows = parseUsageCsv(
      [
        header,
        "2026-12-01,service_account,usr_1,Legacy: j@example.test,opencode-go,hy4-flash,2,10,20,30,40,50,100000000,1.00",
        "",
        "2026-11-30,member,usr_2,j@example.test,opencode,hy4,1,1,0,0,0,0,0,0.00",
      ].join("\n"),
    )
    expect(rows).toHaveLength(2)
    expect(rows[0]).toEqual({
      day: "2026-12-01",
      provider: "opencode-go",
      model: "hy4-flash",
      requests: 2,
      input: 10,
      output: 20,
      cacheRead: 30,
      cacheWrite: 90,
      cost: 1,
    })
    expect(rows[1]?.cost).toBe(0)
  })

  test("refuses a payload whose header lost the columns it reads", () => {
    expect(parseUsageCsv("day,provider\n2026-12-01,opencode-go\n")).toEqual([])
    expect(parseUsageCsv("")).toEqual([])
  })

  test("aggregates per model and scopes 24h to today", () => {
    const rows = parseUsageCsv(
      [
        header,
        `${today},member,u,n,opencode-go,hy4-flash,1,10,0,0,0,0,100000000,1`,
        `${today},member,u,n,opencode-go,hy4-flash,2,20,0,0,0,0,200000000,2`,
        "2020-01-01,member,u,n,opencode-go,hy4-flash,4,40,0,0,0,0,400000000,4",
        `${today},member,u,n,opencode,other,1,5,0,0,0,0,0,0`,
      ].join("\n"),
    )
    const day = modelsFromCsv(rows, "24h")
    expect(day.map((row) => row.model)).toEqual(["hy4-flash", "other"])
    expect(day[0]?.requests).toBe(3)
    expect(day[0]?.cost).toBe(3)
    expect(day[1]?.cost).toBe(0)
    const month = modelsFromCsv(rows, "30d")
    expect(month.find((row) => row.model === "hy4-flash")?.requests).toBe(7)
    expect(daysFromCsv(rows).map((entry) => entry.date)).toEqual(["2020-01-01", today])
  })

  test("feeds the model table when the web route stops answering", async () => {
    const urls = respond([["/api/v2/usage/export", csvToday]])
    const models = await loadModels("30d", client())
    expect(models[0]?.model).toBe("hy4-flash")
    expect(models[0]?.cost).toBe(1)
    expect(urls.filter((url) => url.includes("/api/v2/usage/export")).length).toBe(1)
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
    expect((await loadRequestLogs(client()))[0]?.model).toBe("hy4")
    expect((await loadCostByProject("24h", client()))[0]?.tokens).toBe(8)
    expect(await loadUsageExport("24h", client())).toContain("hy4")
    expect(urls.at(-1)).toContain("range=7d")
  })
})
