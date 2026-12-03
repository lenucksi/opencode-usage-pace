import { describe, expect, test } from "bun:test"
import {
  allowance,
  cacheSaving,
  costOf,
  DEFAULT_FILTERS,
  filterModels,
  readInference,
  retention,
  sortRows,
} from "../src/inference"

/** One item with a context tier, a cache-write object, a batch factor and a peak multiplier. */
const body = {
  object: "list",
  data: [
    {
      id: "glm-5.3",
      name: "GLM 5.3",
      limit: { context: 1_000_000, output: 128_000 },
      cost: {
        text: {
          input: {
            price: 0.15,
            cache: { read: 0.003, write: { "30m": 0.2, "12h": 0.4 } },
            overrides: [{ when: { context: { gt: 272_000 } }, price: 0.3, cache: { read: 0.006 } }],
          },
          output: { price: 0.6, overrides: [{ when: { context: { gt: 272_000 } }, price: 1.2 }] },
        },
        multipliers: [
          { when: { batch: { equals: true } }, factor: { text: 0.5 } },
          { when: { utc_days: { in: ["mon"] } }, factor: 2 },
        ],
      },
      go: { monthly_usage: { go: 100, "go-plus": 200, "go-teams": 105 }, featured: true },
    },
    { id: 7 },
    { name: "no id" },
  ],
}

describe("readInference", () => {
  test("flattens prices, tiers, the peak factor and the Go allowance", () => {
    const [model] = readInference(body)
    expect(model).toMatchObject({
      id: "glm-5.3",
      name: "GLM 5.3",
      context: 1_000_000,
      outputLimit: 128_000,
      input: 0.15,
      output: 0.6,
      cacheRead: 0.003,
      cacheWrite: 0.2,
      peak: 2,
      featured: true,
    })
    expect(model?.tiers).toEqual([{ above: 272_000, input: 0.3, output: 1.2, cacheRead: 0.006, cacheWrite: 0.2 }])
    expect(model?.monthly).toEqual({ go: 100, "go-plus": 200, "go-teams": 105 })
    expect(readInference(body)).toHaveLength(1)
  })

  test("ignores a body without models", () => {
    expect(readInference(undefined)).toEqual([])
    expect(readInference({ data: "nope" })).toEqual([])
  })
})

describe("the value math", () => {
  const [model] = readInference(body)
  const mix = { input: 1_000_000, output: 1_000_000, cacheRead: 1_000_000, cacheWrite: 0 }

  test("prices a token mix at base rates", () => {
    expect(costOf(model!, mix)).toBeCloseTo(0.15 + 0.6 + 0.003, 6)
  })

  test("counts what cache reads saved", () => {
    expect(cacheSaving(model!, mix)).toBeCloseTo(0.147, 6)
  })

  test("reads the allowance per plan", () => {
    expect(allowance(model!, "go")).toBe(100)
    expect(allowance(model!, "go-plus")).toBe(200)
    expect(allowance(model!, "go-teams")).toBe(105)
  })
})

describe("sortRows", () => {
  const rows = [
    { name: "b", price: 2 },
    { name: "a", price: 10 },
    { name: "c", price: 1 },
  ]

  test("sorts numbers both ways", () => {
    expect(sortRows(rows, (row) => row.price, "asc").map((row) => row.price)).toEqual([1, 2, 10])
    expect(sortRows(rows, (row) => row.price, "desc").map((row) => row.price)).toEqual([10, 2, 1])
  })

  test("sorts text and leaves the order alone without a selector", () => {
    expect(sortRows(rows, (row) => row.name, "asc").map((row) => row.name)).toEqual(["a", "b", "c"])
    expect(sortRows(rows, undefined, "asc")).toEqual(rows)
  })
})

describe("purpose, retention and filters", () => {
  const catalog = readInference({
    data: [
      {
        id: "grok-4.7",
        name: "Grok",
        type: "chat",
        limit: { context: 1000 },
        cost: { text: { input: { price: 1 }, output: { price: 2 } } },
        go: { zdr: false, training: false, monthly_usage: { go: 10, "go-plus": 20, "go-teams": 5 } },
      },
      {
        id: "glm-5.3",
        name: "GLM",
        type: "chat",
        cost: { text: { input: { price: 1 }, output: { price: 2 } } },
        go: { zdr: true, training: false },
      },
      {
        id: "muse-spark-1.3-contributor",
        name: "Muse",
        type: "chat",
        cost: { text: { input: { price: 1 }, output: { price: 2 } } },
        go: { zdr: false, training: true },
      },
      {
        id: "text-embedding-3-small",
        name: "Embedding",
        type: "embedding",
        cost: { text: { input: { price: 0 }, output: { price: 0 } } },
      },
      { id: "jev-1.14", name: "Jev", type: "decision", cost: { text: { input: { price: 1 }, output: { price: 0 } } } },
    ],
  })

  test("maps the catalog type to a purpose", () => {
    expect(catalog.map((model) => model.kind)).toEqual(["chat", "chat", "chat", "embedding", "decision"])
  })

  test("reads retention from the flag, the documented days, or neither", () => {
    expect(retention(catalog[0]!)).toBe(30)
    expect(retention(catalog[1]!)).toBe(0)
    expect(retention(catalog[2]!)).toBe("trains")
    expect(retention(catalog[3]!)).toBeUndefined()
  })

  test("filters by purpose, training, retention and price", () => {
    expect(filterModels(catalog, DEFAULT_FILTERS).map((model) => model.id)).toEqual([
      "grok-4.7",
      "glm-5.3",
      "muse-spark-1.3-contributor",
    ])
    expect(filterModels(catalog, { ...DEFAULT_FILTERS, noTraining: true }).map((model) => model.id)).toEqual([
      "grok-4.7",
      "glm-5.3",
    ])
    expect(filterModels(catalog, { ...DEFAULT_FILTERS, retention: "zdr" }).map((model) => model.id)).toEqual([
      "glm-5.3",
    ])
    expect(filterModels(catalog, { ...DEFAULT_FILTERS, retention: "30d" }).map((model) => model.id)).toEqual([
      "grok-4.7",
      "glm-5.3",
    ])
    // The only free model here is an embedding, so the coding filter leaves nothing.
    expect(filterModels(catalog, { ...DEFAULT_FILTERS, freeOnly: true })).toEqual([])
    expect(
      filterModels(catalog, { ...DEFAULT_FILTERS, kind: "embedding", freeOnly: true }).map((model) => model.id),
    ).toEqual(["text-embedding-3-small"])
    expect(filterModels(catalog, { ...DEFAULT_FILTERS, kind: "embedding" })[0]?.free).toBe(true)
  })
})
