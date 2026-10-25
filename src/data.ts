/** Everything that reads OpenCode data: local session stats, and the Console endpoints behind the billed view. */
import { Database } from "bun:sqlite"
import { readdirSync, statSync } from "node:fs"
import os from "node:os"
import path from "node:path"

export const RANGES = ["24h", "7d", "30d"] as const

export type Range = (typeof RANGES)[number]

export const WINDOWS = ["rolling", "weekly", "monthly"] as const

export type Window = (typeof WINDOWS)[number]

export type Bucket = {
  readonly tokens: number
  readonly cost: number
}

export type Day = {
  readonly date: string
  readonly weight: number
}

export type LocalUsage = {
  readonly today: Bucket
  readonly week: Bucket
  readonly month: Bucket
  readonly cache: { readonly read: number; readonly write: number }
  readonly days: readonly Day[]
}

export type Meter = {
  readonly percent: number
  readonly limited: boolean
  readonly resetsAt: number
}

export type Billed = {
  readonly cost: number
  readonly tokens: number
  readonly input: number
  readonly output: number
  readonly cacheRead: number
  readonly cacheWrite: number
  readonly requests: number
}

export type ConsoleUsage = {
  readonly go?: { readonly rolling: Meter; readonly weekly: Meter; readonly monthly: Meter }
  readonly budgets: ReadonlyArray<{ readonly left: number; readonly limit: number; readonly resetsAt: number }>
  /** Calendar-day billed cost, oldest first. */
  readonly days: ReadonlyArray<{ readonly date: string; readonly cost: number }>
}

export type Credential = {
  readonly access: string
  readonly orgID: string
  readonly server: string
}

export type ModelRow = {
  readonly model: string
  readonly provider: string
  readonly requests: number
  readonly input: number
  readonly output: number
  readonly cacheRead: number
  readonly cacheWrite: number
  readonly cost: number
}

export type TokenCounts = { input: number; output: number; reasoning: number; cache: { read: number; write: number } }

/** How many days the sparklines show. */
export const SPARK_DAYS = 14

/** Console money arrives in microcents: 100,000,000 of them per dollar. */
export const microcents = 100_000_000

export function count(value: unknown) {
  const parsed = typeof value === "string" ? Number(value) : typeof value === "number" ? value : Number.NaN
  return Number.isFinite(parsed) ? parsed : 0
}

/** Tokens the model actually read and wrote; cache traffic lives in its own row, since it dwarfs the rest. */
export function fresh(usage: TokenCounts) {
  return usage.input + usage.output + usage.reasoning
}

export function total(usage: TokenCounts) {
  return fresh(usage) + usage.cache.read + usage.cache.write
}

/** Cache reads as a share of everything sent to the model, which is the number that explains the bill. */
export function cacheShare(input: number, read: number, write: number) {
  const all = input + read + write
  return all === 0 ? 0 : (read / all) * 100
}

export function bucket(stats: { tokens: TokenCounts; cost: number }): Bucket {
  return { tokens: fresh(stats.tokens), cost: stats.cost }
}

/** Local midnight `days` ago, so each range is whole local days rather than 24-hour slices. */
export function midnight(days: number) {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - days)
}

/** The slice of the OpenCode client the local block needs, so this module does not depend on the host's types. */
export type StatsClient = {
  readonly session: {
    readonly stats: (input: {
      readonly from: number
      readonly to: number
      readonly timezone: string
      readonly tools: "none"
    }) => Promise<StatsInfo>
  }
}

export type StatsInfo = {
  readonly tokens: TokenCounts
  readonly cost: number
  readonly activity: ReadonlyArray<{ readonly date: string; readonly steps: number; readonly tokens?: TokenCounts }>
}

export async function loadLocal(client: StatsClient): Promise<LocalUsage> {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  const range = (days: number) =>
    client.session.stats({ from: midnight(days).getTime(), to: Date.now(), timezone, tools: "none" })
  const [today, week, month] = await Promise.all([range(0), range(6), range(29)])
  const cache = month.tokens.cache
  return {
    today: bucket(today),
    week: bucket(week),
    month: bucket(month),
    cache: { read: cache.read, write: cache.write },
    days: month.activity.slice(-SPARK_DAYS).map((day) => ({
      date: day.date,
      // Servers before the per-day tokens field only know steps, which still shows the shape of the activity.
      weight: day.tokens === undefined ? day.steps : total(day.tokens),
    })),
  }
}

/** The data directory whose credential file signs this machine in to OpenCode Console. */
export function dataDirectory() {
  if (process.env.OPENCODE_DATA_DIR) return process.env.OPENCODE_DATA_DIR
  const base = process.env.XDG_DATA_HOME ?? path.join(os.homedir(), ".local", "share")
  return path.join(base, "opencode")
}

/**
 * The workspace sign-in, newest database first so a development channel database wins over the release one only when it
 * was written last. An API key cannot stand in: Console budgets and the Go allowance are answered per workspace.
 */
