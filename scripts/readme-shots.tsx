/**
 * Renders the real sidebar block or account page headlessly and writes the captured cell grid as JSON.
 *
 * Run from the repository root:
 *   bun --preload @opentui/solid/preload scripts/readme-shots.tsx sidebar
 *   bun --preload @opentui/solid/preload scripts/readme-shots.tsx page
 *
 * The JSON is rasterised on the host (ImageMagick + Pango) by scripts/render-frame.ts, so this script needs no
 * terminal and no OpenCode instance. Every value is a fixture: no account label, token count or path comes from a real
 * machine.
 */
import { testRender } from "@opentui/solid"
import { RGBA } from "@opentui/core"
import { mkdirSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { CcusagePage } from "../src/page"
import { ModelsTable, ValuePanel } from "../src/inference-panel"
import type { InferenceModel } from "../src/inference"
import { UsageBlock } from "../src/sidebar"
import type { Account, Billed, ConsoleUsage, LocalModelUsage, LocalUsage, Range } from "../src/data"

const mode = process.argv[2] ?? "sidebar"

const color = (r: number, g: number, b: number) => RGBA.fromInts(r, g, b)
const feedback = (r: number, g: number, b: number) => ({ base: color(r, g, b), muted: color(r, g, b) })
const ramp = Array.from({ length: 256 }, () => color(88, 166, 255))

const theme = {
  text: {
    base: color(230, 233, 238),
    muted: color(139, 148, 158),
    faint: color(90, 98, 108),
    feedback: {
      success: feedback(63, 185, 80),
      warning: feedback(210, 153, 34),
      error: feedback(248, 81, 73),
      info: feedback(88, 166, 255),
    },
  },
  background: {
    base: color(14, 16, 19),
    raised: { base: color(30, 33, 38), max: color(45, 49, 56) },
  },
  categorical: [ramp],
} as unknown as Parameters<typeof UsageBlock>[0]["context"]["theme"]

const now = Date.now()
const hour = 3_600_000
const day = 86_400_000
const date = (offset: number) => new Date(now - offset * day).toISOString().slice(0, 10)

const local: LocalUsage = {
  today: { tokens: 29_100_000, cost: 0 },
  week: { tokens: 403_500_000, cost: 0 },
  month: { tokens: 535_100_000, cost: 0 },
  detail: {
    today: { input: 26_500_000, output: 2_600_000, reasoning: 0, cache: { read: 26_100_000, write: 0 } },
    week: { input: 370_000_000, output: 33_500_000, reasoning: 0, cache: { read: 361_500_000, write: 0 } },
    month: { input: 490_000_000, output: 45_100_000, reasoning: 0, cache: { read: 479_400_000, write: 0 } },
  },
  cache: { read: 20_400_000_000, write: 0 },
  days: [12, 30, 44, 18, 62, 71, 55, 88, 34, 26, 49, 67, 41, 58].map((weight, index) => ({
    date: date(13 - index),
    weight,
  })),
}

const usage = (
  percents: [number, number, number],
  resetsIn: number,
  today: number,
  requests: number,
): ConsoleUsage => ({
  go: {
    rolling: { percent: percents[0], limited: false, resetsAt: now + resetsIn },
    weekly: { percent: percents[1], limited: false, resetsAt: now + 5 * day },
    monthly: { percent: percents[2], limited: false, resetsAt: now + 22 * day },
  },
  goToday: { date: date(0), tokens: today, requests },
  budgets: [],
  days: Array.from({ length: 17 }, (_, index) => ({ date: date(16 - index), cost: 0.4 + (index % 5) * 0.35 })),
})

const billed = (cost: number, tokens: number, requests: number): Billed => ({
  cost,
  tokens,
  input: Math.round(tokens * 0.028),
  output: Math.round(tokens * 0.0016),
  cacheRead: Math.round(tokens * 0.58),
  cacheWrite: 0,
  requests,
  services: [],
})

const localModels: Record<Range, LocalModelUsage[]> = {
  "24h": [
    {
      provider: "opencode-go",
      model: "hy4-flash",
      requests: 739,
      input: 26_500_000,
      output: 2_600_000,
      cacheRead: 26_100_000,
      cacheWrite: 0,
    },
  ],
  "7d": [
    {
      provider: "opencode-go",
      model: "hy4-flash",
      requests: 8_400,
      input: 370_000_000,
      output: 33_500_000,
      cacheRead: 361_500_000,
      cacheWrite: 0,
    },
  ],
  "30d": [
    {
      provider: "opencode-go",
      model: "hy4-flash",
      requests: 21_000,
      input: 490_000_000,
      output: 45_100_000,
      cacheRead: 479_400_000,
      cacheWrite: 0,
    },
  ],
}

const accounts: Account[] = [
  {
    credential: {
      id: "cred_work",
      kind: "key",
      secret: "fixture",
      server: "http://127.0.0.1:9/console",
      active: false,
    },
    label: "work",
    active: false,
    usage: usage([42, 64, 78], 6 * hour, 351_200_000, 1_214),
  },
  {
    credential: {
      id: "cred_personal",
      kind: "oauth",
      secret: "fixture",
      server: "http://127.0.0.1:9/console",
      orgID: "org_fixture",
      active: true,
    },
    label: "personal",
    active: true,
    usage: usage([12, 36, 18], 4 * hour, 441_200_000, 1_214),
  },
]

const pageUsage = usage([12, 36, 60], 4 * hour, 441_200_000, 1_214)
const pageAccounts: Account[] = [accounts[0]!, { ...accounts[1]!, usage: pageUsage }]

const worstUsage: ConsoleUsage = {
  go: {
    rolling: { percent: 11, limited: false, resetsAt: now + 7 * hour },
    weekly: { percent: 100, limited: false, resetsAt: now + 3 * day },
    monthly: { percent: 50, limited: false, resetsAt: now + 9 * day },
  },
  goToday: { date: date(0), tokens: 1_612_000_000, requests: 1_214 },
  budgets: [],
  days: [],
}

const worstAccount: Account = {
  credential: { id: "cred_worst", kind: "key", secret: "fixture", server: "http://127.0.0.1:9/console", active: true },
  label: "worst demo",
  active: true,
  usage: worstUsage,
}

const paceUsage: ConsoleUsage = {
  go: {
    rolling: { percent: 90, limited: false, resetsAt: now + 7 * hour },
    weekly: { percent: 69, limited: false, resetsAt: now + 5 * day },
    monthly: { percent: 34, limited: false, resetsAt: now + 22 * day },
  },
  goToday: { date: date(0), tokens: 441_200_000, requests: 1_214 },
  budgets: [],
  days: [],
}

const paceSamples = {
  at: [now - 10 * 60_000, now],
  resets: {
    rolling: [paceUsage.go!.rolling.resetsAt, paceUsage.go!.rolling.resetsAt],
    weekly: [paceUsage.go!.weekly.resetsAt, paceUsage.go!.weekly.resetsAt],
    monthly: [paceUsage.go!.monthly.resetsAt, paceUsage.go!.monthly.resetsAt],
  },
  rolling: [80, 90],
  weekly: [64, 69],
  monthly: [34, 34],
} as Parameters<typeof UsageBlock>[0]["samples"] extends () => infer Value ? Value : never

const paceAccount: Account = {
  credential: { id: "cred_pace", kind: "key", secret: "fixture", server: "http://127.0.0.1:9/console", active: true },
  label: "pace demo",
  active: true,
  usage: paceUsage,
}

const samples = {
  at: [now - 40 * 60_000, now - 25 * 60_000, now - 10 * 60_000],
  resets: {
    rolling: [
      accounts[1]!.usage!.go!.rolling.resetsAt,
      accounts[1]!.usage!.go!.rolling.resetsAt,
      accounts[1]!.usage!.go!.rolling.resetsAt,
    ],
    weekly: [accounts[1]!.usage!.go!.weekly.resetsAt],
    monthly: [accounts[1]!.usage!.go!.monthly.resetsAt],
  },
  rolling: [8, 12, 15],
  weekly: [5, 6, 16],
  monthly: [6, 7, 8],
} as Parameters<typeof UsageBlock>[0]["samples"] extends () => infer Value ? Value : never

const store = (_key: string, options: { initial: Record<string, unknown> }) => {
  const state = { ...options.initial, ...(mode === "worst" ? { go: false } : {}) }
  return [state, async (mutation: (draft: Record<string, unknown>) => void) => mutation(state)] as const
}

const catalog = [
  {
    id: "hy4-flash",
    providerID: "opencode-go",
    cost: [{ input: 0.03, output: 0.12, cache: { read: 0.001, write: 1.25 } }],
  },
]

const context = {
  app: { version: "2.4.3", channel: "latest" },
  theme,
  storage: { store },
  data: {
    session: {
      get: () => ({ id: "ses_fixture", model: { id: "hy4-flash", providerID: "opencode-go" } }),
      message: { list: () => [] },
    },
    location: { model: { list: () => catalog } },
  },
} as unknown as Parameters<typeof UsageBlock>[0]["context"]

const billedByAccount = {
  cred_work: {
    "24h": billed(3.11, 441_200_000, 1_214),
    "7d": billed(8.84, 13_700_000_000, 38_200),
    "30d": billed(10.4, 19_400_000_000, 84_100),
  },
  cred_personal: {
    "24h": billed(2.06, 237_800_000, 842),
    "7d": billed(7.79, 13_500_000_000, 31_400),
    "30d": billed(9.34, 19_200_000_000, 77_900),
  },
} satisfies Record<string, Record<Range, Billed>>

// Keep the billed row, the models table and the summary consistent: both come from the same 24h fixture.
billedByAccount.cred_personal["24h"] = {
  cost: 2.06,
  tokens: 241_900_000,
  input: 12_400_000,
  output: 311_500,
  cacheRead: 229_200_000,
  cacheWrite: 0,
  requests: 842,
  services: [],
}

/** The page fetches its own tables; answer those routes with fixtures instead of a server. */
const stubFetch = () => {
  const summary = (cost: number, input: number, output: number, cacheRead: number, requests: number) => ({
    totalCostMicroCents: cost * 100_000_000,
    totalRequests: requests,
    totalInputTokens: input,
    totalOutputTokens: output,
    totalCacheReadTokens: cacheRead,
    totalCacheWrite5mTokens: 0,
    totalCacheWrite1hTokens: 0,
    services: [],
  })
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    const body = url.includes("/api/usage/summary?range=24h")
      ? summary(2.06, 12_400_000, 311_500, 229_200_000, 842)
      : url.includes("/api/usage/summary?range=7d")
        ? summary(7.79, 182_000_000, 4_100_000, 12_900_000_000, 31_400)
        : url.includes("/api/usage/summary?range=30d")
          ? summary(9.34, 402_000_000, 9_800_000, 18_600_000_000, 77_900)
          : url.includes("/api/usage/models")
            ? {
                items: [
                  {
                    model: "hy4-flash",
                    provider: "opencode-go",
                    totalRequests: "739",
                    totalInputTokens: "7300000",
                    totalOutputTokens: "260100",
                    totalCacheReadTokens: "199800000",
                    totalCacheWrite5mTokens: "0",
                    totalCacheWrite1hTokens: "0",
                    totalCostMicroCents: "119000000",
                  },
                  {
                    model: "deepseek-v4.1-flash",
                    provider: "opencode-go",
                    totalRequests: "117",
                    totalInputTokens: "5100000",
                    totalOutputTokens: "51400",
                    totalCacheReadTokens: "29400000",
                    totalCacheWrite5mTokens: "0",
                    totalCacheWrite1hTokens: "0",
                    totalCostMicroCents: "89000000",
                  },
                ],
                pageInfo: { pageCount: 1 },
              }
            : url.includes("/api/request-logs")
              ? {
                  items: [
                    {
                      model: "hy4-flash",
                      outcome: "succeeded",
                      durationMs: 5337,
                      inputTokens: 346,
                      cacheReadTokens: 234500,
                    },
                  ],
                }
              : url.includes("/api/usage/cost-by-project")
                ? {
                    rows: [
                      { project: { name: "demo-project" }, totalTokens: "12000000", totalCostMicroCents: "64000000" },
                    ],
                  }
                : {}
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
  }) as typeof fetch
}

