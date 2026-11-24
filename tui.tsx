// aislop-ignore-next-line ai-slop/hallucinated-import -- provided by the OpenCode host at runtime, never installed
import { Plugin } from "@opencode/plugin/tui"
import { createSignal, For, Show } from "solid-js"
import { sparkline } from "./src/chart"
import { loadBilled, loadConsole } from "./src/console"
import {
  loadLocal,
  cacheShare,
  RANGES,
  SPARK_DAYS,
  WINDOWS,
  type Billed,
  type Bucket,
  type ConsoleUsage,
  type LocalUsage,
  type Range,
  type TokenCounts,
} from "./src/data"
import { dollars, duration, reset, tokens } from "./src/format"
import { pace, pressure, pressureColor, type Samples } from "./src/pace"
import { CcusagePage } from "./src/page"
import { Details, ExpandableRow, Header, Row } from "./src/rows"

/** Three ranges against one large session database are expensive, so spend moves are batched and cached. */
const STATS_TTL = 5 * 60_000
const CONSOLE_TTL = 60_000
const DEBOUNCE = 3_000
const SAMPLE_LIMIT = 120

/** The five categories behind one range headline, aligned under its row. */
function Breakdown(props: { context: Plugin.Context; counts: TokenCounts }) {
  return (
    <For
      each={
        [
          ["input", props.counts.input],
          ["output", props.counts.output],
          ["reason", props.counts.reasoning],
          ["cache r", props.counts.cache.read],
          ["cache w", props.counts.cache.write],
        ] as const
      }
    >
      {([label, value]) => (
        <text fg={props.context.theme.text.muted}>
          {`  ${label}`.padEnd(9)}
          <span style={{ fg: props.context.theme.text.base }}>{tokens.format(value)}</span>
        </text>
      )}
    </For>
  )
}