export function credential(): Credential | undefined {
  const explicit = process.env.OPENCODE_DB
  const directory = dataDirectory()
  const files = (() => {
    if (explicit?.startsWith("/")) return [explicit]
    try {
      return readdirSync(directory)
        .filter((name) => name.endsWith(".db"))
        .map((name) => path.join(directory, name))
        .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
    } catch {
      return []
    }
  })()
  return files.map(readCredential).find((value) => value !== undefined)
}

export function readCredential(file: string) {
  const read = () => {
    const db = new Database(file, { readonly: true })
    try {
      const row = db
        .query("select value from credential where integration_id = 'opencode' and active = 1 limit 1")
        .get() as { value: string } | null
      if (!row) return undefined
      return JSON.parse(row.value) as {
        type?: string
        access?: string
        expires?: number
        metadata?: { server?: string; orgID?: string }
      }
    } finally {
      db.close()
    }
  }
  const parsed = (() => {
    try {
      return read()
    } catch {
      // A database the running server holds a write lock on, or one from another release: try the next candidate.
      return undefined
    }
  })()
  if (!parsed) return undefined
  if (parsed.type !== "oauth" || !parsed.access || !parsed.metadata?.orgID) return undefined
  if (typeof parsed.expires === "number" && parsed.expires < Date.now()) return undefined
  return {
    access: parsed.access,
    orgID: parsed.metadata.orgID,
    // aislop-ignore-next-line ai-slop/hardcoded-url -- the hosted Console is the documented default, not a hidden env
    server: parsed.metadata.server ?? "https://opencode.ai/console",
  }
}

export function meter(value: unknown): Meter | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const candidate = value as { percent?: unknown; status?: unknown; resetsAt?: unknown }
  if (typeof candidate.percent !== "number") return undefined
  const resetsAt = typeof candidate.resetsAt === "string" ? Date.parse(candidate.resetsAt) : Number.NaN
  if (Number.isNaN(resetsAt)) return undefined
  return { percent: candidate.percent, limited: candidate.status === "rate-limited", resetsAt }
}

export async function readJson(url: string, headers: Record<string, string>) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(8_000) })
  if (!response.ok) return undefined
  return (await response.json()) as unknown
}

export function consoleHeaders(signIn: Credential) {
  return { authorization: `Bearer ${signIn.access}`, accept: "application/json", "x-org-id": signIn.orgID }
}

export function billed(summary: unknown): Billed | undefined {
  if (typeof summary !== "object" || summary === null) return undefined
  const value = summary as Record<string, unknown>
  const input = count(value.totalInputTokens)
  const output = count(value.totalOutputTokens)
  const cacheRead = count(value.totalCacheReadTokens)
  const cacheWrite = count(value.totalCacheWrite5mTokens) + count(value.totalCacheWrite1hTokens)
  return {
    cost: count(value.totalCostMicroCents) / microcents,
    input,
    output,
    cacheRead,
    cacheWrite,
    tokens: input + output + cacheRead + cacheWrite,
    requests: count(value.totalRequests),
  }
}

/** Budgets as `GET /api/policies/current-budgets` describes them, skipping anything this plugin cannot read. */
export function readBudgets(value: unknown): ConsoleUsage["budgets"] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (typeof item !== "object" || item === null) return []
    const budget = item as { limitDollars?: unknown; spentDollars?: unknown; resetsAt?: unknown }
    if (typeof budget.limitDollars !== "number" || typeof budget.spentDollars !== "number") return []
    const resetsAt = typeof budget.resetsAt === "string" ? Date.parse(budget.resetsAt) : Number.NaN
    if (Number.isNaN(resetsAt)) return []
    return [{ left: budget.limitDollars - budget.spentDollars, limit: budget.limitDollars, resetsAt }]
  })
}

export async function loadConsole(): Promise<ConsoleUsage | undefined> {
  const signIn = credential()
  if (!signIn) return undefined
  const authorization = consoleHeaders(signIn)
  const [go, budgets, history] = await Promise.all([
    readJson(`${new URL(signIn.server).origin}/zen/go/v1/usage`, {
      authorization: `Bearer ${signIn.access}`,
      accept: "application/json",
      "x-opencode-org-id": signIn.orgID,
    }),
    readJson(`${signIn.server}/api/policies/current-budgets`, authorization),
    readJson(`${signIn.server}/api/usage/cost-by-day?range=30d&bucket=day`, authorization),
  ])
  const usage = (go as { usage?: Record<string, unknown> } | undefined)?.usage
  const rolling = meter(usage?.rolling)
  const weekly = meter(usage?.weekly)
  const monthly = meter(usage?.monthly)
  const limits = readBudgets(budgets)
  const days = (Array.isArray(history) ? history : []).flatMap((item) => {
    if (typeof item !== "object" || item === null) return []
    const day = item as { date?: unknown; totalCostMicroCents?: unknown }
    if (typeof day.date !== "string") return []
    return [{ date: day.date.slice(0, 10), cost: count(day.totalCostMicroCents) / microcents }]
  })
  if (!rolling || !weekly || !monthly) {
    if (limits.length === 0 || days.length === 0) return undefined
    return { budgets: limits.toSorted((a, b) => a.left - b.left), days }
  }
  return {
    go: { rolling, weekly, monthly },
    budgets: limits.toSorted((a, b) => a.left - b.left),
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
