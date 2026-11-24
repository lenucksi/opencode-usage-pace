/** The Console half of the data: undocumented usage routes, their payload shapes and graceful degradation. */
import {
  consoleHeaders,
  count,
  credential,
  meter,
  microcents,
  RANGES,
  readJson,
  type Billed,
  type ConsoleUsage,
  type Credential,
  type ModelRow,
  type ProjectRow,
  type Range,
  type RequestRow,
} from "./data"

export function billed(summary: unknown): Billed | undefined {
  if (typeof summary !== "object" || summary === null) return undefined
  const value = summary as Record<string, unknown>
  const input = count(value.totalInputTokens)
  const output = count(value.totalOutputTokens)
  const cacheRead = count(value.totalCacheReadTokens)
  const cacheWrite = count(value.totalCacheWrite5mTokens) + count(value.totalCacheWrite1hTokens)
  const previous = (value.comparison as { previous?: { totalTokens?: unknown } } | undefined)?.previous
  const services = (Array.isArray(value.services) ? value.services : []).flatMap((item) => {
    if (typeof item !== "object" || item === null) return []
    const service = item as { service?: unknown; totalRequests?: unknown; totalCostMicroCents?: unknown }
    return typeof service.service === "string"
      ? [
          {
            service: service.service,
            requests: count(service.totalRequests),
            cost: count(service.totalCostMicroCents) / microcents,
          },
        ]
      : []
  })
  return {
    cost: count(value.totalCostMicroCents) / microcents,
    input,
    output,
    cacheRead,
    cacheWrite,
    tokens: input + output + cacheRead + cacheWrite,
    requests: count(value.totalRequests),
    previousTokens: previous?.totalTokens === undefined ? undefined : count(previous.totalTokens),
    services,
  }
}

/** Budgets as `GET /api/policies/current-budgets` describes them, skipping anything this plugin cannot read. */
export function readBudgets(value: unknown): ConsoleUsage["budgets"] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (typeof item !== "object" || item === null) return []
    const budget = item as {
      ruleID?: unknown
      scope?: unknown
      per?: unknown
      picked?: unknown
      limitDollars?: unknown
      spentDollars?: unknown
      resetsAt?: unknown
    }
    if (typeof budget.limitDollars !== "number" || typeof budget.spentDollars !== "number") return []
    const resetsAt = typeof budget.resetsAt === "string" ? Date.parse(budget.resetsAt) : Number.NaN
    if (Number.isNaN(resetsAt)) return []
    return [
      {
        left: budget.limitDollars - budget.spentDollars,
        limit: budget.limitDollars,
        resetsAt,
        id: typeof budget.ruleID === "string" ? budget.ruleID : undefined,
        scope: typeof budget.scope === "string" ? budget.scope : undefined,
        per: typeof budget.per === "string" ? budget.per : undefined,
        picked: budget.picked === true,
      },
    ]
  })
}

/** Today from the Activity view, which is the only Go view that carries a token total. */
export function readGoToday(value: unknown) {
  if (typeof value !== "object" || value === null) return undefined
  const daily = (value as { daily?: unknown }).daily
  if (!Array.isArray(daily)) return undefined
  const today = new Date().toISOString().slice(0, 10)
  for (const item of daily.toReversed()) {
    if (typeof item !== "object" || item === null) continue
    const day = item as { date?: unknown; totalTokens?: unknown; totalRequests?: unknown }
    if (day.date !== today) continue
    return { date: today, tokens: count(day.totalTokens), requests: count(day.totalRequests) }
  }
  return undefined
}

const goHeaders = (signIn: Credential) => ({
  authorization: `Bearer ${signIn.access}`,
  accept: "application/json",
  "x-opencode-org-id": signIn.orgID,
})

export async function loadConsole(): Promise<ConsoleUsage | undefined> {
  const signIn = credential()
  if (!signIn) return undefined
  const authorization = consoleHeaders(signIn)
  const [go, budgets, history, activity] = await Promise.all([
    readJson(`${new URL(signIn.server).origin}/zen/go/v1/usage`, goHeaders(signIn)),
    readJson(`${signIn.server}/api/policies/current-budgets`, authorization),
    readJson(`${signIn.server}/api/usage/cost-by-day?range=30d&bucket=day`, authorization),
    readJson(`${signIn.server}/api/activity/go`, authorization),
  ])
  const usage = (go as { usage?: Record<string, unknown> } | undefined)?.usage
  const rolling = meter(usage?.rolling)
  const weekly = meter(usage?.weekly)
  const monthly = meter(usage?.monthly)
  const goToday = readGoToday(activity)
  // The Console marks the budget that actually covers the caller; it must outrank unrelated rules on the same left.
  const limits = readBudgets(budgets).toSorted((a, b) => Number(b.picked) - Number(a.picked) || a.left - b.left)
  const days = (Array.isArray(history) ? history : []).flatMap((item) => {
    if (typeof item !== "object" || item === null) return []
    const day = item as { date?: unknown; totalCostMicroCents?: unknown; totalTokens?: unknown }
    if (typeof day.date !== "string") return []
    return [
      {
        date: day.date.slice(0, 10),
        cost: count(day.totalCostMicroCents) / microcents,
        ...(day.totalTokens === undefined ? {} : { tokens: count(day.totalTokens) }),
      },
    ]
  })
  if (!rolling || !weekly || !monthly) {
    if (limits.length === 0 && days.length === 0 && goToday === undefined) return undefined
    return { budgets: limits, days, ...(goToday ? { goToday } : {}) }
  }
  return {
    go: { rolling, weekly, monthly },
    ...(goToday ? { goToday } : {}),
    budgets: limits,
    days,
  }
}

