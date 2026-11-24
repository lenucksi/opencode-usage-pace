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
  /** Full category counts behind the headline numbers, for the expandable breakdown. */
  readonly detail: { readonly today: TokenCounts; readonly week: TokenCounts; readonly month: TokenCounts }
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
  /** Token total of the previous period, when the Console answers with `comparison=true`. */
  readonly previousTokens?: number
  /** Web search, agent sandbox and box: separate line items that carry no model tokens. */
  readonly services: ReadonlyArray<{ readonly service: string; readonly requests: number; readonly cost: number }>
}

export type Budget = {
  readonly left: number
  readonly limit: number
  readonly resetsAt: number
  readonly id?: string
  readonly scope?: string
  readonly per?: string
  readonly picked?: boolean
}

export type ConsoleUsage = {
  readonly go?: { readonly rolling: Meter; readonly weekly: Meter; readonly monthly: Meter }
  /** Today's Go tokens and requests; the per-model rows of this view carry requests only. */
  readonly goToday?: { readonly date: string; readonly tokens: number; readonly requests: number }
  readonly budgets: ReadonlyArray<Budget>
  /** Calendar-day billed cost, oldest first; tokens come straight from the Console's daily rollup. */
  readonly days: ReadonlyArray<{ readonly date: string; readonly cost: number; readonly tokens?: number }>
}

export type RequestRow = {
  readonly model: string
  readonly outcome: string
  readonly durationMs: number
  readonly firstTokenMs?: number
  readonly input: number
  readonly cacheRead: number
}

export type ProjectRow = {
  readonly name: string
  readonly cost: number
  readonly tokens: number
}

export type Credential = {
  readonly access: string
  readonly orgID: string
  readonly server: string
}

export type ModelRow = {
  readonly model: string
  readonly provider: string
  /** Claude Code / Codex on a member's own subscription: real tokens, billed at zero. */
  readonly subscription: boolean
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

/** The day key the host's stats use: `YYYY-MM-DD` in the same timezone passed to `session.stats`. */
export function dayKey(time: number, timezone: string) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
  const parts = Object.fromEntries(formatter.formatToParts(time).map((part) => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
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
  const [first, week, month] = await Promise.all([range(0), range(6), range(29)])
  // A fresh server can answer the first small window with zero while the month already knows about today's steps.
  // Never show that as a hard zero: retry once, and only then accept it.
  const todayKey = dayKey(Date.now(), timezone)
  const usedToday = month.activity.findLast((day) => day.date === todayKey)?.steps ?? 0
  let today = first
  if (fresh(today.tokens) === 0 && usedToday > 0) {
    const retry = await range(0)
    if (fresh(retry.tokens) > 0) today = retry
  }
  const cache = month.tokens.cache
  return {
    today: bucket(today),
    week: bucket(week),
    month: bucket(month),
    detail: { today: today.tokens, week: week.tokens, month: month.tokens },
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
