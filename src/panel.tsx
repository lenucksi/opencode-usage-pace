/** One account's page body: billed totals, burn chart, models, providers, requests and the session split. */
// aislop-ignore-next-line ai-slop/hallucinated-import -- provided by the OpenCode host at runtime, never installed
import type { Plugin } from "@opencode/plugin/tui"
import { createMemo, createResource, For, Show } from "solid-js"
import { axisMoney, burnChart, burns, dayLabel, sparkline } from "./chart"
import { loadCostByProject, loadModels, loadRequestLogs } from "./console"
import {
  cacheShare,
  consoleClient,
  fresh,
  SPARK_DAYS,
  WINDOWS,
  listPrice,
  type Account,
  type Billed,
  type LocalUsage,
  type Range,
} from "./data"
import { dollars, duration, reset, tokens } from "./format"
import { pace, paceDriven, pressure, pressureColor, usagePressure, type Samples } from "./pace"
import { ProviderRows, runLine } from "./rows"
import { localListPrice, providerShares, type LocalModelUsage } from "./local"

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

export function AccountPanel(props: {
  context: Plugin.Context
  account: Account
  billed?: Record<Range, Billed>
  local?: LocalUsage
  localModels?: Record<Range, LocalModelUsage[]>
  samples: Samples
  range: Range
  stale: boolean
  sessionID?: string
}) {
  const theme = props.context.theme
  const client = consoleClient(props.account.credential)
  // The key is a plain string: an object source would be a new reference on every read and refetch forever.
  const scope = () => `${props.range}:${props.account.credential.id}`
  const [models] = createResource(scope, () => loadModels(props.range, client).catch(() => []))
  const [logs] = createResource(scope, () => loadRequestLogs(client).catch(() => []))
  const [projects] = createResource(scope, () => loadCostByProject(props.range, client).catch(() => []))
  const session = createMemo(() => sessionSplit(props.context, props.sessionID))
  const recent = () => logs() ?? []
  const projectRows = () => projects() ?? []
  const remote = () => props.account.usage
  const total = () => props.billed?.[props.range]
  const burn = createMemo(() => burns(remote()))
  const providers = () => providerShares(props.localModels?.[props.range] ?? [])
  const localTokens = (range: Range) => {
    const detail = props.local?.detail[range === "24h" ? "today" : range === "7d" ? "week" : "month"]
    return detail === undefined ? 0 : fresh(detail)
  }
  const localFresh = () => localTokens(props.range)
  const listTotal = () =>
    localListPrice(props.localModels?.[props.range] ?? [], props.context.data.location.model.list(), localFresh())
  return (
    <box flexDirection="column" gap={1}>
      <Show when={total()}>
        {(value) => (
          <box flexDirection="column">
            <text fg={theme.text.base}>
              <b>Billed</b>
              <span style={{ fg: theme.text.muted }}>{` · ${props.account.label} · ${props.range}`}</span>
              <Show when={props.stale}>
                <span style={{ fg: theme.text.muted }}>{" · stale"}</span>
              </Show>
            </text>
            <text fg={theme.text.base}>
              {`${dollars.format(value().cost)} · ${value().requests.toLocaleString("en-US")} requests · `}
              <span style={{ fg: theme.text.muted }}>
                {`in ${tokens.format(value().input)} · out ${tokens.format(value().output)} · cache ${tokens.format(value().cacheRead)} read / ${tokens.format(value().cacheWrite)} write`}
              </span>
              <Show when={listTotal() !== undefined}>
                <span style={{ fg: theme.text.muted }}>{` · local ~${dollars.format(listTotal()!)}`}</span>
              </Show>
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
            <Show when={remote() && remote()!.days.length > 0}>
              <text fg={theme.text.base}>
                {"last 14 days  "}
                <span style={{ fg: theme.categorical[0][200] }}>
                  {sparkline(
                    remote()!
                      .days.slice(-SPARK_DAYS)
                      .map((day) => ({ weight: day.cost })),
                  )}
                </span>
              </text>
            </Show>
          </box>
        )}
      </Show>
      <Show when={props.stale && !total()}>
        <text fg={theme.text.muted}>Billed · unavailable — Console did not answer, update the plugin</text>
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
            {(row) => {
              const estimate = () =>
                row.cost > 0 ? undefined : listPrice(row, props.context.data.location.model.list())
              return (
                <text fg={theme.text.base}>
                  {cells(
                    [
                      row.subscription ? `${row.model} (sub)` : row.model,
                      row.requests,
                      tokens.format(row.input),
                      tokens.format(row.output),
                      tokens.format(row.cacheRead),
                      tokens.format(row.cacheWrite),
                      estimate() === undefined ? dollars.format(row.cost) : `~${dollars.format(estimate()!)}`,
                    ],
                    COLUMN_WIDTHS,
                  )}
                </text>
              )
            }}
          </For>
          <Show when={(models() ?? []).length === 0}>
            <text fg={theme.text.muted}>No billed requests in this range.</text>
          </Show>
          <Show when={(models() ?? []).some((row) => row.cost === 0 && row.requests > 0)}>
            <text fg={theme.text.muted}>~ = catalog list price for tokens the provider billed at 0 (subscription)</text>
          </Show>
        </Show>
      </box>
      <Show when={providers().length > 0}>
        <box flexDirection="column">
          <text fg={theme.text.base}>
            <b>Providers</b>
            <span style={{ fg: theme.text.muted }}>{` · ${props.range} · local DB`}</span>
          </text>
          <ProviderRows context={props.context} rows={providers()} total={localFresh()} />
        </box>
      </Show>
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
      <Show when={remote()?.go}>
        {(go) => (
          <box flexDirection="column">
            <text fg={theme.text.base}>
              <b>Go allowance</b>
            </text>
            <For each={WINDOWS}>
              {(window) => {
                const value = () => go()[window]
                const eta = () => pace(window, value(), props.samples)
                const usage = () => pressureColor(theme, usagePressure(value().percent, value().limited))
                const projected = () => pressureColor(theme, pressure(value().percent, value().limited, eta()))
                const name = window === "rolling" ? "5-hour" : window === "weekly" ? "weekly" : "monthly"
                return (
                  <text fg={theme.text.muted}>
                    {window.padEnd(9)}
                    <span style={{ fg: usage() }}>{`${value().percent}%`}</span>
                    <span style={{ fg: theme.text.muted }}>{` of the ${name} allowance · `}</span>
                    <Show
                      when={eta()}
                      fallback={<span style={{ fg: theme.text.muted }}>{`resets ${reset(value().resetsAt)}`}</span>}
                    >
                      {(etaValue) => (
                        <>
                          <span style={{ fg: projected() }}>
                            {`${paceDriven(value().percent, value().limited, etaValue()) ? "» " : ""}reaches it in ${duration(etaValue())}`}
                          </span>
                          <span style={{ fg: theme.text.muted }}>{` · resets ${reset(value().resetsAt)}`}</span>
                        </>
                      )}
                    </Show>
                  </text>
                )
              }}
            </For>
            <Show when={remote()?.goToday}>
              {(today) => (
                <text fg={theme.text.muted}>
                  {"today    "}
                  <span style={{ fg: theme.text.base }}>{`${tokens.format(today().tokens)} console`}</span>
                  <Show when={localTokens("24h") > 0}>
                    <span style={{ fg: theme.text.muted }}>{` · ${tokens.format(localTokens("24h"))} local`}</span>
                  </Show>
                  <span style={{ fg: theme.text.muted }}>{` · ${today().requests} requests`}</span>
                </text>
              )}
            </Show>
            <For each={remote()?.problems ?? []}>
              {(problem) => <text fg={theme.text.muted}>{`note     ${problem}`}</text>}
            </For>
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
    </box>
  )
}