export function UsageBlock(props: {
  context: Plugin.Context
  local: () => LocalUsage | undefined
  remote: () => ConsoleUsage | undefined
  billed: () => Record<Range, Billed> | undefined
  samples: () => Samples
  stale: () => boolean
  onOpen: () => void
}) {
  const theme = props.context.theme
  const [view, updateView] = props.context.storage.store("view", {
    initial: { usage: true, billed: true, go: true, openRange: "" },
  })
  const toggle = (section: "usage" | "billed" | "go") => {
    void updateView((draft) => {
      draft[section] = !draft[section]
    }).catch(() => undefined)
  }
  const toggleRange = (range: "today" | "week" | "month") => {
    void updateView((draft) => {
      draft.openRange = draft.openRange === range ? "" : range
    }).catch(() => undefined)
  }
  const spent = (value: Bucket) => `${tokens.format(value.tokens)} tok · ${dollars.format(value.cost)}`
  const money = (value: Billed) => `${dollars.format(value.cost)} · ${tokens.format(value.tokens)} tok`
  return (
    <box>
      <Show when={props.local()}>
        {(usage) => (
          <>
            <Header
              context={props.context}
              label="Usage · list"
              open={view.usage}
              summary={`today ${tokens.format(usage().today.tokens)} tok`}
              onToggle={() => toggle("usage")}
            />
            <Show when={view.usage}>
              <ExpandableRow
                context={props.context}
                label="today"
                value={spent(usage().today)}
                open={view.openRange === "today"}
                onToggle={() => toggleRange("today")}
              />
              <Show when={view.openRange === "today"}>
                <Breakdown context={props.context} counts={usage().detail.today} />
              </Show>
              <ExpandableRow
                context={props.context}
                label="7 days"
                value={spent(usage().week)}
                open={view.openRange === "week"}
                onToggle={() => toggleRange("week")}
              />
              <Show when={view.openRange === "week"}>
                <Breakdown context={props.context} counts={usage().detail.week} />
              </Show>
              <ExpandableRow
                context={props.context}
                label="30 days"
                value={spent(usage().month)}
                open={view.openRange === "month"}
                onToggle={() => toggleRange("month")}
              />
              <Show when={view.openRange === "month"}>
                <Breakdown context={props.context} counts={usage().detail.month} />
              </Show>
              <text fg={theme.text.muted}>
                {"cache".padEnd(9)}
                <span style={{ fg: theme.text.base }}>
                  {`${tokens.format(usage().cache.read)} read · ${tokens.format(usage().cache.write)} write`}
                </span>
              </text>
              <text fg={theme.text.muted}>
                {`${SPARK_DAYS} days`.padEnd(9)}
                {sparkline(usage().days)}
              </text>
            </Show>
          </>
        )}
      </Show>
      <Show when={props.billed()}>
        {(value) => (
          <>
            <Header
              context={props.context}
              label="Billed"
              open={view.billed}
              summary={`today ${dollars.format(value()["24h"].cost)}`}
              note={props.stale() ? "stale" : undefined}
              onToggle={() => toggle("billed")}
            />
            <Show when={view.billed}>
              <Row context={props.context} label="24h" value={money(value()["24h"])} />
              <Row context={props.context} label="7 days" value={money(value()["7d"])} />
              <Row context={props.context} label="30 days" value={money(value()["30d"])} />
              <text fg={theme.text.muted}>
                {"cache".padEnd(9)}
                <span style={{ fg: theme.text.base }}>
                  {`${cacheShare(value()["30d"].input, value()["30d"].cacheRead, value()["30d"].cacheWrite).toFixed(
                    1,
                  )}% of input · ${tokens.format(value()["30d"].cacheRead)}`}
                </span>
              </text>
              <Show when={props.remote()}>
                {(console) => (
                  <Show when={console().days.length > 0}>
                    <text fg={theme.text.muted}>
                      {`${SPARK_DAYS} days`.padEnd(9)}
                      {sparkline(
                        console()
                          .days.slice(-SPARK_DAYS)
                          .map((day) => ({ weight: day.cost })),
                      )}
                    </text>
                  </Show>
                )}
              </Show>
            </Show>
          </>
        )}
      </Show>
      <Show when={props.remote()}>
        {(state) => (
          <Show when={state().go}>
            {(go) => (
              <>
                <Header
                  context={props.context}
                  label="Go"
                  open={view.go}
                  summary={`rolling ${go().rolling.percent}%`}
                  summaryColor={pressureColor(
                    theme,
                    pressure(
                      go().rolling.percent,
                      go().rolling.limited,
                      pace("rolling", go().rolling, props.samples()),
                    ),
                  )}
                  onToggle={() => toggle("go")}
                />
                <Show when={view.go}>
                  <For each={WINDOWS}>
                    {(window) => {
                      const value = () => go()[window]
                      const eta = () => pace(window, value(), props.samples())
                      return (
                        <Row
                          context={props.context}
                          label={window}
                          color={pressureColor(props.context.theme, pressure(value().percent, value().limited, eta()))}
                          value={`${value().percent}% · ${eta() === undefined ? reset(value().resetsAt) : `100% in ${duration(eta()!)}`}`}
                        />
                      )
                    }}
                  </For>
                  <Show when={state().goToday}>
                    {(today) => (
                      <Row
                        context={props.context}
                        label="today"
                        value={`${tokens.format(today().tokens)} tok · ${today().requests} req`}
                      />
                    )}
                  </Show>
                </Show>
              </>
            )}
          </Show>
        )}
      </Show>
      <Show when={props.remote()?.go === undefined && props.remote()?.budgets.length}>
        <text fg={theme.text.base}>
          <b>Limit</b>
        </text>
        <For each={props.remote()?.budgets ?? []}>
          {(budget) => {
            const used = budget.limit === 0 ? 100 : (1 - budget.left / budget.limit) * 100
            return (
              <Row
                context={props.context}
                label="left"
                color={pressureColor(props.context.theme, pressure(used, budget.left <= 0, undefined))}
                value={`${dollars.format(Math.max(0, budget.left))} of ${dollars.format(budget.limit)}${
                  budget.scope === undefined
                    ? ""
                    : ` · ${budget.scope}${budget.per === undefined ? "" : `/${budget.per}`}`
                } · ${reset(budget.resetsAt)}`}
              />
            )
          }}
        </For>
      </Show>
      <Details context={props.context} onOpen={props.onOpen} />
    </box>
  )
}