const inference: InferenceModel[] = [
  {
    id: "hy4-flash",
    name: "Hy4 flash",
    type: "chat",
    kind: "chat",
    free: false,
    zdr: true,
    context: 1_000_000,
    outputLimit: 384_000,
    input: 0.07,
    output: 0.281,
    cacheRead: 0.003,
    cacheWrite: 0,
    tiers: [],
    peak: 2,
    monthly: { go: 100, "go-plus": 200, "go-teams": 105 },
    featured: true,
  },
  {
    id: "deepseek-v4.1-flash",
    name: "DeepSeek V4.1 Flash",
    type: "chat",
    kind: "chat",
    free: false,
    zdr: true,
    context: 1_000_000,
    outputLimit: 384_000,
    input: 0.15,
    output: 0.6,
    cacheRead: 0.003,
    cacheWrite: 0,
    tiers: [],
    monthly: { go: 100, "go-plus": 200, "go-teams": 105 },
    featured: true,
  },
  {
    id: "glm-5.3",
    name: "GLM 5.3",
    type: "chat",
    kind: "chat",
    free: false,
    zdr: true,
    context: 200_000,
    outputLimit: 128_000,
    input: 0.56,
    output: 1.76,
    cacheRead: 0.104,
    cacheWrite: 0.7,
    tiers: [{ above: 200_000, input: 1.12, output: 3.52, cacheRead: 0.208, cacheWrite: 0.7 }],
    monthly: { go: 200, "go-plus": 400, "go-teams": 210 },
  },
]

