/** The "Models" and "Value" sections of the full page: what a model costs and what a plan buys. */
// aislop-ignore-next-line ai-slop/hallucinated-import -- provided by the OpenCode host at runtime, never installed
import type { Plugin } from "@opencode/plugin/tui"
import { createSignal, For, Show } from "solid-js"
import { allowance, cacheSaving, costOf, sortRows, type InferenceModel, type Plan, type TokenMix } from "./inference"
import type { ConsoleUsage, Range } from "./data"
import type { LocalModelUsage } from "./local"
import { dollars, tokens } from "./format"

type Direction = "asc" | "desc"

type Column<Row> = {
  readonly key: string
  readonly label: string
  readonly width: number
  readonly align?: "left" | "right"
  /** A column without `sort` is display-only; its header does nothing. */
  readonly sort?: (row: Row) => number | string
  readonly direction?: Direction
  readonly value: (row: Row) => string
}

const price = (value: number) => `$${Number(value.toFixed(4))}`
const context = (value: number) => (value === 0 ? "—" : tokens.format(value))

const pad = (value: string, width: number, align: "left" | "right" | undefined) =>
  (align === "right" ? value.padStart(width) : value.padEnd(width)).slice(0, width)

/**
 * A small table whose headers sort on click and whose rows highlight on click, so a row stays readable across its
 * columns. Sorting is local state; the caller keeps ownership of the rows.
 */
function DataTable<Row>(props: {
  context: Plugin.Context
  columns: ReadonlyArray<Column<Row>>
  rows: ReadonlyArray<Row>
  keyOf: (row: Row) => string
  initialSort?: string
  initialDirection?: Direction
}) {
  const theme = props.context.theme
  const [sortKey, setSortKey] = createSignal(props.initialSort ?? props.columns[0]?.key ?? "")
  const [direction, setDirection] = createSignal<Direction>(props.initialDirection ?? "asc")
  const [selected, setSelected] = createSignal<string>()

  const sorted = () => {
    const column = props.columns.find((item) => item.key === sortKey())
    return sortRows(props.rows, column?.sort, direction())
  }

  const toggle = (column: Column<Row>) => {
    if (column.sort === undefined) return
    if (sortKey() === column.key) {
      setDirection(direction() === "asc" ? "desc" : "asc")
      return
    }
    setSortKey(column.key)
    setDirection(column.direction ?? "asc")
  }

  return (
    <box flexDirection="column">
      <box flexDirection="row">
        <For each={props.columns}>
          {(column) => {
            const active = () => sortKey() === column.key && column.sort !== undefined
            return (
              <box width={column.width} onMouseDown={() => toggle(column)}>
                <text fg={active() ? theme.text.base : theme.text.muted}>
                  {pad(
                    `${column.label}${active() ? (direction() === "asc" ? " ▲" : " ▼") : ""}`,
                    column.width,
                    column.align,
                  )}
                </text>
              </box>
            )
          }}
        </For>
      </box>
      <For each={sorted()}>
        {(row) => {
          const id = props.keyOf(row)
          const highlighted = () => selected() === id
          return (
            <box
              flexDirection="row"
              backgroundColor={highlighted() ? theme.background.raised.base : undefined}
              onMouseDown={() => setSelected(highlighted() ? undefined : id)}
            >
              <For each={props.columns}>
                {(column) => (
                  <box width={column.width}>
                    <text fg={theme.text.base}>{pad(column.value(row), column.width, column.align)}</text>
                  </box>
                )}
              </For>
            </box>
          )
        }}
      </For>
    </box>
  )
}

/** Every catalog model with the columns the docs table lacks: context, tiers and peak pricing. */
export function ModelsTable(props: { context: Plugin.Context; models: ReadonlyArray<InferenceModel>; plan: Plan }) {
  const theme = props.context.theme
  const columns: ReadonlyArray<Column<InferenceModel>> = [
    { key: "model", label: "model", width: 30, sort: (model) => model.name, value: (model) => model.name },
    {
      key: "ctx",
      label: "ctx",
      width: 7,
      align: "right",
      sort: (model) => model.context,
      value: (model) => context(model.context),
    },
    {
      key: "in",
      label: "in",
      width: 8,
      align: "right",
      sort: (model) => model.input,
      value: (model) => price(model.input),
    },
    {
      key: "out",
      label: "out",
      width: 8,
      align: "right",
      sort: (model) => model.output,
      value: (model) => price(model.output),
    },
    {
      key: "cache",
      label: "cache r",
      width: 9,
      align: "right",
      sort: (model) => model.cacheRead,
      value: (model) => price(model.cacheRead),
    },
    {
      key: "peak",
      label: "peak",
      width: 6,
      align: "right",
      sort: (model) => model.peak ?? 0,
      value: (model) => (model.peak === undefined ? "—" : `×${model.peak}`),
    },
    {
      key: "plan",
      label: props.plan,
      width: 9,
      align: "right",
      sort: (model) => allowance(model, props.plan) ?? 0,
      value: (model) => (allowance(model, props.plan) === undefined ? "—" : `$${allowance(model, props.plan)}`),
    },
  ]
  return (
    <box flexDirection="column">
      <text fg={theme.text.base}>
        <b>Models</b>
        <span style={{ fg: theme.text.muted }}>
          {` · ${props.models.length} in the Go catalog · ${props.plan} allowance · list price per 1M · click a header to sort`}
        </span>
      </text>
      <DataTable
        context={props.context}
        columns={columns}
        rows={props.models}
        keyOf={(model) => model.id}
        initialSort="in"
      />
      <Show when={props.models.some((model) => model.tiers.length > 0)}>
        <text fg={theme.text.muted}>
          {`tiers: ${props.models
            .filter((model) => model.tiers.length > 0)
            .slice(0, 3)
            .map(
              (model) =>
                `${model.id} >${context(model.tiers[0]!.above)} ${price(model.tiers[0]!.input)}/${price(model.tiers[0]!.output)}`,
            )
            .join(" · ")}`}
        </text>
      </Show>
      <text fg={theme.text.muted}>
        list price, not what a subscription billed — peak factors apply to their UTC windows
      </text>
    </box>
  )
}

