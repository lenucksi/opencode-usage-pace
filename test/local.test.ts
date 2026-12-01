import { Database } from "bun:sqlite"
import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, utimesSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { credential, dayKey, loadLocal, type StatsClient, type StatsInfo } from "../src/data"

const dir = () => mkdtempSync(path.join(tmpdir(), "usage-pace-local-"))

const tokens = (input: number, output: number, read: number) => ({
  input,
  output,
  reasoning: 0,
  cache: { read, write: 0 },
})

type Answer = {
  readonly tokens: StatsInfo["tokens"]
  readonly cost: number
  readonly activity: StatsInfo["activity"]
}

/** Answers each of the three range queries with its own fixture, in the order the plugin asks for them. */
const client = (answers: ReadonlyArray<Answer>) => {
  let call = 0
  const stats: StatsClient["session"]["stats"] = async () => {
    const answer = answers[call++ % answers.length]!
    return { tokens: answer.tokens, cost: answer.cost, activity: answer.activity }
  }
  return { session: { stats } }
}

const day = 86_400_000

describe("loadLocal", () => {
  test("reads today, the week, the month and the month's cache", async () => {
    const usage = await loadLocal(
      client([
        { tokens: tokens(100, 10, 5), cost: 1, activity: [] },
        { tokens: tokens(200, 20, 10), cost: 2, activity: [] },
        {
          tokens: tokens(300, 30, 15),
          cost: 3,
          activity: Array.from({ length: 20 }, (_, index) => ({
            date: new Date(Date.now() - (19 - index) * day).toISOString().slice(0, 10),
            steps: index,
            tokens: tokens(10, 1, 100),
          })),
        },
      ]),
    )
    expect(usage.today.tokens).toBe(110)
    expect(usage.today.cost).toBe(1)
    expect(usage.week.tokens).toBe(220)
    expect(usage.month.tokens).toBe(330)
    expect(usage.cache.read).toBe(15)
    // The sparkline keeps the last fourteen days and counts every token category.
    expect(usage.days).toHaveLength(14)
    expect(usage.days.at(-1)!.weight).toBe(111)
    // The headline stays fresh-only; the breakdown keeps every category for the expandable rows.
    expect(usage.detail.today).toEqual(tokens(100, 10, 5))
    expect(usage.detail.month.cache.write).toBe(0)
  })

  test("falls back to steps for a server that predates per-day tokens", async () => {
    const usage = await loadLocal(
      client([
        { tokens: tokens(1, 1, 1), cost: 0, activity: [] },
        { tokens: tokens(1, 1, 1), cost: 0, activity: [] },
        {
          tokens: tokens(1, 1, 1),
          cost: 0,
          activity: [{ date: "2026-01-01", steps: 7 }],
        },
      ]),
    )
    expect(usage.days).toEqual([{ date: "2026-01-01", weight: 7 }])
  })

  test("retries an empty today when the month's activity already counts today", async () => {
    const answers: Answer[] = [
      { tokens: tokens(0, 0, 0), cost: 0, activity: [] },
      { tokens: tokens(20, 2, 1), cost: 0, activity: [] },
      {
        tokens: tokens(30, 3, 1),
        cost: 0,
        activity: [
          {
            date: dayKey(Date.now(), Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"),
            steps: 4,
          },
        ],
      },
      { tokens: tokens(100, 10, 5), cost: 0, activity: [] },
    ]
    let call = 0
    const retrying: StatsClient = {
      session: {
        stats: async () => {
          const answer = answers[call++]!
          return { tokens: answer.tokens, cost: answer.cost, activity: answer.activity }
        },
      },
    }
    const usage = await loadLocal(retrying)
    expect(call).toBe(4)
    expect(usage.today.tokens).toBe(110)
    expect(usage.detail.today).toEqual(tokens(100, 10, 5))
  })

  test("accepts a genuine zero when the month has no entry for today", async () => {
    const usage = await loadLocal(
      client([
        { tokens: tokens(0, 0, 0), cost: 0, activity: [] },
        { tokens: tokens(20, 2, 1), cost: 0, activity: [] },
        { tokens: tokens(30, 3, 1), cost: 0, activity: [{ date: "2020-01-01", steps: 4 }] },
      ]),
    )
    expect(usage.today.tokens).toBe(0)
  })
})

describe("credential", () => {
  const write = (file: string, row: { type: string; access?: string; expires?: number }) => {
    mkdirSync(path.dirname(file), { recursive: true })
    const db = new Database(file)
    db.run("create table credential (id text primary key, integration_id text, label text, value text, active integer)")
    db.run("insert into credential values (?, ?, ?, ?, ?)", [
      "cred",
      "opencode",
      "default",
      JSON.stringify({ ...row, metadata: { server: "https://console.example", orgID: "org_test" } }),
      1,
    ])
    db.close()
  }

  const withData = async (run: (directory: string) => Promise<void>) => {
    const previous = { data: process.env.OPENCODE_DATA_DIR, db: process.env.OPENCODE_DB }
    const root = dir()
    process.env.OPENCODE_DATA_DIR = root
    delete process.env.OPENCODE_DB
    try {
      await run(root)
    } finally {
      process.env.OPENCODE_DATA_DIR = previous.data
      process.env.OPENCODE_DB = previous.db
      rmSync(root, { recursive: true, force: true })
    }
  }

  test("takes the newest database that actually holds a sign-in", async () => {
    await withData(async (root) => {
      const usable = path.join(root, "opencode.db")
      write(usable, { type: "oauth", access: "older", expires: Date.now() + day })
      const empty = path.join(root, "opencode-dev.db")
      new Database(empty).close()
      // The newer file wins the sort, so the older-but-usable one must be reached by fallback. Pick times an hour
      // apart so filesystem timestamp resolution cannot blur the order.
      utimesSync(usable, new Date(Date.now() - 3_600_000), new Date(Date.now() - 3_600_000))
      expect(credential()?.secret).toBe("older")
    })
  })

  test("prefers the newest usable database", async () => {
    await withData(async (root) => {
      const older = path.join(root, "opencode.db")
      write(older, { type: "oauth", access: "older", expires: Date.now() + day })
      const newer = path.join(root, "opencode-dev.db")
      write(newer, { type: "oauth", access: "newer", expires: Date.now() + day })
      utimesSync(older, new Date(Date.now() - 3_600_000), new Date(Date.now() - 3_600_000))
      expect(credential()?.secret).toBe("newer")
    })
  })

  test("honours an explicit OPENCODE_DB path", async () => {
    await withData(async (root) => {
      const file = path.join(root, "explicit.db")
      write(file, { type: "oauth", access: "explicit", expires: Date.now() + day })
      process.env.OPENCODE_DB = file
      expect(credential()?.secret).toBe("explicit")
    })
  })

  test("returns nothing when no database carries a sign-in", async () => {
    await withData(async (root) => {
      expect(credential()).toBeUndefined()
      write(path.join(root, "opencode.db"), { type: "api", access: "key" })
      expect(credential()).toBeUndefined()
    })
  })
})
