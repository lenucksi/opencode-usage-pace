/** The public OpenCode inference catalog: prices, context, tiers and Go plan allowances. */
import { count } from "./data"

export const PLANS = ["go", "go-plus", "go-teams"] as const

export type Plan = (typeof PLANS)[number]

export type InferenceTier = {
  /** The context size above which this tier applies. */
  readonly above: number
  readonly input: number
  readonly output: number
  readonly cacheRead: number
  readonly cacheWrite: number
}

export const MODEL_KINDS = ["chat", "embedding", "decision", "other"] as const

export type ModelKind = (typeof MODEL_KINDS)[number]

export type InferenceModel = {
  readonly id: string
  readonly name: string
  /** The catalog's raw `type`, kept for display. */
  readonly type: string
  readonly kind: ModelKind
  readonly context: number
  readonly outputLimit: number
  readonly input: number
  readonly output: number
  readonly cacheRead: number
  readonly cacheWrite: number
  /** Only populated when the catalog carries context-tier overrides. */
  readonly tiers: ReadonlyArray<InferenceTier>
  /** A peak/batch factor greater than one, when one is published. */
  readonly peak?: number
  /** Monthly dollar allowance per Go plan, only on the Go catalog. */
  readonly monthly?: Readonly<Record<Plan, number>>
  readonly featured?: boolean
  /** The provider may use requests for training; the Go catalog is the only one that says so. */
  readonly training?: boolean
  /** Zero data retention. The catalog only says yes/no; the documented days live in `RETENTION_DAYS`. */
  readonly zdr?: boolean
  readonly limitedRegions?: boolean
  /** Both prices are zero. */
  readonly free: boolean
}

export type TokenMix = {
  readonly input: number
  readonly output: number
  readonly cacheRead: number
  readonly cacheWrite: number
}

const kindOf = (type: string): ModelKind => {
  if (type === "chat" || type === "embedding" || type === "decision") return type
  return "other"
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined

const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined)

/** Cache writes are priced per TTL (`30m`, `12h`); take the shortest one the catalog lists. */
const cacheWritePrice = (value: unknown) => {
  const direct = number(value)
  if (direct !== undefined) return direct
  const entry = record(value)
  if (entry === undefined) return 0
  const minutes = (ttl: string) => {
    const match = /^(\d+)([mh])$/.exec(ttl)
    return match === null ? Number.POSITIVE_INFINITY : Number(match[1]) * (match[2] === "h" ? 60 : 1)
  }
  const ordered = Object.entries(entry)
    .flatMap(([ttl, price]) => {
      const parsed = number(price)
      return parsed === undefined ? [] : [{ minutes: minutes(ttl), price: parsed }]
    })
    .toSorted((a, b) => a.minutes - b.minutes)
  return ordered[0]?.price ?? 0
}

const price = (value: unknown) => {
  const entry = record(value)
  const base = number(entry?.price) ?? 0
  const cache = record(entry?.cache)
  return {
    base,
    cacheRead: number(cache?.read) ?? 0,
    cacheWrite: cacheWritePrice(cache?.write),
    overrides: Array.isArray(entry?.overrides) ? entry.overrides : [],
  }
}

const threshold = (override: unknown) => {
  const entry = record(override)
  const context = record(record(entry?.when)?.context)
  return number(context?.gt)
}

const factor = (value: unknown) => {
  const entry = record(value)
  return number(entry?.text) ?? number(value)
}

/**
 * Turn an `/inference/<catalog>/v1/models` body into the flat shape the TUI needs. Unknown fields are ignored rather than
 * guessed: a catalog change should make a row incomplete, not print a wrong price.
 */
export function readInference(body: unknown): InferenceModel[] {
  const data = record(body)?.data
  if (!Array.isArray(data)) return []
  return data.flatMap((item) => {
    const entry = record(item)
    if (typeof entry?.id !== "string") return []
    const limits = record(entry.limit)
    const cost = record(entry.cost)
    const text = record(cost?.text)
    const input = price(text?.input)
    const output = price(text?.output)
    const monthly = record(record(entry.go)?.monthly_usage)
    const tiers = new Map<number, InferenceTier>()
    for (const override of [...input.overrides, ...output.overrides]) {
      const above = threshold(override)
      if (above === undefined) continue
      const overrideRecord = record(override)
      const overridePrice = number(overrideRecord?.price)
      const isInput = input.overrides.includes(override)
      const current = tiers.get(above) ?? {
        above,
        input: input.base,
        output: output.base,
        cacheRead: input.cacheRead,
        cacheWrite: input.cacheWrite,
      }
      tiers.set(above, {
        ...current,
        ...(isInput
          ? {
              input: overridePrice ?? current.input,
              cacheRead: number(record(overrideRecord?.cache)?.read) ?? current.cacheRead,
              cacheWrite: cacheWritePrice(record(overrideRecord?.cache)?.write) || current.cacheWrite,
            }
          : { output: overridePrice ?? current.output }),
      })
    }
    const peaks = (Array.isArray(cost?.multipliers) ? cost.multipliers : []).flatMap((multiplier) => {
      const value = factor(record(multiplier)?.factor)
      return value !== undefined && value > 1 ? [value] : []
    })
    const go = record(entry.go)
    return [
      {
        id: entry.id,
        name: typeof entry.name === "string" ? entry.name : entry.id,
        type: typeof entry.type === "string" ? entry.type : "chat",
        kind: kindOf(typeof entry.type === "string" ? entry.type : "chat"),
        context: number(limits?.context) ?? 0,
        outputLimit: number(limits?.output) ?? 0,
        input: input.base,
        output: output.base,
        cacheRead: input.cacheRead,
        cacheWrite: input.cacheWrite,
        tiers: [...tiers.values()].toSorted((a, b) => a.above - b.above),
        ...(peaks.length === 0 ? {} : { peak: Math.max(...peaks) }),
        ...(monthly === undefined
          ? {}
          : {
              monthly: {
                go: count(monthly.go),
                "go-plus": count(monthly["go-plus"]),
                "go-teams": count(monthly["go-teams"]),
              },
            }),
        ...(go?.featured === true ? { featured: true } : {}),
        ...(go?.training === true ? { training: true } : {}),
        ...(go?.zdr === false ? { zdr: false } : go?.zdr === true ? { zdr: true } : {}),
        ...(go?.limited_regions === true ? { limitedRegions: true } : {}),
        free: input.base === 0 && output.base === 0,
      },
    ]
  })
}