/** Billed totals per range, kept apart from the local catalog estimate. */
export async function loadBilled(): Promise<Record<Range, Billed> | undefined> {
  const signIn = credential()
  if (!signIn) return undefined
  const authorization = consoleHeaders(signIn)
  const [day, week, month] = await Promise.all(
    RANGES.map((range) => readJson(`${signIn.server}/api/usage/summary?range=${range}`, authorization)),
  )
  const entries = [day, week, month].map(billed)
  if (entries.some((entry) => entry === undefined)) return undefined
  return { "24h": entries[0]!, "7d": entries[1]!, "30d": entries[2]! }
}

/** One page of `GET /api/usage/models`, plus how many pages the Console says exist. */
export function readModelsPage(body: unknown): { rows: ReadonlyArray<ModelRow>; pages: number } {
  const items = (body as { items?: unknown } | undefined)?.items
  const pages = Number((body as { pageInfo?: { pageCount?: unknown } } | undefined)?.pageInfo?.pageCount ?? 1)
  const rows = (Array.isArray(items) ? items : []).flatMap((item) => {
    if (typeof item !== "object" || item === null) return []
    const row = item as Record<string, unknown>
    if (typeof row.model !== "string") return []
    return [
      {
        model: row.model,
        provider: typeof row.provider === "string" ? row.provider : "",
        subscription: row.subscription === true,
        requests: count(row.totalRequests),
        input: count(row.totalInputTokens),
        output: count(row.totalOutputTokens),
        cacheRead: count(row.totalCacheReadTokens),
        cacheWrite: count(row.totalCacheWrite5mTokens) + count(row.totalCacheWrite1hTokens),
        cost: count(row.totalCostMicroCents) / microcents,
      },
    ]
  })
  return { rows, pages: Number.isFinite(pages) && pages > 0 ? pages : 1 }
}

export async function loadModels(range: Range): Promise<ReadonlyArray<ModelRow>> {
  const signIn = credential()
  if (!signIn) return []
  const page = async (index: number) => {
    const body = await readJson(
      `${signIn.server}/api/usage/models?range=${range}&pageSize=100&page=${index}`,
      consoleHeaders(signIn),
    )
    return readModelsPage(body)
  }
  // The web UI pages at ten rows; asking for a hundred usually fits, and following pageCount covers the rest.
  const first = await page(1)
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, Math.min(first.pages, 10) - 1) }, (_, index) => page(index + 2)),
  )
  return [...first.rows, ...rest.flatMap((entry) => entry.rows)].toSorted((a, b) => b.cost - a.cost)
}

/** The newest requests, with just the columns the page shows. */
export function readRequestLogs(value: unknown): ReadonlyArray<RequestRow> {
  const items = (value as { items?: unknown } | undefined)?.items
  return (Array.isArray(items) ? items : []).flatMap((item) => {
    if (typeof item !== "object" || item === null) return []
    const row = item as {
      model?: unknown
      outcome?: unknown
      durationMs?: unknown
      timeToFirstTokenMs?: unknown
      inputTokens?: unknown
      cacheReadTokens?: unknown
    }
    if (typeof row.model !== "string") return []
    return [
      {
        model: row.model,
        outcome: typeof row.outcome === "string" ? row.outcome : "unknown",
        durationMs: count(row.durationMs),
        ...(typeof row.timeToFirstTokenMs === "number" ? { firstTokenMs: row.timeToFirstTokenMs } : {}),
        input: count(row.inputTokens),
        cacheRead: count(row.cacheReadTokens),
      },
    ]
  })
}

export async function loadRequestLogs(): Promise<ReadonlyArray<RequestRow>> {
  const signIn = credential()
  if (!signIn) return []
  const body = await readJson(`${signIn.server}/api/request-logs?limit=20`, consoleHeaders(signIn))
  return readRequestLogs(body)
}

/** Per-project spend; some workspaces answer 404 because the view is not enabled for them. */
export function readCostByProject(value: unknown): ReadonlyArray<ProjectRow> {
  const rows = (value as { rows?: unknown } | undefined)?.rows
  return (Array.isArray(rows) ? rows : []).flatMap((item) => {
    if (typeof item !== "object" || item === null) return []
    const row = item as { project?: { name?: unknown }; totalTokens?: unknown; totalCostMicroCents?: unknown }
    if (typeof row.project?.name !== "string") return []
    return [
      { name: row.project.name, tokens: count(row.totalTokens), cost: count(row.totalCostMicroCents) / microcents },
    ]
  })
}

export async function loadCostByProject(range: Range): Promise<ReadonlyArray<ProjectRow>> {
  const signIn = credential()
  if (!signIn) return []
  const body = await readJson(`${signIn.server}/api/usage/cost-by-project?range=${range}`, consoleHeaders(signIn))
  return readCostByProject(body)
}

/** The Console's CSV export, for a future export action. It has no 24h rollup, so that range uses 7d. */
export async function loadUsageExport(range: Range): Promise<string | undefined> {
  const signIn = credential()
  if (!signIn) return undefined
  const exportRange = range === "24h" ? "7d" : range
  const response = await fetch(`${signIn.server}/api/v2/usage/export?range=${exportRange}`, {
    headers: consoleHeaders(signIn),
    signal: AbortSignal.timeout(8_000),
  })
  return response.ok ? await response.text() : undefined
}
