/** The sidebar block: local tokens per provider, one billed block and one Go block per account. */
// aislop-ignore-next-line ai-slop/hallucinated-import -- provided by the OpenCode host at runtime, never installed
import type { Plugin } from "@opencode/plugin/tui"
import { For, Show } from "solid-js"
import { sparkline } from "./chart"
import {
  cacheShare,
  fresh,
  RANGES,
  SPARK_DAYS,
  WINDOWS,
  type Account,
  type Billed,
  type Bucket,
  type ConsoleUsage,
  type LocalUsage,
  type Range,
  type TokenCounts,
  usesConsole,
} from "./data"
import { dollars, duration, reset, tokens } from "./format"
import { mostUrgent, pace, paceDriven, pressure, pressureColor, usagePressure, type Samples } from "./pace"
import { Details, DualRow, ExpandableRow, Header, ProviderRows, SplitRow } from "./rows"
import { localListPrice, providerShares, type LocalModelUsage } from "./local"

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

/** A Console label as the sidebar can afford it. */
function short(label: string) {
  return label.length <= 16 ? label : `${label.slice(0, 15)}…`
}

export function UsageBlock(props: {
  context: Plugin.Context
  sessionID?: string
  local: () => LocalUsage | undefined
  remote: () => ConsoleUsage | undefined
  accounts: () => readonly Account[]
  billed: () => Record<string, Record<Range, Billed>> | undefined
  localModels: () => Record<Range, LocalModelUsage[]> | undefined
  samples: () => Samples
  stale: () => boolean
  onOpen: () => void
  onSwitchAccounts?: () => void
}) {
  const theme = props.context.theme
  const [view, updateView] = props.context.storage.store("view", {
    initial: { usage: true, billed: true, go: true, goOpen: {} as Record<string, boolean>, openRange: "" },
  })
  const toggle = (section: "usage" | "billed") => {
    void updateView((draft) => {
      draft[section] = !draft[section]
    }).catch(() => undefined)
  }
  /** Each account folds on its own; `view.go` remains the default for an account without a stored choice. */
  const goOpen = (id: string) => view.goOpen?.[id] ?? view.go
  const toggleGo = (id: string) => {
    void updateView((draft) => {
      draft.goOpen ??= {}
      draft.goOpen[id] = !(draft.goOpen[id] ?? draft.go)
    }).catch(() => undefined)
  }
  const toggleRange = (range: "today" | "week" | "month") => {
    void updateView((draft) => {
      draft.openRange = draft.openRange === range ? "" : range
    }).catch(() => undefined)
  }
  const active = () => props.accounts().find((account) => account.active) ?? props.accounts()[0]
  // A session on another provider never touches the Console, so it gets no star even while an account is active.
  const sessionUsesConsole = () => usesConsole(props.context.data.session.get(props.sessionID ?? "")?.model)
  const billed = () => {
    const account = active()
    return account === undefined ? undefined : props.billed()?.[account.credential.id]
  }
  const providers = (range: Range) => providerShares(props.localModels()?.[range] ?? [])
  const listPrice = (range: Range) => {
    const rows = props.localModels()?.[range]
    return rows === undefined
      ? undefined
      : localListPrice(rows, props.context.data.location.model.list(), localTokens(range))
  }
  const localTokens = (range: Range) => {
    const detail = props.local()?.detail[range === "24h" ? "today" : range === "7d" ? "week" : "month"]
    return detail === undefined ? undefined : fresh(detail)
  }
  // Tokens are the only local number left: a Go subscription stores cost 0 in the message table.
  const spent = (value: Bucket) => `${tokens.format(value.tokens)} tok`
  return (
    <box>
      <Show when={props.local()}>
        {(usage) => (
          <>
            <Header
              context={props.context}
              label="Tokens · local"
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
                <ProviderRows
                  context={props.context}
                  rows={providers("24h")}
                  total={fresh(usage().detail.today)}
                  compact
                />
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
                <ProviderRows
                  context={props.context}
                  rows={providers("7d")}
                  total={fresh(usage().detail.week)}
                  compact
                />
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
                <ProviderRows
                  context={props.context}
                  rows={providers("30d")}
                  total={fresh(usage().detail.month)}
                  compact
                />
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
      <Show when={billed()}>
        {(value) => (
          <>
            <Header
              context={props.context}
              label={`Billed · ${short(active()?.label ?? "Console")}`}
              open={view.billed}
              summary={`today ${dollars.format(value()["24h"].cost)}`}
              note={props.stale() ? "stale" : undefined}
              onToggle={() => toggle("billed")}
            />
            <Show when={view.billed}>
              <For each={RANGES}>
                {(range) => (
                  <DualRow
                    context={props.context}
                    label={range}
                    value={`${dollars.format(value()[range].cost)} ${tokens.format(value()[range].tokens)}`}
                    second={listPrice(range) === undefined ? undefined : `~${dollars.format(listPrice(range)!)}`}
                  />
                )}
              </For>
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
      <Show when={props.stale() && !billed()}>
        <text fg={theme.text.muted}>{"Billed · unavailable — Console did not answer"}</text>
      </Show>
      <For each={props.accounts()}>
        {(account) => (
          <>
            <Show when={account.usage?.go}>
              {(go) => {
                const urgent = () =>
                  mostUrgent(
                    WINDOWS.map((window) => {
                      const meter = go()[window]
                      const eta = account.active ? pace(window, meter, props.samples()) : undefined
                      return {
                        window,
                        percent: meter.percent,
                        pressure: pressure(meter.percent, meter.limited, eta),
                      }
                    }),
                  )!
                return (
                  <>
                    <Header
                      context={props.context}
                      label={`Go · ${short(account.label)}`}
                      active={account.active && sessionUsesConsole()}
                      open={goOpen(account.credential.id)}
                      summary={`${urgent().window} ${urgent().percent}%`}
                      summaryColor={pressureColor(theme, urgent().pressure)}
                      onToggle={() => toggleGo(account.credential.id)}
                    />
                    <Show when={goOpen(account.credential.id)}>
                      <For each={WINDOWS}>
                        {(window) => {
                          const value = () => go()[window]
                          // Pace samples belong to the active account only; a second account shows its meters as they are.
                          const eta = () => (account.active ? pace(window, value(), props.samples()) : undefined)
                          const usage = () => usagePressure(value().percent, value().limited)
                          const projected = () => pressure(value().percent, value().limited, eta())
                          return (
                            <SplitRow
                              context={props.context}
                              label={window}
                              parts={[
                                {
                                  text: `${value().percent}%`,
                                  color: pressureColor(props.context.theme, usage()),
                                },
                                eta() === undefined
                                  ? { text: reset(value().resetsAt), color: props.context.theme.text.muted }
                                  : {
                                      text: `${paceDriven(value().percent, value().limited, eta()) ? "» " : ""}100% in ${duration(eta()!)}`,
                                      color: pressureColor(props.context.theme, projected()),
                                    },
                              ]}
                            />
                          )
                        }}
                      </For>
                      <Show when={account.usage?.goToday}>
                        {(today) => (
                          <DualRow
                            context={props.context}
                            label="today"
                            value={`${tokens.format(today().tokens)} console`}
                            second={
                              account.active && localTokens("24h") !== undefined
                                ? `${tokens.format(localTokens("24h")!)} local`
                                : undefined
                            }
                          />
                        )}
                      </Show>
                      <For each={account.usage?.problems ?? []}>
                        {(problem) => <text fg={theme.text.muted}>{`  ${problem}`}</text>}
                      </For>
                    </Show>
                  </>
                )
              }}
            </Show>
            <Show when={!account.usage?.go}>
              <text fg={theme.text.muted}>
                {`Go ${account.active ? "•" : "·"} ${short(account.label)} · ${
                  account.usage?.problems?.join(" · ") ?? "unavailable — Console did not answer"
                }`}
              </text>
            </Show>
          </>
        )}
      </For>
      <Details
        context={props.context}
        onOpen={props.onOpen}
        onSwitch={props.accounts().length > 1 ? props.onSwitchAccounts : undefined}
      />
    </box>
  )
}
