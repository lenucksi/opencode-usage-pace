/** The "Models" and "Value" sections of the full page: what a model costs and what a plan buys. */
// aislop-ignore-next-line ai-slop/hallucinated-import -- provided by the OpenCode host at runtime, never installed
import type { Plugin } from "@opencode/plugin/tui"
import { createSignal, For, Show } from "solid-js"
import {
  allowance,
  cacheSaving,
  costOf,
  DEFAULT_FILTERS,
  filterModels,
  MODEL_KINDS,
  RETENTION_FILTERS,
  retention,
  sortRows,
  type InferenceModel,
  type ModelFilters,
  type ModelKind,
  type Plan,
  type RetentionFilter,
  type TokenMix,
} from "./inference"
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

const KIND_LABELS: Record<ModelKind, string> = {
  chat: "coding",
  embedding: "embedding",
  decision: "decisions",
  other: "other",
}

const RETENTION_LABELS: Record<RetentionFilter, string> = {
  any: "retention: any",
  zdr: "retention: ZDR",
  "30d": "retention: ≤30 d",
  "55d": "retention: ≤55 d",
}

const price = (value: number) => `$${Number(value.toFixed(4))}`
const context = (value: number) => (value === 0 ? "—" : tokens.format(value))
const retentionLabel = (model: InferenceModel) => {
  const days = retention(model)
  if (days === "trains") return "trains"
  return days === undefined ? "?" : `${days} d`
}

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

/** One filter chip: purpose, retention and the boolean filters all use it. */
function Chip(props: { context: Plugin.Context; label: string; active: boolean; onClick: () => void }) {
  const theme = props.context.theme
  return (
    <box
      flexDirection="row"
      paddingLeft={1}
      paddingRight={1}
      backgroundColor={props.active ? theme.background.raised.max : theme.background.raised.base}
      onMouseDown={props.onClick}
    >
      <text fg={props.active ? theme.text.base : theme.text.muted}>{props.label}</text>
    </box>
  )
}

/** Every catalog model with the columns the docs table lacks: purpose, context, tiers, retention and peak pricing. */
export function ModelsTable(props: { context: Plugin.Context; models: ReadonlyArray<InferenceModel>; plan: Plan }) {
  const theme = props.context.theme
  const [filters, setFilters] = createSignal<ModelFilters>(DEFAULT_FILTERS)
  const patch = (change: Partial<ModelFilters>) => setFilters({ ...filters(), ...change })
  const cycleRetention = () => {
    const index = RETENTION_FILTERS.indexOf(filters().retention)
    patch({ retention: RETENTION_FILTERS[(index + 1) % RETENTION_FILTERS.length]! })
  }
  const rows = () => filterModels(props.models, filters())
  const columns: ReadonlyArray<Column<InferenceModel>> = [
    { key: "model", label: "model", width: 28, sort: (model) => model.name, value: (model) => model.name },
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
      key: "retention",
      label: "kept",
      width: 7,
      align: "right",
      sort: (model) => {
        const days = retention(model)
        return days === "trains" ? 9998 : days === undefined ? 9999 : days
      },
      value: (model) => retentionLabel(model),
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
    <box flexDirection="column" gap={1}>
      <text fg={theme.text.base}>
        <b>Models</b>
        <span style={{ fg: theme.text.muted }}>
          {` · ${rows().length} of ${props.models.length} · ${props.plan} allowance · list price per 1M`}
        </span>
      </text>
      <box flexDirection="column" gap={1}>
        <box flexDirection="row" gap={1} flexWrap="wrap">
          <For each={MODEL_KINDS}>
            {(kind) => (
              <Chip
                context={props.context}
                label={KIND_LABELS[kind]}
                active={filters().kind === kind}
                onClick={() => patch({ kind })}
              />
            )}
          </For>
        </box>
        <box flexDirection="row" gap={1} flexWrap="wrap">
          <Chip
            context={props.context}
            label="no training"
            active={filters().noTraining}
            onClick={() => patch({ noTraining: !filters().noTraining })}
          />
          <Chip
            context={props.context}
            label="free only"
            active={filters().freeOnly}
            onClick={() => patch({ freeOnly: !filters().freeOnly })}
          />
          <Chip
            context={props.context}
            label="no global"
            active={filters().noGlobal}
            onClick={() => patch({ noGlobal: !filters().noGlobal })}
          />
          <Chip
            context={props.context}
            label={RETENTION_LABELS[filters().retention]}
            active={filters().retention !== "any"}
            onClick={cycleRetention}
          />
        </box>
      </box>
      <DataTable context={props.context} columns={columns} rows={rows()} keyOf={(model) => model.id} initialSort="in" />
      <box flexDirection="column" gap={1}>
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
          {
            'kept = data retention documented in the Console Go docs (0 d = ZDR); "?" means undocumented here; peak factors apply in their UTC windows; no global excludes the three models the docs list as Global-region only'
          }
        </text>
      </box>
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
  const chat = () => props.models.filter((model) => model.kind === "chat")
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
    return chat().find((model) => model.id === rows[0]?.model)
  }
  const entries = () =>
    chat()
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
    <box flexDirection="column" gap={1}>
      <text fg={theme.text.base}>
        <b>Value</b>
        <span style={{ fg: theme.text.muted }}>
          {` · ${props.range} · same token mix (${tokens.format(mix().input + mix().output)} fresh, ${tokens.format(
            mix().cacheRead,
          )} cache read) · list price`}
        </span>
      </text>
      <DataTable
        context={props.context}
        columns={columns}
        rows={entries()}
        keyOf={(entry) => entry.model.id}
        initialSort="cost"
      />
      <box flexDirection="column">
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
      </box>
      <box flexDirection="column" gap={1}>
        <text fg={theme.text.base}>How to read this</text>
        <text fg={theme.text.muted}>
          {"cost = input×in + output×out + cacheRead×cache_r + cacheWrite×cache_w, priced per million tokens."}
        </text>
        <text fg={theme.text.muted}>
          {"Inputs: the selected range's local token mix and the public Go catalog list prices."}
        </text>
        <text fg={theme.text.muted}>
          {
            "Assumptions: list price, not what a subscription billed; the mix is held fixed, so a weaker model would need more turns; peak and batch factors are not applied; the plan is a per-account assumption; decisions and embeddings are excluded (input-only, no Go discount)."
          }
        </text>
        <text fg={theme.text.muted}>
          {
            'Read it as: lower is cheaper for the same work; "current" is your most-used model; percentages are relative to it; the pace line is what the 5-hour budget still buys.'
          }
        </text>
      </box>
    </box>
  )
}
