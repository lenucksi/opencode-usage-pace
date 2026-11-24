/** The full-screen page: billed totals, the burn chart, per-model rows and the session split. */
// aislop-ignore-next-line ai-slop/hallucinated-import -- provided by the OpenCode host at runtime, never installed
import type { Plugin } from "@opencode/plugin/tui"
import { createMemo, createResource, For, Show } from "solid-js"
import { axisMoney, burnChart, burns, dayLabel, sparkline } from "./chart"
import { loadCostByProject, loadModels, loadRequestLogs } from "./console"
import { cacheShare, RANGES, SPARK_DAYS, WINDOWS, type Billed, type ConsoleUsage, type Range } from "./data"
import { dollars, duration, reset, tokens } from "./format"
import { pace, pressure, pressureColor, type Samples } from "./pace"
import { runLine } from "./rows"

export const COLUMNS = { model: 30, requests: 6, input: 8, output: 8, cacheRead: 9, cacheWrite: 9, cost: 9 }

const COLUMN_WIDTHS = [
  COLUMNS.model,
  COLUMNS.requests,
  COLUMNS.input,
  COLUMNS.output,
  COLUMNS.cacheRead,
  COLUMNS.cacheWrite,
  COLUMNS.cost,
]

export function cells(values: ReadonlyArray<string | number>, widths: ReadonlyArray<number>, lastRight = true) {
  return values
    .map((value, index) => {
      const text = String(value)
      const width = widths[index]
      if (index === values.length - 1) return lastRight ? text.padStart(width) : text.padEnd(width)
      return index === 0 ? text.slice(0, width).padEnd(width) : text.padStart(width)
    })
    .join("")
}

/** What the open session cost, split by token category. Prices are the catalog's, scaled to what was actually charged. */

export function sessionSplit(plugin: Plugin.Context, sessionID: string | undefined) {
  if (!sessionID) return undefined
  const session = plugin.data.session.get(sessionID)
  const models = plugin.data.location.model.list(session?.location)
  const usage = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }
  const estimate = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  let charged = 0
  let steps = 0
  for (const message of plugin.data.session.message.list(sessionID)) {
    if (message.type !== "assistant" || !message.tokens) continue
    steps++
    charged += message.cost ?? 0
    usage.input += message.tokens.input
    usage.output += message.tokens.output
    usage.reasoning += message.tokens.reasoning
    usage.cache.read += message.tokens.cache.read
    usage.cache.write += message.tokens.cache.write
    const model = models?.find((item) => item.providerID === message.model.providerID && item.id === message.model.id)
    const costs = model?.cost ?? []
    const messageContext = message.tokens.input + message.tokens.cache.read + message.tokens.cache.write
    const tier = costs
      .filter((cost) => cost.tier?.type === "context" && messageContext > cost.tier.size)
      .toSorted((a, b) => (b.tier?.size ?? 0) - (a.tier?.size ?? 0))[0]
    const price = tier ?? costs.find((cost) => cost.tier === undefined)
    if (!price) continue
    estimate.input += (message.tokens.input * price.input) / 1_000_000
    estimate.output += ((message.tokens.output + message.tokens.reasoning) * price.output) / 1_000_000
    estimate.cacheRead += (message.tokens.cache.read * price.cache.read) / 1_000_000
    estimate.cacheWrite += (message.tokens.cache.write * price.cache.write) / 1_000_000
  }
  if (steps === 0) return undefined
  const estimated = estimate.input + estimate.output + estimate.cacheRead + estimate.cacheWrite
  // Catalog prices ignore peak tiers, subscriptions and routing, so their share is applied to what the turns recorded.
  const scale = estimated === 0 || charged === 0 ? 1 : charged / estimated
  return {
    steps,
    tokens: {
      input: usage.input,
      output: usage.output + usage.reasoning,
      cacheRead: usage.cache.read,
      cacheWrite: usage.cache.write,
    },
    cost: {
      input: estimate.input * scale,
      output: estimate.output * scale,
      cacheRead: estimate.cacheRead * scale,
      cacheWrite: estimate.cacheWrite * scale,
    },
    charged: charged || estimated,
    share: cacheShare(usage.input, usage.cache.read, usage.cache.write),
    estimated: charged === 0,
  }
}