/**
 * What the user's own token mix costs on every Go model, plus what the current pace still buys. Everything is list
 * price: a Go subscription bills these tokens at zero, so the numbers compare models, never invoices.
 */
export function ValuePanel(props: {
  context: Plugin.Context
  models: ReadonlyArray<InferenceModel>
  plan: Plan
  localModels?: Record<Range, LocalModelUsage[]>
  range: Range
  usage?: ConsoleUsage
}) {
  const theme = props.context.theme
  const mix = (): TokenMix => {
    const rows = props.localModels?.[props.range] ?? []
    return {
      input: rows.reduce((sum, row) => sum + row.input, 0),
      output: rows.reduce((sum, row) => sum + row.output, 0),
      cacheRead: rows.reduce((sum, row) => sum + row.cacheRead, 0),
      cacheWrite: rows.reduce((sum, row) => sum + row.cacheWrite, 0),
    }
  }
  const current = () => {
    const rows = [...(props.localModels?.[props.range] ?? [])].toSorted(
      (a, b) => b.input + b.output - (a.input + a.output),
    )
    return props.models.find((model) => model.id === rows[0]?.model)
  }
  const entries = () =>
    props.models
      .filter((model) => model.monthly !== undefined)
      .map((model) => ({ model, cost: costOf(model, mix()) }))
      .filter((entry) => entry.cost > 0)
  const delta = (cost: number) => {
    const base = current()
    if (base === undefined) return undefined
    const reference = costOf(base, mix())
    return reference === 0 ? undefined : ((cost - reference) / reference) * 100
  }
  const rolling = () => props.usage?.go?.rolling.percent
  const buys = () => {
    const model = current()
    const credit = model === undefined ? undefined : allowance(model, props.plan)
    if (model === undefined || credit === undefined || rolling() === undefined) return undefined
    return (1 - rolling()! / 100) * 0.2 * credit
  }
  const columns: ReadonlyArray<Column<{ model: InferenceModel; cost: number }>> = [
    { key: "model", label: "model", width: 30, sort: (entry) => entry.model.name, value: (entry) => entry.model.name },
    {
      key: "cost",
      label: "your mix",
      width: 12,
      align: "right",
      sort: (entry) => entry.cost,
      value: (entry) => dollars.format(entry.cost),
    },
    {
      key: "delta",
      label: "vs current",
      width: 12,
      align: "right",
      sort: (entry) => delta(entry.cost) ?? 0,
      value: (entry) =>
        entry.model.id === current()?.id
          ? "current"
          : delta(entry.cost) === undefined
            ? "—"
            : `${delta(entry.cost)! > 0 ? "+" : ""}${delta(entry.cost)!.toFixed(0)}%`,
    },
    {
      key: "plan",
      label: `${props.plan} credit`,
      width: 14,
      align: "right",
      sort: (entry) => allowance(entry.model, props.plan) ?? 0,
      value: (entry) =>
        allowance(entry.model, props.plan) === undefined ? "—" : `$${allowance(entry.model, props.plan)}`,
    },
  ]
  return (
    <box flexDirection="column">
      <text fg={theme.text.base}>
        <b>Value</b>
        <span style={{ fg: theme.text.muted }}>
          {` · ${props.range} · same token mix (${tokens.format(mix().input + mix().output)} fresh, ${tokens.format(
            mix().cacheRead,
          )} cache read) · list price · click a header to sort`}
        </span>
      </text>
      <DataTable
        context={props.context}
        columns={columns}
        rows={entries()}
        keyOf={(entry) => entry.model.id}
        initialSort="cost"
      />
      <Show when={current()}>
        {(model) => (
          <text fg={theme.text.muted}>
            {`cache read saved ${dollars.format(cacheSaving(model(), mix()))} against paying the input price for the same tokens`}
          </text>
        )}
      </Show>
      <Show when={buys() !== undefined}>
        <text fg={theme.text.muted}>
          {`the ${rolling()}% used leaves ~${dollars.format(buys()!)} of the ${props.plan} 5-hour allowance at this model`}
        </text>
      </Show>
      <text fg={theme.text.muted}>
        cheaper is not equivalent: the mix is held fixed, so a weaker model would need more turns; peak factors are not
        applied
      </text>
    </box>
  )
}
