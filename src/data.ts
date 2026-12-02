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
  /** Endpoints this account cannot read, so the UI can name the gap instead of showing a plausible zero. */
  readonly problems?: readonly string[]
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

/** How a Console credential authenticates: a device sign-in carries a workspace, an API key is bound to one. */
export type CredentialKind = "oauth" | "key"

export type Credential = {
  readonly id: string
  readonly kind: CredentialKind
  /** The bearer value: an OAuth access token or an `oc_sk_` API key. */
  readonly secret: string
  readonly orgID?: string
  readonly server: string
  readonly active: boolean
  readonly expires?: number
}

/** A key always works; an OAuth sign-in only until it expires. */
export function usable(credential: Credential) {
  if (credential.secret.length === 0) return false
  if (credential.kind === "key") return true
  return credential.expires === undefined || credential.expires > Date.now()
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

/**
 * Catalog list price for a Console row. A Go subscription reports cost 0, so price its tokens from the catalog instead —
 * that is what the tokens would have cost, never what was billed.
 */
export function listPrice(
  row: Pick<ModelRow, "model" | "provider" | "input" | "output" | "cacheRead" | "cacheWrite">,
  models: ReadonlyArray<{ id: string; providerID: string; cost: ReadonlyArray<ModelCost> }> | undefined,
) {
  const model =
    models?.find((item) => item.id === row.model && item.providerID === row.provider) ??
    models?.find((item) => item.id === row.model)
  const price = model?.cost.find((cost) => cost.tier === undefined)
  if (!price) return undefined
  const sum =
    row.input * price.input +
    row.output * price.output +
    row.cacheRead * price.cache.read +
    row.cacheWrite * price.cache.write
  return sum === 0 ? undefined : sum / 1_000_000
}

/** The catalog price tiers the host reports per model, in dollars per million tokens. */
export type ModelCost = {
  readonly tier?: { readonly type: "context"; readonly size: number }
  readonly input: number
  readonly output: number
  readonly cache: { readonly read: number; readonly write: number }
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
 * Every Console credential in one database. Both auth forms are kept: an API key and a device sign-in can belong to
 * two different accounts with their own Go allowance, and the host may switch between them.
 */
export function readCredentials(file: string): Credential[] {
  const read = () => {
    const db = new Database(file, { readonly: true })
    try {
      return db.query("select id, active, value from credential where integration_id = 'opencode'").all() as Array<{
        id: string
        active: number | null
        value: string
      }>
    } finally {
      db.close()
    }
  }
  const rows = (() => {
    try {
      return read()
    } catch {
      // A database the running server holds a write lock on, or one from another release: try the next candidate.
      return []
    }
  })()
  return rows.flatMap((row) => {
    const parsed = (() => {
      try {
        return JSON.parse(row.value) as {
          type?: string
          access?: string
          key?: string
          expires?: number
          metadata?: { server?: string; orgID?: string }
        }
      } catch {
        return undefined
      }
    })()
    if (!parsed) return []
    const kind: CredentialKind | undefined =
      parsed.type === "oauth" ? "oauth" : parsed.type === "key" ? "key" : undefined
    const secret = kind === "oauth" ? parsed.access : kind === "key" ? parsed.key : undefined
    if (!kind || !secret) return []
    return [
      {
        id: row.id,
        kind,
        secret,
        active: row.active === 1,
        // aislop-ignore-next-line ai-slop/hardcoded-url -- the hosted Console is the documented default, not a hidden env
        server: parsed.metadata?.server ?? "https://opencode.ai/console",
        ...(parsed.metadata?.orgID === undefined ? {} : { orgID: parsed.metadata.orgID }),
        ...(typeof parsed.expires === "number" ? { expires: parsed.expires } : {}),
      },
    ]
  })
}

/**
 * The credentials across this machine's databases. The newest database wins per credential id, so a development channel
 * database does not hide the release one when both store the same sign-in.
 */
export function credentials(): Credential[] {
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
  const merged = new Map<string, Credential>()
  for (const file of files)
    for (const credential of readCredentials(file))
      if (!merged.has(credential.id)) merged.set(credential.id, credential)
  return [...merged.values()]
}

/** The named credential, else the active one, else the first usable one. */
export function credential(id?: string): Credential | undefined {
  const all = credentials().filter(usable)
  return all.find((item) => item.id === id) ?? all.find((item) => item.active) ?? all[0]
}

/** The providers that authenticate through the OpenCode Console integration. */
const CONSOLE_PROVIDERS: ReadonlySet<string> = new Set(["opencode", "opencode-go"])

/** Whether a session's model is served by the Console at all; a session on another provider owes no account a star. */
export function usesConsole(model: { readonly providerID: string } | undefined) {
  return model !== undefined && CONSOLE_PROVIDERS.has(model.providerID)
}

/** One connected Console account: its credential, the host's label for it, and whatever it answered. */
export type Account = {
  readonly credential: Credential
  readonly label: string
  readonly active: boolean
  readonly usage?: ConsoleUsage
}

/**
 * Everything one account needs to talk to the Console. Built once per credential and required by every loader, so no
 * path can accidentally borrow another account's auth.
 */
export type ConsoleClient = {
  readonly credential: Credential
  readonly server: string
  readonly origin: string
  readonly headers: Record<string, string>
  /** The Go allowance lives on the zen host and expects `x-opencode-org-id`, not `x-org-id`. */
  readonly goHeaders: Record<string, string>
}

export function consoleClient(credential: Credential): ConsoleClient {
  return {
    credential,
    server: credential.server,
    origin: new URL(credential.server).origin,
    headers: consoleHeaders(credential),
    goHeaders: {
      authorization: `Bearer ${credential.secret}`,
      accept: "application/json",
      ...(credential.orgID === undefined ? {} : { "x-opencode-org-id": credential.orgID }),
    },
  }
}

/** A key is bound to its workspace, so only a device sign-in sends the org headers. */
export function consoleHeaders(signIn: Credential) {
  return {
    authorization: `Bearer ${signIn.secret}`,
    accept: "application/json",
    ...(signIn.orgID === undefined ? {} : { "x-org-id": signIn.orgID }),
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