/**
 * Data-retention days per model, from the Console Go docs (`console/go.mdx`, retention table, checked 2026-12-03).
 * Everything else is ZDR when `go.zdr` says so; a model in neither place stays unknown rather than guessed.
 */
const RETENTION_DAYS: Readonly<Record<string, number>> = {
  "grok-4.7": 30,
  "gpt-6-luna": 30,
  "gpt-5.6-luna": 30,
  "claude-haiku-5-5": 30,
  "gemini-4-argon": 55,
  "beam-contributor": 30,
}

/** Models the docs say need the workspace's "Global" region. */
const GLOBAL_HOSTED: ReadonlySet<string> = new Set(["deepseek-v4.1-flash", "deepseek-v4-pro", "longcat-2.5"])

/** Zero retention, a documented number of days, training, or unknown — never a guess. */
export function retention(model: InferenceModel): number | "trains" | undefined {
  if (model.training === true) return "trains"
  if (model.zdr === true) return 0
  return RETENTION_DAYS[model.id]
}

export function globallyHosted(model: InferenceModel) {
  return GLOBAL_HOSTED.has(model.id)
}

export type RetentionFilter = "any" | "zdr" | "30d" | "55d"

export type ModelFilters = {
  readonly kind: ModelKind
  readonly noTraining: boolean
  readonly retention: RetentionFilter
  readonly freeOnly: boolean
  readonly noGlobal: boolean
}

export const RETENTION_FILTERS = ["any", "zdr", "30d", "55d"] as const

export const DEFAULT_FILTERS: ModelFilters = {
  kind: "chat",
  noTraining: false,
  retention: "any",
  freeOnly: false,
  noGlobal: false,
}

/** Apply the visible filters; an unknown retention is excluded by a strict retention filter, never folded in. */
export function filterModels(models: ReadonlyArray<InferenceModel>, filters: ModelFilters) {
  return models.filter((model) => {
    if (model.kind !== filters.kind) return false
    if (filters.noTraining && model.training === true) return false
    if (filters.freeOnly && !model.free) return false
    if (filters.noGlobal && globallyHosted(model)) return false
    const days = retention(model)
    if (filters.retention === "zdr" && days !== 0) return false
    if (filters.retention === "30d" && (typeof days !== "number" || days > 30)) return false
    if (filters.retention === "55d" && (typeof days !== "number" || days > 55)) return false
    return true
  })
}

/** The Go subscription catalog. Public; no credential is needed, and none is sent. */
export async function loadInference(origin: string): Promise<InferenceModel[] | undefined> {
  const response = await fetch(`${origin}/inference/go/v1/models`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(8_000),
  })
  if (!response.ok) return undefined
  const models = readInference(await response.json())
  return models.length === 0 ? undefined : models
}

/** What a token mix costs at this model's base prices, in dollars. */
export function costOf(model: InferenceModel, mix: TokenMix) {
  const sum =
    mix.input * model.input +
    mix.output * model.output +
    mix.cacheRead * model.cacheRead +
    mix.cacheWrite * model.cacheWrite
  return sum / 1_000_000
}

/** What the cache reads saved against paying the input price for the same tokens. */
export function cacheSaving(model: InferenceModel, mix: TokenMix) {
  return (mix.cacheRead * (model.input - model.cacheRead)) / 1_000_000
}

/** Sort rows by a numeric or textual column; an undefined selector leaves the order alone. */
export function sortRows<Row>(
  rows: ReadonlyArray<Row>,
  value: ((row: Row) => number | string) | undefined,
  direction: "asc" | "desc",
) {
  if (value === undefined) return [...rows]
  const factor = direction === "asc" ? 1 : -1
  return [...rows].toSorted((a, b) => {
    const left = value(a)
    const right = value(b)
    if (typeof left === "number" && typeof right === "number") return (left - right) * factor
    return String(left).localeCompare(String(right)) * factor
  })
}

export function allowance(model: InferenceModel, plan: Plan) {
  return model.monthly?.[plan]
}