const pageSection =
  mode === "page-models" ? "models" : mode === "page-value" ? "value" : mode === "page-help" ? "help" : "usage"

/** A frame that mentions a real path, token prefix or mail address must never become an image. */
const FORBIDDEN: ReadonlyArray<RegExp> = [
  /\/var\/home\//,
  /\/home\//,
  /\borg_[a-z0-9]{8,}/i,
  /\boc_sk_[a-z0-9]{6,}/i,
  /\bst_[a-z0-9]{8,}/i,
  /\bsk-[a-z0-9]{8,}/i,
  /@[a-z0-9.-]+\.[a-z]{2,}/i,
]

const assertNoPii = (text: string) => {
  const hit = FORBIDDEN.find((pattern) => pattern.test(text))
  if (hit) throw new Error(`refusing to write ${mode}.json: the frame matches ${hit}`)
}
const outDir = path.join(os.homedir(), ".cache", "tmp", "opencode", "design", "opencode-usage-pace", "frames")
mkdirSync(outDir, { recursive: true })

const setup =
  mode === "worst"
    ? await testRender(
        () => (
          <UsageBlock
            context={context}
            sessionID="ses_fixture"
            local={() => local}
            remote={() => worstAccount.usage}
            accounts={() => [worstAccount]}
            billed={() => ({})}
            localModels={() => ({ "24h": [], "7d": [], "30d": [] })}
            samples={() => samples}
            stale={() => false}
            onOpen={() => undefined}
            onSwitchAccounts={() => undefined}
          />
        ),
        { width: 46, height: 18 },
      )
    : mode === "pace"
      ? await testRender(
          () => (
            <UsageBlock
              context={context}
              sessionID="ses_fixture"
              local={() => local}
              remote={() => paceAccount.usage}
              accounts={() => [paceAccount]}
              billed={() => ({ cred_pace: billedByAccount.cred_work })}
              localModels={() => localModels}
              samples={() => paceSamples}
              stale={() => false}
              onOpen={() => undefined}
              onSwitchAccounts={() => undefined}
            />
          ),
          { width: 46, height: 24 },
        )
      : mode === "models"
        ? await testRender(() => <ModelsTable context={context} models={inference} plan="go" />, {
            width: 96,
            height: 30,
          })
        : mode === "value"
          ? await testRender(
              () => (
                <ValuePanel
                  context={context}
                  models={inference}
                  plan="go"
                  localModels={localModels}
                  range="24h"
                  usage={accounts[1]!.usage}
                />
              ),
              { width: 96, height: 24 },
            )
          : mode === "page" || mode === "page-models" || mode === "page-value" || mode === "page-help"
            ? await (async () => {
                stubFetch()
                return testRender(
                  () => (
                    <CcusagePage
                      context={context}
                      accounts={pageAccounts}
                      billed={billedByAccount}
                      local={local}
                      localModels={localModels}
                      inference={inference}
                      plans={{ cred_personal: "go" }}
                      onPlan={() => undefined}
                      samples={samples}
                      range="24h"
                      section={pageSection}
                      onRange={() => undefined}
                      stale={false}
                      onClose={() => undefined}
                    />
                  ),
                  { width: 110, height: 70 },
                )
              })()
            : await testRender(
                () => (
                  <UsageBlock
                    context={context}
                    sessionID="ses_fixture"
                    local={() => local}
                    remote={() => accounts[1]!.usage}
                    accounts={() => accounts}
                    billed={() => billedByAccount}
                    localModels={() => localModels}
                    samples={() => samples}
                    stale={() => false}
                    onOpen={() => undefined}
                    onSwitchAccounts={() => undefined}
                  />
                ),
                { width: 46, height: 40 },
              )

await setup.flush()
if (mode.startsWith("page")) await setup.waitForVisualIdle({ quietFrames: 2, maxFrames: 60 })
const frameText = setup.captureCharFrame()
assertNoPii(frameText)
const captured = setup.captureSpans()
const target = path.join(outDir, `${mode}.json`)
writeFileSync(target, JSON.stringify(captured))
console.log(target)
console.log(frameText)
await setup.dispose()