export default Plugin.define({
  id: "opencode.usage-pace",
  setup(context) {
    const [local, setLocal] = createSignal<LocalUsage>()
    const [remote, setRemote] = createSignal<ConsoleUsage>()
    const [billed, setBilled] = createSignal<Record<Range, Billed>>()
    const [range, setRange] = createSignal<Range>("24h")
    const [sampleStore, setSamples] = context.storage.store("samples", {
      initial: {
        at: [] as number[],
        resets: { rolling: [] as number[], weekly: [] as number[], monthly: [] as number[] },
        rolling: [] as number[],
        weekly: [] as number[],
        monthly: [] as number[],
      },
    })
    let statsAt = 0
    let consoleAt = 0
    let billedAt = 0
    let running = false
    let again = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const [stale, setStale] = createSignal(false)

    const refresh = async () => {
      // A trigger that arrives mid-refresh is remembered, not dropped: Console moves while a stats query runs.
      if (running) {
        again = true
        return
      }
      running = true
      const now = Date.now()
      const wantStats = now - statsAt > STATS_TTL
      const wantConsole = now - consoleAt > CONSOLE_TTL
      const wantBilled = now - billedAt > CONSOLE_TTL
      try {
        // Keep the last good numbers on screen when a source fails; the next trigger retries after the cache window.
        const [nextLocal, nextConsole, nextBilled] = await Promise.all([
          wantStats ? loadLocal(context.client).catch(() => undefined) : undefined,
          wantConsole ? loadConsole().catch(() => undefined) : undefined,
          wantBilled ? loadBilled().catch(() => undefined) : undefined,
        ])
        // A failed stats fetch must not burn the cache window: retry on the next trigger instead of holding a
        // possibly empty snapshot for five minutes.
        if (nextLocal !== undefined) {
          setLocal(nextLocal)
          statsAt = now
        }
        consoleAt = now
        billedAt = now
        // Only a fetch this cycle attempted and lost means the numbers on screen are older than they look.
        setStale((wantConsole && nextConsole === undefined) || (wantBilled && nextBilled === undefined))
        if (nextConsole !== undefined) setRemote(nextConsole)
        if (nextBilled !== undefined) setBilled(nextBilled)
        const go = nextConsole?.go
        if (go) {
          void setSamples((draft) => {
            // Samples persisted by an older plugin version carry a flat reset column; drop it and start over.
            if (!draft.resets || Array.isArray(draft.resets)) draft.resets = { rolling: [], weekly: [], monthly: [] }
            draft.at.push(now)
            draft.resets.rolling.push(go.rolling.resetsAt)
            draft.resets.weekly.push(go.weekly.resetsAt)
            draft.resets.monthly.push(go.monthly.resetsAt)
            draft.rolling.push(go.rolling.percent)
            draft.weekly.push(go.weekly.percent)
            draft.monthly.push(go.monthly.percent)
            const over = draft.at.length - SAMPLE_LIMIT
            if (over <= 0) return
            draft.at.splice(0, over)
            for (const window of WINDOWS) draft.resets[window].splice(0, over)
            draft.rolling.splice(0, over)
            draft.weekly.splice(0, over)
            draft.monthly.splice(0, over)
          }).catch(() => undefined)
        }
      } finally {
        running = false
      }
      if (again) {
        again = false
        schedule()
      }
    }

    const schedule = () => {
      if (timer !== undefined) clearTimeout(timer)
      timer = setTimeout(() => void refresh(), DEBOUNCE)
    }

    const [previous, setPrevious] = createSignal({ ...context.ui.router.current() })
    const onPage = () => {
      const current = context.ui.router.current()
      return current.type === "plugin" && current.name === "ccusage"
    }
    /** A dialog on top of the page owns the keyboard; its own escape must win, so the page declines. */
    const atRest = () => context.keymap.mode.current() === "base"
    const open = (sessionID?: string) => {
      const current = context.ui.router.current()
      if (current.type === "plugin" && current.name === "ccusage") return
      setPrevious({ ...current })
      context.ui.dialog.clear()
      context.ui.router.navigate({ type: "plugin", name: "ccusage", data: sessionID ? { sessionID } : undefined })
    }

    // Global, because a page mounted from a session inherits the composer's keymap mode and would never match a
    // mode-scoped layer. The commands decline while a dialog is open so the dialog keeps escape and digits.
    context.keymap.layer(() => ({
      mode: "global",
      enabled: onPage,
      commands: [
        {
          bind: "escape",
          title: "back",
          run: () => {
            if (!atRest()) return false
            context.ui.router.navigate(previous())
          },
        },
        {
          bind: "q",
          title: "back",
          run: () => {
            if (!atRest()) return false
            context.ui.router.navigate(previous())
          },
        },
        ...RANGES.map((value, index) => ({
          bind: String(index + 1),
          title: value,
          run: () => {
            if (!atRest()) return false
            setRange(value)
          },
        })),
      ],
    }))

    context.ui.router.register({
      name: "ccusage",
      render: (input) => (
        <CcusagePage
          context={context}
          sessionID={typeof input.data?.sessionID === "string" ? input.data.sessionID : undefined}
          billed={billed()}
          remote={remote()}
          samples={sampleStore}
          range={range()}
          onRange={setRange}
          stale={stale()}
          onClose={() => context.ui.router.navigate(previous())}
        />
      ),
    })

    context.ui.slot({
      append: "sidebar.content",
      render: (input) => (
        <UsageBlock
          context={context}
          local={local}
          remote={remote}
          billed={billed}
          samples={() => sampleStore}
          stale={stale}
          onOpen={() => open(input.sessionID)}
        />
      ),
    })

    context.ui.slot({
      append: "app",
      render() {
        context.keymap.layer(() => ({
          mode: "global",
          commands: [
            {
              id: "usage-pace.open",
              title: "Usage and billing",
              group: "System",
              slash: { name: "ccusage" },
              palette: true,
              run() {
                const current = context.ui.router.current()
                open(current.type === "session" ? current.sessionID : undefined)
              },
            },
          ],
        }))
        return null
      },
    })

    const stops = [
      context.data.on("session.execution.succeeded", schedule),
      context.data.on("session.usage.updated", schedule),
    ]

    void refresh()
    const heartbeat = setInterval(schedule, CONSOLE_TTL)

    return () => {
      for (const stop of stops) stop()
      clearInterval(heartbeat)
      if (timer !== undefined) clearTimeout(timer)
    }
  },
})
