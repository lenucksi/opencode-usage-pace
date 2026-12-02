/** The local half of the split: what this machine's session table says each provider consumed. */
import { Database } from "bun:sqlite"
import path from "node:path"
import { dataDirectory, listPrice, midnight, type ModelCost } from "./data"

/** Tokens per provider and model, aggregated over the local session table. */
export type LocalModelUsage = {
  readonly provider: string
  readonly model: string
  readonly requests: number
  readonly input: number
  readonly output: number
  readonly cacheRead: number
  readonly cacheWrite: number
}

/** One session's totals, which is the finest split the current schema stores without reading every message. */
export type LocalSessionUsage = LocalModelUsage & { readonly updated: number }

export type ProviderUsage = {
  readonly provider: string
  readonly requests: number
  readonly tokens: number
  readonly input: number
  readonly output: number
  readonly cacheRead: number
  readonly cacheWrite: number
}

/** The database holding the session table; the same one the host's stats route reads. */
function messagesDatabase() {
  const explicit = process.env.OPENCODE_DB
  return explicit?.startsWith("/") ? explicit : path.join(dataDirectory(), "opencode.db")
}

/**
 * Session totals per model from the local database. The message table carries the same counters but one row per
 * message, and extracting them costs seconds on a large database; the session table answers in milliseconds.
 * shortcut: a session that switched models is attributed to its last model, and its tokens are counted in the range of
 * its last activity.
 */
export function readLocalSessions(days = 29, file = messagesDatabase()): LocalSessionUsage[] {
  const read = () => {
    const db = new Database(file, { readonly: true })
    try {
      const rows = db
        .query(
          `select json_extract(model, '$.providerID') as provider,
                  json_extract(model, '$.id') as model,
                  tokens_input as input,
                  tokens_output as output,
                  tokens_reasoning as reasoning,
                  tokens_cache_read as cacheRead,
                  tokens_cache_write as cacheWrite,
                  time_updated as updated
             from session_v2
            where time_updated >= ?
              and json_extract(model, '$.providerID') is not null`,
        )
        .all(midnight(days).getTime()) as Array<{
        provider: string
        model: string
        input: number
        output: number
        reasoning: number
        cacheRead: number
        cacheWrite: number
        updated: number
      }>
      return rows.map((row) => ({
        provider: row.provider,
        model: row.model,
        requests: 0,
        input: row.input,
        output: row.output + row.reasoning,
        cacheRead: row.cacheRead,
        cacheWrite: row.cacheWrite,
        updated: row.updated,
      }))
    } finally {
      db.close()
    }
  }
  try {
    return read()
  } catch {
    // A locked or older database must not take the whole block down; the server stats still show the totals.
    return []
  }
}

/** The sessions active since `from`, summed per model. */
export function localSince(rows: ReadonlyArray<LocalSessionUsage>, from: number): LocalModelUsage[] {
  const merged = new Map<string, LocalModelUsage>()
  for (const row of rows) {
    if (row.updated < from) continue
    const key = `${row.provider}\u0000${row.model}`
    const current = merged.get(key)
    merged.set(key, {
      provider: row.provider,
      model: row.model,
      requests: (current?.requests ?? 0) + row.requests,
      input: (current?.input ?? 0) + row.input,
      output: (current?.output ?? 0) + row.output,
      cacheRead: (current?.cacheRead ?? 0) + row.cacheRead,
      cacheWrite: (current?.cacheWrite ?? 0) + row.cacheWrite,
    })
  }
  return [...merged.values()]
}

/** Fold model rows into one row per provider, biggest first. */
export function byProvider(rows: ReadonlyArray<LocalModelUsage>): ProviderUsage[] {
  const merged = new Map<string, ProviderUsage>()
  for (const row of rows) {
    const current = merged.get(row.provider)
    merged.set(row.provider, {
      provider: row.provider,
      requests: (current?.requests ?? 0) + row.requests,
      tokens: (current?.tokens ?? 0) + row.input + row.output + row.cacheRead + row.cacheWrite,
      input: (current?.input ?? 0) + row.input,
      output: (current?.output ?? 0) + row.output,
      cacheRead: (current?.cacheRead ?? 0) + row.cacheRead,
      cacheWrite: (current?.cacheWrite ?? 0) + row.cacheWrite,
    })
  }
  return [...merged.values()].toSorted((a, b) => b.tokens - a.tokens)
}

/**
 * Each provider's share of the fresh tokens (input, output, reasoning — no cache). Shares rather than absolute
 * numbers, because the session table and the host's stats route disagree slightly; scaling a share to the exact
 * headline keeps the rows adding up to what the block above shows.
 */
export function providerShares(rows: ReadonlyArray<LocalModelUsage>) {
  const providers = byProvider(rows)
  const total = providers.reduce((sum, row) => sum + row.input + row.output, 0)
  if (total === 0) return []
  return providers
    .map((row) => ({ provider: row.provider, share: (row.input + row.output) / total }))
    .toSorted((a, b) => b.share - a.share)
}

/** Catalog list price of the tokens in `rows`, for comparing local appetite against what the Console billed. */
export function localListPrice(
  rows: ReadonlyArray<LocalModelUsage>,
  models: ReadonlyArray<{ id: string; providerID: string; cost: ReadonlyArray<ModelCost> }> | undefined,
  headline?: number,
) {
  let sum = 0
  for (const row of rows) sum += listPrice(row, models) ?? 0
  if (sum === 0) return undefined
  // Session totals include earlier days, so a range shorter than the session would overstate the price. Scale to the
  // exact headline the same way the provider shares are, instead of quoting a second, larger total.
  const sessionFresh = rows.reduce((total, row) => total + row.input + row.output, 0)
  if (headline === undefined || sessionFresh === 0) return sum
  return (sum * headline) / sessionFresh
}