export function CcusagePage(props: {
  context: Plugin.Context
  sessionID?: string
  billed?: Record<Range, Billed>
  remote?: ConsoleUsage
  samples: Samples
  range: Range
  onRange: (value: Range) => void
  stale: boolean
  onClose: () => void
}) {
  const theme = props.context.theme
  const [models] = createResource(
    () => props.range,
    (value) => loadModels(value).catch(() => []),
  )
  const [logs] = createResource(
    () => props.range,
    () => loadRequestLogs().catch(() => []),
  )
  const [projects] = createResource(
    () => props.range,
    (value) => loadCostByProject(value).catch(() => []),
  )
  const session = createMemo(() => sessionSplit(props.context, props.sessionID))
  const recent = () => logs() ?? []
  const projectRows = () => projects() ?? []
  const total = () => props.billed?.[props.range]
  const burn = createMemo(() => burns(props.remote))
  const chip = (value: Range, index: number) => {
    const active = () => value === props.range
    return (
      <box
        flexDirection="row"
        paddingLeft={1}
        paddingRight={1}
        backgroundColor={active() ? theme.background.raised.max : theme.background.raised.base}
        onMouseDown={() => props.onRange(value)}
      >
        <text fg={active() ? theme.text.base : theme.text.muted}>
          {active() ? <b>{`${index + 1} ${value}`}</b> : `${index + 1} ${value}`}
        </text>
      </box>
    )
  }
  return (
    <box width="100%" height="100%" backgroundColor={theme.background.base}>
      <scrollbox flexGrow={1} contentOptions={{ alignItems: "center", paddingTop: 1, paddingBottom: 1 }}>
        <box width="100%" maxWidth={110} flexDirection="column" gap={1} paddingLeft={2} paddingRight={2}>
          <box width="100%" flexDirection="row" justifyContent="space-between">
            <box flexDirection="row" gap={1}>
              <box
                flexDirection="row"
                paddingRight={1}
                backgroundColor={theme.background.raised.base}
                onMouseDown={props.onClose}
              >
                <text fg={theme.text.muted}>{"‹ back"}</text>
              </box>
              <text fg={theme.text.base}>
                <b>opencode / ccusage</b>
              </text>
            </box>
            <box flexDirection="row" gap={1}>
              <For each={RANGES}>{(value, index) => chip(value, index())}</For>
            </box>
          </box>
          <Show when={total()}>
            {(value) => (
              <box flexDirection="column">
                <text fg={theme.text.base}>
                  <b>Billed</b>
                  <span style={{ fg: theme.text.muted }}>{` · OpenCode Console · ${props.range}`}</span>
                  <Show when={props.stale}>
                    <span style={{ fg: theme.text.muted }}>{" · stale"}</span>
                  </Show>
                </text>
                <text fg={theme.text.base}>
                  {`${dollars.format(value().cost)} · ${value().requests.toLocaleString("en-US")} requests · `}
                  <span style={{ fg: theme.text.muted }}>
                    {`in ${tokens.format(value().input)} · out ${tokens.format(value().output)} · cache ${tokens.format(value().cacheRead)} read / ${tokens.format(value().cacheWrite)} write`}
                  </span>
                </text>
                <text fg={theme.text.muted}>
                  {`cache explains ${cacheShare(value().input, value().cacheRead, value().cacheWrite).toFixed(1)}% of input tokens`}
                </text>
                <Show when={value().previousTokens !== undefined}>
                  <text fg={theme.text.muted}>
                    {`vs previous period  ${tokens.format(value().previousTokens!)} tok · ${
                      value().previousTokens === 0 || value().tokens === 0
                        ? "—"
                        : `${(((value().tokens - value().previousTokens!) / value().previousTokens!) * 100).toFixed(0)}%`
                    }`}
                  </text>
                </Show>
                <Show when={value().services.length > 0}>
                  <text fg={theme.text.muted}>
                    {`services  ${value()
                      .services.map((item) => `${item.service} ${item.requests} req`)
                      .join(" · ")}`}
                  </text>
                </Show>
                <Show when={props.remote && props.remote.days.length > 0}>
                  <text fg={theme.text.base}>
                    {"last 14 days  "}
                    <span style={{ fg: theme.categorical[0][200] }}>
                      {sparkline(props.remote!.days.slice(-SPARK_DAYS).map((day) => ({ weight: day.cost })))}
                    </span>
                  </text>
                </Show>
              </box>
            )}
          </Show>
          <Show when={burn()}>
            {(data) => {
              const chart = createMemo(() =>
                burnChart({
                  actual: data().actual,
                  projected: data().projected,
                  cap: data().cap,
                  exhaust: data().exhaust,
                  height: 8,
                  format: axisMoney,
                  labels: [
                    { at: 0, text: dayLabel(data().dates[0]) },
                    {
                      at: Math.floor(data().actual.length / 2),
                      text: dayLabel(data().dates[Math.floor(data().actual.length / 2)]),
                    },
                    {
                      at: data().actual.length + data().projected.length - 1,
                      text: dayLabel(new Date(data().resetAt).toISOString().slice(0, 10)),
                    },
                  ].filter((label) => label.text.length > 0),
                  colorOf: (value) =>
                    pressureColor(
                      theme,
                      pressure(data().cap === undefined ? 0 : (value / data().cap!) * 100, false, undefined),
                    ),
                  capColor: pressureColor(theme, "close"),
                  projectionColor: theme.text.feedback.info.base,
                  exhaustColor: pressureColor(theme, "watching"),
                  axisColor: theme.text.muted,
                  labelColor: theme.text.faint,
                }),
              )
              const projectedEnd = () => data().projected[data().projected.length - 1] ?? data().spent
              return (
                <box flexDirection="column">
                  <text fg={theme.text.base}>
                    <b>Burn</b>
                    <span style={{ fg: theme.text.muted }}>
                      {` · ${dollars.format(data().spent)}${
                        data().cap === undefined ? "" : ` of ${dollars.format(data().cap!)}`
                      } · proj ${dollars.format(projectedEnd())} · +${dollars.format(data().slope)}/day · ~${data().projectedPercent.toFixed(0)}% by reset${
                        data().exhaust === undefined
                          ? ""
                          : ` · out ~${dayLabel(new Date(data().dayAt(data().exhaust!)).toISOString().slice(0, 10))}`
                      } · ${data().daysLeft} days left`}
                    </span>
                  </text>
                  <For each={chart().lines}>{(line) => runLine(line)}</For>
                  {runLine(chart().legend)}
                  <Show when={chart().cap !== undefined}>
                    <text fg={pressureColor(theme, "close")}>
                      {`cap ${dollars.format(chart().cap!)} sits above this window`}
                    </text>
                  </Show>
                </box>
              )
            }}
          </Show>
          <box flexDirection="column">
            <text fg={theme.text.base}>
              <b>Models</b>
              <span style={{ fg: theme.text.muted }}>{` · ${props.range}`}</span>
            </text>
            <text fg={theme.text.muted}>
              {cells(
                ["model", "req", "in", "out", "cache r", "cache w", "cost"],
                [
                  COLUMNS.model,
                  COLUMNS.requests,
                  COLUMNS.input,
                  COLUMNS.output,
                  COLUMNS.cacheRead,
                  COLUMNS.cacheWrite,
                  COLUMNS.cost,
                ],
              )}
            </text>
            <Show when={!models.loading} fallback={<text fg={theme.text.muted}>Loading models…</text>}>
              <For each={models() ?? []}>
                {(row) => (
                  <text fg={theme.text.base}>
                    {cells(
                      [
                        row.subscription ? `${row.model} (sub)` : row.model,
                        row.requests,
                        tokens.format(row.input),
                        tokens.format(row.output),
                        tokens.format(row.cacheRead),
                        tokens.format(row.cacheWrite),
                        dollars.format(row.cost),
                      ],
                      COLUMN_WIDTHS,
                    )}
                  </text>
                )}
              </For>
              <Show when={(models() ?? []).length === 0}>
                <text fg={theme.text.muted}>No billed requests in this range.</text>
              </Show>
            </Show>
          </box>
          <Show when={!logs.loading && recent().length > 0}>
            <box flexDirection="column">
              <text fg={theme.text.base}>
                <b>Requests</b>
                <span style={{ fg: theme.text.muted }}>
                  {` · last ${recent().length} · ${recent().filter((row) => row.outcome !== "succeeded").length} failed`}
                </span>
              </text>
              <For each={recent().slice(0, 3)}>
                {(row) => (
                  <text fg={theme.text.muted}>
                    {`${row.model.slice(0, 24).padEnd(24)} ${row.outcome.slice(0, 9).padEnd(9)} ${Math.round(
                      row.durationMs,
                    )}ms · in ${tokens.format(row.input)} · cache ${tokens.format(row.cacheRead)}`}
                  </text>
                )}
              </For>
            </box>
          </Show>
          <Show when={!projects.loading && projectRows().length > 0}>
            <box flexDirection="column">
              <text fg={theme.text.base}>
                <b>Projects</b>
              </text>
              <For each={projectRows().slice(0, 5)}>
                {(row) => (
                  <text fg={theme.text.muted}>
                    {`${row.name.slice(0, 30).padEnd(30)} ${tokens.format(row.tokens)} tok · ${dollars.format(row.cost)}`}
                  </text>
                )}
              </For>
            </box>
          </Show>
          <Show when={props.remote?.go}>
            {(go) => (
              <box flexDirection="column">
                <text fg={theme.text.base}>
                  <b>Go allowance</b>
                </text>
                <For each={WINDOWS}>
                  {(window) => {
                    const value = () => go()[window]
                    const eta = () => pace(window, value(), props.samples)
                    const color = pressureColor(theme, pressure(value().percent, value().limited, eta()))
                    return (
                      <text fg={theme.text.muted}>
                        {window.padEnd(9)}
                        <span style={{ fg: color }}>
                          {`${value().percent}%`}
                          {` of the ${window === "rolling" ? "5-hour" : window === "weekly" ? "weekly" : "monthly"} allowance · ${
                            eta() === undefined
                              ? `resets ${reset(value().resetsAt)}`
                              : `reaches it in ${duration(eta()!)} · resets ${reset(value().resetsAt)}`
                          }`}
                        </span>
                      </text>
                    )
                  }}
                </For>
                <Show when={props.remote?.goToday}>
                  {(today) => (
                    <text fg={theme.text.muted}>
                      {`today    ${tokens.format(today().tokens)} tok · ${today().requests} requests`}
                    </text>
                  )}
                </Show>
              </box>
            )}
          </Show>
          <Show when={session()}>
            {(value) => (
              <box flexDirection="column">
                <text fg={theme.text.base}>
                  <b>This session</b>
                  <span style={{ fg: theme.text.muted }}>
                    {` · ${value().steps} ${value().steps === 1 ? "step" : "steps"} · ${dollars.format(value().charged)}${value().estimated ? " catalog" : " charged"}`}
                  </span>
                </text>
                <text fg={theme.text.muted}>{cells(["", "tokens", "cost", "share"], [12, 10, 10, 7])}</text>
                <For
                  each={
                    [
                      ["input", value().tokens.input, value().cost.input],
                      ["output", value().tokens.output, value().cost.output],
                      ["cache read", value().tokens.cacheRead, value().cost.cacheRead],
                      ["cache write", value().tokens.cacheWrite, value().cost.cacheWrite],
                    ] as const
                  }
                >
                  {(row) => (
                    <text fg={theme.text.base}>
                      {cells(
                        [
                          row[0],
                          tokens.format(row[1]),
                          dollars.format(row[2]),
                          `${value().charged === 0 ? 0 : ((row[2] / value().charged) * 100).toFixed(1)}%`,
                        ],
                        [12, 10, 10, 7],
                      )}
                    </text>
                  )}
                </For>
                <text fg={theme.text.muted}>
                  {`cache explains ${value().share.toFixed(1)}% of this session's input tokens`}
                </text>
              </box>
            )}
          </Show>
          <box flexDirection="row" justifyContent="space-between">
            <text fg={theme.text.muted}>{"1 24h · 2 7d · 3 30d · esc or q back"}</text>
            <box
              flexDirection="row"
              paddingLeft={1}
              paddingRight={1}
              backgroundColor={theme.background.raised.base}
              onMouseDown={props.onClose}
            >
              <text fg={theme.text.muted}>{"‹ back"}</text>
            </box>
          </box>
        </box>
      </scrollbox>
    </box>
  )
}
