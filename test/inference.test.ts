import { describe, expect, test } from "bun:test"
import { allowance, cacheSaving, costOf, readInference, sortRows } from "../src/inference"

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
