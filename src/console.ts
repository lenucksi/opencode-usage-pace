/** The Console half of the data: undocumented usage routes, their payload shapes and graceful degradation. */
import {
  count,
  meter,
  microcents,
  RANGES,
  readJson,
  type Billed,
  type ConsoleClient,
  type ConsoleUsage,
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

/** Today's totals from the documented export: works for a key and a device sign-in alike, unlike the Activity view. */
export function todayFromCsv(rows: ReadonlyArray<UsageCsvRow>) {
  if (rows.length === 0) return undefined
  const today = new Date().toISOString().slice(0, 10)
  const mine = rows.filter((row) => row.day === today)
  return {
    date: today,
    requests: mine.reduce((sum, row) => sum + row.requests, 0),
    tokens: mine.reduce((sum, row) => sum + row.input + row.output + row.cacheRead + row.cacheWrite, 0),
  }
}

/** Today's totals from the 24h summary, the fallback when the export answers nothing. */
export async function readToday(client: ConsoleClient, problems: string[]) {
  const summary = await readWithStatus(`${client.server}/api/usage/summary?range=24h`, client.headers)
  if (summary.status !== 200) {
    problems.push(`today: HTTP ${summary.status}`)
    return undefined
  }
  if (typeof summary.body !== "object" || summary.body === null) return undefined
  const value = summary.body as Record<string, unknown>
  if (value.totalRequests === undefined && value.totalInputTokens === undefined) return undefined
  const tokens =
    count(value.totalInputTokens) +
    count(value.totalOutputTokens) +
    count(value.totalCacheReadTokens) +
    count(value.totalCacheWrite5mTokens) +
    count(value.totalCacheWrite1hTokens)
  return { date: new Date().toISOString().slice(0, 10), tokens, requests: count(value.totalRequests) }
}

/** The daily series from `cost-by-day`, used only when the documented export answers nothing. */
async function readDays(client: ConsoleClient, problems: string[]) {
  const history = await readWithStatus(`${client.server}/api/usage/cost-by-day?range=30d&bucket=day`, client.headers)
  if (history.status !== 200) problems.push(`daily series: HTTP ${history.status}`)
  else if (!Array.isArray(history.body)) problems.push("daily series: format changed")
  return (Array.isArray(history.body) ? history.body : []).flatMap((item) => {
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
}

/**
 * One account's Console view. Every request carries that account's own auth, and a path it is not allowed to read is
 * either replaced by a documented one (daily series and today come from the export) or left out without a warning.
 */
export async function loadConsole(client: ConsoleClient): Promise<ConsoleUsage | undefined> {
  const [go, budgets, exportCsv] = await Promise.all([
    readUsage(client),
    readWithStatus(`${client.server}/api/policies/current-budgets`, client.headers),
    readWithStatus(`${client.server}/api/v2/usage/export?range=30d`, client.headers, "text"),
  ])
  const problems: string[] = []
  const usage = (go.body as { usage?: Record<string, unknown> } | undefined)?.usage
  const rolling = meter(usage?.rolling)
  const weekly = meter(usage?.weekly)
  const monthly = meter(usage?.monthly)
  if (go.status !== 200) problems.push(`Go allowance: HTTP ${go.status}`)
  // A 200 without the meters is a payload change, not an empty allowance: say so instead of hiding the block.
  else if (!rolling || !weekly || !monthly) problems.push("Go allowance: format changed")

  // 403 is normal for an API key and `[]` means none configured; both are "no dollar cap", not a defect to report.
  const limits =
    budgets.status === 200
      ? readBudgets(budgets.body).toSorted((a, b) => Number(b.picked) - Number(a.picked) || a.left - b.left)
      : []
  if (budgets.status === 200 && budgets.body !== null && !Array.isArray(budgets.body)) {
    problems.push("budgets: format changed")
  }

  const csvRows = typeof exportCsv.body === "string" ? parseUsageCsv(exportCsv.body) : []
  const csvDays = daysFromCsv(csvRows)
  const days = csvDays.length > 0 ? csvDays : await readDays(client, problems)
  const goToday = todayFromCsv(csvRows) ?? (await readToday(client, problems))

  if (!rolling || !weekly || !monthly) {
    if (limits.length === 0 && days.length === 0 && goToday === undefined) return undefined
    return { budgets: limits, days, problems, ...(goToday ? { goToday } : {}) }
  }
  return {
    go: { rolling, weekly, monthly },
    ...(goToday ? { goToday } : {}),
    budgets: limits,
    days,
    problems,
  }
}

/** One row of the documented `/api/v2/usage/export` CSV. */
export type UsageCsvRow = {
  readonly day: string
  readonly provider: string
  readonly model: string
  readonly requests: number
  readonly input: number
  readonly output: number
  readonly cacheRead: number
  readonly cacheWrite: number
  readonly cost: number
}

/**
 * Parse the documented usage export by header name, so a reordered or extended column cannot shift the numbers.
 * shortcut: values are split on commas, so a quoted `user_name` containing one would break its row — the columns this
 * plugin reads (day, provider, model, counters) never contain a comma.
 */
export function parseUsageCsv(text: string): UsageCsvRow[] {
  const lines = text.trim().split(/\r?\n/)
  const header = lines[0]?.split(",").map((name) => name.trim()) ?? []
  const at = new Map(header.map((name, index) => [name, index]))
  if (!["day", "provider", "model"].every((name) => at.has(name))) return []
  const cell = (cells: ReadonlyArray<string>, name: string) => {
    const index = at.get(name)
    return index === undefined ? 0 : count(cells[index])
  }
  return lines.slice(1).flatMap((line) => {
    if (line.trim() === "") return []
    const cells = line.split(",")
    const day = cells[at.get("day")!]?.slice(0, 10)
    const provider = cells[at.get("provider")!] ?? ""
    const model = cells[at.get("model")!] ?? ""
    if (!day || model === "") return []
    return [
      {
        day,
        provider,
        model,
        requests: cell(cells, "requests"),
        input: cell(cells, "input_tokens"),
        output: cell(cells, "output_tokens"),
        cacheRead: cell(cells, "cache_read_tokens"),
        cacheWrite: cell(cells, "cache_write_5m_tokens") + cell(cells, "cache_write_1h_tokens"),
        cost: cell(cells, "cost_micro_cents") / microcents,
      },
    ]
  })
}

/** Per-model rows from the documented CSV: the fallback when the undocumented models route stops answering. */
export function modelsFromCsv(rows: ReadonlyArray<UsageCsvRow>, range: Range): ModelRow[] {
  // shortcut: the CSV is day-granular, so 24h means the UTC calendar day, not a rolling window
  const today = new Date().toISOString().slice(0, 10)
  const scoped = range === "24h" ? rows.filter((row) => row.day === today) : rows
  const merged = new Map<string, ModelRow>()
  for (const row of scoped) {
    const key = `${row.provider}\u0000${row.model}`
    const current = merged.get(key)
    merged.set(key, {
      model: row.model,
      provider: row.provider,
      // The CSV does not say whether a model runs on a member subscription; the zero cost still shows as a list price.
      subscription: false,
      requests: (current?.requests ?? 0) + row.requests,
      input: (current?.input ?? 0) + row.input,
      output: (current?.output ?? 0) + row.output,
      cacheRead: (current?.cacheRead ?? 0) + row.cacheRead,
      cacheWrite: (current?.cacheWrite ?? 0) + row.cacheWrite,
      cost: (current?.cost ?? 0) + row.cost,
    })
  }
  return [...merged.values()].toSorted((a, b) => b.cost - a.cost)
}

/** The daily series from the documented CSV, oldest first. */
export function daysFromCsv(rows: ReadonlyArray<UsageCsvRow>) {
  const merged = new Map<string, { date: string; cost: number; tokens: number }>()
  for (const row of rows) {
    const current = merged.get(row.day)
    merged.set(row.day, {
      date: row.day,
      cost: (current?.cost ?? 0) + row.cost,
      tokens: (current?.tokens ?? 0) + row.input + row.output + row.cacheRead + row.cacheWrite,
    })
  }
  return [...merged.values()].toSorted((a, b) => a.date.localeCompare(b.date))
}

/**
 * The documented Go allowance path, with the legacy one as fallback. The host itself still calls `/zen`, so both are
 * live; preferring the documented path means the plugin survives the legacy alias being removed.
 */
async function readUsage(client: ConsoleClient) {
  const documented = await readWithStatus(`${client.origin}/inference/go/v1/usage`, client.goHeaders)
  if (documented.status === 200) return documented
  return readWithStatus(`${client.origin}/zen/go/v1/usage`, client.goHeaders)
}

/** One request with its status, so a refusal becomes a visible note instead of a silent zero. */
async function readWithStatus(url: string, headers: Record<string, string>, as: "json" | "text" = "json") {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(8_000) })
  if (!response.ok) return { status: response.status, body: undefined }
  const body = as === "text" ? await response.text() : ((await response.json()) as unknown)
  return { status: response.status, body }
}

/** Billed totals per range, kept apart from the local catalog estimate. */
export async function loadBilled(client: ConsoleClient): Promise<Record<Range, Billed> | undefined> {
  const [day, week, month] = await Promise.all(
    RANGES.map((range) => readJson(`${client.server}/api/usage/summary?range=${range}`, client.headers)),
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

export async function loadModels(range: Range, client: ConsoleClient): Promise<ReadonlyArray<ModelRow>> {
  const page = async (index: number) => {
    const body = await readJson(
      `${client.server}/api/usage/models?range=${range}&pageSize=100&page=${index}`,
      client.headers,
    )
    return readModelsPage(body)
  }
  // The web UI pages at ten rows; asking for a hundred usually fits, and following pageCount covers the rest.
  const first = await page(1)
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, Math.min(first.pages, 10) - 1) }, (_, index) => page(index + 2)),
  )
  const rows = [...first.rows, ...rest.flatMap((entry) => entry.rows)]
  if (rows.length > 0) return rows.toSorted((a, b) => b.cost - a.cost)
  // Documented fallback: the CSV carries the same counters per model and works for both auth forms.
  return modelsFromCsv(parseUsageCsv((await loadUsageExport(range, client)) ?? ""), range)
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

export async function loadRequestLogs(client: ConsoleClient): Promise<ReadonlyArray<RequestRow>> {
  const body = await readJson(`${client.server}/api/request-logs?limit=20`, client.headers)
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

export async function loadCostByProject(range: Range, client: ConsoleClient): Promise<ReadonlyArray<ProjectRow>> {
  const body = await readJson(`${client.server}/api/usage/cost-by-project?range=${range}`, client.headers)
  return readCostByProject(body)
}

/** The documented CSV export. It has no 24h rollup, so that range uses 7d. */
export async function loadUsageExport(range: Range, client: ConsoleClient): Promise<string | undefined> {
  const exportRange = range === "24h" ? "7d" : range
  const response = await fetch(`${client.server}/api/v2/usage/export?range=${exportRange}`, {
    headers: client.headers,
    signal: AbortSignal.timeout(8_000),
  })
  return response.ok ? await response.text() : undefined
}
